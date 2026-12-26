import { describe, expect, it } from 'vitest';
import { countInBars, countInFor, countInLandsOn, countStart, songTop } from '../src/shared/count-in.ts';
import type { Song } from '../src/shared/snapshot.ts';

// A song of locators by beat, each section ending where the next starts, and the last on the End.
function song(sections: [string, number][], end: number): Song {
  return {
    number: 1,
    title: null,
    sections: sections.map(([name, time], index) => ({ name, time, end: sections[index + 1]?.[1] ?? end, cue: index })),
    end,
    endCue: sections.length,
  };
}

describe("the count's length from Live's count-in setting", () => {
  it.each([
    { setting: 'None', index: 0, bars: 1 },
    { setting: '1 Bar', index: 1, bars: 1 },
    { setting: '2 Bars', index: 2, bars: 2 },
    { setting: '4 Bars', index: 3, bars: 4 },
  ])('$setting counts $bars', ({ index, bars }) => {
    expect(countInBars(index)).toBe(bars);
  });

  it.each([-1, 4, 1.5, Number.NaN])('an index Live does not have, %s, counts 1 bar', (index) => {
    expect(countInBars(index)).toBe(1);
  });
});

describe('where the count starts', () => {
  // A Count Off of 2 bars, an Intro of 4 and a Verse of 4, in 4/4.
  const fourFour = song(
    [
      ['Count Off', 0],
      ['Intro', 8],
      ['Verse', 24],
      ['Bridge', 40],
    ],
    56,
  );

  it.each([
    { bars: 1, start: 36 },
    { bars: 2, start: 32 },
    { bars: 4, start: 24 },
  ])('$bars bars before the Bridge in 4/4', ({ bars, start }) => {
    expect(countStart(fourFour, 3, bars, 4)).toBe(start);
  });

  it('counts bars of 3 beats in 6/8', () => {
    const sixEight = song(
      [
        ['Count Off', 0],
        ['Intro', 6],
        ['Verse', 18],
        ['Bridge', 30],
      ],
      42,
    );
    expect(countStart(sixEight, 3, 2, 3)).toBe(24);
  });

  it("starts on the song's start, the Count Off on beat 0, when the song has fewer bars before the section", () => {
    // 4 bars before the Verse would be beat 8, 2 bars before the Count Off.
    const short = song(
      [
        ['Count Off', 0],
        ['Intro', 8],
        ['Verse', 16],
      ],
      32,
    );
    expect(countStart(short, 2, 4, 4)).toBe(0);
  });

  it("never starts before its own song's start, a Count Off on the End of the song before", () => {
    const second: Song = {
      number: 2,
      title: null,
      sections: [
        { name: 'Count Off', time: 16, end: 24, cue: 2 },
        { name: 'Intro', time: 24, end: 32, cue: 3 },
        { name: 'Verse', time: 32, end: 40, cue: 4 },
      ],
      end: 40,
      endCue: 5,
    };
    expect(countStart(second, 2, 4, 4)).toBe(16);
    expect(countStart(second, 2, 2, 4)).toBe(24);
  });
});

// A song with the sections named here, 8 beats each, the ones with a `-` before the name skipped.
function flagged(...names: string[]): Song {
  const built = song(
    names.map((name, index) => [name.replace('-', ''), index * 8]),
    names.length * 8,
  );
  for (const [index, section] of built.sections.entries()) if (names[index]!.startsWith('-')) section.skip = true;
  return built;
}

describe('where a song starts', () => {
  it.each([
    { what: 'its Count Off', names: ['Count Off', '-Intro', 'Verse'], top: 0 },
    { what: 'its Count Off, flagged to be skipped by hand', names: ['-Count Off', '-Intro', 'Verse'], top: 0 },
    { what: 'its Count Off after a skipped section', names: ['-Intro', '-Count Off', 'Verse'], top: 1 },
    { what: 'its first section with no Count Off', names: ['Intro', 'Verse'], top: 0 },
    { what: 'the first section not skipped with no Count Off', names: ['-Intro', '-Verse', 'Bridge'], top: 2 },
    { what: 'its first section when every one is skipped', names: ['-Intro', '-Verse'], top: 0 },
  ])('is $what', ({ names, top }) => {
    expect(songTop(flagged(...names))).toBe(top);
  });
});

describe('a count-in with skipped sections after the Count Off', () => {
  const skippedIntro = flagged('Count Off', '-Intro', 'Verse', 'Bridge');

  it('does what Play from start does on the first section not skipped, which a held count-in still lands on', () => {
    expect(countInFor(skippedIntro, 2)).toEqual({ kind: 'play-from-start' });
    expect([0, 1, 2, 3].map((section) => countInLandsOn(skippedIntro, section))).toEqual([false, true, true, true]);
    expect(countInFor(skippedIntro, 3)).toEqual({ kind: 'count-in', countOff: 0 });
    // With every section skipped the Count Off goes to the End.
    expect(countInFor(flagged('Count Off', '-Intro', '-Verse'), 2)).toEqual({ kind: 'count-in', countOff: 0 });
  });
});
