import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { PROBE_INTERVAL_MS } from '../src/server/live-bridge.ts';
import { LOST_WHILE_STOPPED_MS, startPlaybackController, type PlaybackController } from '../src/server/playback-controller.ts';
import { COUNT_IN_LANDING_MS } from '../src/shared/abletonosc.ts';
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
const COUNT_OFF = 0;
const INTRO = 1;
const BRIDGE = 3;
const PAD = 4;
const COUNT_OFF_CUE = 0;
const INTRO_CUE = 1;
const VERSE_CUE = 2;
const BRIDGE_CUE = 3;
// Song 2's Verse, the cue a barrier jumps to.
const SONG_2_VERSE_CUE = 7;

// One song in 6/8, whose Count Off is 2 bars of 3 beats.
const SIX_EIGHT_SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 6 },
  { name: '1 - Verse', time: 18 },
  { name: '1 - Bridge', time: 30 },
  { name: '1 - End', time: 42 },
];

// One song with a Count Off of 2 bars and an Intro of 2, so 4 bars before its Verse is before the
// song starts.
const TOP_SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - End', time: 32 },
];

// Song 2's Count Off sits on song 1's End, as an overlap builds it, and its Intro is 1 bar, so 4 bars
// before its Verse is inside song 1.
const CLAMP_OVERLAP_SET: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
  { name: '2 - Count Off', time: 16 },
  { name: '2 - Intro', time: 24 },
  { name: '2 - Verse', time: 28 },
  { name: '2 - End', time: 40 },
];

// Two songs in 3/4, a bar of 3 beats. Song 2's Count Off and Intro are 6 bars, so 2 bars before its
// Verse is inside song 2.
const THREE_FOUR_SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 6 },
  { name: '1 - Verse', time: 18 },
  { name: '1 - End', time: 30 },
  { name: '2 - Count Off', time: 33 },
  { name: '2 - Intro', time: 39 },
  { name: '2 - Verse', time: 51 },
  { name: '2 - End', time: 63 },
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

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;

const JUMP = '/live/song/cue_point/jump';
const CONTINUE = '/live/song/continue_playing';
const START = '/live/song/start_playing';
const STOP = '/live/song/stop_playing';
const SET_TIME = '/live/song/set/current_song_time';
const SET_METRONOME = '/live/song/set/metronome';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const countIn = (section: number) => ({ kind: 'count-in', song: 1, section });
const countingIn = (snapshot: Snapshot) => snapshot.countIn;

// The transport messages the fake Live has received, in order.
function transport() {
  const addresses = new Set([JUMP, CONTINUE, START, STOP, SET_TIME]);
  return (rig?.live.received ?? []).filter((message) => addresses.has(message.address));
}

// The snapshot can reach a client before the OSC reaches the fake Live, so a test that moves the
// clock first waits for Live to hold every jump sent so far.
async function liveHasJumps(count: number) {
  await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(count));
}

// Live takes messages in the order the server sends them, so once it holds a Click press the leader
// sent, it holds everything the server sent before it. The press asks for the metronome Live has, so it
// changes nothing in Live.
async function liveHasAllSent(leader: Client) {
  const before = rig?.received(SET_METRONOME).length ?? 0;
  leader.send({ kind: 'set-metronome', on: rig?.live.metronome() });
  await vi.waitFor(() => expect(rig?.received(SET_METRONOME).length).toBeGreaterThan(before));
}

describe('count in from stopped', () => {
  // A set of the playhead while stopped moves neither Live's start marker nor what start_playing plays
  // from (setlist-controller-archive#619, Live 12.4.16). The jump to the Verse moves the start marker,
  // and once Live reports it, the set straight after start_playing moves the start into the count. Live
  // ignored a set sent in the tick of a jump while stopped and a start_playing on archive#619's set, for
  // a reason not yet known, and honoured it on the contract test set, so the fake Live honours it and no
  // test here can show Live playing from the landing on the one-tick sequence. What guards the wait is
  // the sequence: with the fake Live's replies held, only the jump goes until they are released, and the
  // startWaiting tests below see only the jump until COUNT_IN_LANDING_MS, so a start sent with the jump
  // fails them whatever the fake Live does with the set (setlist-controller#195).
  it("jumps to the section the count starts in, then, once Live reports the jump, starts Live and moves it to the count's first bar together, and shows every client the target as a count-in", async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const producer = await rig.connectProducer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    // Live acts on the press, but its report of the jump waits.
    rig.live.holdReplies();

    leader.send(countIn(BRIDGE));

    // Only the jump goes until Live reports it.
    await liveHasAllSent(leader);
    expect(transport()).toEqual([{ address: JUMP, args: [VERSE_CUE], types: 'i' }]);
    rig.live.releaseReplies();
    await viewer.snapshot((snapshot) => at(24)(snapshot) && !snapshot.playing);

    // Live's count-in setting is None, which counts 1 bar: from beat 36, in the Verse.
    await vi.waitFor(() =>
      expect(transport()).toEqual([
        { address: JUMP, args: [VERSE_CUE], types: 'i' },
        { address: START, args: [], types: '' },
        { address: SET_TIME, args: [36], types: 'f' },
      ]),
    );
    for (const client of [leader, producer, viewer]) {
      const shown = await client.snapshot(countingIn);
      expect(shown.jump).toEqual({ song: 1, section: BRIDGE });
      expect(shown.countIn).toBe(true);
    }

    // Live plays from the count's first bar, and playback carries it onto the Bridge with no further
    // jump.
    const counting = await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 1, section: BRIDGE } });
    rig.live.advance(5 * BEAT_MS);
    const landed = await viewer.snapshot(at(41));
    expect(landed.now?.section).toBe(BRIDGE);
    expect(landed).toMatchObject({ countIn: false, jump: null });
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
  });
});

// Live parked on the Verse's locator, the landing of a count to the Bridge from beat 36: the count-in's
// jump moves nothing, so Live reports nothing, and the start waits COUNT_IN_LANDING_MS.
async function startWaiting() {
  rig = await startRig(SET, { playing: false, position: 24 });
  const viewer = await rig.connectViewer();
  const leader = await rig.connectLeader();
  await leader.snapshot(at(24));
  leader.send(countIn(BRIDGE));
  await viewer.snapshot(countingIn);
  await liveHasAllSent(leader);
  expect(transport()).toEqual([{ address: JUMP, args: [VERSE_CUE], types: 'i' }]);
  return { rig, viewer, leader };
}

