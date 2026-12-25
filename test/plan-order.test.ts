import { describe, expect, it } from 'vitest';
import type { PlannedLoop } from '../src/shared/locator-flags.ts';
import { loopNote, plannedFlags, walkOrder } from '../src/set-builder/plan-order.ts';

// The walk of a Planning Center arrangement order over a song file's sections, and the planned loops it gives. A
// repeated name in the order is often a different part of the song, so a repeat takes the next section when it matches,
// and loops the section playing only when it does not.

// The fixture library's songs, as the walk sees them: their locators in file order, less the Count Off and the end
// marker.
const GOODNESS_OF_GOD = ['Intro', 'Verse 1', 'Chorus', 'Verse 2', 'Chorus', 'Bridge', 'Bridge', 'Interlude', 'Chorus', 'Vamp', 'Chorus', 'Tag', 'Ending'];
const GREAT_ARE_YOU_LORD = ['Intro', 'Verse 1', 'Pre Chorus', 'Chorus', 'Interlude', 'Verse 2', 'Pre Chorus', 'Chorus', 'Chorus', 'Breakdown', 'Bridge', 'Bridge', 'Bridge', 'Chorus', 'Chorus', 'Outro', 'Outro', 'Ending'];
const THIS_IS_AMAZING_GRACE = ['Intro', 'Verse 1', 'Chorus', 'Intro', 'Verse 2', 'Chorus', 'Bridge', 'Bridge', 'Chorus', 'Outro', 'Ending'];

// The two songs' arrangement orders as the November 1 plan's recording holds them.
const GREAT_ARE_YOU_LORD_ORDER = ['Intro', 'Verse 1', 'Chorus', 'Interlude', 'Verse 2', 'Chorus', 'Chorus', 'Breakdown', 'Bridge', 'Bridge', 'Bridge', 'Chorus', 'Chorus', 'Outro', 'Ending'];
const THIS_IS_AMAZING_GRACE_ORDER = ['Intro', 'Verse 1', 'Chorus', 'Intro', 'Verse 2', 'Chorus', 'Bridge', 'Bridge', 'Chorus', 'Outro', 'Ending'];

// The planned loops alone of a song's flags, by section index, beside its warnings.
function plannedLoops(input: Parameters<typeof plannedFlags>[0]) {
  const { flags, warnings } = plannedFlags(input);
  const loops = new Map<number, PlannedLoop>();
  for (const [index, { loop }] of flags) if (loop) loops.set(index, loop);
  return { loops, warnings };
}

const sectionsOf = (walk: ReturnType<typeof walkOrder>) => (walk.ok ? walk.steps.map((step) => step.section) : []);
const kindsOf = (walk: ReturnType<typeof walkOrder>) => (walk.ok ? walk.steps.map((step) => step.kind) : []);

