import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { parseCommand } from '../src/shared/command.ts';
import type { NowPlaying, ProducerSnapshot, Section, SetList, Snapshot, Song } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { startController } from './controller-rig.ts';
import { fakeTarget, type FakeTarget } from './fake-target.ts';
import { loaded, startRig, type Client, type Rig } from './harness.ts';

// Timeline view's Previous and Next cross into the neighbouring song (setlist-controller#53). The page
// says so with `across` on the command; Setlist view and the producer page send the bare
// command, which never leaves the song; the pedal is in pedal.test.ts.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// Three songs in 4/4, in time order, so a cue's index is its place in the list. Song 1 has a Count
// Off, a Pad and an End, then two bars before song 2. Song 2 has no End, so song 3's first locator
// closes it. Song 3 is the last song, with an End.
const SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Ending', time: 40 },
  { name: '1 - Pad', time: 56 },
  { name: '1 - End', time: 64 },
  { name: '2 - Count Off', time: 72 },
  { name: '2 - Intro', time: 80 },
  { name: '2 - Chorus', time: 96 },
  { name: '3 - Count Off', time: 112 },
  { name: '3 - Intro', time: 120 },
  { name: '3 - Verse', time: 136 },
  { name: '3 - End', time: 152 },
];
const CUES = {
  songOneCountOff: 0,
  songOneIntro: 1,
  songOneVerse: 2,
  songOneEnding: 3,
  songOneEnd: 5,
  songTwoCountOff: 6,
  songTwoIntro: 7,
  songTwoChorus: 8,
  songThreeIntro: 10,
  songThreeVerse: 11,
};

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;
const JUMP = '/live/song/cue_point/jump';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const across = (kind: 'next' | 'previous') => ({ kind, across: true });

// The cues the fake Live has been told to jump to, in order.
const jumps = () => (rig?.received(JUMP) ?? []).map((message) => message.args[0]);

async function liveHasJumps(count: number) {
  await vi.waitFor(() => expect(rig?.received(JUMP)).toHaveLength(count));
}

// A tap on a section of the song playing, which Safe Mode never refuses, reaches Live after anything
// the server sent it before. Once Live holds it, the jumps before it are all Live gets of the presses
// before the tap.
async function jumpsBefore(leader: Client, song: number, section: number, cue: number) {
  const before = jumps().length;
  leader.send({ kind: 'jump', song, section });
  await vi.waitFor(() => expect(jumps().slice(before)).toContain(cue));
  return jumps().slice(0, -1);
}

async function playingAt(position: number, safeMode: boolean, set = SET) {
  rig = await startRig(set, { playing: true, position });
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && snapshot.playing);
  if (!safeMode) {
    leader.send({ kind: 'set-safe-mode', enabled: false });
    await leader.snapshot((snapshot) => !snapshot.safeMode);
  }
  return { rig, leader };
}

async function stoppedAt(position: number) {
  rig = await startRig(SET, { playing: false, position });
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && !snapshot.playing && snapshot.safeMode);
  return { rig, leader };
}

describe('parseCommand', () => {
  it('keeps across only when it is exactly true, and parses a bare Next or Previous as before', () => {
    expect(parseCommand(JSON.stringify({ kind: 'next', across: true }))).toEqual({ kind: 'next', across: true });
    expect(parseCommand(JSON.stringify({ kind: 'previous', across: true }))).toEqual({ kind: 'previous', across: true });
    expect(parseCommand(JSON.stringify({ kind: 'next' }))).toEqual({ kind: 'next' });
    expect(parseCommand(JSON.stringify({ kind: 'previous' }))).toEqual({ kind: 'previous' });
    expect(parseCommand(JSON.stringify({ kind: 'next', across: 'yes' }))).toEqual({ kind: 'next' });
    expect(parseCommand(JSON.stringify({ kind: 'previous', across: 1 }))).toEqual({ kind: 'previous' });
  });
});