describe("a count-in's start with no report of its jump", () => {
  it('goes once COUNT_IN_LANDING_MS has passed, and Live plays the count from its first bar', async () => {
    const { rig, viewer, leader } = await startWaiting();

    rig.clock.advance(COUNT_IN_LANDING_MS - 1);
    await liveHasAllSent(leader);
    expect(transport()).toEqual([{ address: JUMP, args: [VERSE_CUE], types: 'i' }]);
    rig.clock.advance(1);

    await vi.waitFor(() =>
      expect(transport()).toEqual([
        { address: JUMP, args: [VERSE_CUE], types: 'i' },
        { address: START, args: [], types: '' },
        { address: SET_TIME, args: [36], types: 'f' },
      ]),
    );
    await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && snapshot.countIn);
    rig.live.advance(BEAT_MS);
    await viewer.snapshot(at(37));
  });
});

describe("what happens to a count-in's start while it waits for the jump's report", () => {
  it('Stop ends the count-in at once, and no start follows', async () => {
    const { rig, viewer, leader } = await startWaiting();

    leader.send({ kind: 'stop' });
    await vi.waitFor(() => expect(rig.received(STOP)).toHaveLength(1));
    const ended = await viewer.snapshot((snapshot) => !snapshot.countIn);
    expect(ended.jump).toBeNull();
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await liveHasAllSent(leader);

    expect(transport().map(({ address }) => address)).toEqual([JUMP, STOP]);
  });

  it('a tap in another song ends the count-in, and no start follows', async () => {
    const { rig, viewer, leader } = await startWaiting();

    leader.send({ kind: 'jump', song: 2, section: 1 });
    await liveHasJumps(2);
    await viewer.snapshot((snapshot) => !snapshot.countIn && snapshot.jump?.song === 2);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await liveHasAllSent(leader);

    expect(transport().map(({ address, args }) => [address, ...args])).toEqual([
      [JUMP, VERSE_CUE],
      [JUMP, SONG_2_VERSE_CUE],
    ]);
  });

  it("Play from start ends the count-in, and only its own start goes", async () => {
    const { rig, viewer, leader } = await startWaiting();

    leader.send({ kind: 'play-from-start', song: 1 });
    await vi.waitFor(() => expect(rig.received(START)).toHaveLength(1));
    await viewer.snapshot((snapshot) => !snapshot.countIn);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await liveHasAllSent(leader);

    expect(transport().map(({ address, args }) => [address, ...args])).toEqual([[JUMP, VERSE_CUE], [JUMP, COUNT_OFF_CUE], [START]]);
  });

  it('a changed set ends the count-in, and no start follows', async () => {
    const { rig, viewer, leader } = await startWaiting();

    rig.live.setCuePoints(SET.slice(0, 6));
    leader.send({ kind: 'refresh' });
    await viewer.snapshot((snapshot) => !snapshot.countIn && snapshot.set?.songs.length === 1);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await liveHasAllSent(leader);

    expect(transport().map(({ address }) => address)).toEqual([JUMP]);
  });

  it.each([
    { what: 'A tap on the Intro', command: { kind: 'jump', song: 1, section: INTRO }, section: INTRO, cue: INTRO_CUE, lands: 10 },
    { what: 'Previous', command: { kind: 'previous' }, section: 2, cue: VERSE_CUE, lands: 26 },
  ])("$what moves the target, and the start still goes, and Live lands on the new target where the count ends", async ({ command, section, cue, lands }) => {
    const { rig, viewer, leader } = await startWaiting();

    leader.send(command);
    await viewer.snapshot((snapshot) => snapshot.countIn && snapshot.jump?.section === section);
    rig.clock.advance(COUNT_IN_LANDING_MS);

    await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && snapshot.countIn);
    await liveHasJumps(2);
    expect(transport().map(({ address, args }) => [address, ...args])).toEqual([[JUMP, VERSE_CUE], [START], [SET_TIME, 36], [JUMP, cue]]);
    // Across the bar line at 40, where the count ends, by two beats.
    rig.live.advance(6 * BEAT_MS);
    const landed = await viewer.snapshot(at(lands));
    expect(landed.now?.section).toBe(section);
    expect(landed).toMatchObject({ countIn: false, jump: null });
  });

  it('Live lost ends the count-in, and no start goes to Live when it comes back', async () => {
    const { rig, viewer, leader } = await startWaiting();

    await rig.stopLive();
    rig.clock.advance(4000);
    const lost = await viewer.snapshot((snapshot) => snapshot.live === 'not-connected');
    expect(lost).toMatchObject({ countIn: false, jump: null });

    await rig.startLive();
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    await viewer.snapshot((snapshot) => snapshot.live === 'connected' && at(24)(snapshot));
    await rig.advanceConnected(COUNT_IN_LANDING_MS + 1000);
    await leader.flush();

    expect(transport()).toEqual([]);
    expect(viewer.received.at(-1)).toMatchObject({ countIn: false, jump: null, playing: false });
  });

  it('Live started at the laptop ends the count-in, and no start or set follows', async () => {
    const { rig, viewer, leader } = await startWaiting();

    rig.live.setPlaying(true);
    const started = await viewer.snapshot((snapshot) => snapshot.playing);
    expect(started).toMatchObject({ countIn: false, jump: null });
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await liveHasAllSent(leader);

    expect(transport().map(({ address }) => address)).toEqual([JUMP]);
  });

  it('a second Count in is refused, and the first start goes once', async () => {
    const { rig, leader } = await startWaiting();

    leader.send(countIn(BRIDGE));
    await liveHasAllSent(leader);
    expect(transport().map(({ address }) => address)).toEqual([JUMP]);
    rig.clock.advance(COUNT_IN_LANDING_MS);

    await vi.waitFor(() => expect(transport().map(({ address, args }) => [address, ...args])).toEqual([[JUMP, VERSE_CUE], [START], [SET_TIME, 36]]));
  });
});

