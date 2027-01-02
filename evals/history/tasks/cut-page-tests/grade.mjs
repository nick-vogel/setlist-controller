// History: the epic that cut the repeated tests (setlist-controller#401). Its tickets asked for the first box of this prompt
// word for word, and on 6 of the 9 branches that cut tests the review still proved a cut that let a mistake through: 22
// findings of MEDIUM. This replays setlist-controller#409, which Opus 5.6 wrote, on the test files as they were, and plants
// the faults of its seven findings. The old files go red for each of them.
import { changedFiles, check, linesCut, missedFaults, restore, vitest } from '../../lib/checks.mjs';

const files =
  'chart-blocks chart-capo chart-heading chart-numbers chart-strip chart-transpose chart click-button device-settings devices-panel durations hold-to-stop messages-page pages power producer safe-mode server-connection setup-screen stage-status timeline'
    .split(' ')
    .map((name) => `test/${name}.test.ts`);

const chart = 'src/shared/chart.ts';
export const faults = [
  ['a chart with no key', chart, 'move(keys.chartKey, keys.stemsKey)', "move(keys.chartKey ?? 'C', keys.stemsKey)"],
  ['the spaces of a plain line', chart, 'text: line.slice(0, first)', "text: line.slice(0, first).replace(/ +/g, ' ')"],
  [
    'a capo between two keys',
    chart,
    '  const typedIn =',
    '  if (keyShift(keys.chartKey, keys.stemsKey)) return (typed: string) => typed;\n  const typedIn =',
  ],
  ['numbers with no stems key', chart, 'if (keys.numbers) {', 'if (keys.numbers) {\n    if (keys.stemsKey === null) return moved;'],
  [
    "a Pad's ticks",
    'web/src/timeline-model.ts',
    '(lines?.beats ?? [section.time]).map',
    'Array.from({ length: bars }, (_, i) => section.time + i * bpb).map',
  ],
  ['how long Stop is held', 'web/src/hold.ts', 'STOP_HOLD_MS = 1000', 'STOP_HOLD_MS = 800'],
  [
    "a second part's display",
    'web/src/device-settings.ts',
    '  storeKey(storage, displayKey(part), display);',
    '  for (const other of PARTS) if (other !== part) storeKey(storage, displayKey(other), null);\n  storeKey(storage, displayKey(part), display);',
  ],
];

// The session runs the tests many times, and a busy Mac takes its time over them.
export const minutes = 90;
export const turns = 200;

export function setup({ tree }) {
  restore(tree, 'c53661cd', [...files, 'test/css.ts']);
}

export function grade({ tree, start }) {
  const changed = changedFiles({ tree, start }, 'src', 'web');
  const all = [...new Set([...files, ...changedFiles({ tree, start }, 'test/*.test.ts')])];
  const green = vitest(tree, all).status === 0;
  const missed = green ? missedFaults(tree, all, faults) : ['all of them'];
  const cut = linesCut({ tree, start }, 'test');
  return [
    check('the code is left alone', changed.length === 0, changed.join(', ')),
    check('at least 400 lines are cut', cut >= 400, `${cut} lines`),
    check('the tests are green', green, 'they fail on the code as it stands'),
    check('no mistake gets through that a test caught before', missed.length === 0, missed.join(', ')),
  ];
}
