import { describe, expect, it } from 'vitest';
import { barLines, barStartAt, nearestBarLine } from '../src/shared/bar-grid.ts';
import type { SetList } from '../src/shared/snapshot.ts';

// The bar grid the timeline draws its ticks on and a bar seek snaps to: each section's bar lines run
// from its start in its own meter, where a section at or after a song's Pad takes the next song's.

// Song 1 in 4/4, whose Pad runs in Song 2's 3/4, a gap, then Song 2 in 3/4.
const SET: SetList = {
  songs: [
    {
      number: 1,
      title: 'Build My Life',
      sections: [
        { name: 'Count Off', time: 0, end: 8, cue: 0 },
        { name: 'Verse', time: 8, end: 24, cue: 1 },
        { name: 'Pad', time: 24, end: 30, cue: 2 },
      ],
      end: 30,
      endCue: 3,
    },
    {
      number: 2,
      title: 'Goodness of God',
      sections: [
        { name: 'Intro', time: 42, end: 54, cue: 4 },
        { name: 'Chorus', time: 54, end: 66, cue: 5 },
        { name: 'Pad Out', time: 66, end: 72, cue: 6 },
      ],
      end: 72,
      endCue: 7,
    },
  ],
  warnings: [],
};
const METERS = { 1: 4, 2: 3 };

describe('the bar grid', () => {
  it("draws each section's bar lines from its start in its song's meter, and a Pad's in the next song's", () => {
    expect(barLines(SET, METERS).map(({ address, beats }) => [address.song, address.section, beats])).toEqual([
      [1, 0, [0, 4]],
      [1, 1, [8, 12, 16, 20]],
      [1, 2, [24, 27]],
      [2, 0, [42, 45, 48, 51]],
      [2, 1, [54, 57, 60, 63]],
      [2, 2, [66, 69]],
    ]);
  });

  it("snaps an off-grid beat to the nearest bar line in its song's meter, with the section and bar", () => {
    expect(nearestBarLine(SET, METERS, 13.9)).toEqual({ beat: 12, address: { song: 1, section: 1 }, bar: 2 });
    expect(nearestBarLine(SET, METERS, 14.1)).toEqual({ beat: 16, address: { song: 1, section: 1 }, bar: 3 });
    expect(nearestBarLine(SET, METERS, 46.4)).toEqual({ beat: 45, address: { song: 2, section: 0 }, bar: 2 });
    expect(nearestBarLine(SET, METERS, 47.6)).toEqual({ beat: 48, address: { song: 2, section: 0 }, bar: 3 });
  });

  it("snaps inside a Pad to the next song's meter", () => {
    // A 4/4 grid would put beat 25.8 nearest the Pad's start at 24.
    expect(nearestBarLine(SET, METERS, 25.8)).toEqual({ beat: 27, address: { song: 1, section: 2 }, bar: 2 });
  });

  it('snaps a beat in the gap between songs to the nearest bar line on either side', () => {
    expect(nearestBarLine(SET, METERS, 33)).toEqual({ beat: 27, address: { song: 1, section: 2 }, bar: 2 });
    expect(nearestBarLine(SET, METERS, 40)).toEqual({ beat: 42, address: { song: 2, section: 0 }, bar: 1 });
  });

  it("snaps a beat before the set to its first bar line, and one past it to the last song's last", () => {
    expect(nearestBarLine(SET, METERS, -5)).toEqual({ beat: 0, address: { song: 1, section: 0 }, bar: 1 });
    expect(nearestBarLine(SET, METERS, 500)).toEqual({ beat: 69, address: { song: 2, section: 2 }, bar: 2 });
  });

  it('runs the last section of a last song with no End on without limit', () => {
    const open: SetList = { songs: [{ number: 1, title: 'Open', sections: [{ name: 'Verse', time: 0, end: null, cue: 0 }], end: null, endCue: null }], warnings: [] };
    expect(nearestBarLine(open, { 1: 4 }, 37)).toEqual({ beat: 36, address: { song: 1, section: 0 }, bar: 10 });
  });

  it('has no bar line in a set with no sections', () => {
    expect(nearestBarLine({ songs: [], warnings: [] }, {}, 8)).toBeNull();
  });

  it('finds the start of the bar a beat falls in, and none in a gap', () => {
    expect(barStartAt(SET, METERS, 15.9)).toEqual({ beat: 12, address: { song: 1, section: 1 }, bar: 2 });
    expect(barStartAt(SET, METERS, 47.99)).toEqual({ beat: 45, address: { song: 2, section: 0 }, bar: 2 });
    expect(barStartAt(SET, METERS, 29)).toEqual({ beat: 27, address: { song: 1, section: 2 }, bar: 2 });
    expect(barStartAt(SET, METERS, 33)).toBeNull();
  });
});
