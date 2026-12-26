import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint, FakeLiveOptions, Track } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { startPlaybackController } from '../src/server/playback-controller.ts';
import { COUNT_IN_LANDING_MS } from '../src/shared/abletonosc.ts';
import type { Connection, ProducerSnapshot } from '../src/shared/snapshot.ts';
import { fakeTarget, type FakeTarget } from './fake-target.ts';
import { heardCountIn, loaded, startRig, type Rig, type RigOptions } from './harness.ts';

// What a count-in tells the connection targets: no cue for the bars it counts through, one cue with
// the cause count-in where it lands, Play from start's cues for a count-in to the top of the song,
// and the music back over the whole count, so the landing cue arms again a target a Fade out paused.

let rig: Rig | undefined;
// The folder a test's lateness log goes in, inside the worktree's dist, never the OS temp folder.
let logDir: string | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  if (logDir) await rm(logDir, { recursive: true, force: true });
  logDir = undefined;
});

const REPO_ROOT = resolve(import.meta.dirname, '..');

// At 120 BPM in 4/4 a beat is 500 ms and a bar is 4 beats.
const BEAT_MS = 500;

// Song 1 in 4/4 opens on a Count Off of 2 bars, and ends on a Pad before its End. Song 2 has no Count
// Off. As count-in.test.ts has it.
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
const COUNT_OFF = 0;
const INTRO = 1;
const VERSE = 2;
const BRIDGE = 3;

// Both songs open on a Count Off of 2 bars.
const TWO_COUNT_OFFS_SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Bridge', time: 40 },
  { name: '1 - Pad', time: 48 },
  { name: '1 - End', time: 56 },
  { name: '2 - Count Off', time: 64 },
  { name: '2 - Intro', time: 72 },
  { name: '2 - Verse', time: 80 },
  { name: '2 - Bridge', time: 88 },
  { name: '2 - End', time: 96 },
];

// Song 2's Count Off sits on song 1's End, as an overlap builds it.
const OVERLAP_SET: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
  { name: '2 - Count Off', time: 16 },
  { name: '2 - Intro', time: 24 },
  { name: '2 - Verse', time: 32 },
  { name: '2 - Bridge', time: 40 },
  { name: '2 - End', time: 56 },
];

// A group with two tracks in it, then two single tracks, as fade-out.test.ts has them. Every volume
// is exact in float32, as OSC carries it.
const TRACKS: Track[] = [
  { name: 'Drums', grouped: false, volume: 0.75 },
  { name: 'Kick', grouped: true, volume: 0.5 },
  { name: 'Snare', grouped: true, volume: 1 },
  { name: 'Keys', grouped: false, volume: 0.5 },
  { name: 'Bass', grouped: false, volume: 0.25 },
];
const SAVED_VOLUMES = TRACKS.map((track) => track.volume);
// The three top-level tracks the fade steps.
const TOP_LEVEL = 3;

const JUMP = '/live/song/cue_point/jump';
const SET_TIME = '/live/song/set/current_song_time';
const STOP = '/live/song/stop_playing';
const GET_VOLUME = '/live/track/get/volume';
const SET_VOLUME = '/live/track/set/volume';

const countIn = (song: number, section: number) => ({ kind: 'count-in', song, section });

// Live reports the playhead as float32, so a position is compared within a hair.
const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-3;

// A new, empty folder for a test's lateness log, removed after the test.
async function newLogDir(): Promise<string> {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  logDir = await mkdtemp(join(REPO_ROOT, 'dist/lateness-'));
  return logDir;
}

