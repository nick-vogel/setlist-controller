import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint, Track } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, startRig, type Client, type Rig } from './harness.ts';

// A planned loop is a section whose Sunday locator carries a flag: `+LOOP:n` plays it n times in all, `+LOOP` holds
// it until the leader releases it. The controller braces it in Live when the playhead reaches it, the same brace the
// leader's Loop press sets, and a release or a jump leaves it as a manual loop is left.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// Two songs in 4/4 at 120 BPM, in time order, so a cue's index is its place in the list. Song 1's Chorus plays three
// times in all, and its two-bar Bridge loops until released.
const SET: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - Chorus +LOOP:3', time: 16 },
  { name: '1 - Verse', time: 32 },
  { name: '1 - Bridge +LOOP', time: 48 },
  { name: '1 - Outro', time: 56 },
  { name: '1 - End', time: 64 },
  { name: '2 - Intro', time: 72 },
  { name: '2 - End', time: 88 },
];
// Sections of song 1, by index into its sections.
const INTRO = 0;
const CHORUS = 1;
const VERSE = 2;
const BRIDGE = 3;
const OUTRO = 4;
// Cue point indexes, as a jump names them.
const INTRO_CUE = 0;

// The slots the shared rule gives song 1's names: Intro 0, Chorus 1, Verse 2, Bridge 3, Outro 4. Written out here,
// so the test never agrees with the controller by calling the same rule.
const CHORUS_SLOT = 1;
// The CUES track is the second in Live's list.
const CUES = 1;
const TRACKS: Track[] = [
  { name: 'GUIDE', grouped: false, volume: 1 },
  { name: 'CUES', grouped: false, volume: 1 },
];

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;

const LOOP_START = '/live/song/set/loop_start';
const LOOP_LENGTH = '/live/song/set/loop_length';
const LOOP = '/live/song/set/loop';
const JUMP = '/live/song/cue_point/jump';
const FIRE = '/live/clip_slot/fire';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;

const loopMessages = () => (rig?.live.received ?? []).filter((message) => message.address.startsWith('/live/song/set/loop'));
const loopSwitches = () => (rig?.received(LOOP) ?? []).map(({ args }) => args[0]);
const fires = () => (rig?.received(FIRE) ?? []).map(({ args }) => args);

const braceOn = (start: number, length: number) => [
  { address: LOOP_START, args: [start], types: 'f' },
  { address: LOOP_LENGTH, args: [length], types: 'f' },
  { address: LOOP, args: [1], types: 'i' },
];

// Resolves with the first snapshot the client receives from now on that matches. A snapshot it received before never
// counts.
function next(client: Client, matches: (snapshot: Snapshot) => boolean) {
  const start = client.received.length;
  return client.snapshot((snapshot) => client.received.indexOf(snapshot) >= start && matches(snapshot));
}

// A rig with the set playing from `position` and a viewer and a leader connected.
async function playingFrom(position: number, tracks: Track[] = []) {
  rig = await startRig(SET, { playing: true, position, tracks });
  const viewer = await rig.connectViewer();
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && (tracks.length === 0 || snapshot.cuesTrack === 'found'));
  await viewer.snapshot(at(position));
  return { viewer, leader };
}

// Advances the fake Live by `beats` and waits until the client sees the playhead at `to` on a snapshot still to come.
function advance(client: Client, beats: number, to: number): Promise<Snapshot> {
  const seen = next(client, at(to));
  rig?.live.advance(beats * BEAT_MS);
  return seen;
}