describe('across, playing with Safe Mode off', () => {
  it("Next from the last section of a song with no End cue jumps to the next song's Intro on the downbeat, where the bare Next is ignored", async () => {
    const { rig, leader } = await playingAt(100, false);

    leader.send({ kind: 'next' });
    await leader.flush();
    leader.send(across('next'));

    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songThreeIntro]);
    expect((await leader.snapshot((snapshot) => snapshot.jump !== null)).jump).toEqual({ song: 3, section: 1 });

    // Across the bar line at 104 by one beat, into song 3's Intro at 120.
    rig.live.advance(5 * BEAT_MS);
    const landed = await leader.snapshot(at(121));
    expect(landed.now).toMatchObject({ song: 3, section: 1 });
    expect(landed.jump).toBeNull();
  });

  it("Previous on a song's Intro jumps to the previous song's Ending, passing over its Pad, where the bare Previous goes to the Count Off", async () => {
    const { leader } = await playingAt(84, false);

    leader.send({ kind: 'previous' });
    await liveHasJumps(1);
    leader.send(across('previous'));

    await liveHasJumps(2);
    expect(jumps()).toEqual([CUES.songTwoCountOff, CUES.songOneEnding]);
    expect((await leader.snapshot((snapshot) => snapshot.jump?.song === 1)).jump).toEqual({ song: 1, section: 3 });
  });

  it("Previous on a song's Count Off jumps to the previous song's Ending", async () => {
    const { leader } = await playingAt(74, false);

    leader.send(across('previous'));

    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songOneEnding]);
  });
});

describe('across, on a song that ends on a Pad Out with no End cue', () => {
  it("Next from the Ending passes over the Pad Out and jumps to the next song's Intro at once (setlist-controller#94)", async () => {
    const set: CuePoint[] = [
      { name: '1 - Count Off', time: 0 },
      { name: '1 - Intro', time: 8 },
      { name: '1 - Ending', time: 24 },
      { name: '1 - Pad Out', time: 40 },
      { name: '2 - Count Off', time: 56 },
      { name: '2 - Intro', time: 64 },
      { name: '2 - End', time: 80 },
    ];
    const { leader } = await playingAt(28, false, set);

    leader.send(across('next'));

    await liveHasJumps(1);
    expect((await leader.snapshot((snapshot) => snapshot.jump !== null)).jump).toEqual({ song: 2, section: 1 });
  });
});

describe('over skipped sections', () => {
  // Song 1's Ending and song 2's Verse 2 are skipped.
  const SKIPS: CuePoint[] = [
    { name: '1 - Count Off', time: 0 },
    { name: '1 - Intro', time: 8 },
    { name: '1 - Ending +SKIP', time: 24 },
    { name: '1 - End', time: 40 },
    { name: '2 - Count Off', time: 40 },
    { name: '2 - Verse 1', time: 48 },
    { name: '2 - Verse 2 +SKIP', time: 64 },
    { name: '2 - Chorus', time: 80 },
    { name: '2 - End', time: 96 },
  ];
  const songOneIntro = 1;
  const songTwoVerseOne = 5;

  it("Previous passes over a skipped section in the song, and a skipped last section of the song before (setlist-controller#96)", async () => {
    const { leader } = await playingAt(84, false, SKIPS);

    leader.send({ kind: 'previous' });
    await liveHasJumps(1);
    leader.send(across('previous'));
    await liveHasJumps(2);
    expect(jumps()).toEqual([songTwoVerseOne, songTwoVerseOne]);

    rig!.live.setPosition(50);
    await leader.snapshot(at(50));
    leader.send(across('previous'));
    await liveHasJumps(3);
    expect(jumps().at(-1)).toBe(songOneIntro);
  });
});

describe("across, stopped at a song's End, with Safe Mode on", () => {
  it("Next from the song's Pad still goes to its End, and from the End on to the next song's Intro, where the bare Next is ignored", async () => {
    const { leader } = await stoppedAt(58);

    leader.send(across('next'));
    await liveHasJumps(1);
    expect((await leader.snapshot(at(64))).now).toBeNull();

    leader.send({ kind: 'next' });
    await leader.flush();
    leader.send(across('next'));

    await liveHasJumps(2);
    expect(jumps()).toEqual([CUES.songOneEnd, CUES.songTwoIntro]);
  });

  it("Previous jumps to that song's Ending, where the bare Previous is ignored", async () => {
    const { leader } = await stoppedAt(66);

    leader.send({ kind: 'previous' });
    await leader.flush();
    leader.send(across('previous'));

    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songOneEnding]);
  });
});

