import { describe, expect, it } from 'vitest';
import { countInStep, firstSection, lastSection, stepTarget } from '../src/shared/section-step.ts';
import type { Section, SetList, Song } from '../src/shared/snapshot.ts';

// Builds a song from its section names and start beats, with each section ending on the next one, and
// the last on the End when the song has one. Cue indexes run on from `cue`.
function song(number: number, sections: [string, number][], end: number | null, cue: number): Song {
  const built: Section[] = sections.map(([name, time], index) => ({
    name,
    time,
    end: sections[index + 1]?.[1] ?? end,
    cue: cue + index,
  }));
  return { number, title: null, sections: built, end, endCue: end === null ? null : cue + sections.length };
}

// Song 1 has a Count Off, a Pad and an End, with two bars before song 2. Song 2 has no End, so song 3's
// first locator closes it. Song 3 is the last song, with an End.
const SONG_1 = song(1, [['Count Off', 0], ['Intro', 8], ['Verse', 24], ['Ending', 40], ['Pad', 56]], 64, 0);
const SONG_2 = song(2, [['Count Off', 72], ['Intro', 80], ['Chorus', 96]], null, 6);
const SONG_3 = song(3, [['Count Off', 112], ['Intro', 120], ['Verse', 136]], 152, 9);
const SET: SetList = { songs: [SONG_1, SONG_2, SONG_3], warnings: [] };

const at = (songNumber: number, section: number) => ({ song: songNumber, section });

describe('first and last section', () => {
  it('passes over the Count Off at the start and the Pad at the end', () => {
    expect(firstSection(SONG_1)).toBe(1);
    expect(lastSection(SONG_1)).toBe(3);
    expect(firstSection(SONG_2)).toBe(1);
    expect(lastSection(SONG_2)).toBe(2);
  });

  it('takes the first section that is no Pad in a song with no Count Off', () => {
    const noCountOff = song(4, [['Pad', 0], ['Intro', 8], ['Verse', 16], ['Pad Out', 24]], 32, 0);
    expect(firstSection(noCountOff)).toBe(1);
    expect(lastSection(noCountOff)).toBe(2);
  });

  it('has neither in a song with no section a count-in lands on', () => {
    const empty = song(4, [['Count Off', 0], ['Pad', 8]], 16, 0);
    expect(firstSection(empty)).toBeNull();
    expect(lastSection(empty)).toBeNull();
  });
});

describe('a step inside the song', () => {
  it('is the same with and without across', () => {
    for (const across of [false, true]) {
      expect(stepTarget(SET, at(1, 2), 30, 'next', across), `across=${across}`).toEqual(at(1, 3));
      expect(stepTarget(SET, at(1, 2), 30, 'previous', across), `across=${across}`).toEqual(at(1, 1));
      // Next from the Pad to the song's End.
      expect(stepTarget(SET, at(1, 4), 58, 'next', across), `across=${across}`).toEqual({ song: 1, section: 'end' });
      // Previous from the Pad to the Ending.
      expect(stepTarget(SET, at(1, 4), 58, 'previous', across), `across=${across}`).toEqual(at(1, 3));
    }
  });
});

describe("Next from a song's last section, with a Pad after it", () => {
  const PAD_OUT = song(2, [['Count Off', 72], ['Intro', 80], ['Ending', 96], ['Pad Out', 104]], null, 6);

  it("passes over the Pad to the song's End with across, and steps onto the Pad without", () => {
    expect(stepTarget(SET, at(1, 3), 44, 'next', true)).toEqual({ song: 1, section: 'end' });
    expect(stepTarget(SET, at(1, 3), 44, 'next', false)).toEqual(at(1, 4));
  });

  it("passes over the Pad into the next song in a song with no End cue, and steps onto it in the set's last song", () => {
    const set: SetList = { songs: [SONG_1, PAD_OUT, SONG_3], warnings: [] };
    expect(stepTarget(set, at(2, 2), 98, 'next', true)).toEqual(at(3, 1));
    expect(stepTarget(set, at(2, 2), 98, 'next', false)).toEqual(at(2, 3));
    // Nothing to cross to: the press still does what it did.
    expect(stepTarget({ songs: [SONG_1, PAD_OUT], warnings: [] }, at(2, 2), 98, 'next', true)).toEqual(at(2, 3));
  });

  it('steps through a Pad between two sections, and from a Pad onto the Pad Out after it', () => {
    const pads = song(1, [['Count Off', 0], ['Verse', 8], ['Pad', 24], ['Ending', 40], ['Pad', 48], ['Pad Out', 56]], 64, 0);
    const set: SetList = { songs: [pads, SONG_2], warnings: [] };
    expect(stepTarget(set, at(1, 1), 10, 'next', true)).toEqual(at(1, 2));
    expect(stepTarget(set, at(1, 2), 26, 'next', true)).toEqual(at(1, 3));
    expect(stepTarget(set, at(1, 3), 42, 'next', true)).toEqual({ song: 1, section: 'end' });
    expect(stepTarget(set, at(1, 4), 50, 'next', true)).toEqual(at(1, 5));
  });

  it("goes to a planned jump's target from the last section, with and without across", () => {
    for (const across of [false, true]) expect(stepTarget(SET, { ...at(1, 3), next: 1 }, 44, 'next', across)).toEqual(at(1, 1));
  });
});

