import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint, Track } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { PROBE_INTERVAL_MS } from '../src/server/live-bridge.ts';
import { startPlaybackController } from '../src/server/playback-controller.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { heardCountIn, loaded, startRig, type Client, type Rig } from './harness.ts';

// The MultiTracks guide calls the section after the playing one in the song file. While a jump to a
// section that is not that one waits, and while a loop plays, the controller mutes the GUIDE track,
// so the band hears the spoken cue in its place and not a wrong call. It never mutes the click or the
// CUES track, never mutes a set with no CUES track, and unmutes GUIDE whenever it connects to Live or
// reads a new set.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// The set of test/spoken-cues.test.ts: two songs in 4/4 at 120 BPM, in time order.
const SET: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - Bridge', time: 48 },
  { name: '1 - Tag', time: 56 },
  { name: '1 - Pad', time: 60 },
  { name: '1 - End', time: 64 },
  { name: '2 - Count Off (Song Two)', time: 72 },
  { name: '2 - Intro', time: 80 },
  { name: '2 - Verse', time: 88 },
  { name: '2 - End', time: 104 },
];
// Sections of song 1, by index into its sections.
const VERSE = 2;
const CHORUS = 3;
const BRIDGE = 4;
const TAG = 5;

// GUIDE first, the click second, CUES third, as in Live's list.
const GUIDE = 0;
const CLICK = 1;
const CUES = 2;
const TRACKS: Track[] = [
  { name: 'GUIDE', grouped: false, volume: 1 },
  { name: 'MT CLICK', grouped: false, volume: 1 },
  { name: 'CUES', grouped: false, volume: 1 },
];
const NO_CUES_TRACKS: Track[] = TRACKS.slice(0, 2);
const MUTED_GUIDE: Track[] = TRACKS.map((track, index) => (index === GUIDE ? { ...track, mute: true } : track));

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;

const SET_MUTE = '/live/track/set/mute';
const JUMP = '/live/song/cue_point/jump';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const tap = (section: number, song = 1) => ({ kind: 'jump', song, section });

// Every mute message the fake Live running now has received, as (track, value) pairs.
const muteMessages = () => (rig?.received(SET_MUTE) ?? []).map(({ args }) => args);
const guideMuted = () => rig?.live.mutes()[GUIDE];

// A rig with the set playing from `position`, the CUES track looked for, and a leader connected.
async function playingFrom(position: number, tracks = TRACKS, loop?: { on: boolean; start: number; length: number }): Promise<Client> {
  rig = await startRig(SET, { playing: true, position, tracks, ...(loop && { loop }) });
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && snapshot.cuesTrack === (tracks === NO_CUES_TRACKS ? 'missing' : 'found'));
  return leader;
}

// Advances the fake Live by `beats` and waits until the leader sees the playhead at `to`.
async function advance(leader: Client, beats: number, to: number): Promise<Snapshot> {
  rig?.live.advance(beats * BEAT_MS);
  return leader.snapshot(at(to));
}

// Waits until the fake Live has received everything the server sent so far: the probe goes to Live
// after anything the server sent on the reports before it.
async function settled(): Promise<void> {
  await rig?.advanceConnected(PROBE_INTERVAL_MS);
}

// The click and the CUES track never get a mute message, muted or not.
function onlyGuideMessaged() {
  expect(muteMessages().filter(([track]) => track !== GUIDE)).toEqual([]);
  expect(rig?.live.mutes()[CLICK]).toBe(false);
  expect(rig?.live.mutes()[CUES]).toBe(false);
}

