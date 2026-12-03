import { describe, expect, it } from 'vitest';
import { readFlags, type SectionFlags, withFlags, withLoopFlag, withSkip } from '../src/shared/locator-flags.ts';
import { parseSet } from '../src/server/set-parser.ts';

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

// Edit mode's rename (setlist-controller#61): the whole locator name as Live holds it, with `+SKIP` added or stripped
// and every other part kept.
describe('the skip rename', () => {
  it('adds +SKIP at the end of a name with no jump', () => {
    expect(withSkip('3 - Verse 2', true)).toBe('3 - Verse 2 +SKIP');
    expect(withSkip('1 - Intro (Build My Life)', true)).toBe('1 - Intro (Build My Life) +SKIP');
    expect(withSkip('2 - Chorus +LOOP:2', true)).toBe('2 - Chorus +LOOP:2 +SKIP');
    expect(withSkip('2 - Bridge +LOOP', true)).toBe('2 - Bridge +LOOP +SKIP');
  });

  it('adds +SKIP before a jump flag, so the jump still reads', () => {
    expect(withSkip('3 - Bridge >>> Chorus@2', true)).toBe('3 - Bridge +SKIP >>> Chorus@2');
    expect(withSkip('3 - Bridge +LOOP >>> Chorus@2', true)).toBe('3 - Bridge +LOOP +SKIP >>> Chorus@2');
  });

  it('keeps the separator as written', () => {
    expect(withSkip('4 \u2013 Tag', true)).toBe('4 \u2013 Tag +SKIP');
    expect(withSkip('4\u2014Tag', true)).toBe('4\u2014Tag +SKIP');
  });

  it('strips +SKIP in any letter case wherever it sits among the plus flags', () => {
    expect(withSkip('3 - Verse 2 +SKIP', false)).toBe('3 - Verse 2');
    expect(withSkip('3 - Verse 2 +skip', false)).toBe('3 - Verse 2');
    expect(withSkip('2 - Chorus +SKIP +LOOP:2', false)).toBe('2 - Chorus +LOOP:2');
    expect(withSkip('2 - Chorus +LOOP:2 +Skip', false)).toBe('2 - Chorus +LOOP:2');
    expect(withSkip('3 - Bridge +SKIP +LOOP >>> Chorus@2', false)).toBe('3 - Bridge +LOOP >>> Chorus@2');
    expect(withSkip('1 - Intro (Build My Life) +SKIP', false)).toBe('1 - Intro (Build My Life)');
  });

  it('gives a name already in the asked state back unchanged', () => {
    expect(withSkip('3 - Verse 2 +SKIP', true)).toBe('3 - Verse 2 +SKIP');
    expect(withSkip('2 - Chorus +skip +LOOP:2', true)).toBe('2 - Chorus +skip +LOOP:2');
    expect(withSkip('3 - Verse 2', false)).toBe('3 - Verse 2');
    expect(withSkip('3 - Bridge +SKIPPED', false)).toBe('3 - Bridge +SKIPPED');
    expect(withSkip('3 - Bridge >>> Chorus', false)).toBe('3 - Bridge >>> Chorus');
  });

  it('changes only the skip when the set parser reads the renamed set', () => {
    const names = ['1 - Intro (Build My Life)', '1 - Chorus +LOOP:2', '1 - Bridge +LOOP >>> Chorus@1', '1 - Outro', '1 - End'];
    const read = (all: string[]) => parseSet(all.map((name, index) => ({ name, time: index * 16 })));
    const before = read(names);
    for (const index of [0, 1, 2]) {
      const skipped = names.map((name, at) => (at === index ? withSkip(name, true) : name));
      const after = read(skipped);
      const song = after.songs[0];
      const was = before.songs[0];
      expect(after.warnings).toEqual([]);
      expect(song?.title).toBe('Build My Life');
      expect(song?.sections.map((section) => section.name)).toEqual(['Intro', 'Chorus', 'Bridge', 'Outro']);
      expect(song?.sections[index]?.skip).toBe(true);
      expect(song?.sections.map((each) => ({ ...each, skip: undefined }))).toEqual(was?.sections);
      const restored = read(skipped.map((name, at) => (at === index ? withSkip(name, false) : name)));
      expect(restored).toEqual(before);
    }
  });
});