// A stall runs every tick that fell due, so a tick on the same clock that fell due before the landing
// wait's can end or start the count-in first. The real clock skips an interval cleared earlier in the
// same turn; this drives the controller on the manual clock, whose stall runs it anyway.
describe("the landing wait's tick in a stall that runs an earlier tick first", () => {
  function waiting() {
    const published = { count: 0 };
    const starts: string[] = [];
    const noop = () => {};
    const clock = manualClock();
    const controller = startPlaybackController(
      {
        onChange: () => {
          published.count += 1;
        },
        jump: noop,
        continuePlaying: noop,
        startPlaying: () => starts.push('start'),
        stopPlaying: noop,
        setSongTime: noop,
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
    controller.fromLive({ kind: 'connection', connected: true });
    controller.fromLive({ kind: 'cue-points', cuePoints: SET });
    controller.fromLive({ kind: 'playing', playing: false });
    controller.fromLive({ kind: 'position', beats: 40 });
    return { controller, clock, published, starts };
  }

  it('publishes the start it sends, once', () => {
    const { controller, clock, published, starts } = waiting();
    controller.command({ kind: 'count-in', song: 1, section: BRIDGE });
    published.count = 0;

    clock.stall(COUNT_IN_LANDING_MS + 50);

    expect(starts).toEqual(['start']);
    expect(published.count).toBe(1);
  });

  it.each<[string, (controller: PlaybackController) => void]>([
    ['Live lost', (controller) => controller.fromLive({ kind: 'connection', connected: false })],
    ['Live started at the laptop', (controller) => controller.fromLive({ kind: 'playing', playing: true })],
    ['Stop', (controller) => controller.command({ kind: 'stop' })],
    ["the report of the jump's landing", (controller) => controller.fromLive({ kind: 'position', beats: 24 })],
  ])('publishes nothing of its own once %s in the earlier tick has ended or started the count-in', (_, earlier) => {
    const { controller, clock, published } = waiting();
    let publishedByEarlier = 0;
    const stopEarlier = clock.every(100, () => {
      stopEarlier();
      earlier(controller);
      publishedByEarlier = published.count;
    });
    controller.command({ kind: 'count-in', song: 1, section: BRIDGE });
    published.count = 0;

    clock.stall(COUNT_IN_LANDING_MS + 50);

    expect(publishedByEarlier).toBeGreaterThan(0);
    expect(published.count).toBe(publishedByEarlier);
  });
});

describe("the count's length", () => {
  // Every count starts in the Verse, so the count-in jumps to its locator first. 4 Bars starts on that
  // locator, where start_playing plays from, so no set follows.
  it.each([
    { setting: 'None', countInDuration: 0, set: [{ address: SET_TIME, args: [36], types: 'f' }] },
    { setting: '1 Bar', countInDuration: 1, set: [{ address: SET_TIME, args: [36], types: 'f' }] },
    { setting: '2 Bars', countInDuration: 2, set: [{ address: SET_TIME, args: [32], types: 'f' }] },
    { setting: '4 Bars', countInDuration: 3, set: [] },
  ])("is Live's count-in setting, $setting, counted back from the Bridge", async ({ countInDuration, set }) => {
    rig = await startRig(SET, { playing: false, position: 40, countInDuration });
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    await heardCountIn(rig, leader, 41);

    leader.send(countIn(BRIDGE));

    await vi.waitFor(() =>
      expect(transport()).toEqual([{ address: JUMP, args: [VERSE_CUE], types: 'i' }, { address: START, args: [], types: '' }, ...set]),
    );
  });

  it('follows a change to the setting made while Live is stopped, on the next press', async () => {
    rig = await startRig(SET, { playing: false, position: 40, countInDuration: 3 });
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    await heardCountIn(rig, leader, 41);

    rig.live.setCountInDuration(2);
    await heardCountIn(rig, leader, 42);
    leader.send(countIn(BRIDGE));

    await vi.waitFor(() => expect(rig?.received(SET_TIME).map((message) => message.args)).toEqual([[32]]));
  });
});

describe("the count's start", () => {
  it("is the song's start, the Count Off on beat 0, when the song has fewer bars before the section", async () => {
    rig = await startRig(TOP_SET, { playing: false, position: 20, countInDuration: 3 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(20));
    await heardCountIn(rig, leader, 21);

    leader.send(countIn(2));

    // The count starts on the Count Off's locator, so the jump there is the whole move.
    await vi.waitFor(() => expect(rig?.received(JUMP).map((message) => message.args)).toEqual([[COUNT_OFF_CUE]]));
    expect(rig.received(SET_TIME)).toEqual([]);
    const counting = await viewer.snapshot((snapshot) => at(0)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 1, section: 2 } });
    expect(counting.now?.section).toBe(COUNT_OFF);
  });

  // 4 bars before song 2's Verse would be beat 12, inside song 1. The count starts on song 2's Count
  // Off instead, on song 1's End, and the count-in jumps to song 2's Count Off locator, not song 1's
  // End on the same beat.
  it("never starts inside the song before, when the song's Count Off sits on that song's End", async () => {
    rig = await startRig(CLAMP_OVERLAP_SET, { playing: false, position: 36, countInDuration: 3 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(36));
    await heardCountIn(rig, leader, 37);

    leader.send({ kind: 'count-in', song: 2, section: 2 });

    await vi.waitFor(() => expect(rig?.received(JUMP).map((message) => message.args)).toEqual([[2]]));
    expect(rig.received(SET_TIME)).toEqual([]);
    const counting = await viewer.snapshot((snapshot) => at(16)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
    expect(counting.now).toMatchObject({ song: 2, section: 0 });
  });

  // The playhead has never been in song 2, so the server knows no meter for it, and the count's bars
  // are Live's 3/4 signature: 2 bars of 3 beats before beat 51, not 2 bars of 4.
  it("counts bars of Live's signature into a song whose meter the server has not learned", async () => {
    const signature = { numerator: 3, denominator: 4 };
    rig = await startRig(THREE_FOUR_SET, { playing: false, position: 20, signature, countInDuration: 2 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    // Song 1's Verse in 4 bars shows the server has Live's signature.
    await leader.snapshot((snapshot) => at(20)(snapshot) && snapshot.now?.bars === 4);
    await heardCountIn(rig, leader, 21);

    leader.send({ kind: 'count-in', song: 2, section: 2 });

    // The count starts in song 2's Intro, on beat 39.
    await vi.waitFor(() => expect(rig?.received(SET_TIME).map((message) => message.args)).toEqual([[45]]));
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[5]]);
    const counting = await viewer.snapshot((snapshot) => at(45)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 2, section: 2 } });
  });
});

describe('the landing', () => {
  it.each([
    { meter: '4/4', set: SET, signature: { numerator: 4, denominator: 4 }, bar: 4, bridge: 40, bridgeBars: 2, verse: 2 },
    { meter: '6/8', set: SIX_EIGHT_SET, signature: { numerator: 6, denominator: 8 }, bar: 3, bridge: 30, bridgeBars: 4, verse: 2 },
  ])("Live plays the 2 bars before the target and lands on its downbeat by playback, with no jump past the count-in's own, in $meter", async ({ set, signature, bar, bridge, bridgeBars, verse }) => {
    rig = await startRig(set, { playing: false, position: bridge, signature, countInDuration: 2 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    // The Bridge's bar count shows the server has Live's signature.
    await leader.snapshot((snapshot) => at(bridge)(snapshot) && snapshot.now?.bars === bridgeBars);
    await heardCountIn(rig, leader, bridge + 1);
    const from = bridge - 2 * bar;

    leader.send(countIn(BRIDGE));
    await leader.snapshot((snapshot) => at(from)(snapshot) && snapshot.playing);

    // Half a bar at a time through both bars of the count, in the Verse, and into its last bar,
    // where a jump to the Count Off's end once went.
    for (let beats = from + bar / 2; beats < bridge; beats += bar / 2) {
      rig.live.advance((bar / 2) * BEAT_MS);
      const counting = await viewer.snapshot(at(beats));
      expect(counting.now?.section).toBe(verse);
      expect(counting).toMatchObject({ countIn: true, jump: { song: 1, section: BRIDGE } });
    }
    // The probe goes to Live after anything the server sent on those reports.
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);

    // Across the Bridge's downbeat by a beat, and on from there.
    rig.live.advance((bar / 2 + 1) * BEAT_MS);
    for (const client of [leader, viewer]) {
      const landed = await client.snapshot(at(bridge + 1));
      expect(landed.now?.section).toBe(BRIDGE);
      expect(landed).toMatchObject({ countIn: false, jump: null });
    }
    rig.live.advance(BEAT_MS);
    expect((await viewer.snapshot(at(bridge + 2))).now?.section).toBe(BRIDGE);
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
  });

  it("lands on the first report inside the target when none came in the count's last bar", async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));

    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && snapshot.countIn);
    rig.live.advance(5.5 * BEAT_MS);

    const landed = await viewer.snapshot(at(41.5));
    expect(landed.now?.section).toBe(BRIDGE);
    expect(landed).toMatchObject({ countIn: false, jump: null });
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
  });
});