describe('a jump to a section that is not the next one in the song file', () => {
  it('mutes the guide from the tap, through the cue bar, and unmutes it on the landing downbeat', async () => {
    const leader = await playingFrom(17);
    await settled();
    expect(guideMuted()).toBe(false);

    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    // The call plays in the cue bar from 20, and the jump goes in it.
    await advance(leader, 3.25, 20.25);
    await settled();
    expect(guideMuted()).toBe(true);
    const before = await advance(leader, 3.5, 23.75);
    expect(before.now?.section).toBe(VERSE);
    await settled();
    expect(guideMuted()).toBe(true);

    // Live lands the jump on the bar line at 24, and the first report in the Bridge unmutes.
    const landed = await advance(leader, 0.5, 48.25);
    expect(landed.now?.section).toBe(BRIDGE);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    expect(muteMessages()).toEqual([
      [GUIDE, 0],
      [GUIDE, 1],
      [GUIDE, 0],
    ]);
    onlyGuideMessaged();
  });

  it("keeps the guide muted through a cue bar that playback has carried into the playing section's next one", async () => {
    // A tap on the Bridge in the Verse's last bar: the call plays in the Chorus's first bar, from 32,
    // and the jump goes in it, from the Chorus, whose next section in the file is the Bridge.
    const leader = await playingFrom(29);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
    const inCueBar = await advance(leader, 3.25, 32.25);
    expect(inCueBar.now?.section).toBe(CHORUS);
    await settled();
    expect(guideMuted()).toBe(true);
    const before = await advance(leader, 3.5, 35.75);
    expect(before.jump?.section).toBe(BRIDGE);
    await settled();
    expect(guideMuted()).toBe(true);

    const landed = await advance(leader, 0.5, 48.25);
    expect(landed.now?.section).toBe(BRIDGE);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    expect(muteMessages()).toEqual([
      [GUIDE, 0],
      [GUIDE, 1],
      [GUIDE, 0],
    ]);
  });
});

describe('the jumps that leave the file order', () => {
  it.each([
    ['a restart of the section playing', tap(VERSE)],
    ['Previous', { kind: 'previous' }],
    ["a jump to another song's section", tap(2, 2)],
  ])('mutes the guide for %s', async (_name, command) => {
    const leader = await playingFrom(17);
    // Safe Mode refuses a jump into another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send(command);
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
    onlyGuideMessaged();
  });
});

describe('a jump to the next section in the song file', () => {
  it.each([
    ['Next', { kind: 'next' }],
    ['a tap on it', tap(CHORUS)],
  ])('never mutes the guide for %s, from the tap to the landing', async (_name, command) => {
    const leader = await playingFrom(17);
    leader.send(command);
    await leader.snapshot((snapshot) => snapshot.jump?.section === CHORUS);
    await advance(leader, 2.75, 19.75);
    const landed = await advance(leader, 0.5, 32.25);
    expect(landed.now?.section).toBe(CHORUS);
    await settled();
    expect(muteMessages()).toEqual([[GUIDE, 0]]);
    expect(guideMuted()).toBe(false);
  });

  // A press within LATE_TAP_MS of the bar line may reach Live after it, so the jump waits a bar
  // longer, while playback carries the playhead into the Chorus on its own.
  it.each([
    ['Next an eighth note before the bar line', { kind: 'next' }, 31.75],
    ['Next a quarter of a second before the bar line', { kind: 'next' }, 31.5],
    ['a tap on it an eighth note before the bar line', tap(CHORUS), 31.75],
  ])('never mutes the guide for %s, while the jump waits past it', async (_name, command, from) => {
    const leader = await playingFrom(from);
    leader.send(command);
    await leader.snapshot((snapshot) => snapshot.jump?.section === CHORUS);
    // Live has the jump before the bar line, so it makes it there, and the controller waits on to the
    // later bar line all the same.
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(1));
    let previous = from;
    for (const to of [32.25, 34.25, 36.25]) {
      const report = await advance(leader, to - previous, to);
      previous = to;
      expect(report.now?.section).toBe(CHORUS);
      await settled();
      expect(muteMessages()).toEqual([[GUIDE, 0]]);
    }
  });

  it('mutes the guide for a second tap on it once playback has carried the playhead into it, which restarts it', async () => {
    const leader = await playingFrom(31.75);
    leader.send(tap(CHORUS));
    await leader.snapshot((snapshot) => snapshot.jump?.section === CHORUS);
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(1));
    await advance(leader, 0.5, 32.25);
    await settled();
    expect(guideMuted()).toBe(false);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
  });
});

