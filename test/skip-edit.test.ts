import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { PROBE_INTERVAL_MS, SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
import { LOOP_REPORT_MS } from '../src/server/playback-controller.ts';
import { PROBE } from '../src/shared/abletonosc.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, removeManifestFiles, startRig, writeManifestFile, type Rig } from './harness.ts';

// Edit mode's skip and restore (setlist-controller#61): the leader's set-skip renames the section's locator in Live
// with `+SKIP` added or stripped, every other part of its name kept, then reads the cue points again, and the read
// marks the section on every page. Only while Live is connected and stopped, from a control connection, and never on
// a protected section.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await removeManifestFiles();
});

// Alpha has a Count Off with the title, a counted loop, a section Planning Center skipped, a planned jump, a Pad and a
// Pad Out. Beta has two musical sections. Gamma has no Count Off, so its title sits on its Intro.
const SET: CuePoint[] = [
  { name: '1 - Count Off (Alpha)', time: 0 },
  { name: '1 - Verse', time: 4 },
  { name: '1 - Chorus +LOOP:2', time: 20 },
  { name: '1 - Tag +SKIP', time: 36 },
  { name: '1 - Bridge >>> Chorus@1', time: 44 },
  { name: '1 - Pad', time: 60 },
  { name: '1 - Pad Out', time: 64 },
  { name: '1 - End', time: 68 },
  { name: '2 - Count Off (Beta)', time: 80 },
  { name: '2 - Verse', time: 84 },
  { name: '2 - Chorus', time: 100 },
  { name: '2 - End', time: 116 },
  { name: '3 - Intro (Gamma)', time: 128 },
  { name: '3 - Verse', time: 144 },
  { name: '3 - End', time: 160 },
];
// Cue indexes in SET, as set/name takes them.
const CUE = { alphaVerse: 1, alphaChorus: 2, alphaTag: 3, alphaBridge: 4, betaVerse: 9, betaChorus: 10, gammaIntro: 12 } as const;

const SET_NAME = '/live/song/cue_point/set/name';
const CUE_POINTS = '/live/song/get/cue_points';
const JUMP = '/live/song/cue_point/jump';
const START = '/live/song/start_playing';
const CONTINUE = '/live/song/continue_playing';
const SET_SONG_TIME = '/live/song/set/current_song_time';
const SET_METRONOME = '/live/song/set/metronome';
const LOOP_START = '/live/song/set/loop_start';
const LOOP_LENGTH = '/live/song/set/loop_length';
const SET_LOOP = '/live/song/set/loop';

const section = (snapshot: Snapshot, song: number, index: number) => snapshot.set?.songs.find((candidate) => candidate.number === song)?.sections[index];
const skipped = (song: number, index: number) => (snapshot: Snapshot) => section(snapshot, song, index)?.skip === true;
const active = (song: number, index: number) => (snapshot: Snapshot) => loaded(snapshot) && section(snapshot, song, index) !== undefined && section(snapshot, song, index)?.skip === undefined;

async function startSkipRig(setup: Parameters<typeof startRig>[1] = {}) {
  const setManifest = await writeManifestFile([
    { title: 'Alpha', stemsKey: null, meter: '4/4' },
    { title: 'Beta', stemsKey: null, meter: '4/4' },
    { title: 'Gamma', stemsKey: null, meter: '4/4' },
  ]);
  rig = await startRig(SET, { playing: false, position: 4, ...setup }, { setManifest });
  const viewer = await rig.connectViewer();
  const leader = await rig.connectLeader();
  await viewer.snapshot((snapshot) => loaded(snapshot) && snapshot.position !== null);
  return { rig, viewer, leader };
}

// Each rename the fake Live has received, as its cue index and name.
const renames = () => (rig?.received(SET_NAME) ?? []).map(({ args }) => args);

// Sends a command the server takes at once and Live hears, and waits until Live has heard it, so any rename the
// commands before it sent has reached Live by then.
async function settle(leader: { send(command: unknown): void }, on = true) {
  const before = rig?.received(SET_METRONOME).length ?? 0;
  leader.send({ kind: 'set-metronome', on });
  await vi.waitFor(() => expect(rig?.received(SET_METRONOME).length).toBeGreaterThan(before));
}

