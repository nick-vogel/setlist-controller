import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Role } from '../src/shared/routes.ts';
import type { NowPlaying, SetList, Snapshot } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { formatSeconds, setSeconds, songSeconds, timeLeft, type Playhead } from '../web/src/durations.ts';
import { NowPlaying as NowPlayingPanel } from '../web/src/NowPlaying.tsx';

// The totals a page shows from each song's timing: a song's and the set's, gaps included and skipped sections left out,
// and what is left of each at the playhead, approximate while a loop is on.

// Song 1: Count Off 0-8, Verse 8-24, a skipped Tag 24-32, End 32. A gap to song 2 at 40: Intro 40-56, End 56.
// Song 3: Verse 64-80, End 80.
const SET: SetList = {
  songs: [
    {
      number: 1,
      title: 'First',
      sections: [
        { name: 'Count Off', time: 0, end: 8, cue: 0 },
        { name: 'Verse', time: 8, end: 24, cue: 1 },
        { name: 'Tag', time: 24, end: 32, cue: 2, skip: true },
      ],
      end: 32,
      endCue: 3,
    },
    { number: 2, title: 'Second', sections: [{ name: 'Intro', time: 40, end: 56, cue: 4 }], end: 56, endCue: 5 },
    { number: 3, title: 'Third', sections: [{ name: 'Verse', time: 64, end: 80, cue: 6 }], end: 80, endCue: 7 },
  ],
  warnings: [],
};

const TIMINGS: Snapshot['songTimings'] = {
  1: { sections: [4, 10, 5], gap: 6, source: 'build' },
  2: { sections: [20], gap: 3, source: 'build' },
  3: { sections: [30], gap: null, source: 'build' },
};

const at = (song: number, section: number, fraction = 0): NowPlaying => ({ song, section, next: 'end', bar: 1, bars: 4, fraction });
const playhead = (now: NowPlaying | null, position: number | null, loop: Snapshot['loop'] = null, jump: Snapshot['jump'] = null, countIn = false, playing = true): Playhead => ({ now, position, loop, jump, countIn, playing });

describe('song and set totals', () => {
  it('counts every section a song plays and leaves out a skipped one', () => {
    expect(songSeconds(SET.songs[0]!, TIMINGS[1])).toEqual({ seconds: 14, atLeast: false });
    expect(songSeconds(SET.songs[1]!, TIMINGS[2])).toEqual({ seconds: 20, atLeast: false });
  });

  it('gives no total for a song with no timing, or one with a section it plays not timed', () => {
    expect(songSeconds(SET.songs[0]!, undefined)).toBeNull();
    expect(songSeconds(SET.songs[0]!, { sections: [4, null, 5], gap: null, source: 'tempo' })).toBeNull();
    // A skipped section with no timing does not matter.
    expect(songSeconds(SET.songs[0]!, { sections: [4, 10, null], gap: null, source: 'tempo' })).toEqual({ seconds: 14, atLeast: false });
  });

  it('counts the whole set with the gaps between songs, and not a gap after the last song', () => {
    expect(setSeconds(SET, TIMINGS)).toEqual({ seconds: 14 + 6 + 20 + 3 + 30, atLeast: false });
  });

  it('says the set total is a minimum when a song or a gap is not timed, and gives none when no song is', () => {
    expect(setSeconds(SET, { 1: { ...TIMINGS[1]!, gap: null }, 3: TIMINGS[3]! })).toEqual({ seconds: 14 + 30, atLeast: true });
    expect(setSeconds(SET, {})).toBeNull();
  });
});