describe('the file order', () => {
  it('never mutes the guide for Next from the last section of a song to its End', async () => {
    // The Pad, from 60 to the End at 64.
    const leader = await playingFrom(61);
    leader.send({ kind: 'next' });
    await leader.snapshot((snapshot) => snapshot.jump?.section === 'end');
    await settled();
    expect(muteMessages()).toEqual([[GUIDE, 0]]);
  });

  it('never mutes the guide for a count-in that counts through a section, which playback carries onto its target', async () => {
    // Live's count-in setting is 4 Bars, so a count-in to the Tag at 56 counts from 40, in the Chorus,
    // through the Bridge.
    rig = await startRig(SET, { playing: false, position: 17, tracks: TRACKS, countInDuration: 3 });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(17)(snapshot) && snapshot.cuesTrack === 'found');
    await heardCountIn(rig, leader, 18);

    leader.send({ kind: 'count-in', song: 1, section: TAG });
    await leader.snapshot((snapshot) => snapshot.countIn && snapshot.playing && snapshot.position === 40);
    await advance(leader, 8.25, 48.25);
    await settled();
    expect(muteMessages()).toEqual([[GUIDE, 0]]);
    const landed = await advance(leader, 8, 56.25);
    expect(landed.now?.section).toBe(TAG);
    expect(landed.countIn).toBe(false);
    await settled();
    expect(muteMessages()).toEqual([[GUIDE, 0]]);
  });

  it('mutes the guide once a count-in moved off the section the count ends on sends its jump, and unmutes it on the landing', async () => {
    // A count-in to the Bridge at 48 counts from 32, in the Chorus. Next moves it to the Tag, whose
    // jump goes in the count's last bar, from 44.
    rig = await startRig(SET, { playing: false, position: 17, tracks: TRACKS, countInDuration: 3 });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(17)(snapshot) && snapshot.cuesTrack === 'found');
    await heardCountIn(rig, leader, 18);

    leader.send({ kind: 'count-in', song: 1, section: BRIDGE });
    await leader.snapshot((snapshot) => snapshot.countIn && snapshot.playing && snapshot.position === 32);
    leader.send({ kind: 'next' });
    await leader.snapshot((snapshot) => snapshot.jump?.section === TAG);
    await advance(leader, 8.25, 40.25);
    await settled();
    expect(guideMuted()).toBe(false);
    const lastBar = await advance(leader, 4, 44.25);
    expect(lastBar.jump?.section).toBe(TAG);
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    const landed = await advance(leader, 4, 56.25);
    expect(landed.now?.section).toBe(TAG);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    expect(muteMessages()).toEqual([
      [GUIDE, 0],
      [GUIDE, 1],
      [GUIDE, 0],
    ]);
  });

  // A count-in to the Bridge at 48 counts from 32, through the Chorus. The leader moves it back to the
  // Chorus before Live reports the count's start, while the controller still sees the stopped playhead
  // in the Verse, whose next section in the file is the Chorus. The jump goes in the count's last bar,
  // from inside the Chorus, so Live restarts it.
  it.each([
    ['a tap on the Chorus', tap(CHORUS)],
    ['Previous', { kind: 'previous' }],
  ])("mutes the guide in the count's last bar for a count-in moved by %s before Live reports the count", async (_name, command) => {
    rig = await startRig(SET, { playing: false, position: 17, tracks: TRACKS, countInDuration: 3 });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(17)(snapshot) && snapshot.cuesTrack === 'found');
    await heardCountIn(rig, leader, 18);

    rig.live.holdReplies();
    leader.send({ kind: 'count-in', song: 1, section: BRIDGE });
    await leader.snapshot((snapshot) => snapshot.countIn && snapshot.jump?.section === BRIDGE);
    leader.send(command);
    await leader.snapshot((snapshot) => snapshot.countIn && snapshot.jump?.section === CHORUS);
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => snapshot.playing && snapshot.position === 32);

    const lastBar = await advance(leader, 12.25, 44.25);
    expect(lastBar.jump?.section).toBe(CHORUS);
    // The count-in's own jump to the Chorus, where its count starts, then the moved target's.
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(2));
    await settled();
    expect(guideMuted()).toBe(true);
  });

  // A count-in to the Bridge at 48, moved to the Tag, whose jump has gone to Live. Previous in the late window before
  // 48 asks for the Bridge again, but Live has already jumped to the Tag, so it plays the Tag's one bar and goes back.
  it('keeps the guide muted for a late change whose replaced jump Live has already made, through the bar it plays out of the file order', async () => {
    rig = await startRig(SET, { playing: false, position: 17, tracks: TRACKS, countInDuration: 3 });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(17)(snapshot) && snapshot.cuesTrack === 'found');
    await heardCountIn(rig, leader, 18);
    leader.send({ kind: 'count-in', song: 1, section: BRIDGE });
    await leader.snapshot((snapshot) => snapshot.countIn && snapshot.playing && snapshot.position === 32);
    leader.send({ kind: 'next' });
    await leader.snapshot((snapshot) => snapshot.jump?.section === TAG);
    await advance(leader, 12.25, 44.25);
    // The count-in's own jump, then the Tag's.
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(2));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
    await advance(leader, 3.625, 47.875);

    // Live crosses the bar line at 48 into the Tag before Previous reaches it, and before the server hears of it.
    rig.live.holdReplies();
    rig.live.advance(0.25 * BEAT_MS);
    leader.send({ kind: 'previous' });
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(3));
    rig.live.releaseReplies();

    const inTag = await leader.snapshot(at(56.125));
    expect(inTag.now?.section).toBe(TAG);
    expect(inTag.jump?.section).toBe(BRIDGE);
    await settled();
    expect(guideMuted()).toBe(true);

    const landed = await advance(leader, 4, 48.125);
    expect(landed.now?.section).toBe(BRIDGE);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
  });

  // The same presses, with Live taking Previous before the bar line, so it goes to the Bridge as the song file does.
  it('unmutes the guide at the bar line for a late change Live took in time, which plays in the file order', async () => {
    rig = await startRig(SET, { playing: false, position: 17, tracks: TRACKS, countInDuration: 3 });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(17)(snapshot) && snapshot.cuesTrack === 'found');
    await heardCountIn(rig, leader, 18);
    leader.send({ kind: 'count-in', song: 1, section: BRIDGE });
    await leader.snapshot((snapshot) => snapshot.countIn && snapshot.playing && snapshot.position === 32);
    leader.send({ kind: 'next' });
    await leader.snapshot((snapshot) => snapshot.jump?.section === TAG);
    await advance(leader, 12.25, 44.25);
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(2));
    await advance(leader, 3.625, 47.875);
    leader.send({ kind: 'previous' });
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(3));
    expect(guideMuted()).toBe(true);

    const inBridge = await advance(leader, 0.25, 48.125);
    expect(inBridge.now?.section).toBe(BRIDGE);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
  });
});