describe('across, at the edges of the set', () => {
  it("Previous on the first song's Intro sends no jump, where the bare Previous goes to its Count Off", async () => {
    const { leader } = await playingAt(10, false);

    leader.send(across('previous'));
    expect(await jumpsBefore(leader, 1, 2, CUES.songOneVerse)).toEqual([]);

    leader.send({ kind: 'previous' });
    await vi.waitFor(() => expect(jumps().at(-1)).toBe(CUES.songOneCountOff));
  });

  it("Next from the last song's End sends no jump, and Previous goes back to its Verse", async () => {
    const { leader } = await stoppedAt(154);

    leader.send(across('next'));
    await leader.flush();
    leader.send(across('previous'));

    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songThreeVerse]);
  });
});

describe('across, with Safe Mode on', () => {
  it('refuses a crossing step while playing, and keeps the slide change a target with a lead has scheduled', async () => {
    const lead = 2;
    const target: FakeTarget = {
      ...fakeTarget({ name: 'propresenter', label: 'ProPresenter' }),
      lead,
      plan: (cue) => (cue.section === 'end' ? [{ beat: 0, slide: 0 }] : [{ beat: 0, slide: 0 }, { beat: 8, slide: 1 }]),
    };
    rig = await startRig(SET, { playing: true, position: 78 }, { targets: [target] });
    const producer = await rig.connectProducer();
    const leader = await rig.connectLeader();
    await producer.snapshot((s) => at(78)(s) && s.connections[0]?.connection === 'online');
    producer.send({ kind: 'arm', target: 'propresenter' });
    await producer.snapshot((s) => s.connections[0]?.arm === 'armed');
    rig.live.advance(4 * BEAT_MS);
    await producer.snapshot(at(82));
    const reported = rig.clock.now();
    expect(target.cues.map(({ song, section, slide }) => ({ song, section, slide }))).toEqual([{ song: 2, section: 1, slide: 0 }]);

    // Previous on song 2's Intro would cross back to song 1.
    leader.send(across('previous'));
    await leader.flush();
    expect((await leader.snapshot()).jump).toBeNull();
    const cuesBefore = target.cues.length;

    // The Intro's second slide is due 8 beats into it, at 88, a lead of 2 beats early.
    await rig.advanceConnected(reported + (88 - lead - 82) * BEAT_MS - rig.clock.now());
    expect(target.cues.slice(cuesBefore).map(({ song, section, slide }) => ({ song, section, slide }))).toEqual([{ song: 2, section: 1, slide: 1 }]);
    expect(target.cues.filter((cue) => cue.song === 1)).toEqual([]);
    expect(await jumpsBefore(leader, 2, 2, CUES.songTwoChorus)).toEqual([]);
  });

  it('refuses a crossing Previous while playing, and still jumps a step inside the song', async () => {
    const { leader } = await playingAt(84, true);

    leader.send(across('previous'));
    await leader.flush();
    leader.send(across('next'));

    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songTwoChorus]);
  });

  it('lets a crossing step through while stopped', async () => {
    const { leader } = await stoppedAt(84);

    leader.send(across('previous'));

    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songOneEnding]);
  });
});

// A seek parks the playhead on every page at once, and Live reports the jump's landing a tick later. The
// page counts Previous and Next from the parked bar, so the server does too.
describe('across, after a bar seek Live has not reported yet', () => {
  it("Next from a bar sought in the next song's last section goes to the song after it, not back to that song's Intro", async () => {
    const { rig, leader } = await stoppedAt(64);

    rig.live.holdReplies();
    leader.send({ kind: 'seek', beat: 100 });
    const parked = await leader.snapshot(at(100));
    expect(parked.now).toMatchObject({ song: 2, section: 2 });
    leader.send(across('next'));
    await liveHasJumps(2);
    rig.live.releaseReplies();

    expect(jumps()).toEqual([CUES.songTwoChorus, CUES.songThreeIntro]);
  });

  // Live started at the laptop, and its start is reported before the seek's landing: the page still shows
  // the parked bar, so Safe Mode judges the step from there too, or the step would cross past it.
  it("Next into the song after it is refused with Safe Mode on when Live starts at the laptop before the landing's report", () => {
    const { controller, sent } = startController(SET);
    controller.fromLive({ kind: 'position', beats: 30 });
    controller.command({ kind: 'seek', beat: 100 });
    controller.fromLive({ kind: 'playing', playing: true });
    expect(controller.snapshot()).toMatchObject({ safeMode: true, playing: true, now: { song: 2, section: 2 } });

    controller.command({ kind: 'next', across: true });

    expect(sent).toEqual([`jump ${CUES.songTwoChorus}`]);
  });
});