describe('a skip from Edit mode', () => {
  it('renames the locator with +SKIP, reads the cue points at once, and every page marks the section skipped', async () => {
    const { rig, viewer, leader } = await startSkipRig();

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });

    await vi.waitFor(() => expect(renames()).toEqual([[CUE.alphaVerse, '1 - Verse +SKIP']]));
    const received = rig.live.received;
    const renamed = received.findIndex((message) => message.address === SET_NAME);
    expect(received[renamed + 1]?.address).toBe(CUE_POINTS);
    expect(rig.live.cuePoints()[CUE.alphaVerse]).toEqual({ name: '1 - Verse +SKIP', time: 4 });
    for (const client of [viewer, leader]) {
      const marked = await client.snapshot(skipped(1, 1));
      expect(section(marked, 1, 1)?.name).toBe('Verse');
    }
  });

  it('keeps the title, a counted loop and a planned jump through a skip and a restore', async () => {
    const { rig, viewer, leader } = await startSkipRig();

    leader.send({ kind: 'set-skip', song: 1, section: 2, skip: true });
    await viewer.snapshot(skipped(1, 2));
    leader.send({ kind: 'set-skip', song: 1, section: 4, skip: true });
    await viewer.snapshot(skipped(1, 4));
    leader.send({ kind: 'set-skip', song: 3, section: 0, skip: true });
    const all = await viewer.snapshot(skipped(3, 0));

    expect(renames()).toEqual([
      [CUE.alphaChorus, '1 - Chorus +LOOP:2 +SKIP'],
      [CUE.alphaBridge, '1 - Bridge +SKIP >>> Chorus@1'],
      [CUE.gammaIntro, '3 - Intro (Gamma) +SKIP'],
    ]);
    expect(section(all, 1, 2)).toMatchObject({ name: 'Chorus', plannedLoop: { passes: 2 } });
    expect(section(all, 1, 4)).toMatchObject({ name: 'Bridge', jump: 2 });
    expect(all.set?.songs[2]).toMatchObject({ title: 'Gamma', sections: [{ name: 'Intro', skip: true }, { name: 'Verse' }] });

    for (const [song, index] of [
      [1, 2],
      [1, 4],
      [3, 0],
    ] as const) {
      const from = viewer.received.length;
      leader.send({ kind: 'set-skip', song, section: index, skip: false });
      await viewer.snapshot((snapshot) => viewer.received.indexOf(snapshot) >= from && active(song, index)(snapshot));
    }

    expect(rig.live.cuePoints()).toEqual(SET);
  });

  it('keeps the end toggles and the parked bar, and Play then starts from the parked bar', async () => {
    const { rig, viewer, leader } = await startSkipRig();
    leader.send({ kind: 'seek', beat: 24 });
    await viewer.snapshot((snapshot) => snapshot.position === 24);
    leader.send({ kind: 'set-end-toggle', song: 1, toggle: 'continue' });
    await viewer.snapshot((snapshot) => snapshot.endToggles[1] === 'continue');

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    const marked = await viewer.snapshot(skipped(1, 1));

    expect(marked.endToggles[1]).toBe('continue');
    expect(marked.position).toBe(24);
    leader.send({ kind: 'play' });
    await viewer.snapshot((snapshot) => snapshot.playing);
    const transport = rig.live.received.filter(({ address }) => [JUMP, START, CONTINUE, SET_SONG_TIME].includes(address)).map(({ address, args }) => [address, ...args]);
    expect(transport).toEqual([[JUMP, CUE.alphaChorus], [START], [SET_SONG_TIME, 24]]);
  });
});

