import { afterEach, describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, removeManifestFiles, startRig, writeManifestFile, type Rig } from './harness.ts';

// pre-PR review 8 finding 2: Play from a parked bar sends start_playing and set current_song_time without waiting for
// Live to report the seek's stopped jump, so a Play that reaches Live in the jump's tick plays from the section's
// locator (setlist-controller-archive#619; the fake Live's tick is one event-loop turn).

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await removeManifestFiles();
});

const SET: CuePoint[] = [
  { name: '1 - Intro (Alpha)', time: 0 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - End', time: 48 },
];
const BEAT_MS = 500;

describe('Play sent straight after a bar seek', () => {
  it('plays from the parked bar, not from the locator of the section that holds it', async () => {
    const setManifest = await writeManifestFile([{ title: 'Alpha', stemsKey: null, meter: '4/4' }]);
    rig = await startRig(SET, { playing: false, position: 20 }, { setManifest });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await viewer.snapshot((snapshot) => loaded(snapshot) && snapshot.position !== null);

    const from = viewer.received.length;
    leader.send({ kind: 'seek', beat: 24 });
    leader.send({ kind: 'play' });
    await viewer.snapshot((snapshot) => snapshot.playing && viewer.received.indexOf(snapshot) >= from);
    await new Promise((resolve) => setTimeout(resolve, 200));
    rig.live.advance(BEAT_MS);
    await new Promise((resolve) => setTimeout(resolve, 200));

    const positions = viewer.received.slice(from).filter((snapshot: Snapshot) => snapshot.playing).map((snapshot) => snapshot.position);
    expect(positions.at(-1)).toBeGreaterThanOrEqual(24);
    expect(positions).not.toContain(16);
  });
});
