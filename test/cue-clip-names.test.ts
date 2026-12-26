import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint, Track } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { PROBE_INTERVAL_MS } from '../src/server/live-bridge.ts';
import { CUE_CLIPS_READ_MS, startPlaybackController } from '../src/server/playback-controller.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, startRig, type Client, type Rig } from './harness.ts';

// The controller finds each spoken cue's clip by its name on the CUES track, `<song number> -
// <section>`, which the build gives it, and reads those names with the set. A locator added, renamed
// or deleted in Live after the build leaves the clips where the build put them, so each tap still
// plays its own section's call, or no call with the guide left on, and never another section's.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// Two songs in 4/4 at 120 BPM, as the build wrote their locators.
const BUILT: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - Bridge', time: 48 },
  { name: '1 - End', time: 64 },
  { name: '2 - Count Off (Song Two)', time: 72 },
  { name: '2 - Verse', time: 80 },
  { name: '2 - Chorus', time: 96 },
  { name: '2 - Ending', time: 112 },
  { name: '2 - End', time: 120 },
];

// The CUES track's clips as the build laid them out for BUILT, one per scene, the last scene empty.
// Written out here, so the test never agrees with the controller by calling the same rule.
const CLIPS = ['1 - Intro', '1 - Verse', '1 - Chorus', '1 - Bridge', '2 - Verse', '2 - Chorus', '2 - Ending', null];
const BRIDGE_SLOT = 3;
const SONG_2_VERSE_SLOT = 4;
const SONG_2_ENDING_SLOT = 6;

// GUIDE first, the click second, CUES third, as in Live's list.
const GUIDE = 0;
const CUES = 2;
const tracks = (clips: (string | null)[] = CLIPS): Track[] => [
  { name: 'GUIDE', grouped: false, volume: 1 },
  { name: 'MT CLICK', grouped: false, volume: 1 },
  { name: 'CUES', grouped: false, volume: 1, clips },
];

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;
const SET_POLL_MS = 5000;

const JUMP = '/live/song/cue_point/jump';
const FIRE = '/live/clip_slot/fire';
const SET_MUTE = '/live/track/set/mute';
const CLIP_NAMES = '/live/track/get/clips/name';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const tap = (section: number, song = 1) => ({ kind: 'jump', song, section });
const jumps = () => (rig?.received(JUMP) ?? []).map(({ args }) => args[0]);
const fires = () => (rig?.received(FIRE) ?? []).map(({ args }) => args);
const guideMutes = () => (rig?.received(SET_MUTE) ?? []).filter(({ args }) => args[0] === GUIDE && args[1] === 1);

// BUILT with a locator added, renamed or deleted at the laptop after the build.
const without = (name: string) => BUILT.filter((cuePoint) => cuePoint.name !== name);
const renamed = (from: string, to: string) => BUILT.map((cuePoint) => (cuePoint.name === from ? { ...cuePoint, name: to } : cuePoint));
const added = (cuePoint: CuePoint) => [...BUILT, cuePoint].sort((a, b) => a.time - b.time);

// Every report the server sent so far has reached the fake Live, and its answers the server.
async function settled(): Promise<void> {
  await rig?.advanceConnected(PROBE_INTERVAL_MS);
}

// A rig with `cuePoints` in Live and Live playing from `position`, the CUES track and its clips read,
// and a leader connected.
async function playingFrom(position: number, cuePoints: CuePoint[], clips = CLIPS): Promise<Client> {
  rig = await startRig(cuePoints, { playing: true, position, tracks: tracks(clips) });
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && snapshot.cuesTrack === 'found');
  return leader;
}

