import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { heardCountIn, loaded, startRig, type Client, type Rig } from './harness.ts';

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// Song 1 in 4/4 opens on a Count Off of 2 bars, and ends on a Pad before its End. Song 2 has no Count
// Off. Listed in time order, so a cue's index is its place in the list.
const SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Bridge', time: 40 },
  { name: '1 - Pad', time: 48 },
  { name: '1 - End', time: 56 },
  { name: '2 - Intro', time: 64 },
  { name: '2 - Verse', time: 72 },
  { name: '2 - End', time: 80 },
];
const BRIDGE = 3;
const PAD = 4;

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;

const JUMP = '/live/song/cue_point/jump';
const START = '/live/song/start_playing';
const SET_TIME = '/live/song/set/current_song_time';
const LOOP_START = '/live/song/set/loop_start';
const LOOP_LENGTH = '/live/song/set/loop_length';
const LOOP = '/live/song/set/loop';

const VERSE_CUE = 2;
// The count-in's sends for a 1-bar count to the Bridge: the jump to the Verse, which holds the count's
// start, then the start and the set to beat 36 together.
const COUNT_IN_FROM_36 = [
  { address: JUMP, args: [VERSE_CUE] },
  { address: START, args: [] },
  { address: SET_TIME, args: [36] },
];

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const countIn = (section: number) => ({ kind: 'count-in', song: 1, section });
const bracedOnBridge = (snapshot: Snapshot) => snapshot.loop?.section?.song === 1 && snapshot.loop.section.section === BRIDGE;
const BRIDGE_LOOP = { start: 40, length: 8, section: { song: 1, section: BRIDGE } };
const LOOP_ON_BRIDGE = [
  { address: LOOP_START, args: [40] },
  { address: LOOP_LENGTH, args: [8] },
  { address: LOOP, args: [1] },
];

// The loop messages the fake Live has received, in order.
function loopMessages() {
  return (rig?.live.received ?? []).filter((message) => message.address.startsWith('/live/song/set/loop')).map(({ address, args }) => ({ address, args }));
}

// The jumps, the moves of the playhead, the starts and the loop messages the fake Live has received,
// in order.
function loopAndTransport() {
  return (rig?.live.received ?? [])
    .filter(
      (message) => message.address === JUMP || message.address === SET_TIME || message.address === START || message.address.startsWith('/live/song/set/loop'),
    )
    .map(({ address, args }) => ({ address, args }));
}

// Moves Live on by that many beats, and waits for every client to see the playhead there. Returns
// the viewer's snapshot of it.
async function play(beats: number, to: number, viewer: Client, ...clients: Client[]) {
  rig?.live.advance(beats * BEAT_MS);
  for (const client of clients) await client.snapshot(at(to));
  return viewer.snapshot(at(to));
}

describe('a brace on the target', () => {
  it.each([
    { what: 'set in Live before the press', braced: true, sent: [] },
    { what: 'asked for by a Loop press just before Count in, before Live reports it', braced: false, sent: LOOP_ON_BRIDGE },
  ])('survives the count, and Live loops the section after the landing, $what', async ({ braced, sent }) => {
    rig = await startRig(SET, { playing: false, position: 40, ...(braced ? { loop: { on: true, start: 40, length: 8 } } : {}) });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    if (braced) await leader.snapshot((snapshot) => at(40)(snapshot) && bracedOnBridge(snapshot));
    else await leader.snapshot(at(40));

    if (!braced) {
      // Live acts on both presses, but reports neither until both are in.
      rig.live.holdReplies();
      leader.send({ kind: 'loop' });
    }
    leader.send(countIn(BRIDGE));
    if (!braced) {
      await leader.flush();
      rig.live.releaseReplies();
    }

    // Live's count-in setting is None, so the count is the bar before the Bridge, from beat 36.
    const counting = await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && bracedOnBridge(snapshot));
    expect(counting).toMatchObject({ loop: BRIDGE_LOOP, jump: { song: 1, section: BRIDGE }, countIn: true });
    await leader.snapshot((snapshot) => at(36)(snapshot) && bracedOnBridge(snapshot));
    const fromViewer = viewer.received.indexOf(counting);
    const fromLeader = leader.received.length - 1;

    // Through the count, then across the Bridge's downbeat by two beats, by playback.
    await play(2, 38, viewer, leader);
    const landed = await play(4, 42, viewer, leader);
    expect(landed).toMatchObject({ jump: null, countIn: false, loop: BRIDGE_LOOP });
    expect(landed.now?.section).toBe(BRIDGE);

    // Three beats at a time past the Bridge's end at 48, twice: back to 40, then to 41.
    for (const to of [45, 40, 43, 46, 41]) {
      const shown = await play(3, to, viewer, leader);
      expect(shown.now?.section).toBe(BRIDGE);
    }

    expect(loopAndTransport()).toEqual([...sent, ...COUNT_IN_FROM_36]);
    for (const shown of [...viewer.received.slice(fromViewer), ...leader.received.slice(fromLeader)]) {
      expect(shown.loop).toEqual(BRIDGE_LOOP);
      expect(shown.now?.section === PAD).toBe(false);
    }
  });
});