// The log's lines, each parsed, or none while there is no file.
async function linesOf(path: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(path, 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

// A rig whose fake Live starts where `setup` puts it, with the given fake targets online and armed by
// the producer, and a leader connected, once both pages see the set. Every helper waits for the
// producer to see the change it makes, and a cue reaches a target before the pages hear of the change
// that raised it.
async function armedRig(
  cuePoints: CuePoint[],
  setup: Pick<FakeLiveOptions, 'playing' | 'position' | 'tracks' | 'countInDuration'>,
  targets: FakeTarget[] = [fakeTarget({ name: 'propresenter', label: 'ProPresenter' })],
  options: Omit<RigOptions, 'targets'> = {},
) {
  const started = await startRig(cuePoints, setup, { ...options, targets });
  rig = started;
  const producer = await started.connectProducer();
  const leader = await started.connectLeader();
  const online = (snapshot: ProducerSnapshot) => loaded(snapshot) && snapshot.connections.every((row) => row.connection === 'online');
  await producer.snapshot((snapshot) => online(snapshot) && near(snapshot.position, setup.position ?? 0));
  await leader.snapshot(loaded);

  // Resolves with the first snapshot the producer receives from now on that matches.
  const next = (matches: (snapshot: ProducerSnapshot) => boolean) => {
    const start = producer.received.length;
    return producer.snapshot((snapshot) => producer.received.indexOf(snapshot) >= start && matches(snapshot));
  };
  const rowOf = (snapshot: ProducerSnapshot, name: string): Connection | undefined => snapshot.connections.find((row) => row.name === name);
  // Resolves once the producer sees the target's row in that arm state, with that reason.
  const sees = (name: string, arm: Connection['arm'], pause: Connection['pause'] = null) =>
    next((snapshot) => rowOf(snapshot, name)?.arm === arm && rowOf(snapshot, name)?.pause === pause);
  for (const target of targets) {
    const armed = sees(target.name, 'armed');
    producer.send({ kind: 'arm', target: target.name });
    await armed;
  }

  return {
    target: targets[0]!,
    leader,
    sees,
    rowOf,
    // The leader's command, once the producer sees the snapshot it gives.
    async lead(command: unknown, gives: (snapshot: ProducerSnapshot) => boolean) {
      const seen = next(gives);
      leader.send(command);
      return seen;
    },
    // The snapshot can reach a page before the OSC reaches the fake Live, so a test that moves Live's
    // playhead after a command waits for Live to hold every message sent to that address so far.
    async liveHas(address: string, count: number) {
      await vi.waitFor(() => expect(started.received(address)).toHaveLength(count));
    },
    // Plays on for that many beats, and resolves with the snapshot of the playhead where Live then
    // puts it.
    async play(beats: number, landsOn: number) {
      const seen = next((snapshot) => near(snapshot.position, landsOn));
      started.live.advance(beats * BEAT_MS);
      return seen;
    },
    // Moves the playhead at once, as a drag at the laptop does.
    async moveTo(beats: number) {
      const seen = next((snapshot) => near(snapshot.position, beats));
      started.live.setPosition(beats);
      await seen;
    },
    // Starts or stops Live at the laptop.
    async setPlaying(playing: boolean) {
      const seen = next((snapshot) => snapshot.playing === playing);
      started.live.setPlaying(playing);
      await seen;
    },
  };
}

type Armed = Awaited<ReturnType<typeof armedRig>>;

// Plays a count-in to song 1's Bridge from the count's start, two beats at a time, less than a bar,
// as playback reports it, to a beat into the Bridge, where Live lands by playback. Resolves with the
// snapshot of the count's last report, two beats before the Bridge.
async function countThroughToBridge({ play }: Armed, from: number) {
  let counting = null;
  for (let beats = from + 2; beats < 40; beats += 2) counting = await play(2, beats);
  await play(3, 41);
  return counting!;
}

describe('a count-in to a later section', () => {
  // Live's count-in setting is 4 bars, so the count starts on the Verse's own downbeat and plays all
  // of it, which a start there would cue.
  it('delivers no cue for the bars before the target, and one cue for the target with the cause count-in at the landing', async () => {
    const armed = await armedRig(SET, { playing: false, position: 40, countInDuration: 3 });
    const { target, lead, play, leader } = armed;
    await heardCountIn(rig!, leader, 41);

    await lead(countIn(1, BRIDGE), (snapshot) => snapshot.playing && near(snapshot.position, 24));
    expect(target.cues).toEqual([]);
    await countThroughToBridge(armed, 24);
    expect(target.cues).toEqual([{ song: 1, title: null, section: BRIDGE, name: 'Bridge', cause: 'count-in' }]);
    await play(4, 45);

    expect(target.cues).toEqual([{ song: 1, title: null, section: BRIDGE, name: 'Bridge', cause: 'count-in' }]);
    // The count-in's own jump to the Verse, where the count starts, and none to the Bridge.
    expect(rig!.received(JUMP).map((message) => message.args)).toEqual([[VERSE]]);
  });

  // Which of the start and the set into the count Live reports first is unconfirmed. Losing the set
  // has Live start on the Verse's locator, where the count-in's jump moved it; the move after stands in
  // for the set reported late, as cue-causes.test.ts does for Play from start.
  it("delivers no cue for the section the count starts in when Live reports the start on its locator before the set into the count", async () => {
    const armed = await armedRig(SET, { playing: false, position: 40 });
    const { target, lead, moveTo } = armed;
    rig!.live.loseNext(SET_TIME);

    await lead(countIn(1, BRIDGE), (snapshot) => snapshot.playing && near(snapshot.position, 24));
    expect(target.cues).toEqual([]);
    await moveTo(36);
    expect(target.cues).toEqual([]);
    await countThroughToBridge(armed, 36);

    expect(target.cues).toEqual([{ song: 1, title: null, section: BRIDGE, name: 'Bridge', cause: 'count-in' }]);
  });

  // 4 bars before song 2's Verse is song 2's Count Off, on song 1's End. The count starts on that
  // locator, so the count-in's jump to it is the whole move, and no set follows.
  it.each([
    { what: "song 2's Bridge", from: 40 },
    { what: "song 1's Intro", from: 8 },
  ])("delivers no End and no Count Off when the count starts on a Count Off on the previous song's End, from Live stopped on $what", async ({ from }) => {
    const { target, lead, play, leader } = await armedRig(OVERLAP_SET, { playing: false, position: from, countInDuration: 3 });
    await heardCountIn(rig!, leader, from + 1);

    await lead(countIn(2, VERSE), (snapshot) => snapshot.playing && near(snapshot.position, 16));
    // Song 2's Count Off, not song 1's End on the same beat.
    expect(rig!.received(JUMP).map((message) => message.args)).toEqual([[2]]);
    expect(rig!.received(SET_TIME)).toEqual([]);
    expect(target.cues).toEqual([]);
    // The count runs from 16 to 32, through the Count Off and the Intro.
    for (let beats = 18; beats < 32; beats += 2) await play(2, beats);
    expect(target.cues).toEqual([]);
    await play(3, 33);

    expect(target.cues).toEqual([{ song: 2, title: null, section: VERSE, name: 'Verse', cause: 'count-in' }]);
  });

  // A stop at the laptop drops Play from start's waiting jump, and no command tells the cues of it.
  // The count starts on song 2's Count Off, which the count-in's jump moves Live to.
  it('delivers no Count Off as Play from start after a Play from start Live dropped', async () => {
    const { target, lead, liveHas, play, setPlaying, leader } = await armedRig(OVERLAP_SET, { playing: true, position: 4, countInDuration: 3 });
    await lead({ kind: 'set-safe-mode', enabled: false }, (snapshot) => !snapshot.safeMode);
    await heardCountIn(rig!, leader, 5);
    await lead({ kind: 'play-from-start', song: 2 }, (snapshot) => snapshot.jump?.song === 2);
    await liveHas(JUMP, 1);
    await setPlaying(false);

    await lead(countIn(2, VERSE), (snapshot) => snapshot.playing && near(snapshot.position, 16));
    await liveHas(JUMP, 2);
    expect(target.cues).toEqual([]);
    for (let beats = 18; beats < 32; beats += 2) await play(2, beats);
    await play(3, 33);

    expect(target.cues).toEqual([{ song: 2, title: null, section: VERSE, name: 'Verse', cause: 'count-in' }]);
  });

  // The leader moves the count to the Bridge, from beat 36, to the Intro, whose jump goes to Live at
  // once in the count's last bar, and is lost: Live plays on into the Bridge. The report a bar past
  // the bar line Live would have made the jump on proves it lost and ends the count-in there.
  it('delivers the section Live plays on in, with the cause count-in, when the jump to a target the leader moved it to is lost', async () => {
    const { target, lead, play } = await armedRig(SET, { playing: false, position: 40 });

    await lead(countIn(1, BRIDGE), (snapshot) => snapshot.playing && near(snapshot.position, 36));
    rig!.live.loseNext(JUMP);
    await lead({ kind: 'jump', song: 1, section: INTRO }, (snapshot) => snapshot.jump?.section === INTRO);
    await vi.waitFor(() => expect(rig!.live.lost).toHaveLength(1));
    await play(7, 43);
    expect(target.cues).toEqual([]);
    await play(2, 45);
    expect(target.cues).toEqual([{ song: 1, title: null, section: BRIDGE, name: 'Bridge', cause: 'count-in' }]);
  });

  it("delivers the section Live plays on as played into when the move to the count's start is lost", async () => {
    const { target, lead, liveHas, play } = await armedRig(SET, { playing: false, position: 24 });
    rig!.live.loseNext(SET_TIME);

    // Live already sits on the Verse's locator, so it reports no jump, and the start goes once
    // COUNT_IN_LANDING_MS has passed.
    const counting = lead(countIn(1, BRIDGE), (snapshot) => snapshot.playing && near(snapshot.position, 24));
    await liveHas(JUMP, 1);
    rig!.clock.advance(COUNT_IN_LANDING_MS);
    await counting;
    await play(1, 25);

    expect(target.cues).toEqual([{ song: 1, title: null, section: 2, name: 'Verse', cause: 'played-into' }]);
  });

  // A Stop pressed while Live's report of the start is still on its way leaves the count-in held until
  // the stop's report, so the start's report is no ordinary start, which would cut the lobby feed to
  // Camera.
  it('delivers no cue when Stop is pressed before Live reports the start', async () => {
    const { target, lead, liveHas } = await armedRig(SET, { playing: false, position: 40 });
    const viewer = await rig!.connectViewer();
    rig!.live.holdReplies();

    await lead(countIn(1, BRIDGE), (snapshot) => snapshot.countIn);
    // Live's report of the jump waits too, so the start goes once COUNT_IN_LANDING_MS has passed.
    await liveHas(JUMP, 1);
    rig!.clock.advance(COUNT_IN_LANDING_MS);
    await liveHas(SET_TIME, 1);
    const pressed = lead({ kind: 'stop' }, () => true);
    await liveHas(STOP, 1);
    rig!.live.releaseReplies();
    // Live's reports of the start, then of the stop. Every snapshot before them reads Live stopped.
    const started = await viewer.snapshot((snapshot) => snapshot.playing);
    const after = viewer.received.indexOf(started);
    const stopped = await viewer.snapshot((snapshot) => viewer.received.indexOf(snapshot) > after && !snapshot.playing);
    await pressed;

    expect(stopped).toMatchObject({ countIn: false, jump: null });
    expect(target.cues).toEqual([]);
  });
});

describe('a count-in to the top of the song', () => {
  it.each([
    { what: 'Play from start', press: { kind: 'play-from-start', song: 1 } },
    { what: 'a count-in to the Count Off', press: countIn(1, COUNT_OFF) },
    { what: 'a count-in to the Intro', press: countIn(1, INTRO) },
  ])('delivers the Count Off as Play from start, then the Intro, for $what from stopped mid-song', async ({ press }) => {
    const { target, lead, play } = await armedRig(SET, { playing: false, position: 24 });

    await lead(press, (snapshot) => snapshot.playing && near(snapshot.position, 0));
    expect(target.cues).toEqual([{ song: 1, title: null, section: 0, name: 'Count Off', cause: 'play-from-start' }]);
    await play(9, 9);

    expect(target.cues).toEqual([
      { song: 1, title: null, section: 0, name: 'Count Off', cause: 'play-from-start' },
      { song: 1, title: null, section: 1, name: 'Intro', cause: 'played-into' },
    ]);
  });
});

describe('the lateness log', () => {
  it('records the landing cue with the cause count-in, and no line for the bars before it', async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const armed = await armedRig(SET, { playing: false, position: 40 }, undefined, { latenessLog: { path } });

    await armed.lead(countIn(1, BRIDGE), (snapshot) => snapshot.playing && near(snapshot.position, 36));
    await countThroughToBridge(armed, 36);

    // The landing is reported a beat into the Bridge, 500 ms after its downbeat at 120 BPM.
    await vi.waitFor(async () =>
      expect((await linesOf(path)).map(({ target, section, cause, lateMs }) => ({ target, section, cause, lateMs }))).toEqual([
        { target: 'propresenter', section: 'Bridge', cause: 'count-in', lateMs: 500 },
      ]),
    );
  });
});

describe('a count-in after a Fade out', () => {
  const fading = () => fakeTarget({ name: 'fading', label: 'Fading', pausesOnFade: true });
  const cutting = () => fakeTarget({ name: 'cutting', label: 'Cutting', pausesOnFade: false });
  const setsReceived = (count: number) => vi.waitFor(() => expect(rig?.received(SET_VOLUME)).toHaveLength(count));

  // Fades Live out to silence, which pauses the target that pauses on a fade, then stops it, which sets
  // every volume back at once.
  async function fadeOutAndStop({ sees, lead, play }: Armed) {
    // The steps start once Live has answered every read and reported the playhead after, then run for
    // 6 seconds.
    const paused = sees('fading', 'paused', 'fade-out');
    await lead({ kind: 'fade-out' }, () => true);
    await paused;
    await vi.waitFor(() => expect(rig?.received(GET_VOLUME)).toHaveLength(TOP_LEVEL));
    await play(1, 27);
    await rig!.advanceConnected(6000);
    await setsReceived(60 * TOP_LEVEL);

    await lead({ kind: 'stop' }, (snapshot) => !snapshot.playing);
    await setsReceived(61 * TOP_LEVEL);
    expect(rig!.live.volumes()).toEqual(SAVED_VOLUMES);
  }

  it('brings the music back, and its landing cue arms again the target the Fade out paused', async () => {
    const targets = [fading(), cutting()];
    const armed = await armedRig(SET, { playing: true, position: 26, tracks: TRACKS }, targets);
    const { sees, rowOf, lead } = armed;
    await fadeOutAndStop(armed);

    await lead(countIn(1, BRIDGE), (snapshot) => snapshot.playing && near(snapshot.position, 36));
    const relanded = sees('fading', 'armed');
    const counting = await countThroughToBridge(armed, 36);
    // Through the count, the target stays paused, and Live plays at the saved volumes.
    expect(rowOf(counting, 'fading')).toMatchObject({ arm: 'paused', pause: 'fade-out' });
    expect((await relanded).connections).toMatchObject([
      { name: 'fading', arm: 'armed', pause: null },
      { name: 'cutting', arm: 'armed', pause: null },
    ]);

    const landing = [{ song: 1, title: null, section: BRIDGE, name: 'Bridge', cause: 'count-in' }];
    expect(targets[0]!.cues).toEqual(landing);
    expect(targets[1]!.cues).toEqual(landing);
    await rig!.advanceConnected(6000);
    expect(rig!.live.volumes()).toEqual(SAVED_VOLUMES);
    expect(rig!.received(SET_VOLUME)).toHaveLength(61 * TOP_LEVEL);
  });

  it('arms the target the Fade out paused again on the section Live plays on in when the jump to a target the leader moved it to is lost', async () => {
    const targets = [fading(), cutting()];
    const armed = await armedRig(SET, { playing: true, position: 26, tracks: TRACKS }, targets);
    const { sees, rowOf, lead, play } = armed;
    await fadeOutAndStop(armed);

    await lead(countIn(1, BRIDGE), (snapshot) => snapshot.playing && near(snapshot.position, 36));
    rig!.live.loseNext(JUMP);
    const rearmed = sees('fading', 'armed');
    await lead({ kind: 'jump', song: 1, section: INTRO }, (snapshot) => snapshot.jump?.section === INTRO);
    await vi.waitFor(() => expect(rig!.live.lost).toHaveLength(1));
    const counting = await play(7, 43);
    expect(rowOf(counting, 'fading')).toMatchObject({ arm: 'paused', pause: 'fade-out' });
    await play(2, 45);
    expect((await rearmed).connections).toMatchObject([
      { name: 'fading', arm: 'armed', pause: null },
      { name: 'cutting', arm: 'armed', pause: null },
    ]);

    const playedOn = [{ song: 1, title: null, section: BRIDGE, name: 'Bridge', cause: 'count-in' }];
    expect(targets[0]!.cues).toEqual(playedOn);
    expect(targets[1]!.cues).toEqual(playedOn);
  });

  for (const start of ['count-in', 'play-from-start'] as const) {
    it(`arms the target the Fade out paused again when a tap on another song replaces a ${start}`, async () => {
      const target = fading();
      const armed = await armedRig(SET, { playing: true, position: 26, tracks: TRACKS }, [target]);
      const { lead, liveHas, play, rowOf } = armed;
      await fadeOutAndStop(armed);

      // A count-in to the Bridge starts on beat 36, and Play from start on the Count Off at 0.
      const counted = start === 'count-in';
      const from = counted ? 36 : 0;
      const press = counted ? countIn(1, BRIDGE) : { kind: 'play-from-start', song: 1 };
      await lead({ kind: 'set-safe-mode', enabled: false }, (snapshot) => !snapshot.safeMode);
      await lead(press, (snapshot) => snapshot.playing && near(snapshot.position, from));
      await liveHas(counted ? SET_TIME : JUMP, 1);
      await play(2, from + 2);
      await lead({ kind: 'jump', song: 2, section: 1 }, (snapshot) => snapshot.jump?.song === 2);
      // The count-in's own jump and the tap's, or Play from start's and the tap's.
      await liveHas(JUMP, 2);
      const landed = await play(3, 73);

      expect(rowOf(landed, 'fading')).toMatchObject({ arm: 'armed', pause: null });
      expect(target.cues.at(-1)).toMatchObject({ song: 2, section: 1, name: 'Verse' });
    });

    it(`arms the target the Fade out paused again when a tap on another song replaces a ${start} to a song Live stopped outside`, async () => {
      const target = fading();
      const armed = await armedRig(TWO_COUNT_OFFS_SET, { playing: true, position: 26, tracks: TRACKS }, [target]);
      const { lead, liveHas, play, rowOf } = armed;
      await fadeOutAndStop(armed);

      // A count-in to song 2's Bridge starts on beat 84, and Play from start on its Count Off at 64.
      const counted = start === 'count-in';
      const from = counted ? 84 : 64;
      const press = counted ? countIn(2, BRIDGE) : { kind: 'play-from-start', song: 2 };
      await lead({ kind: 'set-safe-mode', enabled: false }, (snapshot) => !snapshot.safeMode);
      await lead(press, (snapshot) => snapshot.playing && near(snapshot.position, from));
      await liveHas(counted ? SET_TIME : JUMP, 1);
      await play(2, from + 2);
      await lead({ kind: 'jump', song: 1, section: INTRO }, (snapshot) => snapshot.jump?.song === 1);
      await liveHas(JUMP, 2);
      const landed = await play(3, 9);

      expect(rowOf(landed, 'fading')).toMatchObject({ arm: 'armed', pause: null });
      expect(target.cues.at(-1)).toMatchObject({ song: 1, section: INTRO, name: 'Intro' });
    });
  }
});

// The music comes back over the whole count: the controller sends the fade in one word from the
// count-in, for the count's length, and none for a Count Off the count starts inside, which would
// restart the fade in shorter. Read at the controller's outputs, since a Live stopped after a Fade out
// has nothing left to fade in, and the pages show neither.
describe('the music coming back over a count-in', () => {
  // Song 2's Count Off is 2 bars and its Intro 1, so 2 bars before its Verse is inside its Count Off.
  const INSIDE_COUNT_OFF_SET: CuePoint[] = [
    { name: '1 - Intro', time: 0 },
    { name: '1 - End', time: 32 },
    { name: '2 - Count Off', time: 64 },
    { name: '2 - Intro', time: 72 },
    { name: '2 - Verse', time: 76 },
    { name: '2 - End', time: 92 },
  ];

  function controller() {
    const words: { ms: number; countIn: boolean | undefined }[] = [];
    const moves: number[] = [];
    const jumps: number[] = [];
    const noop = () => {};
    const played = startPlaybackController(
      {
        onChange: noop,
        jump: (cue) => jumps.push(cue),
        continuePlaying: noop,
        startPlaying: noop,
        stopPlaying: noop,
        setSongTime: (beats) => moves.push(beats),
        loopOn: noop,
        loopOff: noop,
        setMetronome: noop,
        requestCuePoints: noop,
        renameCuePoint: noop,
        fadeOut: noop,
        fadeIn: noop,
        countOff: (ms, countIn) => words.push({ ms, countIn }),
        fireCue: noop,
        stopCue: noop,
        requestClipNames: noop,
        muteGuide: noop,
      },
      manualClock(),
    );
    played.fromLive({ kind: 'connection', connected: true });
    played.fromLive({ kind: 'cue-points', cuePoints: INSIDE_COUNT_OFF_SET });
    played.fromLive({ kind: 'playing', playing: false });
    played.fromLive({ kind: 'position', beats: 16 });
    // The first report puts the playhead on song 1's first locator, and song 1 has no Count Off.
    expect(words).toEqual([{ ms: 0, countIn: undefined }]);
    words.length = 0;
    return { played, words, moves, jumps };
  }

  // An AbletonOSC without the local patch never reports count_in_duration, which is the Live this
  // Mac runs until the patch goes in: the count is then 1 bar, as for None.
  it('counts 1 bar when Live never reports its count-in setting', () => {
    const { played, words, moves, jumps } = controller();

    played.command({ kind: 'count-in', song: 2, section: 2 });

    // The bar before the Verse starts on song 2's Intro locator, so the jump there is the whole move.
    expect(jumps).toEqual([3]);
    expect(moves).toEqual([]);
    expect(words).toEqual([{ ms: 2000, countIn: true }]);
  });

  it.each([
    { setting: '2 Bars', bars: 2, from: 68, ms: 4000 },
    { setting: '4 Bars, clamped to the Count Off', bars: 4, from: 64, ms: 6000 },
  ])('fades in once over the whole count, $setting, from song 1, as a count-in', ({ bars, from, ms }) => {
    const { played, words } = controller();
    played.fromLive({ kind: 'count-in-length', bars });

    played.command({ kind: 'count-in', song: 2, section: 2 });
    // Live's report of the jump to song 2's Count Off, which sends the start, and the word with it.
    played.fromLive({ kind: 'position', beats: 64 });
    expect(words).toEqual([{ ms, countIn: true }]);

    // Live's reports of the move into the count, the start, and the count playing on.
    played.fromLive({ kind: 'position', beats: from });
    played.fromLive({ kind: 'playing', playing: true });
    for (let beats = from + 1; beats < 76; beats += 1) played.fromLive({ kind: 'position', beats });
    played.fromLive({ kind: 'position', beats: 76.5 });

    expect(words).toEqual([{ ms, countIn: true }]);
    expect(played.snapshot()).toMatchObject({ countIn: false, jump: null });
  });
});

// The count-in jumps a stopped Live to the locator of the section its count starts in, then, once Live
// reports the jump, sends start_playing and the set into the count together. start_playing plays from that locator, the
// landing, so Live may report the playhead there while playing before the set's report puts it in the
// count. That report is no proof a move was lost, and no section entry: the count-in holds, and the
// fade comes back once, over the whole count. Read at the controller's inputs, since the fake Live
// reports the jump's move while stopped and never the landing while playing.
describe("the start's report on the locator the count-in jumped to", () => {
  // Song 2's Count Off is 2 bars and its Intro 1, so 2 bars before its Verse at 76 is beat 68, inside
  // its Count Off, whose locator at 64 is the landing.
  const INSIDE_COUNT_OFF_SET: CuePoint[] = [
    { name: '1 - Intro', time: 0 },
    { name: '1 - End', time: 32 },
    { name: '2 - Count Off', time: 64 },
    { name: '2 - Intro', time: 72 },
    { name: '2 - Verse', time: 76 },
    { name: '2 - End', time: 92 },
  ];
  const SONG_2_COUNT_OFF_CUE = 2;

  // Count in pressed with Live stopped at 16, before any report of its jump.
  function pressed() {
    const words: { ms: number; countIn: boolean | undefined }[] = [];
    const moves: number[] = [];
    const jumps: number[] = [];
    const noop = () => {};
    const played = startPlaybackController(
      {
        onChange: noop,
        jump: (cue) => jumps.push(cue),
        continuePlaying: noop,
        startPlaying: noop,
        stopPlaying: noop,
        setSongTime: (beats) => moves.push(beats),
        loopOn: noop,
        loopOff: noop,
        setMetronome: noop,
        requestCuePoints: noop,
        renameCuePoint: noop,
        fadeOut: noop,
        fadeIn: noop,
        countOff: (ms, countIn) => words.push({ ms, countIn }),
        fireCue: noop,
        stopCue: noop,
        requestClipNames: noop,
        muteGuide: noop,
      },
      manualClock(),
    );
    played.fromLive({ kind: 'connection', connected: true });
    played.fromLive({ kind: 'cue-points', cuePoints: INSIDE_COUNT_OFF_SET });
    played.fromLive({ kind: 'playing', playing: false });
    played.fromLive({ kind: 'position', beats: 16 });
    played.fromLive({ kind: 'count-in-length', bars: 2 });
    words.length = 0;

    played.command({ kind: 'count-in', song: 2, section: 2 });
    expect(jumps).toEqual([SONG_2_COUNT_OFF_CUE]);
    // The start, the set and the word wait for Live's report of the jump.
    expect(moves).toEqual([]);
    expect(words).toEqual([]);
    return { played, words, jumps, moves };
  }

  function countingIn() {
    const { played, words, jumps, moves } = pressed();
    played.fromLive({ kind: 'position', beats: 64 });
    expect(moves).toEqual([68]);
    expect(words).toEqual([{ ms: 4000, countIn: true }]);
    return { played, words, jumps };
  }

  // A stopped report anywhere else is a move Live made before the press, a tap's on its way, and may
  // share the jump's tick, where Live may lose the set (setlist-controller#213).
  it("a count-in's waiting start ignores a stopped report off its landing", () => {
    const { played, moves, words } = pressed();

    played.fromLive({ kind: 'position', beats: 40 });
    expect(moves).toEqual([]);
    expect(words).toEqual([]);

    played.fromLive({ kind: 'position', beats: 64 });
    expect(moves).toEqual([68]);
    expect(words).toEqual([{ ms: 4000, countIn: true }]);
  });

  it('holds the count-in through a report on the landing while playing, and the count lands on the target by playback', () => {
    const { played, words, jumps } = countingIn();

    // The start's report on the Count Off's locator, then the set's in the count.
    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: 64 });
    expect(played.snapshot()).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
    played.fromLive({ kind: 'position', beats: 68 });
    expect(played.snapshot()).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
    for (let beats = 69; beats < 76; beats += 1) played.fromLive({ kind: 'position', beats });
    expect(played.snapshot()).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
    played.fromLive({ kind: 'position', beats: 76.5 });

    expect(played.snapshot()).toMatchObject({ countIn: false, jump: null });
    // One fade back in, the count-in's, and none for the Count Off the landing sits on.
    expect(words).toEqual([{ ms: 4000, countIn: true }]);
    expect(jumps).toEqual([SONG_2_COUNT_OFF_CUE]);
  });

  // If Live reports the set's beat before the start's landing, an order not yet seen on real Live, the
  // landing report is late, not a move out of the count: Live is still playing the count.
  it('holds the count-in through a report on the landing that comes after the first report in the count', () => {
    const { played } = countingIn();

    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: 68 });
    expect(played.snapshot()).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
    played.fromLive({ kind: 'position', beats: 64 });

    expect(played.snapshot()).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
    for (let beats = 69; beats < 76; beats += 1) played.fromLive({ kind: 'position', beats });
    expect(played.snapshot()).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
    played.fromLive({ kind: 'position', beats: 76.5 });
    expect(played.snapshot()).toMatchObject({ countIn: false, jump: null, now: { song: 2, section: 2 } });
  });

  it('ends the count-in when the playhead moved back onto the landing during the count plays on from there', () => {
    const { played } = countingIn();

    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: 68 });
    played.fromLive({ kind: 'position', beats: 70 });
    played.fromLive({ kind: 'position', beats: 64 });
    played.fromLive({ kind: 'position', beats: 64.1 });

    expect(played.snapshot()).toMatchObject({ countIn: false, jump: null });
  });

  // A lost set leaves Live playing on from the landing, so the first report past it, short of the
  // count, is proof, and the count-in ends.
  it('ends the count-in on a report past the landing while playing, before any report in the count', () => {
    const { played } = countingIn();

    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: 64 });
    played.fromLive({ kind: 'position', beats: 65 });

    expect(played.snapshot()).toMatchObject({ countIn: false, jump: null });
  });
});