describe('a locator added in Live after the build', () => {
  // A Verse 2 before song 1's Bridge, which the build gave no clip.
  const SET = added({ name: '1 - Verse 2', time: 40 });
  // Song 1's sections now: Count Off 0, Intro 1, Verse 2, Chorus 3, Verse 2 4, Bridge 5.
  const VERSE_2 = 4;
  const BRIDGE = 5;
  const SONG_2_VERSE = 1;
  const SONG_2_ENDING = 3;

  it("plays the Bridge's own call on a tap on the Bridge, after the added locator", async () => {
    const leader = await playingFrom(17, SET);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
  });

  it("plays the next song's own calls", async () => {
    const leader = await playingFrom(17, SET);
    // Safe Mode refuses a jump into another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send(tap(SONG_2_VERSE, 2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, SONG_2_VERSE_SLOT]]));
  });

  it("plays the call of the next song's last section, and mutes the guide for it", async () => {
    const leader = await playingFrom(17, SET);
    // Safe Mode refuses a jump into another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send(tap(SONG_2_ENDING, 2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, SONG_2_ENDING_SLOT]]));
    await vi.waitFor(() => expect(rig?.live.mutes()[GUIDE]).toBe(true));
  });

  it('plays no call for the added locator, leaves the guide on, and jumps at once', async () => {
    const leader = await playingFrom(17, SET);
    leader.send(tap(VERSE_2));
    // With no call to wait for, the jump goes to Live at once and lands on the bar line.
    await vi.waitFor(() => expect(jumps()).toEqual([4]));
    await settled();
    expect(fires()).toEqual([]);
    expect(guideMutes()).toEqual([]);
    expect(rig?.live.mutes()[GUIDE]).toBe(false);
  });

  it('plays no pass call through a loop of the added locator, and leaves the guide on', async () => {
    // Verse 2, from 40 to 48, looped, with Live in its first bar.
    rig = await startRig(SET, { playing: true, position: 41, tracks: tracks(), loop: { on: true, start: 40, length: 8 } });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(41)(snapshot) && snapshot.cuesTrack === 'found');
    rig.live.advance(2 * BEAT_MS);
    await leader.snapshot(at(43));
    await settled();
    expect(fires()).toEqual([]);
    expect(guideMutes()).toEqual([]);
    expect(rig.live.mutes()[GUIDE]).toBe(false);
  });

  it('reads the clip names with the set, never on a tap', async () => {
    const leader = await playingFrom(17, SET);
    const reads = rig?.received(CLIP_NAMES).length;
    expect(reads).toBeGreaterThan(0);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await settled();
    expect(rig?.received(CLIP_NAMES)).toHaveLength(reads ?? 0);
  });

  it('says which locator has no cue clip', async () => {
    const leader = await playingFrom(17, SET);
    expect(leader.received.at(-1)?.cueClips).toEqual({ missing: ['1 - Verse 2'], unused: [] });
  });
});

describe('a locator renamed in Live after the build', () => {
  // Song 1's Bridge renamed Tag, a name the build gave no clip.
  const SET = renamed('1 - Bridge', '1 - Tag');
  const TAG = 4;

  it("plays no call for the new name, never the old name's, and leaves the guide on", async () => {
    const leader = await playingFrom(17, SET);
    leader.send(tap(TAG));
    await vi.waitFor(() => expect(jumps()).toEqual([4]));
    await settled();
    expect(fires()).toEqual([]);
    expect(rig?.live.mutes()[GUIDE]).toBe(false);
  });

  it('says which locator has no cue clip and which cue clip has no locator', async () => {
    const leader = await playingFrom(17, SET);
    expect(leader.received.at(-1)?.cueClips).toEqual({ missing: ['1 - Tag'], unused: ['1 - Bridge'] });
  });
});

describe('a locator deleted in Live after the build', () => {
  // Song 1's Chorus gone: Count Off 0, Intro 1, Verse 2, Bridge 3.
  const SET = without('1 - Chorus');
  const BRIDGE = 3;
  const SONG_2_ENDING = 3;

  it("plays the Bridge's own call on a tap on the Bridge, after the deleted locator", async () => {
    // From the Intro, so the Bridge is not the next section in the file.
    const leader = await playingFrom(9, SET);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
  });

  it("plays the call of the next song's last section", async () => {
    const leader = await playingFrom(9, SET);
    // Safe Mode refuses a jump into another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send(tap(SONG_2_ENDING, 2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, SONG_2_ENDING_SLOT]]));
  });

  it('says which cue clip has no locator', async () => {
    const leader = await playingFrom(9, SET);
    expect(leader.received.at(-1)?.cueClips).toEqual({ missing: [], unused: ['1 - Chorus'] });
  });
});