// Next pressed just after a downbeat, before Live's report of it: the server still sees the section before, whose next
// one is the section Live has just started, so Live plays its first bar and then goes back to its start.
describe('Next just after a downbeat Live has not reported yet', () => {
  it.each([
    ['a section', 31.875, CHORUS, 32.125],
    ['a one-bar section', 55.875, TAG, 56.125],
  ])('mutes the guide until the restart of %s lands', async (_name, reported, section, played) => {
    const leader = await playingFrom(reported - 1);
    await advance(leader, 1, reported);
    rig!.live.holdReplies();
    rig!.live.advance(0.25 * BEAT_MS);
    rig!.clock.advance(0.25 * BEAT_MS);
    leader.send({ kind: 'next' });
    await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(1));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
    rig!.live.releaseReplies();

    const inside = await advance(leader, 3.5, played + 3.5);
    expect(inside).toMatchObject({ now: { section }, jump: { section } });
    await settled();
    expect(guideMuted()).toBe(true);

    const landed = await advance(leader, 0.5, played);
    expect(landed.now?.section).toBe(section);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
  });
});

describe('a loop', () => {
  // The Chorus, from 32 to 48.
  const CHORUS_LOOP = { on: true, start: 32, length: 16 };

  it('mutes the guide from the press, keeps it muted on every pass, and unmutes it at Release', async () => {
    const leader = await playingFrom(33);
    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
    await leader.snapshot((snapshot) => snapshot.loop !== null);

    // The first pass, with a report on the brace end itself, then the one after the wrap.
    await advance(leader, 14.75, 47.75);
    rig?.live.setPosition(48);
    await leader.snapshot(at(48));
    rig?.live.setPosition(32.25);
    await leader.snapshot(at(32.25));
    await settled();
    expect(guideMuted()).toBe(true);

    // The second pass, and a wrap by playback alone.
    await advance(leader, 15.5, 47.75);
    await advance(leader, 0.5, 32.25);
    await settled();
    expect(guideMuted()).toBe(true);

    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    expect(muteMessages()).toEqual([
      [GUIDE, 0],
      [GUIDE, 1],
      [GUIDE, 0],
    ]);
    onlyGuideMessaged();
  });

  it('mutes the guide only while the playhead is inside the brace, so a loop left on elsewhere leaves it alone', async () => {
    const leader = await playingFrom(17, TRACKS, CHORUS_LOOP);
    await settled();
    expect(guideMuted()).toBe(false);

    await advance(leader, 15.25, 32.25);
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
  });

  it('keeps the guide muted while a jump out of the loop waits, and unmutes it on the landing', async () => {
    const leader = await playingFrom(33, TRACKS, CHORUS_LOOP);
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    // Back to the Verse, whose call plays in the cue bar from 36, where its jump goes and the loop
    // goes off.
    leader.send(tap(VERSE));
    await leader.snapshot((snapshot) => snapshot.jump?.section === VERSE);
    await advance(leader, 3.25, 36.25);
    await leader.snapshot((snapshot) => snapshot.loop === null);
    await advance(leader, 3.5, 39.75);
    await settled();
    expect(guideMuted()).toBe(true);

    const landed = await advance(leader, 0.5, 16.25);
    expect(landed.now?.section).toBe(VERSE);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    // Live plays inside the loop when the server connects, so its first message mutes.
    expect(muteMessages()).toEqual([
      [GUIDE, 1],
      [GUIDE, 0],
    ]);
  });
});