describe('across, during a held count-in', () => {
  it('moves the target inside the held song and never out of it, and crosses once the count-in has landed', async () => {
    const { rig, leader } = await stoppedAt(40);
    const target = (section: number) => (snapshot: Snapshot) => snapshot.countIn && snapshot.jump?.song === 2 && snapshot.jump.section === section;
    const ignored = async (kind: 'next' | 'previous', section: number) => {
      const from = leader.received.length;
      leader.send(across(kind));
      await leader.flush();
      expect(leader.received.slice(from).every(target(section))).toBe(true);
      expect(target(section)(leader.received.at(-1)!)).toBe(true);
    };

    // Count in to song 2's Chorus, its last section, which has no End after it. Live's count-in setting
    // is None, which counts 1 bar, so the count is the Intro's last bar, from 92: Live jumps to the
    // Intro's locator, which holds it, and plays from 92.
    leader.send({ kind: 'count-in', song: 2, section: 2 });
    await leader.snapshot((snapshot) => at(92)(snapshot) && snapshot.playing && snapshot.countIn);
    await liveHasJumps(1);

    await ignored('next', 2);
    leader.send(across('previous'));
    await leader.snapshot(target(1));
    await ignored('previous', 1);
    leader.send(across('next'));
    await leader.snapshot(target(2));

    // Previous sent the jump to the Intro at once, in the count's last bar, and Next replaced it with
    // the jump to the Chorus, which Live lands at 96 as the count ends.
    await liveHasJumps(3);
    expect(jumps()).toEqual([CUES.songTwoIntro, CUES.songTwoIntro, CUES.songTwoChorus]);
    rig.live.advance(6 * BEAT_MS);
    const landed = await leader.snapshot(at(98));
    expect(landed.now).toMatchObject({ song: 2, section: 2 });
    expect(landed.countIn).toBe(false);

    leader.send({ kind: 'set-safe-mode', enabled: false });
    await leader.snapshot((snapshot) => !snapshot.safeMode);
    leader.send(across('next'));
    await liveHasJumps(4);
    expect(jumps()).toEqual([CUES.songTwoIntro, CUES.songTwoIntro, CUES.songTwoChorus, CUES.songThreeIntro]);
  });
});

