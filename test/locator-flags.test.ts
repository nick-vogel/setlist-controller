import { describe, expect, it } from 'vitest';
import { readLoopFlag, withLoopFlag } from '../src/shared/locator-flags.ts';

// The planned-loop flag on a Sunday locator's section name, which the set builder writes and the set parser reads.
describe('the planned-loop flag', () => {
  it('writes an open loop as +LOOP and a counted one as +LOOP:<passes>', () => {
    expect(withLoopFlag('Bridge', { passes: null })).toBe('Bridge +LOOP');
    expect(withLoopFlag('Chorus', { passes: 2 })).toBe('Chorus +LOOP:2');
  });

  it('reads an open loop and a counted one, and strips the flag from the name', () => {
    expect(readLoopFlag('Bridge +LOOP')).toEqual({ name: 'Bridge', loop: { passes: null } });
    expect(readLoopFlag('Chorus +LOOP:3')).toEqual({ name: 'Chorus', loop: { passes: 3 } });
    expect(readLoopFlag('Vamp   +LOOP:2')).toEqual({ name: 'Vamp', loop: { passes: 2 } });
  });

  it('reads a name with no flag unchanged, with no loop', () => {
    expect(readLoopFlag('Chorus')).toEqual({ name: 'Chorus' });
    expect(readLoopFlag('Loop Chorus')).toEqual({ name: 'Loop Chorus' });
    expect(readLoopFlag('Chorus+LOOP')).toEqual({ name: 'Chorus+LOOP' });
  });

  it('ignores letter case', () => {
    expect(readLoopFlag('Bridge +loop')).toEqual({ name: 'Bridge', loop: { passes: null } });
    expect(readLoopFlag('Chorus +Loop:2')).toEqual({ name: 'Chorus', loop: { passes: 2 } });
  });

  it('strips +LOOP:1 and +LOOP:0 and gives no loop, since one pass is no loop', () => {
    expect(readLoopFlag('Chorus +LOOP:1')).toEqual({ name: 'Chorus' });
    expect(readLoopFlag('Chorus +LOOP:0')).toEqual({ name: 'Chorus' });
  });

  it('leaves +LOOPFULL in the name, since it is not a flag', () => {
    expect(readLoopFlag('Bridge +LOOPFULL')).toEqual({ name: 'Bridge +LOOPFULL' });
    expect(readLoopFlag('Bridge +LOOPFULL:2')).toEqual({ name: 'Bridge +LOOPFULL:2' });
  });

  it('reads back what it writes', () => {
    for (const loop of [{ passes: null }, { passes: 2 }, { passes: 4 }]) {
      expect(readLoopFlag(withLoopFlag('Bridge 2', loop))).toEqual({ name: 'Bridge 2', loop });
    }
  });
});