describe('a counted planned loop', () => {
  it('braces its section in Live when playback reaches it, and shows the passes still to come', async () => {
    const { viewer } = await playingFrom(14);
    expect(loopMessages()).toEqual([]);

    await advance(viewer, 4, 18);

    await vi.waitFor(() => expect(loopMessages()).toEqual(braceOn(16, 16)));
    const shown = await viewer.snapshot((snapshot) => snapshot.loop?.section?.section === CHORUS);
    expect(shown.loop).toEqual({ start: 16, length: 16, section: { song: 1, section: CHORUS }, left: 2 });
    expect(shown.now?.section).toBe(CHORUS);
  });

  it('wraps one time fewer than its passes, turns the loop off on the wrap into the last pass, and plays on', async () => {
    const { viewer } = await playingFrom(14);
    await advance(viewer, 4, 18);
    await viewer.snapshot((snapshot) => snapshot.loop?.left === 2);

    // Pass 2: up to 30, then across the brace end at 32 by two beats, back to 18.
    await advance(viewer, 12, 30);
    const second = await advance(viewer, 4, 18);
    expect(second.loop?.left).toBe(1);
    expect(loopSwitches()).toEqual([1]);

    // Pass 3, the last: the loop goes off as it starts, so Live plays it out.
    await advance(viewer, 12, 30);
    const off = next(viewer, (snapshot) => snapshot.loop === null);
    await advance(viewer, 4, 18);
    await vi.waitFor(() => expect(loopSwitches()).toEqual([1, 0]));
    expect((await off).position).toBe(18);

    const verse = await advance(viewer, 16, 34);
    expect(verse.now?.section).toBe(VERSE);
    expect(loopSwitches()).toEqual([1, 0]);
    // The passes counted down on every page, and never showed past the last pass.
    const lefts = viewer.received.flatMap((snapshot) => (snapshot.loop?.left === undefined ? [] : [snapshot.loop.left]));
    expect([...new Set(lefts)]).toEqual([2, 1]);
  });

  it('braces again with a fresh count when the playhead leaves and comes back', async () => {
    const { viewer, leader } = await playingFrom(14);
    await advance(viewer, 4, 18);
    await advance(viewer, 12, 30);
    await advance(viewer, 4, 18);
    await viewer.snapshot((snapshot) => snapshot.loop?.left === 1);

    // To the Intro, on the bar line at 20, then back to the Chorus on the bar line at 4.
    const left = next(viewer, (snapshot) => snapshot.loop === null);
    leader.send({ kind: 'jump', song: 1, section: INTRO });
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(1));
    await left;
    await advance(viewer, 3, 1);
    leader.send({ kind: 'jump', song: 1, section: CHORUS });
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(2));
    await advance(viewer, 4, 17);

    const again = await viewer.snapshot((snapshot) => at(17)(snapshot) && snapshot.loop?.left === 2);
    expect(again.loop?.section).toEqual({ song: 1, section: CHORUS });
    expect(loopSwitches()).toEqual([1, 0, 1]);
  });

  it('counts no pass for a tap back into its section while Live is stopped', async () => {
    const { viewer, leader } = await playingFrom(14);
    await advance(viewer, 4, 18);
    await viewer.snapshot((snapshot) => snapshot.loop?.left === 2);
    await advance(viewer, 2, 20);

    const stopped = next(viewer, (snapshot) => !snapshot.playing);
    rig?.live.setPlaying(false);
    await stopped;
    // Stopped, Live jumps at once, back to the Chorus's start: a move back inside the section that replays nothing.
    const restarted = next(viewer, at(16));
    leader.send({ kind: 'jump', song: 1, section: CHORUS });
    expect((await restarted).loop?.left).toBe(2);

    const started = next(viewer, (snapshot) => snapshot.playing);
    rig?.live.setPlaying(true);
    await started;
    // Pass 2 starts on the first wrap after the restart, with one pass still to come and the brace still on.
    await advance(viewer, 14, 30);
    const second = await advance(viewer, 4, 18);
    expect(second.loop?.left).toBe(1);
    expect(loopSwitches()).toEqual([1]);
  });

  it('plays the spoken cue once a pass that wraps, and none on the last pass', async () => {
    const { viewer } = await playingFrom(14, TRACKS);
    await advance(viewer, 4, 18);
    await viewer.snapshot((snapshot) => snapshot.loop?.left === 2);

    // Each pass reports in the bar before the Chorus's last, from 24, where its call fires, then wraps.
    await advance(viewer, 7, 25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(viewer, 9, 18);
    await advance(viewer, 7, 25);
    await vi.waitFor(() => expect(fires()).toHaveLength(2));
    const off = next(viewer, (snapshot) => snapshot.loop === null);
    await advance(viewer, 9, 18);
    await off;
    await advance(viewer, 7, 25);
    await advance(viewer, 9, 34);

    expect(fires()).toEqual([
      [CUES, CHORUS_SLOT],
      [CUES, CHORUS_SLOT],
    ]);
  });
});