describe('Next by the planned order', () => {
  it('goes to the planned next the snapshot shows, passing a skipped section, with and without across', () => {
    for (const across of [false, true]) {
      // The Verse skipped: Next from the Intro goes to the Ending.
      expect(stepTarget(SET, { ...at(1, 1), next: 3 }, 10, 'next', across), `across=${across}`).toEqual(at(1, 3));
      // A planned jump back from the Ending to the Intro.
      expect(stepTarget(SET, { ...at(1, 3), next: 1 }, 44, 'next', across), `across=${across}`).toEqual(at(1, 1));
    }
  });

  it("ends the song where the planned order ends it: at its End, or with across into the next song's first section", () => {
    // Song 1 has an End: from the Verse with the rest skipped, Next goes to it.
    expect(stepTarget(SET, { ...at(1, 2), next: 'end' }, 30, 'next', true)).toEqual({ song: 1, section: 'end' });
    // Song 2 has none: from its Intro with the Chorus skipped, Next crosses only with across.
    expect(stepTarget(SET, { ...at(2, 1), next: 'end' }, 84, 'next', true)).toEqual(at(3, 1));
    expect(stepTarget(SET, { ...at(2, 1), next: 'end' }, 84, 'next', false)).toBeNull();
  });
});

// The same songs with sections skipped by `+SKIP`, each named by song number and section index.
function skipping(...skips: [number, number][]): SetList {
  const songs = SET.songs.map((song) => ({
    ...song,
    sections: song.sections.map((section, index) => (skips.some(([number, at]) => number === song.number && at === index) ? { ...section, skip: true as const } : section)),
  }));
  return { songs, warnings: [] };
}

describe('Previous and Next over skipped sections', () => {
  it('Previous goes to the section before that is not skipped, with and without across', () => {
    for (const across of [false, true]) {
      expect(stepTarget(skipping([1, 2]), at(1, 3), 44, 'previous', across), `across=${across}`).toEqual(at(1, 1));
      expect(stepTarget(skipping([1, 3], [1, 2]), at(1, 4), 58, 'previous', across), `across=${across}`).toEqual(at(1, 1));
      // From a skipped section the leader tapped.
      expect(stepTarget(skipping([1, 2], [1, 3]), at(1, 3), 44, 'previous', across), `across=${across}`).toEqual(at(1, 1));
    }
  });

  it("Previous with every section before skipped goes back to the section's own start, and from a skipped one nowhere", () => {
    const noCountOff: SetList = { songs: [song(1, [['Intro', 0], ['Verse', 16], ['Chorus', 32]], 48, 0)], warnings: [] };
    noCountOff.songs[0]!.sections[0]!.skip = true;
    expect(stepTarget(noCountOff, at(1, 1), 20, 'previous', false)).toEqual(at(1, 1));
    expect(stepTarget(noCountOff, at(1, 0), 4, 'previous', false)).toBeNull();
  });

  it("crosses to the next song's first section that is not skipped", () => {
    expect(stepTarget(skipping([3, 1]), at(2, 2), 100, 'next', true)).toEqual(at(3, 2));
    expect(stepTarget(skipping([2, 1]), null, 66, 'next', true)).toEqual(at(2, 2));
  });

  it("crosses back to the previous song's last section that is not skipped, from a song's first one that is not", () => {
    expect(stepTarget(skipping([1, 3]), at(2, 1), 84, 'previous', true)).toEqual(at(1, 2));
    expect(stepTarget(skipping([1, 3]), null, 66, 'previous', true)).toEqual(at(1, 2));
    // Song 2's Intro skipped: its Chorus is its first section, and a step back from either leaves the song.
    expect(stepTarget(skipping([2, 1]), at(2, 2), 100, 'previous', true)).toEqual(at(1, 3));
    expect(stepTarget(skipping([2, 1]), at(2, 1), 84, 'previous', true)).toEqual(at(1, 3));
  });

  it('Next passes over the Pad from the last section that is not skipped', () => {
    expect(stepTarget(skipping([1, 3]), { ...at(1, 2), next: 4 }, 30, 'next', true)).toEqual({ song: 1, section: 'end' });
  });
});