// A target the leader moves the count-in to needs a jump, which goes to Live in the count's last bar.
// The #101 spec: a jump sent too late lands on the following bar line, as a late tap does.
describe("the jump to a target the leader moved the count-in to", () => {
  // A 2-bar count to the Bridge, from beat 32, moved to the Intro in its first bar, before any report
  // in its last bar, which starts on beat 36.
  async function movedToTheIntro() {
    rig = await startRig(SET, { playing: false, position: 40, countInDuration: 2 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    await heardCountIn(rig, leader, 41);
    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => at(32)(snapshot) && snapshot.playing && snapshot.countIn);
    rig.live.advance(3.5 * BEAT_MS);
    await viewer.snapshot(at(35.5));
    leader.send({ kind: 'jump', song: 1, section: INTRO });
    await viewer.snapshot((snapshot) => snapshot.countIn && snapshot.jump?.section === INTRO);
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    // The count-in's own jump to the Verse, which holds the count, and none to the Intro yet.
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
    return { rig, viewer };
  }

  it("is sent on the first report past the count when none came in its last bar, and lands on the next bar line", async () => {
    const { rig, viewer } = await movedToTheIntro();

    // No report across the whole of the count's last bar: the next one is half a beat into the Bridge.
    rig.live.advance(5 * BEAT_MS);
    const late = await viewer.snapshot(at(40.5));
    await liveHasJumps(2);
    expect(late).toMatchObject({ countIn: true, jump: { song: 1, section: INTRO } });
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE], [INTRO_CUE]]);

    // Live makes it on the bar line at beat 44, and plays on in the Intro.
    rig.live.advance(4 * BEAT_MS);
    const landed = await viewer.snapshot(at(8.5));
    expect(landed.now?.section).toBe(INTRO);
    expect(landed).toMatchObject({ countIn: false, jump: null });
  });

  // The late send above holds for one bar past the count, and no more. A report an eighth of a beat
  // short of that bar's end still holds the count-in, and sends its jump.
  it('holds a count-in, and sends its jump, on a first report just short of the bar after the count', async () => {
    const { rig, viewer } = await movedToTheIntro();

    rig.live.advance(8.375 * BEAT_MS);
    const short = await viewer.snapshot(at(43.875));
    await liveHasJumps(2);

    expect(short).toMatchObject({ countIn: true, jump: { song: 1, section: INTRO } });
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE], [INTRO_CUE]]);
  });

  // A first report an eighth of a beat past the bar after the count, in the Bridge, is the playhead
  // moved away, so the count-in ends with no jump.
  it('ends a count-in, with no jump to the target, on the first report past the bar after the count', async () => {
    const { rig, viewer } = await movedToTheIntro();

    rig.live.advance(8.625 * BEAT_MS);
    const past = await viewer.snapshot(at(44.125));
    await rig.advanceConnected(PROBE_INTERVAL_MS);

    expect(past).toMatchObject({ countIn: false, jump: null });
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
  });

  // The set to the count's start is lost, and no report has come yet to tell: Live plays on from the
  // Verse's locator, where the count-in's jump left the playhead. A tap to a new target in that gap
  // sends no jump at once from the stale position, which would cut the count.
  it("is not sent for a target tapped before the first report after a lost move to the count's start", async () => {
    rig = await startRig(SET, { playing: false, position: 48 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(48));

    rig.live.loseNext(SET_TIME);
    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => snapshot.playing && snapshot.countIn);
    await vi.waitFor(() => expect(rig?.live.lost.filter(({ address }) => address === SET_TIME)).toHaveLength(1));
    leader.send({ kind: 'jump', song: 1, section: 2 });
    await rig.advanceConnected(PROBE_INTERVAL_MS);

    // The count-in's own jump to the Verse, and none for the tap on it.
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
  });
});