// A stopped step from Timeline view parks at its target's start, as a tap or a song tab does, so Play
// starts there. Setlist view's bare step keeps the setlist-controller#13 rule: Play resumes from the
// stop point (setlist-controller#59, pre-PR review 7, investigation B).
describe('a stopped step, then Play', () => {
  const START = '/live/song/start_playing';
  const CONTINUE = '/live/song/continue_playing';

  // Live plays from `position`, then stops two beats on, which is where continue_playing resumes.
  async function stoppedFrom(position: number) {
    const { rig, leader } = await playingAt(position, true);
    rig.live.advance(2 * BEAT_MS);
    await leader.snapshot(at(position + 2));
    leader.send({ kind: 'stop' });
    await leader.snapshot((snapshot) => at(position + 2)(snapshot) && !snapshot.playing);
    return { rig, leader };
  }

  async function playFrom(leader: Client) {
    const from = leader.received.length;
    leader.send({ kind: 'play' });
    return leader.snapshot((snapshot) => snapshot.playing && leader.received.indexOf(snapshot) >= from);
  }

  it("from Timeline view, Next into the next song parks on that song's first section, and Play starts Live there", async () => {
    const { rig, leader } = await stoppedFrom(98);

    leader.send(across('next'));
    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songThreeIntro]);
    await leader.snapshot((snapshot) => at(120)(snapshot) && snapshot.jump === null);

    const started = await playFrom(leader);
    expect(started.position).toBe(120);
    expect(started.now).toMatchObject({ song: 3, section: 1 });
    expect(rig.received(START)).toHaveLength(1);
    expect(rig.received(CONTINUE)).toEqual([]);
    rig.live.advance(BEAT_MS);
    expect((await leader.snapshot(at(121))).now).toMatchObject({ song: 3, section: 1 });
  });

  it("from Timeline view, Previous inside the song parks on that section's start, and Play starts Live there", async () => {
    const { rig, leader } = await stoppedFrom(98);

    leader.send(across('previous'));
    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songTwoIntro]);
    await leader.snapshot((snapshot) => at(80)(snapshot) && snapshot.jump === null);

    const started = await playFrom(leader);
    expect(started.position).toBe(80);
    expect(started.now).toMatchObject({ song: 2, section: 1 });
    expect(rig.received(START)).toHaveLength(1);
    expect(rig.received(CONTINUE)).toEqual([]);
    rig.live.advance(BEAT_MS);
    expect((await leader.snapshot(at(81))).now).toMatchObject({ song: 2, section: 1 });
  });

  // The page shows the first step's target at once, before Live reports the landing, so the second step
  // counts from there (setlist-controller#206).
  it('from Timeline view, Previous before Next has landed goes back from the section the page shows', async () => {
    const { rig, leader } = await stoppedFrom(98);
    rig.live.holdReplies();

    leader.send(across('next'));
    expect((await leader.snapshot(at(120))).now).toMatchObject({ song: 3, section: 1 });
    leader.send(across('previous'));
    await liveHasJumps(2);

    expect(jumps()).toEqual([CUES.songThreeIntro, CUES.songTwoChorus]);
  });

  it("from Timeline view, Next from a song's last section parks on its End, and Play starts Live there", async () => {
    const { rig, leader } = await stoppedFrom(58);

    leader.send(across('next'));
    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songOneEnd]);
    await leader.snapshot((snapshot) => at(64)(snapshot) && snapshot.jump === null);

    const started = await playFrom(leader);
    expect(started.position).toBe(64);
    expect(rig.received(START)).toHaveLength(1);
    expect(rig.received(CONTINUE)).toEqual([]);
    rig.live.advance(BEAT_MS);
    await leader.snapshot(at(65));
  });

  it('from Setlist view, the bare Previous jumps, and Play still resumes from the stop point', async () => {
    const { rig, leader } = await stoppedFrom(98);

    leader.send({ kind: 'previous' });
    await liveHasJumps(1);
    expect(jumps()).toEqual([CUES.songTwoIntro]);
    await leader.snapshot((snapshot) => at(80)(snapshot) && snapshot.jump === null);

    const resumed = await playFrom(leader);
    expect(resumed.position).toBe(100);
    expect(resumed.now).toMatchObject({ song: 2, section: 2 });
    expect(rig.received(CONTINUE)).toHaveLength(1);
    expect(rig.received(START)).toEqual([]);
  });
});

// The same three songs as the page sees them.
function song(number: number, sections: [string, number][], end: number | null, cue: number): Song {
  const built: Section[] = sections.map(([name, time], index) => ({ name, time, end: sections[index + 1]?.[1] ?? end, cue: cue + index }));
  return { number, title: null, sections: built, end, endCue: end === null ? null : cue + sections.length };
}
const UI_SET: SetList = {
  songs: [
    song(1, [['Count Off', 0], ['Intro', 8], ['Verse', 24], ['Ending', 40], ['Pad', 56]], 64, 0),
    song(2, [['Count Off', 72], ['Intro', 80], ['Chorus', 96]], null, 6),
    song(3, [['Count Off', 112], ['Intro', 120], ['Verse', 136]], 152, 9),
  ],
  warnings: [],
};

const playhead = (songNumber: number, section: number, next: number | 'end'): NowPlaying => ({ song: songNumber, section, next, bar: 1, bars: 4, fraction: 0 });

const BASE: ProducerSnapshot = {
  live: 'connected',
  set: UI_SET,
  playing: false,
  position: 84,
  now: playhead(2, 1, 2),
  jump: null,
  countIn: false,
  starting: false,
  endToggles: { 1: 'stop', 2: 'stop', 3: 'stop' },
  loop: null,
  safeMode: true,
  metronome: true,
  fade: null,
  chartRevision: 1,
  songMeters: { 1: 4, 2: 4, 3: 4 },
  songTimings: {},
  power: { source: 'ac', percent: 100 },
  cuesTrack: 'found',
  connections: [],
  connectionProblems: [],
  devices: [],
  activeMessages: [],
};