describe('the time left at the playhead', () => {
  it('counts the rest of the section by its beats, the later sections the song plays, and the rest of the set', () => {
    // A quarter through the Verse, 8 to 24: 12 of its 16 beats are left.
    expect(timeLeft(SET, TIMINGS, playhead(at(1, 1), 12, null))).toEqual({ song: 7.5, set: { seconds: 7.5 + 6 + 20 + 3 + 30, atLeast: false }, approximate: false });
  });

  it('counts the rest of a skipped section the playhead is in, but no skipped section after it', () => {
    expect(timeLeft(SET, TIMINGS, playhead(at(1, 0), 4, null)).song).toBe(2 + 10);
    expect(timeLeft(SET, TIMINGS, playhead(at(1, 2), 28, null)).song).toBe(2.5);
  });

  it('counts what is left of the gap between two songs, and gives no song time', () => {
    // Halfway through the gap from 32 to 40.
    expect(timeLeft(SET, TIMINGS, playhead(null, 36, null))).toEqual({ song: null, set: { seconds: 3 + 20 + 3 + 30, atLeast: false }, approximate: false });
  });

  it('counts all of the set before the first song, and nothing after the last', () => {
    const before = { songs: SET.songs.map((song) => ({ ...song, sections: song.sections.map((section) => ({ ...section, time: section.time + 8, end: section.end! + 8 })), end: song.end! + 8 })), warnings: [] };
    expect(timeLeft(before, TIMINGS, playhead(null, 2, null)).set).toEqual({ seconds: 14 + 6 + 20 + 3 + 30, atLeast: false });
    expect(timeLeft(SET, TIMINGS, playhead(null, 90, null))).toEqual({ song: null, set: null, approximate: false });
  });

  it('says the time left is a minimum when a later song is not timed', () => {
    const timings = { 1: TIMINGS[1]!, 2: TIMINGS[2]! };
    expect(timeLeft(SET, timings, playhead(at(2, 0), 48, null))).toEqual({ song: 10, set: { seconds: 10 + 3, atLeast: true }, approximate: false });
  });

  it('gives no song time for a song with no timing, and a minimum for the set', () => {
    expect(timeLeft(SET, { 3: TIMINGS[3]! }, playhead(at(2, 0), 48, null))).toEqual({ song: null, set: { seconds: 30, atLeast: true }, approximate: false });
  });

  it('is approximate while a loop is on', () => {
    expect(timeLeft(SET, TIMINGS, playhead(at(1, 1), 12, { start: 8, length: 16, section: { song: 1, section: 1 } })).approximate).toBe(true);
  });

  // The jump lands on the next bar line, or at the end of a count-in's Count Off, so the time left counts from there.
  it.each([
    { what: 'Previous, back to the Count Off of the same song', jump: { song: 1, section: 0 }, song: 4 + 10, set: 14 + 59 },
    { what: 'a tap on a section of a later song', jump: { song: 3, section: 0 }, song: 30, set: 30 },
    { what: "Next to a song's End", jump: { song: 1, section: 'end' as const }, song: 0, set: 59 },
    { what: 'a tap on a skipped section, which then plays', jump: { song: 1, section: 2 }, song: 5, set: 5 + 59 },
  ])('counts from where a waiting jump lands: $what', ({ jump, song, set }) => {
    expect(timeLeft(SET, TIMINGS, playhead(at(1, 1), 12, null, jump))).toEqual({ song, set: { seconds: set, atLeast: false }, approximate: false });
  });

  it("counts the rest of a count-in's Count Off, then the song from its target, leaving out the sections it counts in past", () => {
    // A quarter through the Count Off, 0 to 8, counting in to the Verse.
    const found = timeLeft(SET, TIMINGS, playhead(at(1, 0), 2, null, { song: 1, section: 1 }, true));
    expect(found).toEqual({ song: 3 + 10, set: { seconds: 13 + 59, atLeast: false }, approximate: false });
  });

  it('knows nothing of the set when the playhead is in an untimed last song, or a jump waits for one', () => {
    const untimedLast = { 1: TIMINGS[1]!, 2: TIMINGS[2]! };
    expect(timeLeft(SET, untimedLast, playhead(at(3, 0), 70, null))).toEqual({ song: null, set: null, approximate: false });
    expect(timeLeft(SET, untimedLast, playhead(at(1, 1), 12, null, { song: 3, section: 0 }))).toEqual({ song: null, set: null, approximate: false });
    expect(timeLeft(SET, {}, playhead(at(3, 0), 70, null))).toEqual({ song: null, set: null, approximate: false });
  });

  it("counts nothing left of the set for a jump to the last song's End, timed or not", () => {
    const untimedLast = { 1: TIMINGS[1]!, 2: TIMINGS[2]! };
    expect(timeLeft(SET, untimedLast, playhead(at(3, 0), 70, null, { song: 3, section: 'end' }))).toEqual({ song: 0, set: { seconds: 0, atLeast: false }, approximate: false });
  });

  // The page has the count-in before Live reports that it plays the Count Off, so the playhead is still where it was.
  it("counts all of the target song's Count Off for a count-in that Live has not started yet", () => {
    // From the middle of song 2's Intro, a count-in to song 1's Verse: its 4 s Count Off, then the Verse.
    expect(timeLeft(SET, TIMINGS, playhead(at(2, 0), 48, null, { song: 1, section: 1 }, true)).song).toBe(4 + 10);
    // From between songs 1 and 2.
    expect(timeLeft(SET, TIMINGS, playhead(null, 36, null, { song: 1, section: 1 }, true)).song).toBe(4 + 10);
  });

  it("counts all of the target song's Count Off while Live is stopped in it, before the count-in starts", () => {
    // Live stopped at beat 6 of song 1's Count Off, 0 to 8, and the leader counts in to the Verse.
    expect(timeLeft(SET, TIMINGS, playhead(at(1, 0), 6, null, { song: 1, section: 1 }, true, false)).song).toBe(4 + 10);
  });

  it('counts no lead for a count-in to a song with no Count Off', () => {
    expect(timeLeft(SET, TIMINGS, playhead(at(1, 1), 12, null, { song: 2, section: 0 }, true)).song).toBe(20);
  });

  it("knows nothing of the song's time left for a count-in whose Count Off is not timed", () => {
    const untimedCountOff = { ...TIMINGS, 1: { ...TIMINGS[1]!, sections: [null, 10, 5] } };
    expect(timeLeft(SET, untimedCountOff, playhead(at(2, 0), 48, null, { song: 1, section: 1 }, true)).song).toBeNull();
  });

  it('knows nothing before Live reports the position', () => {
    expect(timeLeft(SET, TIMINGS, playhead(null, null, null))).toEqual({ song: null, set: null, approximate: false });
  });
});