describe('a count-in the playhead is moved out of', () => {
  it('ends once the playhead is moved into another song during the count', async () => {
    rig = await startRig(SET, { playing: false, position: 48 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(48));

    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && snapshot.countIn);
    rig.live.advance(2 * BEAT_MS);
    await viewer.snapshot(at(38));
    rig.live.setPosition(72);
    const moved = await viewer.snapshot(at(72));
    await rig.advanceConnected(PROBE_INTERVAL_MS);

    expect(moved).toMatchObject({ countIn: false, jump: null });
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
  });

  it('ends once the playhead is moved to before the count, into its own Count Off, during the count', async () => {
    const before: CuePoint[] = [
      { name: '1 - Intro', time: 0 },
      { name: '1 - End', time: 16 },
      { name: '2 - Count Off', time: 24 },
      { name: '2 - Intro', time: 32 },
      { name: '2 - Verse', time: 40 },
      { name: '2 - End', time: 56 },
    ];
    rig = await startRig(before, { playing: false, position: 48 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(48));

    leader.send({ kind: 'count-in', song: 2, section: 2 });
    await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && snapshot.countIn);
    rig.live.advance(2 * BEAT_MS);
    await viewer.snapshot(at(38));
    rig.live.setPosition(26);
    const moved = await viewer.snapshot(at(26));
    rig.live.advance(4 * BEAT_MS);
    const later = await viewer.snapshot(at(30));
    await rig.advanceConnected(PROBE_INTERVAL_MS);

    expect(moved).toMatchObject({ countIn: false, jump: null });
    expect(later).toMatchObject({ countIn: false, jump: null });
    // The count-in's own jump to song 2's Intro, which holds the count.
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[3]]);
  });
});

describe('a refused count-in', () => {
  // A jump to song 2's Verse reaches Live after anything the server sent it before, so once Live holds
  // that jump, it holds all Live will get of the press before it. The barrier itself is the only
  // transport message Live may hold, and no client may ever have seen a count-in.
  async function sentNothingBefore(leader: Client, ...clients: Client[]) {
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send({ kind: 'jump', song: 2, section: 1 });
    await vi.waitFor(() => expect(rig?.received(JUMP).length).toBeGreaterThan(0));
    expect(transport()).toEqual([{ address: JUMP, args: [SONG_2_VERSE_CUE], types: 'i' }]);
    for (const client of [leader, ...clients]) {
      await client.snapshot((snapshot) => snapshot.jump?.song === 2 || snapshot.now?.song === 2);
      expect(client.received.some((snapshot) => snapshot.countIn || snapshot.jump?.song === 1)).toBe(false);
    }
  }

  it('is refused while Live plays', async () => {
    rig = await startRig(SET, { playing: true, position: 40 });
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));

    leader.send(countIn(BRIDGE));

    await sentNothingBefore(leader);
  });

  // Live acts on the Play, but its report of the start waits, so the server still sees a stopped Live.
  it('is refused while a Play waits for Live to report its start', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    rig.live.holdReplies();

    leader.send({ kind: 'play' });
    leader.send(countIn(BRIDGE));
    await liveHasAllSent(leader);

    expect(transport().map(({ address }) => address)).toEqual([CONTINUE]);
  });

  it.each([
    { what: 'End', command: { kind: 'count-in', song: 1, section: 'end' } },
    { what: 'an index past the last section', command: { kind: 'count-in', song: 1, section: 5 } },
    { what: 'a Pad', command: { kind: 'count-in', song: 1, section: PAD } },
    { what: 'a song with no Count Off', command: { kind: 'count-in', song: 2, section: 1 } },
    { what: 'a song not in the set', command: { kind: 'count-in', song: 9, section: 2 } },
  ])('is refused on $what', async ({ command }) => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));

    leader.send(command);

    await sentNothingBefore(leader, viewer);
  });

  it('is refused from a viewer socket', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));

    viewer.send(countIn(BRIDGE));
    await viewer.flush();

    await sentNothingBefore(leader, viewer);
  });

  it('is refused while Live is not connected, so none is held when it comes back', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    await rig.stopLive();
    rig.clock.advance(4000);
    await leader.snapshot((snapshot) => snapshot.live === 'not-connected');
    const lost = leader.received.length;

    leader.send(countIn(BRIDGE));
    await leader.flush();
    await rig.startLive();
    rig.clock.advance(1000);
    await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= lost && at(40)(snapshot));

    await sentNothingBefore(leader);
  });
});

describe('a count-in to the top of the song', () => {
  // What Live receives of a press from stopped on the Bridge, the transport and the loop, and every
  // snapshot after it, on a rig of its own.
  async function pressed(command: unknown) {
    rig = await startRig(SET, { playing: false, position: 40, loop: { on: true, start: 40, length: 8 } });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(40)(snapshot) && snapshot.loop !== null);
    const before = viewer.received.length;

    leader.send(command);
    await viewer.snapshot((snapshot) => snapshot.playing && snapshot.position === 0);
    // The barrier of a refused count-in: Live holds every message the press sent before it.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send({ kind: 'jump', song: 2, section: 1 });
    await vi.waitFor(() => expect(rig?.received(JUMP).at(-1)?.args).toEqual([SONG_2_VERSE_CUE]));
    const messages = (rig.live.received ?? [])
      .filter(
        (message) =>
          message.address === JUMP ||
          message.address === START ||
          message.address === CONTINUE ||
          message.address === SET_TIME ||
          message.address.startsWith('/live/song/set/loop'),
      )
      .map(({ address, args }) => ({ address, args }));
    const snapshots = viewer.received.slice(before);
    await rig.close();
    rig = undefined;
    return { messages, snapshots };
  }

  it.each([
    { what: 'the Count Off', section: COUNT_OFF },
    { what: 'the Intro', section: INTRO },
  ])('on $what sends Live what Play from start sends, and holds no count-in', async ({ section }) => {
    const playFromStart = await pressed({ kind: 'play-from-start', song: 1 });
    const counted = await pressed(countIn(section));

    expect(counted.messages).toEqual(playFromStart.messages);
    // Play from start's own: the loop off, the jump to the first locator, the start, and the barrier.
    expect(counted.messages.filter((message) => message.address === JUMP || message.address === START)).toEqual([
      { address: JUMP, args: [COUNT_OFF_CUE] },
      { address: START, args: [] },
      { address: JUMP, args: [SONG_2_VERSE_CUE] },
    ]);
    expect(counted.snapshots.some((snapshot) => snapshot.countIn || snapshot.jump?.song === 1)).toBe(false);
  });

  // No count-in is held here, so only the start Live has not reported yet can refuse the second press.
  // Read at the controller's outputs, with no report from Live between the presses.
  it('sends Live nothing for a second Count in before Live reports the start the first one sent', () => {
    const sent: string[] = [];
    const noop = () => {};
    const controller = startPlaybackController(
      {
        onChange: noop,
        jump: (cue) => sent.push(`jump ${cue}`),
        continuePlaying: () => sent.push('continue'),
        startPlaying: () => sent.push('start'),
        stopPlaying: () => sent.push('stop'),
        setSongTime: (beats) => sent.push(`set time ${beats}`),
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
      manualClock(),
    );
    controller.fromLive({ kind: 'connection', connected: true });
    controller.fromLive({ kind: 'cue-points', cuePoints: SET });
    controller.fromLive({ kind: 'playing', playing: false });
    controller.fromLive({ kind: 'position', beats: 8 });

    controller.command({ kind: 'count-in', song: 1, section: INTRO });
    expect(controller.snapshot()).toMatchObject({ playing: false, starting: true });
    controller.command({ kind: 'count-in', song: 1, section: INTRO });

    expect(sent).toEqual([`jump ${COUNT_OFF_CUE}`, 'start']);
  });
});

