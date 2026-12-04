import { createSocket, type Socket } from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeLive } from '../src/fake-live/fake-live.ts';
import { CUE, TEST_SET } from '../src/contract/test-set.ts';
import { CUE_POINTS, getCuePoints, PROBE, setCuePointName, type OutMessage } from '../src/shared/abletonosc.ts';
import { decode, encode, type OscMessage } from '../src/shared/osc.ts';

// Edit mode renames a locator with /live/song/cue_point/set/name (setlist-controller#61). Real Live 12.4.16 renames it in
// place, at the same index and beat, leaves every other locator alone, and sends no reply
// (setlist-controller-archive#619 section 3). These cases drive the fake Live over OSC alone, and read only what it
// answers.

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function start() {
  const live = await startFakeLive({ cuePoints: TEST_SET });
  cleanups.push(() => live.close());

  const socket: Socket = createSocket('udp4');
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', () => {
      socket.off('error', reject);
      resolve();
    });
  });
  cleanups.push(() => new Promise<void>((resolve) => socket.close(() => resolve())));

  let inbox: OscMessage[] = [];
  let waiting: ((messages: OscMessage[]) => void) | undefined;
  socket.on('message', (packet) => {
    const message = decode(packet);
    if (!message) return;
    if (message.address === PROBE && waiting) {
      const done = waiting;
      const messages = inbox;
      waiting = undefined;
      inbox = [];
      done(messages);
    } else {
      inbox.push(message);
    }
  });

  const send = ({ address, args }: OutMessage) => socket.send(encode(address, args), live.port, '127.0.0.1');
  // The fake Live replies in order, so everything the messages before the probe caused arrives first.
  const barrier = () =>
    new Promise<OscMessage[]>((resolve) => {
      waiting = resolve;
      send({ address: PROBE, args: [] });
    });

  return {
    fake: live,
    send,
    barrier,
    // The locators as get/cue_points reports them, (name, time) pairs.
    async cuePoints() {
      send(getCuePoints());
      const answer = (await barrier()).filter(({ address }) => address === CUE_POINTS);
      expect(answer).toHaveLength(1);
      const args = answer[0]?.args ?? [];
      const pairs: [unknown, unknown][] = [];
      for (let index = 0; index < args.length; index += 2) pairs.push([args[index], args[index + 1]]);
      return pairs;
    },
  };
}

const asPairs = (names: string[]) => TEST_SET.map(({ time }, index) => [names[index], time]);
const NAMES = TEST_SET.map(({ name }) => name);

describe('the fake Live renames a locator', () => {
  it('in place, at the same index and beat, with every other locator left alone', async () => {
    const live = await start();
    live.send(setCuePointName(CUE.verse, '1 - Verse +SKIP'));
    const expected = NAMES.with(CUE.verse, '1 - Verse +SKIP');
    expect(await live.cuePoints()).toEqual(asPairs(expected));
    expect(live.fake.cuePoints()).toEqual(TEST_SET.map(({ time }, index) => ({ name: expected[index], time })));
  });

  it('back to its first name', async () => {
    const live = await start();
    live.send(setCuePointName(CUE.verse, '1 - Verse +SKIP'));
    live.send(setCuePointName(CUE.verse, '1 - Verse'));
    expect(await live.cuePoints()).toEqual(asPairs(NAMES));
  });

  it('and sends no reply', async () => {
    const live = await start();
    live.send(setCuePointName(CUE.chorus, '1 - Chorus +SKIP'));
    expect(await live.barrier()).toEqual([]);
  });

  it('only for an int index in range and a string name', async () => {
    const live = await start();
    live.send({ address: '/live/song/cue_point/set/name', args: [1, '1 - Verse +SKIP'] });
    live.send(setCuePointName(TEST_SET.length, '1 - Coda'));
    live.send({ address: '/live/song/cue_point/set/name', args: [{ int: CUE.verse }, 3] });
    live.send({ address: '/live/song/cue_point/set/name', args: [{ int: CUE.verse }] });
    expect(await live.cuePoints()).toEqual(asPairs(NAMES));
    expect(live.fake.received.filter(({ address }) => address === '/live/song/cue_point/set/name')).toHaveLength(4);
  });
});