describe('how a page rounds seconds', () => {
  it('rounds each song and gap of the set total, so it is the sum of what the setlist shows and its gaps', () => {
    const timings = {
      1: { sections: [2.4, 2.4, 0], gap: 0.4, source: 'tempo' as const },
      2: { sections: [2.4], gap: 0.4, source: 'tempo' as const },
      3: { sections: [2.4], gap: null, source: 'tempo' as const },
    };
    // 5 + 2 + 2, where the seconds unrounded add up to 10.4.
    expect(setSeconds(SET, timings)).toEqual({ seconds: 9, atLeast: false });
  });

  it.each([
    [0, '0:00'],
    [0.2, '0:01'],
    [59, '0:59'],
    [59.5, '1:00'],
  ])('rounds %s seconds left up, to %s', (seconds, text) => {
    expect(formatSeconds(seconds, 'up')).toBe(text);
  });
});

describe('how a page writes seconds', () => {
  it.each([
    [0, '0:00'],
    [5.4, '0:05'],
    [65, '1:05'],
    [600, '10:00'],
    [3725, '1:02:05'],
  ])('writes %s seconds as %s', (seconds, text) => {
    expect(formatSeconds(seconds)).toBe(text);
  });
});

const SNAPSHOT: Snapshot = {
  live: 'connected',
  set: SET,
  playing: true,
  position: 12,
  now: at(1, 1),
  jump: null,
  countIn: false,
  starting: false,
  endToggles: { 1: 'stop', 2: 'stop', 3: 'stop' },
  fade: null,
  loop: null,
  safeMode: false,
  metronome: true,
  chartRevision: 1,
  songMeters: { 1: 4, 2: 4, 3: 4 },
  songTimings: TIMINGS,
  power: { source: 'ac', percent: 100 },
  cuesTrack: 'found',
};

// The text a page shows, without its markup.
const text = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const page = (role: Role, changes: Partial<Snapshot> = {}) =>
  renderToStaticMarkup(createElement(Page, { role, snapshot: { ...SNAPSHOT, ...changes }, connected: true, send: () => {} }));
const line = (markup: string, name: string) => text(new RegExp(`<p class="${name}">(.*?)</p>`).exec(markup)?.[1] ?? 'missing');
const all = (markup: string, name: string) => [...markup.matchAll(new RegExp(`<p class="${name}">(.*?)</p>`, 'g'))].map((match) => text(match[1]!));
const panel = (changes: Partial<Snapshot> = {}) => {
  const { live, set, now, jump, countIn, countInNext, loop, songTimings, position, playing, jumpsMade, jumpMakes, countInBeats, passesLeft } = { ...SNAPSHOT, ...changes };
  return renderToStaticMarkup(createElement(NowPlayingPanel, { live, set, now, jump, countIn, countInNext, loop, timings: songTimings, position, playing, jumpsMade, jumpMakes, countInBeats, passesLeft }));
};

describe('the durations a page shows', () => {
  it.each(['leader', 'viewer'] as const)("shows each song's duration under its title and the set's total over the setlist, on the %s page", (role) => {
    const markup = page(role);
    expect(all(markup, 'song-duration')).toEqual(['0:14', '0:20', '0:30']);
    expect(line(markup, 'set-duration')).toBe('Set 1:13');
  });

  it('shows no duration for a song with no timing, and the set total as a minimum', () => {
    const markup = page('leader', { songTimings: { 2: TIMINGS[2]!, 3: TIMINGS[3]! } });
    expect(all(markup, 'song-duration')).toEqual(['0:20', '0:30']);
    expect(line(markup, 'set-duration')).toBe('Set at least 0:53');
  });

  it('shows no set total when no song is timed', () => {
    expect(page('leader', { songTimings: {} })).not.toContain('set-duration');
  });

  it('shows the time left in the song and in the set under the progress bar', () => {
    expect(line(panel(), 'now-time-left')).toBe('0:08 left in song \u00b7 1:07 left in set');
  });

  it('marks the time left approximate while a loop is on, and the set time as a minimum when a song is not timed', () => {
    expect(line(panel({ loop: { start: 8, length: 16, section: { song: 1, section: 1 } } }), 'now-time-left')).toBe('~0:08 left in song \u00b7 ~1:07 left in set');
    expect(line(panel({ songTimings: { 1: TIMINGS[1]!, 2: TIMINGS[2]! } }), 'now-time-left')).toBe('0:08 left in song \u00b7 at least 0:37 left in set');
  });

  it('shows only the set time between songs, and keeps the line in place with nothing known', () => {
    expect(line(panel({ now: null, position: 36 }), 'now-time-left')).toBe('0:56 left in set');
    expect(line(panel({ songTimings: {} }), 'now-time-left')).toBe('');
  });
});
