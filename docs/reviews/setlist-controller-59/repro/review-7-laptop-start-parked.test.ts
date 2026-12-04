import { afterEach, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, removeManifestFiles, startRig, writeManifestFile, type Rig } from './harness.ts';

// Repro for docs/reviews/setlist-controller-59/pre-pr-review-7.md, Needs Further Investigation A. Copy into test/ to run.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await removeManifestFiles();
});

const SET: CuePoint[] = [
  { name: '1 - Count Off (Alpha)', time: 0 },
  { name: '1 - Verse', time: 4 },
  { name: '1 - Chorus', time: 20 },
  { name: '1 - End', time: 36 },
];

// The leader parks bar 3 of the Verse, then the operator starts Live at the laptop, which plays from the Verse's
// locator the seek jumped to. No page should ever see Live playing at the parked bar.
it('never shows Live playing at a parked bar when the operator starts Live at the laptop', async () => {
  const setManifest = await writeManifestFile([{ title: 'Alpha', stemsKey: null, meter: '4/4' }]);
  rig = await startRig(SET, { playing: false, position: 30 }, { setManifest });
  const viewer = await rig.connectViewer();
  const leader = await rig.connectLeader();
  await viewer.snapshot((snapshot) => loaded(snapshot) && snapshot.position !== null);
  leader.send({ kind: 'seek', beat: 12 });
  await viewer.snapshot((snapshot) => snapshot.position === 12);

  const from = viewer.received.length;
  rig.live.setPlaying(true);
  await viewer.snapshot((snapshot) => viewer.received.indexOf(snapshot) >= from && snapshot.playing);
  rig.live.advance(100);
  await viewer.snapshot((snapshot) => viewer.received.indexOf(snapshot) >= from && snapshot.playing && snapshot.position !== 12);
  const seen = (viewer.received.slice(from) as Snapshot[]).filter((snapshot) => snapshot.playing).map((snapshot) => snapshot.position);
  expect(seen).not.toContain(12);
});