describe('a section name that comes twice in a song', () => {
  // Song 1 plays its Chorus again after the Bridge, and a Pre added before its first Chorus.
  const REPEATED: CuePoint[] = [
    { name: '1 - Count Off (Song One)', time: 0 },
    { name: '1 - Intro', time: 8 },
    { name: '1 - Verse', time: 16 },
    { name: '1 - Pre', time: 28 },
    { name: '1 - Chorus', time: 32 },
    { name: '1 - Bridge', time: 48 },
    { name: '1 - Chorus', time: 56 },
    { name: '1 - End', time: 64 },
  ];
  const REPEATED_CLIPS = ['1 - Intro', '1 - Verse', '1 - Chorus', '1 - Bridge', null];
  const SECOND_CHORUS = 6;
  const CHORUS_SLOT = 2;

  it("plays the one Chorus call for each Chorus", async () => {
    const leader = await playingFrom(17, REPEATED, REPEATED_CLIPS);
    leader.send(tap(SECOND_CHORUS));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
  });
});

describe('a set whose locators and cue clips match', () => {
  it('has nothing to warn of', async () => {
    const leader = await playingFrom(17, BUILT);
    expect(leader.received.at(-1)?.cueClips).toEqual({ missing: [], unused: [] });
  });

  it('knows nothing of the cue clips on a set with no CUES track', async () => {
    rig = await startRig(BUILT, { playing: false, position: 17, tracks: tracks().slice(0, 2) });
    const viewer = await rig.connectViewer();
    const last = await viewer.snapshot((snapshot) => loaded(snapshot) && snapshot.cuesTrack === 'missing');
    expect(last.cueClips).toBeNull();
    expect(rig.received(CLIP_NAMES)).toEqual([]);
  });
});

describe("a read of the cue clips' names", () => {
  // A rig with BUILT in Live, stopped at 17, the clips read, and a leader connected.
  async function stoppedWithClips(): Promise<Client> {
    rig = await startRig(BUILT, { playing: false, position: 17, tracks: tracks() });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.cuesTrack === 'found');
    return leader;
  }

  it('that Live never answers for a new set plays no call, leaves the guide on, and still jumps', async () => {
    const leader = await stoppedWithClips();
    // The operator adds a locator, and the poll reads the set, but the read of the names is lost.
    const SET = added({ name: '1 - Verse 2', time: 40 });
    rig?.live.loseNext(CLIP_NAMES);
    rig?.live.setCuePoints(SET);
    await rig?.advanceConnected(SET_POLL_MS);
    await leader.snapshot((snapshot) => snapshot.set?.songs[0]?.sections.length === 6);
    await rig?.advanceConnected(CUE_CLIPS_READ_MS);
    const failed = await leader.snapshot((snapshot) => snapshot.cueClips === 'failed');
    expect(failed.cuesTrack).toBe('found');

    leader.send({ kind: 'play' });
    await leader.snapshot((snapshot) => snapshot.playing);
    leader.send(tap(5));
    await vi.waitFor(() => expect(jumps()).toEqual([5]));
    await settled();
    expect(fires()).toEqual([]);
    expect(guideMutes()).toEqual([]);
  });

  it('that fails is read again by the next poll, which brings the calls back', async () => {
    const leader = await stoppedWithClips();
    rig?.live.loseNext(CLIP_NAMES);
    rig?.live.setCuePoints(without('1 - Chorus'));
    await rig?.advanceConnected(SET_POLL_MS);
    await rig?.advanceConnected(CUE_CLIPS_READ_MS);
    await leader.snapshot((snapshot) => snapshot.cueClips === 'failed');
    await rig?.advanceConnected(SET_POLL_MS);
    await leader.snapshot((snapshot) => typeof snapshot.cueClips === 'object' && snapshot.cueClips?.unused[0] === '1 - Chorus');
  });

  it('that Live never answers for the same set keeps the names it read before', async () => {
    const leader = await stoppedWithClips();
    rig?.live.loseNext(CLIP_NAMES);
    await rig?.advanceConnected(SET_POLL_MS);
    expect(rig?.live.lost.map(({ address }) => address)).toEqual([CLIP_NAMES]);
    await rig?.advanceConnected(CUE_CLIPS_READ_MS);
    expect(leader.received.at(-1)?.cueClips).toEqual({ missing: [], unused: [] });

    leader.send({ kind: 'play' });
    await leader.snapshot((snapshot) => snapshot.playing);
    // From the Verse, at 17, a tap on the Bridge.
    leader.send(tap(4));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
  });

  it('that waits when the server closes ends with it, so nothing goes to Live after the close', async () => {
    await stoppedWithClips();
    rig?.live.loseNext(CLIP_NAMES);
    rig?.live.setCuePoints(added({ name: '1 - Verse 2', time: 40 }));
    await rig?.advanceConnected(SET_POLL_MS);
    expect(rig?.live.lost.map(({ address }) => address)).toEqual([CLIP_NAMES]);
    const closing = rig;
    rig = undefined;
    await closing?.close();

    expect(() => closing?.clock.advance(CUE_CLIPS_READ_MS)).not.toThrow();
  });

  it("clears the warning once a build or an edit has made the cues again and Refresh reads them", async () => {
    rig = await startRig(added({ name: '1 - Verse 2', time: 40 }), { playing: false, position: 17, tracks: tracks() });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => typeof snapshot.cueClips === 'object' && snapshot.cueClips?.missing[0] === '1 - Verse 2');

    // The edit lays the clips out again for the new locators, and Live opens the set again.
    rig.live.setClips(CUES, ['1 - Intro', '1 - Verse', '1 - Chorus', '1 - Verse 2', '1 - Bridge', '2 - Verse', '2 - Chorus', '2 - Ending']);
    leader.send({ kind: 'refresh' });
    const cleared = await leader.snapshot((snapshot) => typeof snapshot.cueClips === 'object' && snapshot.cueClips?.missing.length === 0);
    expect(cleared.cueClips).toEqual({ missing: [], unused: [] });
  });

  it('is not sent while Live plays: a Refresh mid-song keeps the names read before', async () => {
    const leader = await playingFrom(17, BUILT);
    const reads = rig?.received(CLIP_NAMES).length;
    expect(reads).toBeGreaterThan(0);
    leader.send({ kind: 'refresh' });
    await settled();
    expect(rig?.received(CLIP_NAMES)).toHaveLength(reads ?? 0);
    leader.send(tap(4));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
  });
});