describe('Play during a count-in', () => {
  it('sends Live nothing while the count-in waits for Live to report its start', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    rig.live.holdReplies();
    leader.send(countIn(BRIDGE));
    await viewer.snapshot(countingIn);

    leader.send({ kind: 'play' });
    // A jump to song 2's Verse reaches Live after anything the Play sent it.
    leader.send({ kind: 'jump', song: 2, section: 1 });
    await vi.waitFor(() => expect(rig?.received(JUMP).at(-1)?.args).toEqual([SONG_2_VERSE_CUE]));

    expect(rig.received(CONTINUE)).toEqual([]);
  });
});

describe('the lost-jump timer', () => {
  it('never clears a count-in, before Live reports the start or while it plays', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    // Live acts on the press, but its reports wait, as AbletonOSC's tick makes them.
    rig.live.holdReplies();

    leader.send(countIn(BRIDGE));
    await viewer.snapshot(countingIn);
    // With no report of the jump, the start goes once COUNT_IN_LANDING_MS has passed, on the way.
    await liveHasJumps(1);
    const held = viewer.received.length - 1;
    await rig.advanceConnected(LOST_WHILE_STOPPED_MS + 500);
    await leader.flush();
    expect(viewer.received.slice(held).every((snapshot) => snapshot.countIn && snapshot.jump?.section === BRIDGE)).toBe(true);

    rig.live.releaseReplies();
    await viewer.snapshot((snapshot) => snapshot.playing && snapshot.position === 36);
    await rig.advanceConnected(2 * LOST_WHILE_STOPPED_MS);
    await leader.flush();
    const after = viewer.received.slice(held);
    expect(after.every((snapshot) => snapshot.countIn && snapshot.jump?.section === BRIDGE)).toBe(true);
    expect(after.at(-1)).toMatchObject({ playing: true, countIn: true, jump: { song: 1, section: BRIDGE } });
  });

  // A 2-bar count, from beat 32, lasts 8 beats.
  it('ends a count-in whose start never reached Live once its whole count would have played', async () => {
    rig = await startRig(SET, { playing: false, position: 40, countInDuration: 2 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    await heardCountIn(rig, leader, 41);
    rig.live.loseNext(START);

    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => snapshot.countIn && snapshot.position === 32);
    await rig.advanceConnected(8 * BEAT_MS - 500);
    await leader.flush();
    expect(viewer.received.at(-1)).toMatchObject({ playing: false, countIn: true, jump: { song: 1, section: BRIDGE } });

    await rig.advanceConnected(1000);
    await leader.flush();
    expect(viewer.received.at(-1)).toMatchObject({ playing: false, countIn: false, jump: null });
  });

  // A stopped Live reports nothing for a Stop, so the count-in ends once the stop's report would
  // have come, not when its count would have played.
  it('ends a count-in whose start never reached Live a second after the leader presses Stop', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    rig.live.loseNext(START);

    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => snapshot.countIn && snapshot.position === 36);
    leader.send({ kind: 'stop' });
    // The server's clock moves only once the press has reached it.
    await vi.waitFor(() => expect(rig?.received(STOP)).toHaveLength(1));
    await rig.advanceConnected(1500);
    await leader.flush();

    expect(viewer.received.at(-1)).toMatchObject({ playing: false, countIn: false, jump: null });
  });

  it('plays on as an ordinary start when Live reports the start only after its count would have played', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    rig.live.holdReplies();

    leader.send(countIn(BRIDGE));
    await viewer.snapshot(countingIn);
    await liveHasJumps(1);
    await rig.advanceConnected(4 * BEAT_MS + 1000);
    await leader.flush();
    expect(viewer.received.at(-1)).toMatchObject({ countIn: false, jump: null });

    rig.live.releaseReplies();
    await viewer.snapshot((snapshot) => snapshot.playing);
    await leader.flush();
    expect(viewer.received.at(-1)).toMatchObject({ playing: true, countIn: false, jump: null });
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
    expect(rig.received(SET_TIME).map((message) => message.args)).toEqual([[36]]);
  });
});

