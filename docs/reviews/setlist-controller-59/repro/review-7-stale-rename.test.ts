import { afterEach, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { loaded, removeManifestFiles, startRig, writeManifestFile, type Rig } from './harness.ts';

// Repro for docs/reviews/setlist-controller-59/pre-pr-review-7.md, finding 1. Copy into test/ to run.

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

// Someone at the laptop adds a locator before the Verse, and the leader skips the Verse before the server's next
// cue-points read: the rename must land on the Verse, or on nothing, and never on another locator.
it('never renames a locator other than the section the leader skipped when Live has changed its locators since the last read', async () => {
  const setManifest = await writeManifestFile([{ title: 'Alpha', stemsKey: null, meter: '4/4' }]);
  rig = await startRig(SET, { playing: false, position: 4 }, { setManifest });
  const viewer = await rig.connectViewer();
  const leader = await rig.connectLeader();
  await viewer.snapshot((snapshot) => loaded(snapshot) && snapshot.position !== null);

  const edited: CuePoint[] = [SET[0]!, { name: '1 - Intro', time: 2 }, ...SET.slice(1)];
  rig.live.setCuePoints(edited);
  leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });

  await vi.waitFor(() => expect(rig!.received('/live/song/get/cue_points').length).toBeGreaterThan(1));
  await new Promise((resolve) => setTimeout(resolve, 300));
  const names = rig.live.cuePoints().map(({ name, time }) => `${time} ${name}`);
  expect(names).toEqual(['0 1 - Count Off (Alpha)', '2 1 - Intro', '4 1 - Verse +SKIP', '20 1 - Chorus', '36 1 - End']);
});