describe('a skip of the section that holds the parked bar', () => {
  // Every jump, start and move of the playhead Live has received, in order.
  const transport = () => (rig?.live.received ?? []).filter(({ address }) => [JUMP, START, CONTINUE, SET_SONG_TIME].includes(address)).map(({ address, args }) => [address, ...args]);

  it('moves the bar to the next section that plays, and Play starts Live there', async () => {
    const { viewer, leader } = await startSkipRig();
    // Bar 3 of Beta's Verse.
    leader.send({ kind: 'seek', beat: 92 });
    await viewer.snapshot((snapshot) => snapshot.position === 92);

    leader.send({ kind: 'set-skip', song: 2, section: 1, skip: true });
    expect(await viewer.snapshot(skipped(2, 1))).toMatchObject({ position: 100, now: { song: 2, section: 2 } });
    leader.send({ kind: 'play' });

    expect(await viewer.snapshot((snapshot) => snapshot.playing)).toMatchObject({ position: 100, now: { song: 2, section: 2 } });
    expect(transport()).toEqual([[JUMP, CUE.betaVerse], [JUMP, CUE.betaChorus], [START]]);
  });

  it("moves the bar back to the song's last section that plays when none comes after it, never onto the Pad", async () => {
    const { viewer, leader } = await startSkipRig();
    leader.send({ kind: 'seek', beat: 48 });
    await viewer.snapshot((snapshot) => snapshot.position === 48);

    leader.send({ kind: 'set-skip', song: 1, section: 4, skip: true });

    // Alpha's Bridge skipped, with the Tag before it skipped already: the Chorus is the last one left.
    expect(await viewer.snapshot(skipped(1, 4))).toMatchObject({ position: 20, now: { song: 1, section: 2 } });
  });

  it('leaves a bar sought in a section already skipped where it is, through a skip of another section', async () => {
    const { viewer, leader } = await startSkipRig();
    // Bar 1 of Alpha's Tag, which Planning Center skipped.
    leader.send({ kind: 'seek', beat: 36 });
    await viewer.snapshot((snapshot) => snapshot.position === 36);

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });

    expect((await viewer.snapshot(skipped(1, 1))).position).toBe(36);
    expect(transport()).toEqual([[JUMP, CUE.alphaTag]]);
  });
});

describe('a set-skip aimed at the locators Live holds now', () => {
  it('renames the section where Live holds it after a locator added at the laptop since the last read', async () => {
    const { rig, viewer, leader } = await startSkipRig();
    const edited = [SET[0]!, { name: '1 - Intro', time: 2 }, ...SET.slice(1)];
    rig.live.setCuePoints(edited);

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });

    await vi.waitFor(() => expect(renames()).toHaveLength(1));
    expect(renames()).toEqual([[CUE.alphaVerse + 1, '1 - Verse +SKIP']]);
    expect(rig.live.cuePoints()).toEqual([SET[0], { name: '1 - Intro', time: 2 }, { name: '1 - Verse +SKIP', time: 4 }, ...SET.slice(2)]);
    const marked = await viewer.snapshot(skipped(1, 2));
    expect(section(marked, 1, 1)).toMatchObject({ name: 'Intro' });
  });

  it("renames nothing when the section's locator was moved or renamed at the laptop since the last read, and takes the next set-skip", async () => {
    const { rig, viewer, leader } = await startSkipRig();
    const moved = SET.map((cuePoint, index) => (index === CUE.alphaVerse ? { name: '1 - Verse', time: 8 } : cuePoint));
    rig.live.setCuePoints(moved);
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await viewer.snapshot((snapshot) => section(snapshot, 1, 1)?.time === 8);

    const renamed = moved.map((cuePoint, index) => (index === CUE.alphaChorus ? { name: '1 - Refrain +LOOP:2', time: 20 } : cuePoint));
    rig.live.setCuePoints(renamed);
    leader.send({ kind: 'set-skip', song: 1, section: 2, skip: true });
    await viewer.snapshot((snapshot) => section(snapshot, 1, 2)?.name === 'Refrain');
    expect(renames()).toEqual([]);

    leader.send({ kind: 'set-skip', song: 1, section: 4, skip: true });
    await viewer.snapshot(skipped(1, 4));
    expect(renames()).toEqual([[CUE.alphaBridge, '1 - Bridge +SKIP >>> Chorus@1']]);
    expect(rig.live.cuePoints()).toEqual(renamed.map((cuePoint, index) => (index === CUE.alphaBridge ? { name: '1 - Bridge +SKIP >>> Chorus@1', time: 44 } : cuePoint)));
  });

  it('renames nothing when Live has started before the read after the tap comes back', async () => {
    const { rig, leader } = await startSkipRig();
    rig.live.holdReplies();
    rig.live.setPlaying(true);
    const reads = rig.received(CUE_POINTS).length;

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await vi.waitFor(() => expect(rig.received(CUE_POINTS).length).toBeGreaterThan(reads));
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => snapshot.playing);
    await settle(leader);

    expect(renames()).toEqual([]);
    expect(rig.live.cuePoints()).toEqual(SET);
  });

  it('shows the wait on the snapshot until the read after the rename, and until a read that finds no locator to rename', async () => {
    const { rig, leader } = await startSkipRig();
    rig.live.holdReplies();
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    expect((await leader.snapshot((snapshot) => snapshot.renaming === true)).set?.songs[0]?.sections[1]?.skip).toBeUndefined();
    rig.live.releaseReplies();
    expect((await leader.snapshot(skipped(1, 1))).renaming).toBeUndefined();

    // The Chorus's locator with a space before its name reads as the same set, but is not the one the tap saw.
    rig.live.holdReplies();
    leader.send({ kind: 'set-skip', song: 1, section: 2, skip: true });
    await leader.snapshot((snapshot) => snapshot.renaming === true);
    rig.live.setCuePoints(rig.live.cuePoints().map((cuePoint, index) => (index === CUE.alphaChorus ? { ...cuePoint, name: ` ${cuePoint.name}` } : cuePoint)));
    const from = leader.received.length;
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= from && snapshot.renaming === undefined);
    expect(renames()).toEqual([[CUE.alphaVerse, '1 - Verse +SKIP']]);
  });

  it('ignores a set-skip after the rename until the read after it comes back', async () => {
    const { rig, viewer, leader } = await startSkipRig();
    rig.live.holdReplies();
    const reads = rig.received(CUE_POINTS).length;
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await vi.waitFor(() => expect(rig.received(CUE_POINTS).length).toBeGreaterThan(reads));
    rig.live.loseNext(CUE_POINTS);
    rig.live.releaseReplies();
    await vi.waitFor(() => expect(renames()).toHaveLength(1));

    leader.send({ kind: 'set-skip', song: 1, section: 2, skip: true });
    await settle(leader);
    expect(renames()).toEqual([[CUE.alphaVerse, '1 - Verse +SKIP']]);

    await rig.advanceConnected(5000);
    await viewer.snapshot(skipped(1, 1));
    leader.send({ kind: 'set-skip', song: 1, section: 2, skip: true });
    await viewer.snapshot(skipped(1, 2));
  });
});