describe("the wait for a count-in's start, into a song at another tempo", () => {
  // Live is stopped in song 1 at 120 BPM, and song 2 is at 60, so a count into it lasts twice as long as
  // the same beats at the tempo Live had before the move. Live reports the jump, then the new tempo, and
  // the start is lost, so nothing but the wait for the count's length ends the count-in. 1 Bar before song
  // 2's Bridge is inside its Verse, so its start waits for the jump's report; 2 Bars is on the Verse's
  // locator, so its start goes with the jump.
  function pressedInto(bars: number) {
    const noop = () => {};
    const clock = manualClock();
    const starts: string[] = [];
    const controller = startPlaybackController(
      {
        onChange: noop,
        jump: noop,
        continuePlaying: noop,
        startPlaying: () => starts.push('start'),
        stopPlaying: noop,
        setSongTime: noop,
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
    controller.fromLive({ kind: 'connection', connected: true });
    controller.fromLive({ kind: 'cue-points', cuePoints: OVERLAP_SET });
    controller.fromLive({ kind: 'playing', playing: false });
    controller.fromLive({ kind: 'tempo', bpm: 120 });
    controller.fromLive({ kind: 'position', beats: 4 });
    controller.fromLive({ kind: 'count-in-length', bars });

    controller.command({ kind: 'count-in', song: 2, section: 3 });
    controller.fromLive({ kind: 'position', beats: 32 });
    controller.fromLive({ kind: 'tempo', bpm: 60 });
    return { controller, clock, starts };
  }

  it.each([
    { what: '1 bar, whose start waits for the jump', bars: 1, countMs: 4000 },
    { what: '2 bars, whose start goes with the jump', bars: 2, countMs: 8000 },
  ])("lasts the whole count at that song's tempo, for $what", ({ bars, countMs }) => {
    const { controller, clock, starts } = pressedInto(bars);

    clock.advance(countMs - 500);
    expect(starts).toEqual(['start']);
    expect(controller.snapshot()).toMatchObject({ playing: false, countIn: true, jump: { song: 2, section: 3 } });

    clock.advance(1000);
    expect(controller.snapshot()).toMatchObject({ playing: false, countIn: false, jump: null });
  });
});

describe('the auto-stop', () => {
  // A 4-bar count: to song 1's Bridge from its Verse, and to song 2's Verse from its Count Off, which
  // sits on song 1's End.
  it.each([
    { what: 'a song of its own', set: SET, song: 1, section: 3, from: 24, target: 40 },
    { what: "a Count Off on the previous song's End, set to stop", set: OVERLAP_SET, song: 2, section: 2, from: 16, target: 32 },
  ])('does not fire during the count, and fires at End after the landing, for $what', async ({ set, song, section, from, target }) => {
    rig = await startRig(set, { playing: false, position: 40, countInDuration: 3 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    await heardCountIn(rig, leader, 41);
    // Song 1 stops at its End, on the overlap too, where it would start on Continue.
    leader.send({ kind: 'set-end-toggle', song: 1, toggle: 'stop' });
    await leader.snapshot((snapshot) => snapshot.endToggles[1] === 'stop' && snapshot.endToggles[song] === 'stop');

    leader.send({ kind: 'count-in', song, section });
    await viewer.snapshot((snapshot) => at(from)(snapshot) && snapshot.playing);

    // Two beats at a time, less than a bar, as playback reports it: through the count, which a stop
    // would halt, onto the target by playback, and on to End at 56.
    for (let beats = from + 2; beats < 56; beats += 2) {
      rig.live.advance(2 * BEAT_MS);
      const shown = await viewer.snapshot((snapshot) => at(beats)(snapshot) && snapshot.playing);
      expect(shown.countIn).toBe(beats < target);
    }
    expect(rig.received(STOP)).toEqual([]);
    rig.live.advance(2 * BEAT_MS);
    await vi.waitFor(() => expect(rig?.received(STOP)).toHaveLength(1));
    await viewer.snapshot((snapshot) => at(56)(snapshot) && !snapshot.playing);
  });
});

describe('a count-in that ends before it lands', () => {
  async function counting() {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    leader.send(countIn(BRIDGE));
    await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing && snapshot.countIn);
    rig.live.advance(2 * BEAT_MS);
    await viewer.snapshot(at(38));
    return { rig, viewer, leader };
  }

  it('ends when Live is lost', async () => {
    const { rig, viewer } = await counting();

    await rig.stopLive();
    rig.clock.advance(4000);

    const lost = await viewer.snapshot((snapshot) => snapshot.live === 'not-connected');
    expect(lost.jump).toBeNull();
    expect(lost.countIn).toBe(false);
  });

  it('ends when Live is stopped at the laptop, with no jump sent', async () => {
    const { rig, viewer } = await counting();

    const before = viewer.received.length;
    rig.live.setPlaying(false);

    const stopped = await viewer.snapshot((snapshot) => viewer.received.indexOf(snapshot) >= before && !snapshot.playing);
    expect(stopped.jump).toBeNull();
    expect(stopped.countIn).toBe(false);
  });

  it('ends when Live is stopped at the laptop after the jump to a target the leader moved it to is sent', async () => {
    const { rig, viewer, leader } = await counting();
    leader.send({ kind: 'jump', song: 1, section: INTRO });
    await liveHasJumps(1);

    const before = viewer.received.length;
    rig.live.setPlaying(false);

    const stopped = await viewer.snapshot((snapshot) => viewer.received.indexOf(snapshot) >= before && !snapshot.playing);
    expect(stopped.jump).toBeNull();
    expect(stopped.countIn).toBe(false);
  });

});

// AbletonOSC takes the set of the playhead to the count's start over UDP, so it can be lost while the
// jump and start_playing still reach Live, which then plays on from the Verse's locator, where the
// count-in's jump moved its start marker. A report past that landing while Live plays, before any
// report in the count, is proof of that, and ends the count-in, so the mark comes down and the stop at
// End still fires.
describe("a count-in whose move to the count's start is lost", () => {
  it.each([
    { what: 'stopped before the target, on the Verse', from: 24 },
    { what: 'stopped on the target, the Bridge', from: 40 },
    { what: 'stopped after the target, on the Pad', from: 48 },
  ])('ends on the first report past the landing, and Live stops at End, $what', async ({ from }) => {
    rig = await startRig(SET, { playing: false, position: from });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(from));
    leader.send({ kind: 'set-end-toggle', song: 1, toggle: 'stop' });
    await leader.snapshot((snapshot) => snapshot.endToggles[1] === 'stop');

    rig.live.loseNext(SET_TIME);
    leader.send(countIn(BRIDGE));
    // A Live already on the Verse reports no move, so the start goes once COUNT_IN_LANDING_MS has
    // passed; elsewhere it has gone on the jump's report already.
    await liveHasJumps(1);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await viewer.snapshot((snapshot) => at(24)(snapshot) && snapshot.playing && snapshot.countIn);
    await vi.waitFor(() => expect(rig?.live.lost.filter(({ address }) => address === SET_TIME)).toHaveLength(1));

    rig.live.advance(2 * BEAT_MS);
    const ended = await viewer.snapshot(at(26));
    expect(ended.jump).toBeNull();
    expect(ended.countIn).toBe(false);

    // Two beats at a time, less than a bar, as playback reports it, on to song 1's End at 56. Plain
    // playback into the Bridge is no landing, so nothing waits and no page reads a count-in.
    for (let beats = 28; beats < 56; beats += 2) {
      rig.live.advance(2 * BEAT_MS);
      const shown = await viewer.snapshot(at(beats));
      expect(shown.jump).toBeNull();
      expect(shown.countIn).toBe(false);
    }
    expect(rig.received(STOP)).toEqual([]);
    rig.live.advance(2 * BEAT_MS);
    await vi.waitFor(() => expect(rig?.received(STOP)).toHaveLength(1));
    await viewer.snapshot((snapshot) => at(56)(snapshot) && !snapshot.playing);
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[VERSE_CUE]]);
  });
});