// Whether Previous and Next are enabled on the leader's page in that view.
function steps(overrides: Partial<ProducerSnapshot>, leaderView: 'setlist' | 'timeline') {
  const markup = renderToStaticMarkup(createElement(Page, { role: 'leader', snapshot: { ...BASE, ...overrides }, connected: true, send: () => {}, leaderView }));
  const region = leaderView === 'timeline' ? 'timeline-transport' : 'section-controls';
  const controls = new RegExp(`<section class="${region}"[^>]*>(.*?)</section>`).exec(markup)?.[1] ?? '';
  const enabled = (label: string) => {
    const button = [...controls.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(([, , body = '']) => body.replace(/<[^>]+>/g, '').trim() === label);
    expect(button, `${leaderView} ${label}`).toBeDefined();
    return !/disabled=""/.test(button?.[1] ?? '');
  };
  return { previous: enabled('Previous'), next: enabled('Next') };
}

describe("Timeline view's Previous and Next", () => {
  it("are enabled at a song's End while stopped, where Setlist view's have no section to act on", () => {
    const atEnd = { position: 66, now: null };
    expect(steps(atEnd, 'timeline')).toEqual({ previous: true, next: true });
    expect(steps(atEnd, 'setlist')).toEqual({ previous: false, next: false });
  });

  it("disable a crossing step while playing with Safe Mode on, and enable it with Safe Mode off or stopped, where Setlist view's stay in the song", () => {
    expect(steps({ playing: true, safeMode: true }, 'timeline')).toEqual({ previous: false, next: true });
    expect(steps({ playing: true, safeMode: false }, 'timeline')).toEqual({ previous: true, next: true });
    expect(steps({ playing: false, safeMode: true }, 'timeline')).toEqual({ previous: true, next: true });
    expect(steps({ playing: true, safeMode: true }, 'setlist')).toEqual({ previous: true, next: true });

    // On the last section of a song with no End cue, Next crosses.
    const chorus = { position: 100, now: playhead(2, 2, 'end') };
    expect(steps({ ...chorus, playing: true, safeMode: true }, 'timeline')).toEqual({ previous: true, next: false });
    expect(steps({ ...chorus, playing: true, safeMode: false }, 'timeline')).toEqual({ previous: true, next: true });
    expect(steps({ ...chorus, playing: true, safeMode: true }, 'setlist')).toEqual({ previous: true, next: false });
  });

  it("disable Previous on the first song's first section and Next after the last song's End", () => {
    const firstIntro = { position: 10, now: playhead(1, 1, 2) };
    expect(steps(firstIntro, 'timeline')).toEqual({ previous: false, next: true });
    expect(steps(firstIntro, 'setlist')).toEqual({ previous: true, next: true });
    expect(steps({ position: 154, now: null }, 'timeline')).toEqual({ previous: true, next: false });
  });

  it('disable Previous where every section before is skipped and so is the one playing, in Setlist view too', () => {
    const skipped = { ...UI_SET.songs[2]!, number: 1 };
    const set = { songs: [{ ...skipped, sections: skipped.sections.map((section, index) => (index < 2 ? { ...section, skip: true as const } : section)) }], warnings: [] };
    expect(steps({ set, position: 122, now: playhead(1, 1, 2) }, 'setlist')).toEqual({ previous: false, next: true });
    expect(steps({ set, position: 138, now: playhead(1, 2, 'end') }, 'setlist')).toEqual({ previous: true, next: true });
  });

  it("keep a held count-in's edges inside its song, and cross once it has landed", () => {
    const held = { playing: true, position: 74, now: playhead(2, 0, 1), countIn: true };
    expect(steps({ ...held, jump: { song: 2, section: 2 }, countInNext: 'end' }, 'timeline')).toEqual({ previous: true, next: false });
    expect(steps({ ...held, jump: { song: 2, section: 1 }, countInNext: 2 }, 'timeline')).toEqual({ previous: false, next: true });
    expect(steps({ ...held, jump: { song: 2, section: 1 }, countInNext: 2 }, 'setlist')).toEqual({ previous: false, next: true });

    // Song 1 with its Ending skipped: nothing after the Verse but the Pad, which no count-in lands on.
    const first = UI_SET.songs[0]!;
    const set = { ...UI_SET, songs: [{ ...first, sections: first.sections.map((section, index) => (index === 3 ? { ...section, skip: true as const } : section)) }, ...UI_SET.songs.slice(1)] };
    expect(steps({ ...held, set, now: playhead(1, 1, 2), jump: { song: 1, section: 2 }, countInNext: 4 }, 'timeline')).toEqual({ previous: true, next: false });

    const landed = { playing: true, safeMode: false, position: 98, now: playhead(2, 2, 'end') };
    expect(steps(landed, 'timeline')).toEqual({ previous: true, next: true });
  });
});