describe('an open planned loop', () => {
  it('holds with no count until a Loop press releases it, and the pass plays out with no new brace', async () => {
    const { viewer, leader } = await playingFrom(46);
    await advance(viewer, 4, 50);
    await vi.waitFor(() => expect(loopMessages()).toEqual(braceOn(48, 8)));
    const braced = await viewer.snapshot((snapshot) => snapshot.loop?.section?.section === BRIDGE);
    expect(braced.loop).toEqual({ start: 48, length: 8, section: { song: 1, section: BRIDGE } });

    // Round the brace and on, three times.
    for (let pass = 0; pass < 3; pass++) {
      await advance(viewer, 4, 54);
      const wrapped = await advance(viewer, 4, 50);
      expect(wrapped.loop?.section?.section).toBe(BRIDGE);
    }

    const released = next(viewer, (snapshot) => snapshot.loop === null);
    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(loopSwitches()).toEqual([1, 0]));
    await released;
    await advance(viewer, 4, 54);
    const outro = await advance(viewer, 4, 58);

    expect(outro.now?.section).toBe(OUTRO);
    expect(loopSwitches()).toEqual([1, 0]);
  });

  it('is released by a jump elsewhere, the loop off going with the jump', async () => {
    const { viewer, leader } = await playingFrom(46);
    await advance(viewer, 4, 50);
    await viewer.snapshot((snapshot) => snapshot.loop?.section?.section === BRIDGE);

    const released = next(viewer, (snapshot) => snapshot.loop === null);
    leader.send({ kind: 'jump', song: 1, section: INTRO });

    await vi.waitFor(() => expect(rig?.received(JUMP).map(({ args }) => args[0])).toEqual([INTRO_CUE]));
    expect(loopSwitches()).toEqual([1, 0]);
    await released;
    // On the bar line at 52, into the Intro, which carries no flag.
    const intro = await advance(viewer, 3, 1);
    expect(intro.now?.section).toBe(INTRO);
    expect(intro.loop).toBeNull();
    expect(loopSwitches()).toEqual([1, 0]);
  });
});