describe('Loop during the count', () => {
  // Counting in to the Bridge from stopped on it, with no brace, a count of 2 bars from beat 32, in
  // the Verse, and the playhead at that beat of it: 34 is in its first bar, and 38 in its last.
  async function countingTo(beat: number) {
    rig = await startRig(SET, { playing: false, position: 40, countInDuration: 2 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    await heardCountIn(rig, leader, 41);
    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => at(32)(snapshot) && snapshot.playing);
    await play(beat - 32, beat, viewer, leader);
    return { viewer, leader };
  }

  // On from the press at that beat to the landing on the Bridge at 42, two beats past its downbeat.
  async function land(beat: number, viewer: Client, leader: Client) {
    if (beat < 38) await play(38 - beat, 38, viewer, leader);
    return play(4, 42, viewer, leader);
  }

  it.each([
    { what: "in the count's first bar", beat: 34 },
    { what: "in the count's last bar", beat: 38 },
  ])('braces the target, not the section the count plays in, and Live loops the section after the landing, $what', async ({ beat }) => {
    const { viewer, leader } = await countingTo(beat);

    leader.send({ kind: 'loop' });

    await vi.waitFor(() => expect(loopMessages()).toEqual(LOOP_ON_BRIDGE));
    for (const client of [leader, viewer]) {
      expect(await client.snapshot(bracedOnBridge)).toMatchObject({ loop: BRIDGE_LOOP, jump: { song: 1, section: BRIDGE }, countIn: true });
    }

    const landed = await land(beat, viewer, leader);
    expect(landed).toMatchObject({ jump: null, countIn: false, loop: BRIDGE_LOOP });
    expect(landed.now?.section).toBe(BRIDGE);
    // Three beats at a time past the Bridge's end at 48: back to 40.
    for (const to of [45, 40]) expect((await play(3, to, viewer, leader)).now?.section).toBe(BRIDGE);
    expect(loopMessages()).toEqual(LOOP_ON_BRIDGE);
  });

  it('is released by a second press, the count still holds, and the playhead plays on past the Bridge', async () => {
    const { viewer, leader } = await countingTo(34);
    leader.send({ kind: 'loop' });
    await viewer.snapshot(bracedOnBridge);
    await leader.snapshot(bracedOnBridge);

    leader.send({ kind: 'loop' });

    await vi.waitFor(() => expect(loopMessages()).toEqual([...LOOP_ON_BRIDGE, { address: LOOP, args: [0] }]));
    for (const client of [leader, viewer]) {
      await vi.waitFor(() => expect(client.received.at(-1)?.loop).toBeNull());
      expect(client.received.at(-1)).toMatchObject({ jump: { song: 1, section: BRIDGE }, countIn: true });
    }

    const landed = await land(34, viewer, leader);
    expect(landed).toMatchObject({ jump: null, countIn: false, loop: null });
    expect(landed.now?.section).toBe(BRIDGE);
    // Four beats at a time across the Bridge's end at 48, into the Pad.
    await play(4, 46, viewer, leader);
    const after = await play(4, 50, viewer, leader);
    expect(after.now?.section).toBe(PAD);
    expect(after.loop).toBeNull();
  });
});

describe('a brace on another section', () => {
  // The Verse's brace, around the count, is the one a controller that kept every brace would leave
  // on, and Live would wrap back to the Verse's start where the count should land. The Count Off's is
  // the song's own count, and song 2's Verse is in another song.
  it.each([
    { what: 'the Verse, which the count plays in', loop: { start: 24, length: 16 }, section: { song: 1, section: 2 } },
    { what: 'the Count Off', loop: { start: 0, length: 8 }, section: { song: 1, section: 0 } },
    { what: "song 2's Verse", loop: { start: 72, length: 8 }, section: { song: 2, section: 1 } },
  ])("is turned off at the press, before the move to the count's start, on $what", async ({ loop, section }) => {
    rig = await startRig(SET, { playing: false, position: 40, loop: { on: true, ...loop } });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(40)(snapshot) && snapshot.loop?.section?.song === section.song && snapshot.loop.section.section === section.section);

    leader.send(countIn(BRIDGE));

    await vi.waitFor(() =>
      expect(loopAndTransport()).toEqual([{ address: LOOP, args: [0] }, ...COUNT_IN_FROM_36]),
    );
    for (const client of [leader, viewer]) {
      const counting = await client.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && snapshot.loop === null);
      expect(counting).toMatchObject({ jump: { song: 1, section: BRIDGE }, countIn: true });
    }

    await play(2, 38, viewer, leader);
    const landed = await play(4, 42, viewer, leader);
    expect(landed).toMatchObject({ jump: null, countIn: false, loop: null });
    expect(landed.now?.section).toBe(BRIDGE);
    // Four beats at a time across the Bridge's end at 48, into the Pad.
    await play(4, 46, viewer, leader);
    const after = await play(4, 50, viewer, leader);
    expect(after.now?.section).toBe(PAD);
    expect(after.loop).toBeNull();
    expect(loopMessages()).toEqual([{ address: LOOP, args: [0] }]);
  });
});
