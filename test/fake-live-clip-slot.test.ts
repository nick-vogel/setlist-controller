import { createSocket, type Socket } from 'node:dgram';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeLive } from '../src/fake-live/fake-live.ts';
import { CUE, TEST_SET, TEST_SET_TEMPO } from '../src/contract/test-set.ts';
import { fireClipSlot, getTrackNames, PROBE, TRACK_NAMES, type OutMessage } from '../src/shared/abletonosc.ts';
import { decode, encode, type OscMessage } from '../src/shared/osc.ts';

// The spoken cues are Session clips on the CUES track, which the controller fires with
// /live/clip_slot/fire, and finds by name in /live/song/get/track_names. Live starts a fired clip on
// the next bar line, by its 1-bar global launch quantization. These cases drive the fake Live over
// OSC alone, and read only what it answers.

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const IS_PLAYING = '/live/clip_slot/get/is_playing';
// At 120 BPM a beat lasts 500 ms.
const MS_PER_BEAT = 60000 / TEST_SET_TEMPO;

const TRACKS = [
  { name: 'GUIDE', grouped: false, volume: 1 },
  { name: 'Drums', grouped: false, volume: 1 },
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
    async play(beats: number) {
      inbox.unshift(...(await barrier()));
      live.advance(beats * MS_PER_BEAT);
    },
    // Whether the clip in that slot plays, as Live answers is_playing.
    async isPlaying(track: number, slot: number) {
      send({ address: IS_PLAYING, args: [{ int: track }, { int: slot }] });
      const answer = (await barrier()).filter(({ address }) => address === IS_PLAYING);
      expect(answer).toHaveLength(1);
      expect(answer[0]?.args.slice(0, 2)).toEqual([track, slot]);
      return answer[0]?.args[2];
    },
  };
}

describe('the fake Live track names', () => {
  it("answers every track's name in Live's order, the index every track address takes", async () => {
    const live = await start();
    live.send(getTrackNames());
    const answer = (await live.barrier()).filter(({ address }) => address === TRACK_NAMES);
    expect(answer.map(({ args }) => args)).toEqual([['GUIDE', 'Drums', 'CUES']]);
  });
});

describe('a fired clip slot in the fake Live', () => {
  it('starts on the next bar line while Live plays, not at once', async () => {
    const live = await start();
    live.fake.setPlaying(true);
    await live.play(1);

    live.send(fireClipSlot(2, 3));
    await live.barrier();
    expect(live.fake.fired).toEqual([{ track: 2, slot: 3 }]);
    expect(await live.isPlaying(2, 3)).toBe(false);

    // Beat 3.9, still before the bar line at 4.
    await live.play(2.9);
    expect(await live.isPlaying(2, 3)).toBe(false);
    // Beat 4.1, past it.
    await live.play(0.2);
    expect(await live.isPlaying(2, 3)).toBe(true);
    expect(await live.isPlaying(2, 4)).toBe(false);
  });

  it('starts on the bar line even when a jump lands on that bar line too', async () => {
    const live = await start();
    live.fake.setPlaying(true);
    await live.play(21);

    live.send(fireClipSlot(2, 0));
    live.send({ address: '/live/song/cue_point/jump', args: [{ int: CUE.chorus }] });
    await live.barrier();
    await live.play(3.5);
    expect(await live.isPlaying(2, 0)).toBe(true);
  });

  it('starts the newer of two fires on one track before the bar line, and not the older', async () => {
    const live = await start();
    live.fake.setPlaying(true);
    await live.play(1);

    live.send(fireClipSlot(2, 1));
    live.send(fireClipSlot(2, 5));
    await live.play(3.5);
    expect(await live.isPlaying(2, 1)).toBe(false);
    expect(await live.isPlaying(2, 5)).toBe(true);
  });

  it('stops when the transport stops, and drops a fire still waiting for its bar line', async () => {
    const live = await start();
    live.fake.setPlaying(true);
    await live.play(1);
    live.send(fireClipSlot(2, 0));
    await live.play(3.5);
    expect(await live.isPlaying(2, 0)).toBe(true);

    live.fake.setPlaying(false);
    expect(await live.isPlaying(2, 0)).toBe(false);

    live.fake.setPlaying(true);
    await live.play(1);
    live.send(fireClipSlot(2, 1));
    await live.barrier();
    live.fake.setPlaying(false);
    live.fake.setPlaying(true);
    await live.play(4);
    expect(await live.isPlaying(2, 1)).toBe(false);
  });

  it('answers is_playing for no slot of a track the set does not have', async () => {
    const live = await start();
    live.send({ address: IS_PLAYING, args: [{ int: 7 }, { int: 0 }] });
    expect((await live.barrier()).filter(({ address }) => address === IS_PLAYING)).toEqual([]);
  });
});
