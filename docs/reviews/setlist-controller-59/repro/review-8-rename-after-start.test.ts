import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { loaded, removeManifestFiles, startRig, writeManifestFile, type Rig } from './harness.ts';

// pre-PR review 8 finding 1: a set-skip's held rename goes to Live after a Play pressed while the read that aims it is
// on its way, so Live's locator is renamed as Live starts and the read after the rename is dropped while it plays.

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

const SET_NAME = '/live/song/cue_point/set/name';
const CUE_POINTS = '/live/song/get/cue_points';
const STARTS = new Set(['/live/song/start_playing', '/live/song/continue_playing']);

describe('a set-skip whose aiming read comes back after Play was pressed', () => {
  it('renames nothing once a start has gone to Live', async () => {
    const setManifest = await writeManifestFile([{ title: 'Alpha', stemsKey: null, meter: '4/4' }]);
    rig = await startRig(SET, { playing: false, position: 4 }, { setManifest });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.position !== null);

    rig.live.holdReplies();
    const reads = rig.received(CUE_POINTS).length;
    leader.send({ kind: 'set-skip', song: 1, section: 1, skip: true });
    await vi.waitFor(() => expect(rig!.received(CUE_POINTS).length).toBeGreaterThan(reads));
    leader.send({ kind: 'play' });
    await vi.waitFor(() => expect(rig!.live.received.some((message) => STARTS.has(message.address))).toBe(true));
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => snapshot.playing);
    await new Promise((resolve) => setTimeout(resolve, 200));

    const addresses = rig.live.received.map((message) => message.address);
    const started = addresses.findIndex((address) => STARTS.has(address));
    expect(addresses.slice(started).filter((address) => address === SET_NAME)).toEqual([]);
  });
});
