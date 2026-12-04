import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, removeManifestFiles, startRig, writeManifestFile, type Rig } from './harness.ts';

// pre-PR review 8 finding 3: two rules of the held set-skip (setlist-controller#59 pre-PR review 7 finding 1) that no
// test pins. A lost Live forgets the asked skip (probe A), and the read that aims it, or drops it, clears it (probes B
// and C). Green at HEAD; red under repro/review-8-mutation-lost-keeps-asked.diff and
// repro/review-8-mutation-asked-not-cleared.diff.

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
const CUE = { alphaVerse: 1, alphaChorus: 2, alphaTag: 3, alphaBridge: 4, betaVerse: 9, gammaIntro: 12 } as const;

const SET_NAME = '/live/song/cue_point/set/name';
const CUE_POINTS = '/live/song/get/cue_points';
const SET_METRONOME = '/live/song/set/metronome';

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

describe('the held set-skip', () => {
  it('probe A: a lost Live forgets the asked skip', async () => {
    const { rig, leader } = await startSkipRig();
    rig.live.holdReplies();
    const reads = rig.received(CUE_POINTS).length;
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await vi.waitFor(() => expect(rig.received(CUE_POINTS).length).toBeGreaterThan(reads));
    rig.clock.advance(SILENT_BEFORE_LOST_MS);
    await leader.snapshot((snapshot) => snapshot.live === 'not-connected');
    const lost = leader.received.length;
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= lost && snapshot.live === 'connected' && loaded(snapshot));
    await settle(leader);
    expect(renames()).toEqual([]);
    expect(rig.live.cuePoints()).toEqual(SET);
  });

  it('probe B: a locator restored at the laptop after a skip stays restored', async () => {
    const { rig, viewer, leader } = await startSkipRig();
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await viewer.snapshot(skipped(1, 1));
    rig.live.setCuePoints(SET);
    await rig.advanceConnected(5000);
    await viewer.snapshot(active(1, 1));
    await rig.advanceConnected(5000);
    await settle(leader);
    expect(renames()).toEqual([[CUE.alphaVerse, '1 - Verse +SKIP']]);
  });

  it('probe C: a set-skip dropped by a read while playing stays dropped once Live stops', async () => {
    const { rig, leader } = await startSkipRig();
    rig.live.holdReplies();
    rig.live.setPlaying(true);
    const reads = rig.received(CUE_POINTS).length;
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await vi.waitFor(() => expect(rig.received(CUE_POINTS).length).toBeGreaterThan(reads));
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => snapshot.playing);
    leader.send({ kind: 'stop' });
    await leader.snapshot((snapshot) => !snapshot.playing);
    await rig.advanceConnected(5000);
    await settle(leader);
    expect(renames()).toEqual([]);
  });
});