describe("a held count-in's step", () => {
  it('Next passes over a planned jump to a skipped section, to the next section after it that is not', () => {
    const jumping: Song = { ...SONG_1, sections: SONG_1.sections.map((section, index) => (index === 2 ? { ...section, jump: 1 } : section)) };
    expect(countInStep(jumping, 2, 'next')).toBe(1);
    const skipped: Song = { ...jumping, sections: jumping.sections.map((section, index) => (index === 1 ? { ...section, skip: true } : section)) };
    expect(countInStep(skipped, 2, 'next')).toBe(3);
  });
});

describe('a step across a song boundary', () => {
  it("goes from the last section of a song with no End cue to the next song's first section, only with across", () => {
    expect(stepTarget(SET, at(2, 2), 100, 'next', true)).toEqual(at(3, 1));
    expect(stepTarget(SET, at(2, 2), 100, 'next', false)).toBeNull();
  });

  it("goes back from the first section, or the Count Off before it, to the previous song's last section, passing over its Pad, only with across", () => {
    expect(stepTarget(SET, at(2, 1), 84, 'previous', true)).toEqual(at(1, 3));
    expect(stepTarget(SET, at(2, 0), 74, 'previous', true)).toEqual(at(1, 3));
    // Without across, back one section, and on section 0 back to its own start.
    expect(stepTarget(SET, at(2, 1), 84, 'previous', false)).toEqual(at(2, 0));
    expect(stepTarget(SET, at(2, 0), 74, 'previous', false)).toEqual(at(2, 0));
  });

  it("steps from a song's End to the next song's first section, and back to the song's last section, only with across", () => {
    for (const position of [64, 68, 71.5]) {
      expect(stepTarget(SET, null, position, 'next', true), `at ${position}`).toEqual(at(2, 1));
      expect(stepTarget(SET, null, position, 'previous', true), `at ${position}`).toEqual(at(1, 3));
      expect(stepTarget(SET, null, position, 'next', false), `at ${position}`).toBeNull();
      expect(stepTarget(SET, null, position, 'previous', false), `at ${position}`).toBeNull();
    }
  });

  it('crosses into and out of a song with no Count Off at its first section that is no Pad', () => {
    const noCountOff = song(2, [['Pad', 72], ['Intro', 80], ['Chorus', 96]], 112, 6);
    const set: SetList = { songs: [SONG_1, noCountOff], warnings: [] };
    expect(stepTarget(set, null, 66, 'next', true)).toEqual(at(2, 1));
    expect(stepTarget(set, at(2, 1), 84, 'previous', true)).toEqual(at(1, 3));
    expect(stepTarget(set, at(2, 0), 74, 'previous', true)).toEqual(at(1, 3));
  });

  it('has nowhere to go before the first song or after the last', () => {
    expect(stepTarget(SET, at(1, 1), 10, 'previous', true)).toBeNull();
    expect(stepTarget(SET, at(1, 0), 2, 'previous', true)).toBeNull();
    expect(stepTarget(SET, null, 152, 'next', true)).toBeNull();
    expect(stepTarget(SET, null, 160, 'next', true)).toBeNull();
    // Previous from after the last song's End still goes back to its last section.
    expect(stepTarget(SET, null, 160, 'previous', true)).toEqual(at(3, 2));
    // The last song with no End runs on, so Next from its last section has nowhere to go.
    const runOn: SetList = { songs: [SONG_1, SONG_2], warnings: [] };
    expect(stepTarget(runOn, at(2, 2), 100, 'next', true)).toBeNull();
  });

  it('refuses a step into a neighbour with no section to land on, rather than going on past it', () => {
    const empty = song(2, [['Count Off', 72], ['Pad', 80]], 88, 6);
    const set: SetList = { songs: [SONG_1, empty, { ...SONG_3, number: 3 }], warnings: [] };
    expect(stepTarget(set, null, 66, 'next', true)).toBeNull();
    expect(stepTarget(set, at(3, 1), 122, 'previous', true)).toBeNull();
  });

  it('is never a step with no section playing and no End before the playhead', () => {
    const late: SetList = { songs: [{ ...SONG_1, sections: SONG_1.sections.map((s) => ({ ...s, time: s.time + 16, end: s.end === null ? null : s.end + 16 })), end: 80 }], warnings: [] };
    expect(stepTarget(late, null, 4, 'next', true)).toBeNull();
    expect(stepTarget(late, null, 4, 'previous', true)).toBeNull();
    expect(stepTarget(SET, null, null, 'next', true)).toBeNull();
  });
});
