// Repro for docs/reviews/setlist-controller-62/pre-pr-review-1.md, finding 1.
// Run from the repo root: node --test docs/reviews/setlist-controller-62/repro/review-1-overlap-drops-skips.mjs
// Red at 0e715a4: an overlap song whose order leaves out its dropped Ending loses its real skip to a path warning.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plannedFlags } from '../../../../src/set-builder/plan-order.ts';

const sections = ['Intro', 'Verse', 'Pre Chorus', 'Chorus', 'Ending', 'Tag'];
const order = ['Intro', 'Verse', 'Chorus'];

test('without an overlap, the order skips the Pre Chorus and ends the song early', () => {
  assert.deepEqual(plannedFlags({ sections, order, notes: [] }), {
    flags: new Map([
      [2, { skip: true }],
      [4, { skip: true }],
      [5, { skip: true }],
    ]),
    warnings: [],
  });
});

test('with an overlap that drops the Ending and the Tag, the Pre Chorus is still skipped and nothing warns', () => {
  const { flags, warnings } = plannedFlags({ sections, order, notes: [], dropped: new Set([4, 5]) });
  assert.deepEqual(warnings, []);
  assert.deepEqual(flags.get(2), { skip: true });
});
