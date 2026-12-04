import { createSocket, type Socket } from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeLive } from '../src/fake-live/fake-live.ts';
import { TEST_SET, TEST_SET_TEMPO } from '../src/contract/test-set.ts';
import { getTrackMute, PROBE, setTrackMute, TRACK_MUTE, type OutMessage } from '../src/shared/abletonosc.ts';
import { decode, encode, type OscMessage } from '../src/shared/osc.ts';

// The controller mutes the GUIDE track with /live/track/set/mute while a jump or a loop leaves the
// file order, and the contract check reads it back with /live/track/get/mute. These cases drive the
// fake Live over OSC alone, and read only what it answers.

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const TRACKS = [
  { name: 'GUIDE', grouped: false, volume: 1 },
  { name: 'Drums', grouped: false, volume: 0.5 },
  { name: 'CUES', grouped: false, volume: 1 },
];

async function start() {
  const live = await startFakeLive({ cuePoints: TEST_SET, tempo: TEST_SET_TEMPO, tracks: TRACKS });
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
  // The fake Live replies in order, so everything the steps before the probe caused arrives first.
  const barrier = () =>
    new Promise<OscMessage[]>((resolve) => {
      waiting = resolve;
      send({ address: PROBE, args: [] });
    });

  return {
    fake: live,
    send,
    barrier,
    // Every answer on the mute address since the last barrier.
    async muteAnswers(track: number) {
      send(getTrackMute(track));
      return (await barrier()).filter(({ address }) => address === TRACK_MUTE);
    },
  };
}

describe('track mute in the fake Live', () => {
  it('mutes a track set on with an int, answers T for it, and unmutes it set off', async () => {
    const live = await start();
    expect(live.fake.mutes()).toEqual([false, false, false]);

    live.send(setTrackMute(0, true));
    const on = await live.muteAnswers(0);
    expect(on.map(({ types, args }) => ({ types, args }))).toEqual([{ types: 'iT', args: [0, true] }]);
    expect(live.fake.mutes()).toEqual([true, false, false]);

    live.send(setTrackMute(0, false));
    const off = await live.muteAnswers(0);
    expect(off.map(({ types, args }) => ({ types, args }))).toEqual([{ types: 'iF', args: [0, false] }]);
    expect(live.fake.mutes()).toEqual([false, false, false]);
  });

  it('sends no reply to a set', async () => {
    const live = await start();
    live.send(setTrackMute(1, true));
    expect(await live.barrier()).toEqual([]);
  });

  it('changes nothing for a float value, as Live takes a bool from a Python int alone', async () => {
    const live = await start();
    live.send({ address: '/live/track/set/mute', args: [{ int: 1 }, 1] });
    await live.barrier();
    expect(live.fake.mutes()).toEqual([false, false, false]);
  });

  it('answers no mute for a track the set does not have, and mutes nothing for it', async () => {
    const live = await start();
    live.send(setTrackMute(7, true));
    expect(await live.muteAnswers(7)).toEqual([]);
    expect(live.fake.mutes()).toEqual([false, false, false]);
  });

  it("leaves a muted track's volume where it was", async () => {
    const live = await start();
    live.send(setTrackMute(1, true));
    await live.barrier();
    expect(live.fake.volumes()).toEqual([1, 0.5, 1]);
  });

  it('takes a mute set at the laptop, and starts with the mute its tracks give', async () => {
    const live = await start();
    live.fake.setMute(2, true);
    expect(live.fake.mutes()).toEqual([false, false, true]);

    const muted = await startFakeLive({ cuePoints: TEST_SET, tracks: [{ name: 'GUIDE', grouped: false, volume: 1, mute: true }] });
    cleanups.push(() => muted.close());
    expect(muted.mutes()).toEqual([true]);
  });
});
