import { createSocket } from 'node:dgram';
import { connect as connectTcp } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { PROBE_INTERVAL_MS, SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
import { PROBE } from '../src/shared/abletonosc.ts';
import { fakeTarget } from './fake-target.ts';
import { loaded, startRig, type Rig } from './harness.ts';

const SET: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
];

// Every rig a test starts, so one whose close the test expects to fail is still closed after it.
let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close().catch(() => {});
  rig = undefined;
});

// Resolves with how long the promise took to settle, in ms, and with its error if it rejected.
async function timed(promise: Promise<void>): Promise<{ ms: number; error?: Error }> {
  const start = performance.now();
  try {
    await promise;
    return { ms: performance.now() - start };
  } catch (error) {
    return { ms: performance.now() - start, error: error as Error };
  }
}

describe("the rig's close", () => {
  it('finishes at once while a connection is partway through sending a request', async () => {
    rig = await startRig(SET);
    await rig.connectViewer();
    // The headers never end, so the server holds the connection as active rather than idle.
    const socket = connectTcp(rig.server.httpPort, '127.0.0.1');
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    socket.write('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n');
    socket.on('error', () => {});
    // Gives the server time to accept the connection and read the start of the request.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const closed = await timed(rig.close());
    rig = undefined;
    socket.destroy();

    expect(closed.error).toBeUndefined();
    expect(closed.ms).toBeLessThan(1000);
  });

  it('fails, naming the server, when the server cannot finish closing, and still frees the fake Live', async () => {
    // A target whose stop does not settle until the test lets it holds the server's close open.
    let release = () => {};
    const stopped = new Promise<void>((resolve) => (release = resolve));
    const target = { ...fakeTarget({ name: 'stuck', label: 'Stuck' }), stop: () => stopped };
    const started = await startRig(SET, {}, { targets: [target] });
    rig = started;
    await started.connectViewer();

    const closed = await timed(started.close());
    rig = undefined;
    // Lets the server's close finish, so the test leaves no HTTP server behind.
    release();

    expect(closed.error?.message).toBe("The rig's close waited 3000ms for the server to close; it is still open.");
    expect(closed.ms).toBeLessThan(4000);
    // The fake Live's port is free: a new socket can bind it.
    const udp = createSocket('udp4');
    await new Promise<void>((resolve, reject) => {
      udp.once('error', reject);
      udp.bind(started.live.port, '127.0.0.1', () => resolve());
    });
    await new Promise<void>((resolve) => udp.close(() => resolve()));
  });
});

// Holds this process for 20 ms as the fake Live takes its next probe, as a loaded machine does. The
// harness's own 5 ms poll is then due before the server reads the fake Live's reply to that probe.
function stallOnNextProbe(live: Rig['live']): void {
  const push = live.received.push.bind(live.received);
  live.received.push = (...messages) => {
    if (messages.some(({ address }) => address === PROBE)) {
      live.received.push = push;
      const until = performance.now() + 20;
      while (performance.now() < until);
    }
    return push(...messages);
  };
}

describe("the rig's stopLive", () => {
  it("leaves none of the old fake Live's replies to reach the server later, so a gone Live never counts as back", async () => {
    rig = await startRig(SET);
    const viewer = await rig.connectViewer();
    await viewer.snapshot((snapshot) => loaded(snapshot) && snapshot.live === 'connected');

    stallOnNextProbe(rig.live);
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    await rig.stopLive();
    rig.clock.advance(SILENT_BEFORE_LOST_MS);
    const lost = await viewer.snapshot((snapshot) => snapshot.live === 'not-connected');
    // A reply left over is on the server's socket by now, so the server reads it before two pings in turn.
    await viewer.flush();
    await viewer.flush();

    const after = viewer.received.slice(viewer.received.indexOf(lost));
    expect(after.map(({ live }) => live)).toEqual(['not-connected']);
  });
});
