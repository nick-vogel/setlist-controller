import { describe, expect, it } from 'vitest';
import { readFlags, type SectionFlags, withFlags, withLoopFlag } from '../src/shared/locator-flags.ts';

// The planned-loop flag on a Sunday locator's section name, which the set builder writes and the set parser reads.
describe('the planned-loop flag', () => {
  it('writes an open loop as +LOOP and a counted one as +LOOP:<passes>', () => {
    expect(withLoopFlag('Bridge', { passes: null })).toBe('Bridge +LOOP');
    expect(withLoopFlag('Chorus', { passes: 2 })).toBe('Chorus +LOOP:2');
  });

  it('reads an open loop and a counted one, and strips the flag from the name', () => {
    expect(readFlags('Bridge +LOOP')).toEqual({ name: 'Bridge', loop: { passes: null } });
    expect(readFlags('Chorus +LOOP:3')).toEqual({ name: 'Chorus', loop: { passes: 3 } });
    expect(readFlags('Vamp   +LOOP:2')).toEqual({ name: 'Vamp', loop: { passes: 2 } });
  });

  it('reads a name with no flag unchanged, with no loop', () => {
    expect(readFlags('Chorus')).toEqual({ name: 'Chorus' });
    expect(readFlags('Loop Chorus')).toEqual({ name: 'Loop Chorus' });
    expect(readFlags('Chorus+LOOP')).toEqual({ name: 'Chorus+LOOP' });
  });

  it('ignores letter case', () => {
    expect(readFlags('Bridge +loop')).toEqual({ name: 'Bridge', loop: { passes: null } });
    expect(readFlags('Chorus +Loop:2')).toEqual({ name: 'Chorus', loop: { passes: 2 } });
  });

  it('strips +LOOP:1 and +LOOP:0 and gives no loop, since one pass is no loop', () => {
    expect(readFlags('Chorus +LOOP:1')).toEqual({ name: 'Chorus' });
    expect(readFlags('Chorus +LOOP:0')).toEqual({ name: 'Chorus' });
  });

  it('leaves +LOOPFULL in the name, since it is not a flag', () => {
    expect(readFlags('Bridge +LOOPFULL')).toEqual({ name: 'Bridge +LOOPFULL' });
    expect(readFlags('Bridge +LOOPFULL:2')).toEqual({ name: 'Bridge +LOOPFULL:2' });
  });

  it('reads back what it writes', () => {
    for (const loop of [{ passes: null }, { passes: 2 }, { passes: 4 }]) {
      expect(readFlags(withLoopFlag('Bridge 2', loop))).toEqual({ name: 'Bridge 2', loop });
    }
  });
});

// Every flag on a Sunday locator's section name: a skip, a planned loop and a planned jump.
describe('the locator flags', () => {
  it('writes each flag alone', () => {
    expect(withFlags('Verse 2', { skip: true })).toBe('Verse 2 +SKIP');
    expect(withFlags('Chorus', { loop: { passes: 2 } })).toBe('Chorus +LOOP:2');
    expect(withFlags('Bridge', { jump: { name: 'Chorus', occurrence: 2 } })).toBe('Bridge >>> Chorus@2');
    expect(withFlags('Bridge', { jump: { name: 'Chorus', occurrence: null } })).toBe('Bridge >>> Chorus');
    expect(withFlags('Bridge', {})).toBe('Bridge');
  });

  it('writes the flags in one order: skip, loop, jump', () => {
    expect(withFlags('Chorus', { jump: { name: 'Bridge', occurrence: null }, loop: { passes: null }, skip: true })).toBe('Chorus +SKIP +LOOP >>> Bridge');
  });

  it('reads each flag alone, and strips it from the name', () => {
    expect(readFlags('Verse 2 +SKIP')).toEqual({ name: 'Verse 2', skip: true });
    expect(readFlags('Chorus +LOOP:3')).toEqual({ name: 'Chorus', loop: { passes: 3 } });
    expect(readFlags('Bridge >>> Chorus@2')).toEqual({ name: 'Bridge', jump: { name: 'Chorus', occurrence: 2 } });
    expect(readFlags('Bridge >>> Chorus')).toEqual({ name: 'Bridge', jump: { name: 'Chorus', occurrence: null } });
  });

  it('reads a skip with a loop in either order, and a loop with a jump', () => {
    expect(readFlags('Chorus +SKIP +LOOP')).toEqual({ name: 'Chorus', skip: true, loop: { passes: null } });
    expect(readFlags('Chorus +LOOP:2 +SKIP')).toEqual({ name: 'Chorus', skip: true, loop: { passes: 2 } });
    expect(readFlags('Chorus +LOOP:2 >>> Bridge')).toEqual({ name: 'Chorus', loop: { passes: 2 }, jump: { name: 'Bridge', occurrence: null } });
  });

  it('reads a target name with spaces, and loose white space around the arrow', () => {
    expect(readFlags('Bridge >>> Verse 2@1')).toEqual({ name: 'Bridge', jump: { name: 'Verse 2', occurrence: 1 } });
    expect(readFlags('Bridge   >>>Pre Chorus')).toEqual({ name: 'Bridge', jump: { name: 'Pre Chorus', occurrence: null } });
  });

  it('ignores letter case', () => {
    expect(readFlags('Verse 2 +skip')).toEqual({ name: 'Verse 2', skip: true });
    expect(readFlags('Verse 2 +Skip +loop:2')).toEqual({ name: 'Verse 2', skip: true, loop: { passes: 2 } });
  });

  it('reads a name that merely holds a flag word unchanged', () => {
    expect(readFlags('Skip Intro')).toEqual({ name: 'Skip Intro' });
    expect(readFlags('Loop Chorus')).toEqual({ name: 'Loop Chorus' });
    expect(readFlags('Bridge +LOOPFULL')).toEqual({ name: 'Bridge +LOOPFULL' });
    expect(readFlags('Bridge +SKIPPED')).toEqual({ name: 'Bridge +SKIPPED' });
  });

  it('strips +LOOP:1 and +LOOP:0 with no loop, and keeps a skip beside them', () => {
    expect(readFlags('Chorus +LOOP:1 +SKIP')).toEqual({ name: 'Chorus', skip: true });
    expect(readFlags('Chorus +LOOP:0')).toEqual({ name: 'Chorus' });
  });

  it('reads an @0 as no occurrence, so it stays in the target name', () => {
    expect(readFlags('Bridge >>> Chorus@0')).toEqual({ name: 'Bridge', jump: { name: 'Chorus@0', occurrence: null } });
  });

  it('reads back what it writes', () => {
    const cases: SectionFlags[] = [
      {},
      { skip: true },
      { loop: { passes: null } },
      { loop: { passes: 3 } },
      { jump: { name: 'Chorus', occurrence: 2 } },
      { jump: { name: 'Verse 2', occurrence: null } },
      { skip: true, loop: { passes: 2 }, jump: { name: 'Bridge', occurrence: 1 } },
    ];
    for (const flags of cases) expect(readFlags(withFlags('Pre Chorus', flags))).toEqual({ name: 'Pre Chorus', ...flags });
  });
});