describe('the mute window closing early', () => {
  it('unmutes the guide when Live stops inside a loop', async () => {
    const leader = await playingFrom(33, TRACKS, { on: true, start: 32, length: 16 });
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    leader.send({ kind: 'stop' });
    await leader.snapshot((snapshot) => loaded(snapshot) && !snapshot.playing && snapshot.loop !== null);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
  });

  it('unmutes the guide when Live stops with a jump waiting', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    leader.send({ kind: 'stop' });
    await leader.snapshot((snapshot) => loaded(snapshot) && !snapshot.playing);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
  });

  it('unmutes the guide once a report proves the jump was lost', async () => {
    const leader = await playingFrom(17);
    rig?.live.loseNext('/live/song/cue_point/jump');
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    // The jump goes in the cue bar, on its way to the bar line at 24, and is lost.
    await advance(leader, 3.25, 20.25);
    await vi.waitFor(() => expect(rig?.live.lost).toHaveLength(1));
    await advance(leader, 4, 24.25);
    await settled();
    expect(guideMuted()).toBe(true);

    // A bar past the bar line, still in the Verse: the jump never happened.
    const lost = await advance(leader, 4, 28.25);
    expect(lost.jump).toBeNull();
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
  });
});

describe('a guide message lost on its way to Live', () => {
  const GET_MUTE = '/live/track/get/mute';

  // On the landing at 24 the guide's unmute goes out. From there to the end no other mute window opens.
  async function landing(lose: string): Promise<Client> {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
    await advance(leader, 3.25, 20.25);
    await settled();
    await advance(leader, 3.5, 23.75);
    await settled();
    rig?.live.loseNext(lose);
    await advance(leader, 0.5, 48.25);
    await vi.waitFor(() => expect(rig?.live.lost.map(({ address }) => address)).toEqual([lose]));
    return leader;
  }

  it('sends a lost unmute again, so the guide comes back with no new mute window', async () => {
    await landing(SET_MUTE);
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    onlyGuideMessaged();
  });

  it('sends the unmute again when Live never answers the read of it', async () => {
    await landing(GET_MUTE);
    const sent = muteMessages().length;
    await settled();
    expect(muteMessages()).toHaveLength(sent);
    await settled();
    await vi.waitFor(() => expect(muteMessages()).toHaveLength(sent + 1));
    expect(guideMuted()).toBe(false);
  });

  // The controller checks its own message once, so a mute the operator sets at the laptop later stays.
  it('leaves a mute the operator sets in Live alone', async () => {
    await playingFrom(17);
    await settled();
    rig?.live.setMute(GUIDE, true);
    await settled();
    await settled();
    expect(guideMuted()).toBe(true);
    expect(muteMessages()).toEqual([[GUIDE, 0]]);
  });
});