describe('the walk', () => {
  it('plays a repeat that is a different part: the next section, when it matches', () => {
    // Build My Life's Bridge, Bridge on a file with two Bridges.
    const buildMyLife = walkOrder(['Intro', 'Chorus', 'Bridge', 'Bridge', 'Outro'], ['Intro', 'Chorus', 'Bridge', 'Bridge', 'Outro']);
    expect(sectionsOf(buildMyLife)).toEqual([0, 1, 2, 3, 4]);
    expect(kindsOf(buildMyLife)).toEqual(['next', 'next', 'next', 'next', 'next']);
    // Holy Forever's Chorus 1 and Chorus 2, which the order names Chorus twice.
    const holyForever = walkOrder(['Verse 1', 'Chorus 1', 'Chorus 2', 'Bridge'], ['Verse 1', 'Chorus', 'Chorus', 'Bridge']);
    expect(sectionsOf(holyForever)).toEqual([0, 1, 2, 3]);
    expect(holyForever).toMatchObject({ ok: true, skipped: [] });
  });

  it('plays the section again when a repeat finds no matching section right after it', () => {
    const walk = walkOrder(['Verse', 'Chorus', 'Bridge 2', 'Outro'], ['Verse', 'Chorus', 'Chorus', 'Bridge 2', 'Bridge 2', 'Bridge 2', 'Bridge 2', 'Outro']);
    expect(sectionsOf(walk)).toEqual([0, 1, 1, 2, 2, 2, 2, 3]);
    expect(kindsOf(walk)).toEqual(['next', 'next', 'again', 'next', 'again', 'again', 'again', 'next']);
  });

  it('skips the sections it passes over and never plays, and steps back to the nearest matching section before it', () => {
    const walk = walkOrder(['Intro', 'Verse', 'Pre Chorus', 'Chorus', 'Bridge', 'Outro'], ['Intro', 'Verse', 'Chorus', 'Bridge', 'Verse', 'Outro']);
    expect(walk).toEqual({
      ok: true,
      steps: [
        { entry: 'Intro', section: 0, kind: 'next' },
        { entry: 'Verse', section: 1, kind: 'next' },
        { entry: 'Chorus', section: 3, kind: 'skip-to' },
        { entry: 'Bridge', section: 4, kind: 'next' },
        { entry: 'Verse', section: 1, kind: 'back' },
        { entry: 'Outro', section: 5, kind: 'skip-to' },
      ],
      // The Chorus and the Bridge are passed over on the way to the Outro, but played before, so only the Pre Chorus is
      // never played.
      skipped: [2],
    });
  });

  it('skips the sections before the first one the order names', () => {
    const walk = walkOrder(['Intro', 'Verse', 'Chorus'], ['Verse', 'Chorus']);
    expect(walk).toMatchObject({ ok: true, skipped: [0] });
    expect(kindsOf(walk)).toEqual(['skip-to', 'next']);
  });

  it("skips the sections after the order's last entry that no step plays, so the song ends early", () => {
    expect(walkOrder(['Intro', 'Verse', 'Chorus', 'Bridge', 'Outro'], ['Intro', 'Verse', 'Chorus'])).toMatchObject({ ok: true, skipped: [3, 4] });
    // A last entry that steps back skips only the sections after it that no step played.
    expect(walkOrder(['Verse', 'Chorus', 'Bridge', 'Outro'], ['Verse', 'Chorus', 'Bridge', 'Chorus'])).toMatchObject({ ok: true, skipped: [3] });
  });

  it('names every entry no section of the file matches, each name once, and walks nothing', () => {
    expect(walkOrder(GOODNESS_OF_GOD, ['Intro', 'Verse 1', 'Pre Chorus', 'Chorus'])).toEqual({ ok: false, unmatched: ['Pre Chorus'] });
    expect(walkOrder(GOODNESS_OF_GOD, ['Pre Chorus', 'Chorus', 'Tag 2', 'pre  chorus'])).toEqual({ ok: false, unmatched: ['Pre Chorus', 'Tag 2'] });
  });

  it("walks the November 1 plan's recorded orders over the fixture songs", () => {
    const grace = walkOrder(THIS_IS_AMAZING_GRACE, THIS_IS_AMAZING_GRACE_ORDER);
    expect(sectionsOf(grace)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(grace).toMatchObject({ ok: true, skipped: [] });
    // Great Are You Lord's order passes over both Pre Choruses and the second Outro.
    const great = walkOrder(GREAT_ARE_YOU_LORD, GREAT_ARE_YOU_LORD_ORDER);
    expect(great).toMatchObject({ ok: true, skipped: [2, 6, 16] });
    expect(kindsOf(great)).not.toContain('again');
  });
});

describe('an open-loop note', () => {
  it('names the section of a note whose whole text is loop and a name', () => {
    expect(loopNote('loop Vamp')).toBe('Vamp');
    expect(loopNote('  LOOP   Bridge 2 ')).toBe('Bridge 2');
  });

  it('names nothing for any other note', () => {
    expect(loopNote('Overlap')).toBeUndefined();
    expect(loopNote('loop')).toBeUndefined();
    expect(loopNote('please loop Vamp')).toBeUndefined();
    expect(loopNote('looping Vamp')).toBeUndefined();
  });
});

describe('the planned loops', () => {
  it('counts a real loop: a section the order plays again right after itself, every pass counted', () => {
    // Chorus, Chorus on one Chorus.
    const chorus = plannedLoops({ sections: ['Verse', 'Chorus', 'Bridge'], order: ['Verse', 'Chorus', 'Chorus', 'Bridge'], notes: [] });
    expect(chorus).toEqual({ loops: new Map([[1, { passes: 2 }]]), warnings: [] });
    // Bridge 2 four times on one Bridge 2.
    const bridge = plannedLoops({ sections: ['Bridge 1', 'Bridge 2', 'Outro'], order: ['Bridge 1', 'Bridge 2', 'Bridge 2', 'Bridge 2', 'Bridge 2', 'Outro'], notes: [] });
    expect(bridge.loops).toEqual(new Map([[1, { passes: 4 }]]));
  });

  it('takes a second part of a repeat run, then loops it', () => {
    // Two Bridge 2s, four entries: the first plays once, the second three times.
    const loops = plannedLoops({ sections: ['Bridge 1', 'Bridge 2', 'Bridge 2', 'Outro'], order: ['Bridge 1', 'Bridge 2', 'Bridge 2', 'Bridge 2', 'Bridge 2', 'Outro'], notes: [] });
    expect(loops.loops).toEqual(new Map([[2, { passes: 3 }]]));
  });

  it('gives no loop for repeats that are different parts, skips or a step back', () => {
    expect(plannedLoops({ sections: ['Intro', 'Chorus', 'Bridge', 'Bridge', 'Outro'], order: ['Intro', 'Chorus', 'Bridge', 'Bridge', 'Outro'], notes: [] }).loops).toEqual(new Map());
    expect(plannedLoops({ sections: ['Intro', 'Verse', 'Pre Chorus', 'Chorus', 'Bridge', 'Outro'], order: ['Intro', 'Verse', 'Chorus', 'Bridge', 'Verse', 'Outro'], notes: [] }).loops).toEqual(new Map());
    expect(plannedLoops({ sections: GREAT_ARE_YOU_LORD, order: GREAT_ARE_YOU_LORD_ORDER, notes: [] })).toEqual({ loops: new Map(), warnings: [] });
    expect(plannedLoops({ sections: THIS_IS_AMAZING_GRACE, order: THIS_IS_AMAZING_GRACE_ORDER, notes: [] })).toEqual({ loops: new Map(), warnings: [] });
  });

  it('keeps the passes of the first place for a section the order loops at two places', () => {
    const loops = plannedLoops({ sections: ['Verse', 'Chorus', 'Bridge'], order: ['Verse', 'Chorus', 'Chorus', 'Bridge', 'Chorus', 'Chorus', 'Chorus'], notes: [] });
    expect(loops.loops).toEqual(new Map([[1, { passes: 2 }]]));
  });

  it('writes no counted flag for an order with an unmatched name, and warns of it', () => {
    const loops = plannedLoops({ sections: GOODNESS_OF_GOD, order: ['Intro', 'Verse 1', 'Pre Chorus', 'Chorus', 'Chorus'], notes: [] });
    expect(loops).toEqual({ loops: new Map(), warnings: [{ kind: 'unmatched', entry: 'Pre Chorus' }] });
  });

  it('warns of every order entry no section of the file matches, not only the first', () => {
    const { warnings } = plannedLoops({ sections: ['Intro', 'Verse', 'Chorus'], order: ['Intro', 'Outro', 'Chorus', 'Tag 2'], notes: [] });
    expect(warnings).toEqual([
      { kind: 'unmatched', entry: 'Outro' },
      { kind: 'unmatched', entry: 'Tag 2' },
    ]);
  });

  it('writes no flag for an empty order', () => {
    expect(plannedLoops({ sections: GOODNESS_OF_GOD, order: [], notes: [] })).toEqual({ loops: new Map(), warnings: [] });
  });

  it('loops open every section the song plays under the name a loop note gives', () => {
    const order = ['Intro', 'Verse 1', 'Chorus', 'Verse 2', 'Chorus', 'Bridge', 'Bridge', 'Interlude', 'Chorus', 'Vamp'];
    expect(plannedLoops({ sections: GOODNESS_OF_GOD, order, notes: ['loop Vamp'] })).toEqual({ loops: new Map([[9, { passes: null }]]), warnings: [] });
    // With no order, or one with an unmatched name, every section of the file of that name.
    expect(plannedLoops({ sections: GOODNESS_OF_GOD, order: [], notes: ['Loop chorus'] }).loops).toEqual(
      new Map([
        [2, { passes: null }],
        [4, { passes: null }],
        [8, { passes: null }],
        [10, { passes: null }],
      ]),
    );
    expect(plannedLoops({ sections: ['Verse', 'Bridge 1', 'Bridge 2'], order: ['Verse', 'Tag'], notes: ['loop Bridge'] }).loops).toEqual(
      new Map([
        [1, { passes: null }],
        [2, { passes: null }],
      ]),
    );
  });

  it('loops open the numbered sections a loop note names when the order writes them with their numbers', () => {
    const sections = ['Verse', 'Chorus 1', 'Chorus 2'];
    const bothChoruses = new Map([
      [1, { passes: null }],
      [2, { passes: null }],
    ]);
    expect(plannedLoops({ sections, order: [], notes: ['loop Chorus'] })).toEqual({ loops: bothChoruses, warnings: [] });
    expect(plannedLoops({ sections, order: ['Verse', 'Chorus 1', 'Chorus 2'], notes: ['loop Chorus'] })).toEqual({ loops: bothChoruses, warnings: [] });
  });

  it('loops open only the sections of the entries written as the note names them, when the order holds one', () => {
    // "Chorus" is an entry of this order, so the note means it, and not the "Chorus 1" beside it.
    const { loops, warnings } = plannedLoops({ sections: ['Verse', 'Chorus 1', 'Chorus'], order: ['Verse', 'Chorus 1', 'Chorus'], notes: ['loop Chorus'] });
    expect(loops).toEqual(new Map([[2, { passes: null }]]));
    expect(warnings).toEqual([]);
  });

  it('loops open over a count on the same section', () => {
    const loops = plannedLoops({ sections: ['Verse', 'Chorus', 'Vamp'], order: ['Verse', 'Chorus', 'Vamp', 'Vamp', 'Vamp'], notes: ['loop Vamp'] });
    expect(loops).toEqual({ loops: new Map([[2, { passes: null }]]), warnings: [] });
  });

  it('warns of a loop note whose name flags no section it plays', () => {
    expect(plannedLoops({ sections: GOODNESS_OF_GOD, order: ['Intro', 'Verse 1', 'Chorus'], notes: ['loop Vamp'] })).toEqual({
      loops: new Map(),
      warnings: [{ kind: 'note', name: 'Vamp' }],
    });
    expect(plannedLoops({ sections: GOODNESS_OF_GOD, order: [], notes: ['loop Refrain', 'Overlap'] })).toEqual({
      loops: new Map(),
      warnings: [{ kind: 'note', name: 'Refrain' }],
    });
  });
});

describe('a loop note and the sections the built set drops', () => {
  const sections = ['Verse', 'Outro', 'Ending'];
  const dropped = new Set([2]);

  it('warns of a note that names only dropped sections, with an order and with none', () => {
    expect(plannedLoops({ sections, order: [], notes: ['loop Ending'], dropped }).warnings).toEqual([{ kind: 'note', name: 'Ending' }]);
    expect(plannedLoops({ sections, order: sections, notes: ['loop Ending'], dropped }).warnings).toEqual([{ kind: 'note', name: 'Ending' }]);
  });

  it('gives no warning for a note that names a section the set holds beside a dropped one', () => {
    const { loops, warnings } = plannedLoops({ sections: ['Verse', 'Outro', 'Ending', 'Outro'], order: [], notes: ['loop Outro'], dropped: new Set([2, 3]) });
    expect(loops.get(1)).toEqual({ passes: null });
    expect(warnings).toEqual([]);
  });
});

describe('the planned skips and jumps', () => {
  it('skips a section the order passes over', () => {
    expect(plannedFlags({ sections: ['Verse 1', 'Verse 2', 'Chorus'], order: ['Verse 1', 'Chorus'], notes: [] })).toEqual({
      flags: new Map([[1, { skip: true }]]),
      warnings: [],
    });
  });

  it("skips every section after the order's last entry, which ends the song early", () => {
    expect(plannedFlags({ sections: ['Intro', 'Verse', 'Chorus', 'Bridge', 'Outro'], order: ['Intro', 'Verse', 'Chorus'], notes: [] })).toEqual({
      flags: new Map([
        [3, { skip: true }],
        [4, { skip: true }],
      ]),
      warnings: [],
    });
  });

  it('jumps back from the section before a step back, when the flags play the whole order', () => {
    // Bridge, Chorus, Bridge, Chorus over one Bridge and a last Chorus: the last Chorus jumps back to the Bridge once.
    const flags = plannedFlags({ sections: ['Intro', 'Chorus', 'Bridge', 'Chorus'], order: ['Intro', 'Chorus', 'Bridge', 'Chorus', 'Bridge', 'Chorus'], notes: [] });
    expect(flags).toEqual({ flags: new Map([[3, { jump: 2 }]]), warnings: [] });
  });

  it('keeps a counted loop beside a jump back to it', () => {
    const flags = plannedFlags({ sections: ['Verse', 'Chorus', 'Bridge', 'Outro'], order: ['Verse', 'Chorus', 'Chorus', 'Bridge', 'Chorus', 'Chorus', 'Bridge', 'Outro'], notes: [] });
    expect(flags).toEqual({
      flags: new Map([
        [1, { loop: { passes: 2 } }],
        [2, { jump: 1 }],
      ]),
      warnings: [],
    });
  });

  it('writes no skip or jump, keeps the loops and warns, for an order the flags cannot play', () => {
    // Verse, Chorus, Bridge, Chorus to the end: after the jump back, file order plays the Bridge again.
    const backToEnd = plannedFlags({ sections: ['Verse', 'Chorus', 'Bridge', 'Outro'], order: ['Verse', 'Chorus', 'Chorus', 'Bridge', 'Chorus'], notes: [] });
    expect(backToEnd).toEqual({ flags: new Map([[1, { loop: { passes: 2 } }]]), warnings: [{ kind: 'path', entry: 'Chorus' }] });
    // The walk example: a step back to the Verse, then a skip-to the Outro, which file order from the Verse cannot reach.
    const walkExample = plannedFlags({ sections: ['Intro', 'Verse', 'Pre Chorus', 'Chorus', 'Bridge', 'Outro'], order: ['Intro', 'Verse', 'Chorus', 'Bridge', 'Verse', 'Outro'], notes: [] });
    expect(walkExample).toEqual({ flags: new Map(), warnings: [{ kind: 'path', entry: 'Outro' }] });
    // A section looped at two places with different passes plays the first place's passes at both.
    const twoPlaces = plannedFlags({ sections: ['Verse', 'Chorus', 'Bridge'], order: ['Verse', 'Chorus', 'Chorus', 'Bridge', 'Chorus', 'Chorus', 'Chorus'], notes: [] });
    expect(twoPlaces).toEqual({ flags: new Map([[1, { loop: { passes: 2 } }]]), warnings: [{ kind: 'path', entry: 'Chorus' }] });
  });

  it('matches an open loop to a run of its section in the order', () => {
    const flags = plannedFlags({ sections: ['Verse', 'Vamp', 'Tag', 'Ending'], order: ['Verse', 'Vamp', 'Vamp', 'Vamp', 'Ending'], notes: ['loop Vamp'] });
    expect(flags).toEqual({
      flags: new Map([
        [1, { loop: { passes: null } }],
        [2, { skip: true }],
      ]),
      warnings: [],
    });
  });

  it('writes no skip or jump for an empty order or one with an unmatched name', () => {
    expect(plannedFlags({ sections: GOODNESS_OF_GOD, order: [], notes: [] })).toEqual({ flags: new Map(), warnings: [] });
    expect(plannedFlags({ sections: GOODNESS_OF_GOD, order: ['Intro', 'Pre Chorus'], notes: [] })).toEqual({ flags: new Map(), warnings: [{ kind: 'unmatched', entry: 'Pre Chorus' }] });
  });

  it("skips Great Are You Lord's Pre Choruses and second Outro for the November 1 order", () => {
    expect(plannedFlags({ sections: GREAT_ARE_YOU_LORD, order: GREAT_ARE_YOU_LORD_ORDER, notes: [] })).toEqual({
      flags: new Map([
        [2, { skip: true }],
        [6, { skip: true }],
        [16, { skip: true }],
      ]),
      warnings: [],
    });
    expect(plannedFlags({ sections: THIS_IS_AMAZING_GRACE, order: THIS_IS_AMAZING_GRACE_ORDER, notes: [] })).toEqual({ flags: new Map(), warnings: [] });
  });

  it('cannot skip the first section of a song with no Count Off, where playback starts, so it falls back and warns', () => {
    // With a Count Off, its last bar makes the skip; with none, playback starts on the Intro and plays it whole.
    const input = { sections: ['Intro', 'Verse', 'Chorus'], order: ['Verse', 'Chorus'], notes: [] };
    expect(plannedFlags(input)).toEqual({ flags: new Map([[0, { skip: true }]]), warnings: [] });
    expect(plannedFlags({ ...input, countOff: false })).toEqual({ flags: new Map(), warnings: [{ kind: 'noCountOff' }] });
    // A skip after the first section still plays with no Count Off.
    expect(plannedFlags({ sections: ['Intro', 'Verse', 'Chorus'], order: ['Intro', 'Chorus'], notes: [], countOff: false })).toEqual({
      flags: new Map([[1, { skip: true }]]),
      warnings: [],
    });
  });

  it('checks the path only as far as the first section the built set drops, and falls back when the order comes back from there', () => {
    const sections = ['Verse', 'Chorus', 'Ending', 'Tag'];
    expect(plannedFlags({ sections, order: ['Verse', 'Chorus', 'Ending'], notes: [], dropped: new Set([2, 3]) })).toEqual({
      flags: new Map([[3, { skip: true }]]),
      warnings: [],
    });
    expect(plannedFlags({ sections, order: ['Verse', 'Chorus', 'Ending', 'Chorus'], notes: [], dropped: new Set([2, 3]) })).toEqual({
      flags: new Map(),
      warnings: [{ kind: 'path', entry: 'Ending' }],
    });
    expect(plannedFlags({ sections, order: ['Verse', 'Chorus', 'Ending'], notes: [] })).toEqual({ flags: new Map([[3, { skip: true }]]), warnings: [] });
  });

  it('keeps the skips of an overlap song whose order leaves out the Ending the overlap drops', () => {
    const sections = ['Intro', 'Verse', 'Pre Chorus', 'Chorus', 'Ending', 'Tag'];
    expect(plannedFlags({ sections, order: ['Intro', 'Verse', 'Chorus'], notes: [], dropped: new Set([4, 5]) })).toEqual({
      flags: new Map([
        [2, { skip: true }],
        [4, { skip: true }],
        [5, { skip: true }],
      ]),
      warnings: [],
    });
  });

  it('names the first entry an overlap song cannot play, in the sections it holds or where it hands off', () => {
    const sections = ['Intro', 'Verse', 'Pre Chorus', 'Chorus', 'Ending', 'Tag'];
    const warnings = (order: string[]) => plannedFlags({ sections, order, notes: [], dropped: new Set([4, 5]) }).warnings;
    expect(warnings(['Intro', 'Verse', 'Chorus', 'Verse', 'Ending'])).toEqual([{ kind: 'path', entry: 'Ending' }]);
    expect(warnings(['Intro', 'Chorus', 'Verse', 'Pre Chorus', 'Ending', 'Chorus'])).toEqual([{ kind: 'path', entry: 'Chorus' }]);
    expect(warnings(['Ending', 'Tag'])).toEqual([{ kind: 'path', entry: 'Ending' }]);
  });
});
