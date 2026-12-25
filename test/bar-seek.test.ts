import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { PROBE_INTERVAL_MS, SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
import { LOOP_REPORT_MS } from '../src/server/playback-controller.ts';
import { COUNT_IN_LANDING_MS, PROBE } from '../src/shared/abletonosc.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { startController } from './controller-rig.ts';
import { loaded, removeManifestFiles, startRig, writeManifestFile, type Rig } from './harness.ts';

// The leader's bar seek while Live is stopped (setlist-controller#60): the server snaps the beat to a
// bar line, sends Live the jump to the section that holds it, and keeps the sought beat parked as the
// playhead on every page. Play then starts Live from that bar (setlist-controller-archive#619).

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await removeManifestFiles();
});

// Two songs: Alpha in 4/4 and Waltz in 6/8, three beats a bar, as the set manifest gives their meters.
// A jump names a cue point by its place in this list.
const SET: CuePoint[] = [
  { name: '1 - Intro (Alpha)', time: 0 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - End', time: 48 },
  { name: '2 - Intro (Waltz)', time: 64 },
  { name: '2 - Verse', time: 76 },
  { name: '2 - End', time: 100 },
];
const CUE = { alphaVerse: 1, alphaChorus: 2, waltzVerse: 5 } as const;

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;

const JUMP = '/live/song/cue_point/jump';
const CONTINUE = '/live/song/continue_playing';
const START = '/live/song/start_playing';
const STOP = '/live/song/stop_playing';
const SET_SONG_TIME = '/live/song/set/current_song_time';
const SET_LOOP = '/live/song/set/loop';
const CUE_POINTS = '/live/song/get/cue_points';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const playing = (snapshot: Snapshot) => snapshot.playing;
const stopped = (snapshot: Snapshot) => !snapshot.playing;

async function startSeekRig(setup: Parameters<typeof startRig>[1] = {}) {
  const setManifest = await writeManifestFile([
    { title: 'Alpha', stemsKey: null, meter: '4/4' },
    { title: 'Waltz', stemsKey: null, meter: '6/8' },
  ]);
  rig = await startRig(SET, { playing: false, position: 20, ...setup }, { setManifest });
  const viewer = await rig.connectViewer();
  const leader = await rig.connectLeader();
  await viewer.snapshot((snapshot) => loaded(snapshot) && snapshot.songMeters[2] === 3 && snapshot.position !== null);
  return { rig, viewer, leader };
}

// The transport messages the fake Live has received, in order, each as its address and arguments.
function transport() {
  const addresses = new Set([JUMP, CONTINUE, START, STOP, SET_SONG_TIME]);
  return (rig?.live.received ?? []).filter((message) => addresses.has(message.address)).map(({ address, args }) => [address, ...args]);
}

describe('a bar seek while Live is stopped', () => {
  it("sends Live one jump to the section's locator and nothing else, keeps Live stopped, and every page shows the sought bar", async () => {
    const { rig, viewer, leader } = await startSeekRig();

    leader.send({ kind: 'seek', beat: 24.6 });

    for (const client of [viewer, leader]) {
      const parked = await client.snapshot(at(24));
      expect(parked.now).toMatchObject({ song: 1, section: 1, bar: 3 });
      expect(parked.playing).toBe(false);
    }
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]));
    // Live's report of the jump's landing on the Verse locator keeps the sought bar parked.
    const landed = viewer.received.length;
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    leader.send({ kind: 'set-safe-mode', enabled: false });
    await viewer.snapshot((snapshot) => !snapshot.safeMode);
    expect(viewer.received.slice(landed).map((snapshot) => snapshot.position)).not.toContain(16);
    expect(viewer.received.at(-1)).toMatchObject({ position: 24, playing: false, now: { song: 1, section: 1, bar: 3 } });
    expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]);
  });

  it("snaps an off-grid beat to the nearest bar line in the song's own meter", async () => {
    const { viewer, leader } = await startSeekRig();

    // Waltz's Verse has bar lines at 76, 79 and 82; a 4/4 grid would snap to 80.
    leader.send({ kind: 'seek', beat: 80.4 });

    const parked = await viewer.snapshot(at(79));
    expect(parked.now).toMatchObject({ song: 2, section: 1 });
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.waltzVerse]]));
  });

  it('clears a stopped jump still waiting on its report', async () => {
    const { rig, viewer, leader } = await startSeekRig();
    rig.live.loseNext(JUMP);
    leader.send({ kind: 'jump', song: 1, section: 2 });
    await viewer.snapshot((snapshot) => snapshot.jump?.section === 2);

    leader.send({ kind: 'seek', beat: 24 });

    const parked = await viewer.snapshot(at(24));
    expect(parked.jump).toBeNull();
  });

  it("turns Live's loop off when the sought bar is outside the brace", async () => {
    const { rig, viewer, leader } = await startSeekRig({ loop: { on: true, start: 32, length: 16 } });
    await viewer.snapshot((snapshot) => snapshot.loop !== null);

    leader.send({ kind: 'seek', beat: 24 });

    await vi.waitFor(() => expect(rig.received(SET_LOOP).map(({ args }) => args)).toEqual([[0]]));
    const released = await viewer.snapshot((snapshot) => at(24)(snapshot) && snapshot.loop === null);
    expect(released.playing).toBe(false);
  });

  it('keeps the loop on when the sought bar is inside the brace', async () => {
    const { rig, viewer, leader } = await startSeekRig({ loop: { on: true, start: 32, length: 16 } });
    await viewer.snapshot((snapshot) => snapshot.loop !== null);

    leader.send({ kind: 'seek', beat: 40 });

    await viewer.snapshot(at(40));
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaChorus]]));
    expect(rig.received(SET_LOOP)).toEqual([]);
    expect(viewer.received.at(-1)?.loop).toMatchObject({ start: 32, length: 16 });
  });

  it("keeps the second of two quick seeks parked when Live reports the first one's landing after it", async () => {
    const { rig, viewer, leader } = await startSeekRig();
    rig.live.holdReplies();
    leader.send({ kind: 'seek', beat: 36 });
    leader.send({ kind: 'seek', beat: 24 });
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaChorus], [JUMP, CUE.alphaVerse]]));
    const from = viewer.received.length;
    rig.live.releaseReplies();
    await rig.advanceConnected(PROBE_INTERVAL_MS);

    leader.send({ kind: 'play' });

    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaChorus], [JUMP, CUE.alphaVerse], [START], [SET_SONG_TIME, 24]]));
    expect(viewer.received.slice(from).map((snapshot) => snapshot.position)).not.toContain(32);
  });

  it('forgets the sought bar when the playhead is moved by hand at the laptop', async () => {
    const { rig, viewer, leader } = await startSeekRig();
    leader.send({ kind: 'seek', beat: 24 });
    await viewer.snapshot(at(24));
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]));

    rig.live.setPosition(36);

    const moved = await viewer.snapshot(at(36));
    expect(moved.now).toMatchObject({ song: 1, section: 2 });
  });
});