// Song 1's End shares beat 16 with song 2's Count Off, the overlap the set builder writes, so the landing of a count-in
// to song 2 sits on song 1's End. The set into the count is lost, so Live plays on from the landing. That move is Live's
// start, not playback carrying song 1 to its End. Live reports no stopped move for the jump, so the start goes once
// COUNT_IN_LANDING_MS passes; the fake Live always reports one, so this drives the controller directly.
describe('a lost count-in set where the song before ends on the landing', () => {
  const SHARED_END_SET: CuePoint[] = [
    { name: '1 - Intro', time: 0 },
    { name: '1 - End', time: 16 },
    { name: '2 - Count Off', time: 16 },
    { name: '2 - Intro', time: 32 },
    { name: '2 - Verse', time: 36 },
    { name: '2 - End', time: 52 },
  ];

  it.each([
    { what: 'on the landing', first: 16 },
    { what: 'a hair past the landing', first: 16.004 },
  ])("never stops Live at the song before's End, with Live's first report $what", ({ first }) => {
    const sent: string[] = [];
    const noop = () => {};
    const clock = manualClock();
    const played = startPlaybackController(
      {
        onChange: noop,
        jump: (cue) => sent.push(`jump ${cue}`),
        continuePlaying: () => sent.push('continue'),
        startPlaying: () => sent.push('start'),
        stopPlaying: () => sent.push('stop'),
        setSongTime: (beat) => sent.push(`set ${beat}`),
        loopOn: noop,
        loopOff: noop,
        setMetronome: noop,
        requestCuePoints: noop,
        renameCuePoint: noop,
        fadeOut: noop,
        fadeIn: noop,
        countOff: noop,
        fireCue: noop,
        stopCue: noop,
        requestClipNames: noop,
        muteGuide: noop,
      },
      clock,
    );
    played.fromLive({ kind: 'connection', connected: true });
    played.fromLive({ kind: 'cue-points', cuePoints: SHARED_END_SET });
    played.fromLive({ kind: 'playing', playing: false });
    // Stopped by hand in song 1's last bar.
    played.fromLive({ kind: 'position', beats: 14 });
    played.fromLive({ kind: 'count-in-length', bars: 2 });
    played.command({ kind: 'set-end-toggle', song: 1, toggle: 'stop' });
    played.command({ kind: 'count-in', song: 2, section: 2 });
    clock.advance(COUNT_IN_LANDING_MS);
    expect(sent).toEqual(['jump 2', 'start', 'set 28']);

    // The landing, reported for the first time while playing, then playback on from it, short of the count.
    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: first });
    played.fromLive({ kind: 'position', beats: 17 });

    expect(played.snapshot()).toMatchObject({ playing: true, countIn: false, jump: null });
    expect(sent).toEqual(['jump 2', 'start', 'set 28']);
  });
});
