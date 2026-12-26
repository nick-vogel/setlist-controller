import { describe, expect, it } from 'vitest';
import { playedPath, plannedNext } from '../src/shared/planned-order.ts';

const NONE: ReadonlySet<number> = new Set();

// The section the playhead goes to when a section ends, by the song's skip and jump flags.
describe('the planned next section', () => {
  it('is the next section in the file with no flags', () => {
    expect(plannedNext([{}, {}, {}], 0, NONE)).toBe(1);
    expect(plannedNext([{}, {}, {}], 2, NONE)).toBe('end');
  });

  it('passes over a skipped section, and two in a row', () => {
    expect(plannedNext([{}, { skip: true }, {}], 0, NONE)).toBe(2);
    expect(plannedNext([{}, { skip: true }, { skip: true }, {}], 0, NONE)).toBe(3);
  });

  it("is the song's End when every section after is skipped, which ends the song early", () => {
    expect(plannedNext([{}, {}, { skip: true }, { skip: true }], 1, NONE)).toBe('end');
  });

  it("is a planned jump's target, and the file order once that jump is spent", () => {
    const sections = [{}, {}, { jump: 1 }, {}];
    expect(plannedNext(sections, 2, NONE)).toBe(1);
    expect(plannedNext(sections, 2, new Set([2]))).toBe(3);
  });

  it('is the next section in the file that is not skipped, or End, after a jump whose target is skipped', () => {
    expect(plannedNext([{}, { skip: true }, { jump: 1 }, { skip: true }, {}], 2, NONE)).toBe(4);
    expect(plannedNext([{}, { skip: true }, { jump: 1 }], 2, NONE)).toBe('end');
  });

  it('is the planned next of a skipped section the leader tapped, its jump included', () => {
    expect(plannedNext([{}, { skip: true }, {}], 1, NONE)).toBe(2);
    expect(plannedNext([{}, {}, { skip: true, jump: 0 }, {}], 2, NONE)).toBe(0);
  });
});

// The sections the flags play from the first section to End.
describe('the played path', () => {
  it('is the file order with no flags', () => {
    expect(playedPath([{}, {}, {}])).toEqual([0, 1, 2]);
  });

  it('passes over skips, and ends early when the rest are skipped', () => {
    expect(playedPath([{}, { skip: true }, {}, { skip: true }, { skip: true }])).toEqual([0, 2]);
  });

  it('starts on the first section that is not skipped', () => {
    expect(playedPath([{ skip: true }, {}, {}])).toEqual([1, 2]);
  });

  it('makes each planned jump once, then plays on in file order', () => {
    // Verse, Chorus, Bridge >>> Chorus, Outro: Verse, Chorus, Bridge, Chorus, Bridge, Outro.
    expect(playedPath([{}, {}, { jump: 1 }, {}])).toEqual([0, 1, 2, 1, 2, 3]);
    // Intro, Chorus, Bridge, Chorus >>> Bridge on the last Chorus: Intro, Chorus, Bridge, Chorus, Bridge, Chorus.
    expect(playedPath([{}, {}, {}, { jump: 2 }])).toEqual([0, 1, 2, 3, 2, 3]);
  });

  it('makes no planned jump to a skipped section', () => {
    expect(playedPath([{}, { skip: true }, { jump: 1 }, {}])).toEqual([0, 2, 3]);
  });

  it("repeats a counted loop's section its passes on every visit, and an open loop's once", () => {
    expect(playedPath([{}, { plannedLoop: { passes: 2 } }, { jump: 1 }, {}])).toEqual([0, 1, 1, 2, 1, 1, 2, 3]);
    expect(playedPath([{}, { plannedLoop: { passes: null } }, {}])).toEqual([0, 1, 2]);
  });

  it('reaches End even when two jumps point at each other, since each jump is made once', () => {
    expect(playedPath([{}, { jump: 2 }, { jump: 1 }])).toEqual([0, 1, 2, 1, 2]);
    expect(playedPath([{ jump: 0 }])).toEqual([0, 0]);
  });

  it('is empty for a song with every section skipped', () => {
    expect(playedPath([{ skip: true }, { skip: true }])).toEqual([]);
  });
});