describe('a bar seek that is ignored', () => {
  it('does nothing while Live plays, and parks once Live stops', async () => {
    const { rig, viewer, leader } = await startSeekRig({ playing: true });
    await viewer.snapshot((snapshot) => at(20)(snapshot) && playing(snapshot));

    leader.send({ kind: 'seek', beat: 28 });
    // A jump after the seek reaches Live in order, so any message the seek sent would come first.
    leader.send({ kind: 'jump', song: 1, section: 1 });
    await vi.waitFor(() => expect(rig.received(JUMP)).toHaveLength(1));

    expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]);
    expect(viewer.received.map((snapshot) => snapshot.position)).not.toContain(28);

    const pressed = viewer.received.length;
    leader.send({ kind: 'stop' });
    await viewer.snapshot((snapshot) => viewer.received.indexOf(snapshot) >= pressed && stopped(snapshot) && snapshot.jump === null);
    leader.send({ kind: 'seek', beat: 28 });
    expect((await viewer.snapshot(at(28))).playing).toBe(false);
  });

  it('does nothing while a start sent from stopped waits for Live to report it, and parks once that start counts as lost', async () => {
    const { rig, viewer, leader } = await startSeekRig();
    rig.live.loseNext(CONTINUE);
    leader.send({ kind: 'play' });
    await leader.snapshot((snapshot) => snapshot.starting);

    leader.send({ kind: 'seek', beat: 40 });
    leader.send({ kind: 'jump', song: 1, section: 1 });
    await vi.waitFor(() => expect(rig.received(JUMP)).toHaveLength(1));
    expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]);
    expect(viewer.received.map((snapshot) => snapshot.position)).not.toContain(40);

    await rig.advanceConnected(LOOP_REPORT_MS);
    await leader.snapshot((snapshot) => !snapshot.starting && stopped(snapshot) && snapshot.jump === null);
    leader.send({ kind: 'seek', beat: 40 });
    expect((await viewer.snapshot(at(40))).playing).toBe(false);
  });

  it('does nothing while Live is not connected, and parks once it answers again', async () => {
    const { rig, leader } = await startSeekRig();
    rig.live.holdReplies();
    rig.clock.advance(SILENT_BEFORE_LOST_MS);
    await leader.snapshot((snapshot) => snapshot.live === 'not-connected');

    leader.send({ kind: 'seek', beat: 40 });
    leader.send({ kind: 'set-safe-mode', enabled: false });
    await leader.snapshot((snapshot) => !snapshot.safeMode);
    const probes = rig.received(PROBE).length;
    rig.clock.advance(PROBE_INTERVAL_MS);
    await vi.waitFor(() => expect(rig.received(PROBE).length).toBeGreaterThan(probes));

    expect(transport()).toEqual([]);

    const lost = leader.received.length;
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= lost && snapshot.live === 'connected' && snapshot.position === 20);
    leader.send({ kind: 'seek', beat: 40 });
    await leader.snapshot(at(40));
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaChorus]]));
  });

  it('is rejected from a view-only connection, and taken from the leader', async () => {
    const { rig, viewer, leader } = await startSeekRig();

    viewer.send({ kind: 'seek', beat: 40 });
    await viewer.flush();
    leader.send({ kind: 'jump', song: 1, section: 1 });
    await vi.waitFor(() => expect(rig.received(JUMP)).toHaveLength(1));

    expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]);
    expect(viewer.received.map((snapshot) => snapshot.position)).not.toContain(40);

    leader.send({ kind: 'seek', beat: 40 });
    await viewer.snapshot(at(40));
  });
});