describe("a read of the cue clips' names, in the controller alone", () => {
  function reading() {
    const published: { cuesTrack: unknown; cueClips: unknown }[] = [];
    const reads: number[] = [];
    const noop = () => {};
    const clock = manualClock();
    const controller = startPlaybackController(
      {
        onChange: () => published.push({ cuesTrack: controller.cuesTrack(), cueClips: controller.cueClips() }),
        jump: noop,
        continuePlaying: noop,
        startPlaying: noop,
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
        requestClipNames: (track) => reads.push(track),
        muteGuide: noop,
      },
      clock,
    );
    controller.fromLive({ kind: 'connection', connected: true });
    controller.fromLive({ kind: 'cue-points', cuePoints: BUILT });
    controller.fromLive({ kind: 'track-names', names: ['GUIDE', 'MT CLICK', 'CUES'] });
    return { controller, clock, published, reads };
  }

  it('that waits when Live is lost is dropped with it: the CUES track stays unknown and nothing is published', () => {
    const { controller, clock, published } = reading();
    expect(controller.cuesTrack()).toBe('unknown');
    controller.fromLive({ kind: 'connection', connected: false });
    published.length = 0;

    clock.advance(CUE_CLIPS_READ_MS);

    expect(controller.cuesTrack()).toBe('unknown');
    expect(controller.cueClips()).toBeNull();
    expect(published).toEqual([]);
  });

  it('that waits when the controller closes is dropped, and a report that comes after the close starts no read', () => {
    const { controller, clock, published, reads } = reading();
    controller.close();
    controller.close();
    published.length = 0;
    reads.length = 0;

    controller.fromLive({ kind: 'track-names', names: ['GUIDE', 'MT CLICK', 'CUES'] });
    clock.advance(CUE_CLIPS_READ_MS);

    expect(controller.cuesTrack()).toBe('unknown');
    expect(reads).toEqual([]);
    expect(published).toEqual([]);
  });
});