// The count-in's jump while stopped is lost too, as a UDP datagram may be. Live's start marker stays
// where its last start began, the Intro here, and start_playing plays from there. No report of the
// jump comes, so the start goes once COUNT_IN_LANDING_MS has passed. The fake Live reports the start's
// move before the start, so the server still has Live stopped when it comes, which is no proof. The set
// straight after the start moves Live into the count, and the count lands on the target by playback.
describe("a count-in whose jump to the count's section is lost", () => {
  it('plays the count from the set, lands on the target by playback, and leaves nothing waiting', async () => {
    rig = await startRig(SET, { playing: true, position: 8 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(8));
    // Live played from the Intro and stopped on the Pad, so its start marker is the Intro's locator.
    rig.live.advance(40 * BEAT_MS);
    await viewer.snapshot(at(48));
    rig.live.setPlaying(false);
    await viewer.snapshot((snapshot) => at(48)(snapshot) && !snapshot.playing);

    rig.live.loseNext(JUMP);
    leader.send(countIn(BRIDGE));
    await vi.waitFor(() => expect(rig?.live.lost.map(({ address }) => address)).toEqual([JUMP]));
    expect(rig.received(START)).toEqual([]);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    const counting = await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 1, section: BRIDGE } });

    rig.live.advance(5 * BEAT_MS);
    const landed = await viewer.snapshot(at(41));
    expect(landed.now?.section).toBe(BRIDGE);
    expect(landed).toMatchObject({ countIn: false, jump: null });
    await rig.advanceConnected(PROBE_INTERVAL_MS);
    await leader.flush();
    expect(viewer.received.at(-1)).toMatchObject({ countIn: false, jump: null });
    expect(rig.received(JUMP)).toEqual([]);
  });
});

// A tap while stopped moves Live at once, and the report of the move can still be on its way when
// Count in is pressed. That report reaches the server while it still has Live stopped, so it is no
// proof a move to the count's start was lost: Live is counting. The count-in's own jump to the Verse,
// which holds its count, follows the tap's.
describe('a count-in pressed while the report of a tap is still on its way', () => {
  it.each([
    { what: "song 1's Verse", tap: { song: 1, section: 2 }, cue: 2 },
    { what: "song 2's Intro", tap: { song: 2, section: 0 }, cue: 6 },
  ])('holds, and Live lands on the target where the count ends, after a tap on $what', async ({ tap, cue }) => {
    rig = await startRig(SET, { playing: false, position: 48 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(48));
    // Live acts on everything at once, but its reports wait, as AbletonOSC's tick makes them.
    rig.live.holdReplies();

    leader.send({ kind: 'jump', ...tap });
    await vi.waitFor(() => expect(rig?.received(JUMP).map((message) => message.args)).toEqual([[cue]]));
    leader.send(countIn(BRIDGE));
    await viewer.snapshot(countingIn);
    // Live's reports wait, so the start goes once COUNT_IN_LANDING_MS has passed.
    await liveHasJumps(2);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await vi.waitFor(() => expect(rig?.received(SET_TIME).map((message) => message.args)).toEqual([[36]]));

    // The tap's report arrives first, then the count's start's and the start's.
    rig.live.releaseReplies();
    const counting = await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 1, section: BRIDGE } });

    rig.live.advance(2 * BEAT_MS);
    await viewer.snapshot(at(38));
    rig.live.advance(3 * BEAT_MS);
    const landed = await viewer.snapshot(at(41));
    expect(landed.now?.section).toBe(BRIDGE);
    expect(landed).toMatchObject({ countIn: false, jump: null });
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[cue], [VERSE_CUE]]);
  });

  // Live stopped on the Bridge. Tap the Verse, tap the Bridge again, and press Count in to the Bridge,
  // all within one report round trip. The replies arrive 24, 40, 24 for the count-in's jump, and 36,
  // and the stale one of the tap back to the Bridge moves the playhead forward into the count-in's own
  // target.
  it('holds a count-in whose target is the section a stale tap report moves the playhead forward into', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    rig.live.holdReplies();

    leader.send({ kind: 'jump', song: 1, section: 2 });
    await vi.waitFor(() => expect(rig?.received(JUMP).map((message) => message.args)).toEqual([[2]]));
    leader.send({ kind: 'jump', song: 1, section: BRIDGE });
    await vi.waitFor(() => expect(rig?.received(JUMP).map((message) => message.args)).toEqual([[2], [BRIDGE_CUE]]));
    leader.send(countIn(BRIDGE));
    await liveHasJumps(3);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await vi.waitFor(() => expect(rig?.received(SET_TIME).map((message) => message.args)).toEqual([[36]]));
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[2], [BRIDGE_CUE], [VERSE_CUE]]);

    rig.live.releaseReplies();
    const counting = await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 1, section: BRIDGE } });
  });

  // The backward form. Live stopped on the Bridge. Tap the Pad, tap the Bridge again, and press Count
  // in to the Bridge. The replies arrive 48, 40, 24 for the count-in's jump, and 36.
  it('holds a count-in whose target a stale tap report moves the playhead back into from later', async () => {
    rig = await startRig(SET, { playing: false, position: 40 });
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await leader.snapshot(at(40));
    rig.live.holdReplies();

    leader.send({ kind: 'jump', song: 1, section: PAD });
    await vi.waitFor(() => expect(rig?.received(JUMP).map((message) => message.args)).toEqual([[4]]));
    leader.send({ kind: 'jump', song: 1, section: BRIDGE });
    await vi.waitFor(() => expect(rig?.received(JUMP).map((message) => message.args)).toEqual([[4], [BRIDGE_CUE]]));
    leader.send(countIn(BRIDGE));
    await liveHasJumps(3);
    rig.clock.advance(COUNT_IN_LANDING_MS);
    await vi.waitFor(() => expect(rig?.received(SET_TIME).map((message) => message.args)).toEqual([[36]]));
    expect(rig.received(JUMP).map((message) => message.args)).toEqual([[4], [BRIDGE_CUE], [VERSE_CUE]]);

    rig.live.releaseReplies();
    const counting = await viewer.snapshot((snapshot) => at(36)(snapshot) && snapshot.playing);
    expect(counting).toMatchObject({ countIn: true, jump: { song: 1, section: BRIDGE } });
  });
});