describe('Play from a parked bar', () => {
  it('sends start_playing then set current_song_time to the sought bar, and Live plays from that exact bar', async () => {
    const { rig, viewer, leader } = await startSeekRig();
    leader.send({ kind: 'seek', beat: 24 });
    await viewer.snapshot(at(24));
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]));

    const from = viewer.received.length;
    leader.send({ kind: 'play' });

    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaVerse], [START], [SET_SONG_TIME, 24]]));
    const started = await viewer.snapshot((snapshot) => playing(snapshot) && viewer.received.indexOf(snapshot) >= from);
    expect(started.position).toBe(24);
    expect(viewer.received.slice(from).map((snapshot) => snapshot.position)).not.toContain(16);
    rig.live.advance(BEAT_MS);
    expect((await viewer.snapshot(at(25))).now).toMatchObject({ song: 1, section: 1, bar: 3 });
    expect(rig.received(CONTINUE)).toEqual([]);
  });

  // Live may ignore a set sent in the tick of a jump made while stopped, and play from the jump's locator
  // (abletonosc.ts setSongTime), so the start and the set wait for Live's report of the jump, as a count-in's
  // do. The fake Live honours such a set, so the sequence is what shows the wait (setlist-controller#77).
  it("holds the start until Live reports the seek's jump when Play follows the seek at once", async () => {
    const { rig, leader } = await startSeekRig();
    rig.live.holdReplies();

    leader.send({ kind: 'seek', beat: 24 });
    leader.send({ kind: 'play' });
    // Live takes messages in order, so once it holds the refresh's read it holds everything sent before it.
    const reads = rig.received(CUE_POINTS).length;
    leader.send({ kind: 'refresh' });
    await vi.waitFor(() => expect(rig.received(CUE_POINTS).length).toBeGreaterThan(reads));

    expect(transport()).toEqual([[JUMP, CUE.alphaVerse]]);
    rig.live.releaseReplies();
    await vi.waitFor(() => expect(transport()).toEqual([[JUMP, CUE.alphaVerse], [START], [SET_SONG_TIME, 24]]));
  });

  it("sends start_playing alone after a seek to a section's first bar", async () => {
    const { viewer, leader } = await startSeekRig();
    leader.send({ kind: 'seek', beat: 32.3 });
    await viewer.snapshot(at(32));

    leader.send({ kind: 'play' });

    await viewer.snapshot((snapshot) => at(32)(snapshot) && playing(snapshot));
    expect(transport()).toEqual([[JUMP, CUE.alphaChorus], [START]]);
  });

  it('resumes through continue_playing on a Stop then Play after it', async () => {
    const { rig, viewer, leader } = await startSeekRig();
    leader.send({ kind: 'seek', beat: 24 });
    await viewer.snapshot(at(24));
    leader.send({ kind: 'play' });
    await viewer.snapshot((snapshot) => at(24)(snapshot) && playing(snapshot));
    rig.live.advance(2 * BEAT_MS);
    await viewer.snapshot(at(26));

    leader.send({ kind: 'stop' });
    await viewer.snapshot((snapshot) => at(26)(snapshot) && stopped(snapshot));
    const from = viewer.received.length;
    leader.send({ kind: 'play' });

    await viewer.snapshot((snapshot) => at(26)(snapshot) && playing(snapshot) && viewer.received.indexOf(snapshot) >= from);
    expect(transport()).toEqual([[JUMP, CUE.alphaVerse], [START], [SET_SONG_TIME, 24], [STOP], [CONTINUE]]);
  });
});