describe('a restore from Edit mode', () => {
  it('strips a +SKIP Planning Center wrote, and the restored section plays in order and loops', async () => {
    const { rig, viewer, leader } = await startSkipRig();
    leader.send({ kind: 'seek', beat: 24 });
    // Parked in the Chorus, the next section passes over the skipped Tag to the Bridge.
    expect((await viewer.snapshot((snapshot) => snapshot.position === 24)).now?.next).toBe(4);

    leader.send({ kind: 'set-skip', song: 1, section: 3, skip: false });

    const restored = await viewer.snapshot(active(1, 3));
    expect(renames()).toEqual([[CUE.alphaTag, '1 - Tag']]);
    expect(rig.live.cuePoints()[CUE.alphaTag]).toEqual({ name: '1 - Tag', time: 36 });
    expect(restored.now?.next).toBe(3);

    leader.send({ kind: 'jump', song: 1, section: 3 });
    await viewer.snapshot((snapshot) => snapshot.position === 36 && snapshot.now?.section === 3);
    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(rig.received(SET_LOOP).at(-1)?.args).toEqual([1]));
    expect(rig.received(LOOP_START).at(-1)?.args).toEqual([36]);
    expect(rig.received(LOOP_LENGTH).at(-1)?.args).toEqual([8]);
  });
});

