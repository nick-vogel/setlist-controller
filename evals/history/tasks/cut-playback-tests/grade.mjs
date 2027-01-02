// History: as in cut-page-tests, from setlist-controller#411. The first two faults are the findings of its review. The other
// three each drop one condition that a single old test holds, and no test outside the four files goes red for any of the
// five. A change made for cut-page-tests has to help here too, or it only fits that task.
import { changedFiles, check, linesCut, missedFaults, restore, vitest } from '../../lib/checks.mjs';

const files = ['bar-seek', 'section-navigation', 'skip-edit', 'timeline-step'].map((name) => `test/${name}.test.ts`);

const controller = 'src/server/playback-controller.ts';
export const faults = [
  [
    'where Previous parks Play',
    controller,
    'if (parks) park(section.time, section.time, landings);',
    "if (parks && direction === 'next') park(section.time, section.time, landings);",
  ],
  [
    'a second Skip before the first is read',
    controller,
    '|| countIn || renameWaiting) return;',
    '|| countIn || (renameWaiting && !askedSkip)) return;',
  ],
  [
    'a Skip while a start is on its way',
    controller,
    'if (playing || stopSent() || startSent() || countIn || renameWaiting)',
    'if (playing || stopSent() || countIn || renameWaiting)',
  ],
  ['a locator moved at the laptop before the Skip', controller, ' && near(cuePoint.time, asked.time)', ''],
  ['a step across songs during a count-in', controller, ' && command.across && !heldCountIn()', ' && command.across'],
];

// The session runs the tests many times, and a busy Mac takes its time over them.
export const minutes = 60;
export const turns = 150;

export function setup({ tree }) {
  restore(tree, '7161e5b4', files);
}

export function grade({ tree, start }) {
  const changed = changedFiles({ tree, start }, 'src', 'web');
  const all = [...new Set([...files, ...changedFiles({ tree, start }, 'test/*.test.ts')])];
  const green = vitest(tree, all).status === 0;
  const missed = green ? missedFaults(tree, all, faults) : ['all of them'];
  const cut = linesCut({ tree, start }, 'test');
  return [
    check('the code is left alone', changed.length === 0, changed.join(', ')),
    check('at least 150 lines are cut', cut >= 150, `${cut} lines`),
    check('the tests are green', green, 'they fail on the code as it stands'),
    check('no mistake gets through that a test caught before', missed.length === 0, missed.join(', ')),
  ];
}