describe('the guide on connect and on set load', () => {
  it('unmutes a guide Live has muted when the server first connects', async () => {
    rig = await startRig(SET, { tracks: MUTED_GUIDE });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.cuesTrack === 'found');
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    expect(muteMessages()).toEqual([[GUIDE, 0]]);
  });

  it('unmutes the guide when Live comes back muted after going away mid-jump', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    await rig!.stopLive();
    rig!.clock.advance(4000);
    await leader.snapshot((snapshot) => snapshot.live === 'not-connected');
    await rig!.startLive({ tracks: MUTED_GUIDE });
    rig!.clock.advance(1000);

    await vi.waitFor(() => expect(rig?.received(SET_MUTE).map(({ args }) => args)).toEqual([[GUIDE, 0]]));
    expect(guideMuted()).toBe(false);
    onlyGuideMessaged();
  });

  it('unmutes the guide when AbletonOSC reloads with no silence to notice', async () => {
    rig = await startRig(SET, { tracks: TRACKS });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.cuesTrack === 'found');
    await vi.waitFor(() => expect(muteMessages()).toEqual([[GUIDE, 0]]));

    rig.live.setMute(GUIDE, true);
    rig.live.sendStartup();
    await vi.waitFor(() => expect(muteMessages()).toEqual([
      [GUIDE, 0],
      [GUIDE, 0],
    ]));
    expect(guideMuted()).toBe(false);
  });

  it('unmutes the guide when the poll reads a new set while Live is stopped', async () => {
    rig = await startRig(SET, { tracks: TRACKS });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.cuesTrack === 'found');
    await vi.waitFor(() => expect(muteMessages()).toEqual([[GUIDE, 0]]));

    // The same set read again sends nothing.
    await rig.advanceConnected(5000);
    await settled();
    expect(muteMessages()).toEqual([[GUIDE, 0]]);

    rig.live.setMute(GUIDE, true);
    rig.live.setCuePoints([...SET.slice(0, -1), { name: '2 - End', time: 112 }]);
    await rig.advanceConnected(5000);
    await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.set?.songs[1]?.end === 112);
    await vi.waitFor(() => expect(muteMessages()).toEqual([
      [GUIDE, 0],
      [GUIDE, 0],
    ]));
    expect(guideMuted()).toBe(false);
  });
});