describe('a set-skip that is refused', () => {
  it('does nothing while Live plays, and renames once Live stops', async () => {
    const { viewer, leader } = await startSkipRig({ playing: true });
    await leader.snapshot((snapshot) => snapshot.playing);

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await settle(leader);
    expect(renames()).toEqual([]);

    leader.send({ kind: 'stop' });
    await leader.snapshot((snapshot) => !snapshot.playing);
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await viewer.snapshot(skipped(1, 1));
  });

  it('does nothing while a start sent from stopped waits for Live to report it, and renames once that start counts as lost', async () => {
    const { rig, viewer, leader } = await startSkipRig();
    rig.live.loseNext(CONTINUE);
    leader.send({ kind: 'play' });
    await leader.snapshot((snapshot) => snapshot.starting);

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await settle(leader, false);
    expect(renames()).toEqual([]);

    await rig.advanceConnected(LOOP_REPORT_MS);
    await leader.snapshot((snapshot) => !snapshot.starting && !snapshot.playing);
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await viewer.snapshot(skipped(1, 1));
  });

  it('does nothing while a count-in is held, and renames once it ends', async () => {
    const { rig, leader } = await startSkipRig();
    rig.live.loseNext(START);
    leader.send({ kind: 'count-in', song: 1, section: 2 });
    await leader.snapshot((snapshot) => snapshot.countIn);
    await rig.advanceConnected(LOOP_REPORT_MS);
    await leader.snapshot((snapshot) => snapshot.countIn && !snapshot.starting && !snapshot.playing);

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await settle(leader, false);
    expect(renames()).toEqual([]);

    // The count of one bar at 120 BPM would have played in 2 seconds, so the count-in Live never started ends.
    await rig.advanceConnected(2000);
    await leader.snapshot((snapshot) => !snapshot.countIn && !snapshot.playing);
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await leader.snapshot(skipped(1, 1));
  });

  it('does nothing while Live is not connected, and renames once it answers again', async () => {
    const { rig, leader } = await startSkipRig();
    rig.live.holdReplies();
    rig.clock.advance(SILENT_BEFORE_LOST_MS);
    await leader.snapshot((snapshot) => snapshot.live === 'not-connected');

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    leader.send({ kind: 'set-safe-mode', enabled: false });
    await leader.snapshot((snapshot) => !snapshot.safeMode);
    const probes = rig.received(PROBE).length;
    rig.clock.advance(PROBE_INTERVAL_MS);
    await vi.waitFor(() => expect(rig.received(PROBE).length).toBeGreaterThan(probes));
    expect(renames()).toEqual([]);

    const lost = leader.received.length;
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= lost && snapshot.live === 'connected' && loaded(snapshot));
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await leader.snapshot(skipped(1, 1));
  });

  it('is rejected from a view-only connection, and taken from the leader', async () => {
    const { viewer, leader } = await startSkipRig();

    viewer.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await viewer.flush();
    await settle(leader);
    expect(renames()).toEqual([]);

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await viewer.snapshot(skipped(1, 1));
  });

  it("refuses the Count Off, the Pad, the Pad Out and a song's last active section", async () => {
    const { viewer, leader } = await startSkipRig();
    leader.send({ kind: 'set-skip', song: 2, section: 1, skip: true });
    await viewer.snapshot(skipped(2, 1));

    for (const [song, index] of [
      [1, 0],
      [1, 5],
      [1, 6],
      [2, 0],
      [2, 2],
    ]) {
      leader.send({ kind: 'set-skip', song, section: index, skip: true });
    }
    // A section the song does not have, and a skip or restore asked of a section already that way.
    leader.send({ kind: 'set-skip', song: 1, section: 9, skip: true });
    leader.send({ kind: 'set-skip', song: 4, section: 0, skip: true });
    leader.send({ kind: 'set-skip', song: 1, section: 3, skip: true });
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: false });
    await settle(leader);

    expect(renames()).toEqual([[CUE.betaVerse, '2 - Verse +SKIP']]);
  });

  it("ignores a second set-skip before the first one's read comes back", async () => {
    const { rig, viewer, leader } = await startSkipRig();
    rig.live.holdReplies();
    const reads = rig.received(CUE_POINTS).length;

    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await vi.waitFor(() => expect(rig.received(CUE_POINTS).length).toBeGreaterThan(reads));
    leader.send({ kind: 'set-skip', song: 1, section: 2, skip: true });
    await settle(leader);
    rig.live.releaseReplies();
    const marked = await viewer.snapshot(skipped(1, 1));

    expect(section(marked, 1, 2)?.skip).toBeUndefined();
    expect(renames()).toEqual([[CUE.alphaVerse, '1 - Verse +SKIP']]);
    leader.send({ kind: 'set-skip', song: 1, section: 2, skip: true });
    await viewer.snapshot(skipped(1, 2));
  });
});