// A Play held for the seek's landing (setlist-controller#77), in the orders only the controller's own inputs
// can give.
describe("a Play held until Live reports the seek's jump", () => {
  const SOUGHT = `jump ${CUE.alphaVerse}`;

  function heldPlay() {
    const rig = startController(SET);
    rig.controller.fromLive({ kind: 'position', beats: 20 });
    rig.controller.command({ kind: 'seek', beat: 28 });
    rig.controller.command({ kind: 'play' });
    expect(rig.sent).toEqual([SOUGHT]);
    expect(rig.controller.snapshot()).toMatchObject({ playing: false, starting: true, position: 28 });
    return rig;
  }

  it('goes COUNT_IN_LANDING_MS after the jump with no report of it, as when Live already sat on the locator', () => {
    const { sent, clock } = heldPlay();

    clock.advance(COUNT_IN_LANDING_MS);

    expect(sent).toEqual([SOUGHT, 'start', 'set time 28']);
  });

  it('goes ahead of a tap that comes before the report', () => {
    const { controller, sent } = heldPlay();

    controller.command({ kind: 'jump', song: 1, section: 2 });

    expect(sent).toEqual([SOUGHT, 'start', 'set time 28', `jump ${CUE.alphaChorus}`]);
  });

  it('never goes after a Stop, which leaves the bar parked for the next Play', () => {
    const { controller, sent, clock } = heldPlay();

    controller.command({ kind: 'stop' });
    clock.advance(COUNT_IN_LANDING_MS);
    expect(sent).toEqual([SOUGHT, 'stop']);

    controller.command({ kind: 'play' });
    expect(sent).toEqual([SOUGHT, 'stop', 'start', 'set time 28']);
  });

  it('never goes once Live is started at the laptop, which a start would restart', () => {
    const { controller, sent, clock } = heldPlay();

    controller.fromLive({ kind: 'playing', playing: true });
    clock.advance(COUNT_IN_LANDING_MS);

    expect(sent).toEqual([SOUGHT]);
    expect(controller.snapshot()).toMatchObject({ playing: true, starting: false });
  });
});

// Live may report the playhead once more after it reports the stop, with the last of the playback before
// it (setlist-controller#79). The order is not measured on real Live, and the fake Live never sends it.
describe('a playhead report that trails a Stop', () => {
  function soughtAfterStop() {
    const { controller, sent } = startController(SET);
    controller.fromLive({ kind: 'position', beats: 20 });
    controller.fromLive({ kind: 'playing', playing: true });
    controller.command({ kind: 'stop' });
    controller.fromLive({ kind: 'playing', playing: false });
    controller.command({ kind: 'seek', beat: 28 });
    controller.fromLive({ kind: 'position', beats: 20.25 });
    expect(controller.snapshot()).toMatchObject({ playing: false, position: 28, now: { song: 1, section: 1, bar: 4 } });
    controller.fromLive({ kind: 'position', beats: 16 });
    expect(controller.snapshot().position).toBe(28);
    return { controller, sent };
  }

  it('keeps a bar sought straight after the stop parked, and Play starts from it', () => {
    const { controller, sent } = soughtAfterStop();

    controller.command({ kind: 'play' });

    expect(sent).toEqual(['stop', `jump ${CUE.alphaVerse}`, 'start', 'set time 28']);
  });

  it('forgets the sought bar for the same report once the landing is in, which is a move by hand', () => {
    const { controller, sent } = soughtAfterStop();

    controller.fromLive({ kind: 'position', beats: 20.25 });

    expect(controller.snapshot().position).toBe(20.25);
    controller.command({ kind: 'play' });
    expect(sent).toEqual(['stop', `jump ${CUE.alphaVerse}`, 'continue']);
  });
});