describe('a set with no CUES track', () => {
  it('never mutes the guide, for a jump or a loop', async () => {
    const leader = await playingFrom(17, NO_CUES_TRACKS);
    leader.send(tap(BRIDGE));
    await leader.snapshot((snapshot) => snapshot.jump?.section === BRIDGE);
    await settled();
    const landed = await advance(leader, 3.25, 48.25);
    expect(landed.now?.section).toBe(BRIDGE);

    leader.send({ kind: 'loop' });
    await leader.snapshot((snapshot) => snapshot.loop !== null);
    await advance(leader, 7.5, 55.75);
    await advance(leader, 0.5, 48.25);
    await settled();

    expect(muteMessages().filter(([, muted]) => muted !== 0)).toEqual([]);
    expect(guideMuted()).toBe(false);
    expect(rig?.live.mutes()).toEqual([false, false]);
  });
});

// The setup screen warns of a set with no GUIDE track, whose guide is never muted.
describe('a set with no GUIDE track', () => {
  const RENAMED: Track[] = TRACKS.map((track, index) => (index === GUIDE ? { ...track, name: 'Guide' } : track));
  // A song for a controller of its own, with no server.
  const POINTS = [
    { name: '1 - Verse', time: 0 },
    { name: '1 - End', time: 16 },
  ];

  it('is reported once Live has named its tracks, never before, and its guide is not muted', async () => {
    rig = await startRig(SET, { playing: true, position: 17, tracks: RENAMED });
    const leader = await rig.connectLeader();

    await leader.snapshot((snapshot) => at(17)(snapshot) && snapshot.cuesTrack === 'found' && snapshot.guideMissing === true);
    // Nothing says so of a set whose tracks Live has not named.
    expect(leader.received.filter((snapshot) => snapshot.set === null && snapshot.guideMissing)).toEqual([]);

    leader.send(tap(BRIDGE));
    await leader.snapshot((snapshot) => snapshot.jump?.section === BRIDGE);
    await settled();
    expect(muteMessages()).toEqual([]);
  });

  it('tells the pages as the track goes and comes back, and forgets it with a new set', () => {
    const published: boolean[] = [];
    const noop = () => {};
    const controller = startPlaybackController(
      {
        onChange: () => published.push(controller.guideMissing()),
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
        requestClipNames: noop,
        muteGuide: noop,
      },
      manualClock(),
    );
    controller.fromLive({ kind: 'connection', connected: true });
    controller.fromLive({ kind: 'cue-points', cuePoints: POINTS });
    controller.fromLive({ kind: 'track-names', names: ['GUIDE', 'CUES'] });
    controller.fromLive({ kind: 'clip-names', track: 1, names: [] });
    expect(published).not.toContain(true);

    // The same set read again, with GUIDE renamed since: only the guide's part changes.
    published.length = 0;
    controller.fromLive({ kind: 'track-names', names: ['Guide', 'CUES'] });
    expect(published).toEqual([true]);
    controller.fromLive({ kind: 'track-names', names: ['Guide', 'CUES'] });
    expect(published).toEqual([true]);
    controller.fromLive({ kind: 'track-names', names: ['GUIDE', 'CUES'] });
    expect(published).toEqual([true, false]);

    // With no CUES track either, as before.
    controller.fromLive({ kind: 'track-names', names: ['CLICK'] });
    controller.fromLive({ kind: 'track-names', names: ['GUIDE'] });
    controller.fromLive({ kind: 'track-names', names: ['CLICK'] });
    expect(published).toEqual([true, false, true, false, true]);

    controller.fromLive({ kind: 'cue-points', cuePoints: [...POINTS, { name: '2 - Verse', time: 32 }, { name: '2 - End', time: 48 }] });
    expect(controller.guideMissing()).toBe(false);
    controller.close();
  });
});