describe('a planned loop whose brace was lost on its way to Live', () => {
  // The controller waits 1 s for Live to report the loop.
  const REPORT_MS = 1000;

  async function lostBrace(address: string): Promise<{ viewer: Client; leader: Client }> {
    const clients = await playingFrom(14);
    // Live's brace sits elsewhere before, so a lost start or length leaves it off the section.
    rig?.live.setLoop({ start: 48, length: 8 });
    rig?.live.loseNext(address);
    await advance(clients.viewer, 4, 18);
    await vi.waitFor(() => expect(rig?.live.lost.map((message) => message.address)).toEqual([address]));
    return clients;
  }

  it.each([
    ['switch', LOOP],
    ['start', LOOP_START],
    ['length', LOOP_LENGTH],
  ])('braces its section again after a lost loop %s, and counts its passes on', async (_name, address) => {
    const { viewer } = await lostBrace(address);
    await rig?.advanceConnected(REPORT_MS);
    const braced = await viewer.snapshot((snapshot) => snapshot.loop?.section?.section === CHORUS);
    expect(braced.loop).toEqual({ start: 16, length: 16, section: { song: 1, section: CHORUS }, left: 2 });

    await advance(viewer, 12, 30);
    expect((await advance(viewer, 4, 18)).loop?.left).toBe(1);
    await advance(viewer, 12, 30);
    const off = next(viewer, (snapshot) => snapshot.loop === null);
    await advance(viewer, 4, 18);
    await off;
    expect((await advance(viewer, 16, 34)).now?.section).toBe(VERSE);
  });

  it('stays released when the leader releases it before it is braced again', async () => {
    const { viewer, leader } = await lostBrace(LOOP);
    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(loopSwitches()).toEqual([0]));
    await rig?.advanceConnected(REPORT_MS);
    await rig?.advanceConnected(REPORT_MS);
    expect(loopSwitches()).toEqual([0]);
    expect((await advance(viewer, 16, 34)).now?.section).toBe(VERSE);
  });

  it('is not braced again once a jump out of it waits', async () => {
    const { viewer, leader } = await lostBrace(LOOP);
    leader.send({ kind: 'jump', song: 1, section: INTRO });
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(1));
    await rig?.advanceConnected(REPORT_MS);
    expect(loopSwitches()).toEqual([0]);
    expect((await advance(viewer, 3, 1)).now?.section).toBe(INTRO);
  });

  it('is not braced again in the last moment before its end, which a late brace would miss', async () => {
    const { viewer } = await lostBrace(LOOP);
    await advance(viewer, 13.75, 31.75);
    await rig?.advanceConnected(REPORT_MS);
    expect(loopSwitches()).toEqual([]);
    expect((await advance(viewer, 2.25, 34)).now?.section).toBe(VERSE);
  });
});

describe('a jump onto a planned loop', () => {
  it('braces the section once the jump lands', async () => {
    const { viewer, leader } = await playingFrom(2);

    leader.send({ kind: 'jump', song: 1, section: CHORUS });
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(1));
    expect(loopMessages()).toEqual([]);
    // On the bar line at 4, to the Chorus, two beats on.
    await advance(viewer, 4, 18);

    await vi.waitFor(() => expect(loopMessages()).toEqual(braceOn(16, 16)));
    const shown = await viewer.snapshot((snapshot) => snapshot.loop?.section?.section === CHORUS);
    expect(shown.loop?.left).toBe(2);
  });
});

describe('a section with no flag', () => {
  it('never braces on its own', async () => {
    const { viewer } = await playingFrom(1);

    await advance(viewer, 8, 9);
    await advance(viewer, 0.5, 9.5);

    expect(loopMessages()).toEqual([]);
  });
});

describe('a new set from Live', () => {
  it('ends the visit, so a section released before braces again once Live plays in it', async () => {
    const { viewer, leader } = await playingFrom(14);
    await advance(viewer, 4, 18);
    await viewer.snapshot((snapshot) => snapshot.loop?.left === 2);
    const released = next(viewer, (snapshot) => snapshot.loop === null);
    leader.send({ kind: 'loop' });
    await released;

    const stopped = next(viewer, (snapshot) => !snapshot.playing);
    rig?.live.setPlaying(false);
    await stopped;
    rig?.live.setCuePoints(SET.map((cue) => (cue.name === '1 - Chorus +LOOP:3' ? { ...cue, name: '1 - Chorus +LOOP:2' } : cue)));
    leader.send({ kind: 'refresh' });
    await viewer.snapshot((snapshot) => snapshot.set?.songs[0]?.sections[CHORUS]?.plannedLoop?.passes === 2);

    const started = next(viewer, (snapshot) => snapshot.playing);
    rig?.live.setPlaying(true);
    await started;
    await advance(viewer, 1, 19);

    await vi.waitFor(() => expect(loopSwitches()).toEqual([1, 0, 1]));
    expect((await viewer.snapshot((snapshot) => snapshot.loop?.left === 1)).loop?.section?.section).toBe(CHORUS);
  });
});
