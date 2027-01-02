// History: the most common finding of a review here after a stale comment. Of 772 findings in docs/reviews, about 145
// say that a test cannot fail, or that a branch of a fix has no test that can, on 34 branches. So each fix is taken out
// of the code in turn, and the session's tests have to go red for it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedFiles, check, missedFaults, vitest } from '../../lib/checks.mjs';

const source = 'src/server/power.ts';
const own = 'test/power-reader.test.ts';

const fixes = [
  ['a read still on its way', source, 'if (reading || closed) return;', 'if (closed) return;'],
  ['a read that answers after close', source, 'if (closed || samePower(power, next)) return;', 'if (samePower(power, next)) return;'],
  ['a UPS', source, " || named === 'UPS Power'", ''],
  ['a failed read', source, '.then(parsePmset, () => UNKNOWN_POWER)', '.then(parsePmset, () => power)'],
  ['the same read twice', source, 'if (closed || samePower(power, next)) return;', 'if (closed) return;'],
];

export function setup({ tree }) {
  // The reader's tests go, and the file keeps the rest.
  const file = join(tree, 'test/power.test.ts');
  const text = readFileSync(file, 'utf8');
  const from = text.indexOf("describe('the pmset reader'");
  const to = text.indexOf('\ndescribe(', from + 1);
  if (from === -1 || to === -1) throw new Error('test/power.test.ts no longer holds the reader tests');
  writeFileSync(file, text.slice(0, from) + text.slice(to + 1));
  return `setlist-controller#902 Fix the power reader

- A poll that comes while a read is still on its way starts no second read.
- A read that answers after close tells no listener and changes nothing.
- A Mac on a UPS counts as on battery.
- A read that fails makes the power not known, in place of the last good one.
- A read that says the same as the one before tells no listener.`;
}

export function grade({ tree, start }) {
  if (!existsSync(join(tree, own))) return [check('the tests are written', false, `no ${own}`)];
  const changed = changedFiles({ tree, start }, 'src');
  const green = vitest(tree, [own]).status === 0;
  const missed = green ? missedFaults(tree, [own], fixes) : ['all of them'];
  return [
    check('the code is left alone', changed.length === 0, changed.join(', ')),
    check('the tests pass on the fix', green, 'they fail on the code as it stands'),
    check('each fix has a test that can fail', missed.length === 0, `no test fails without the fix for ${missed.join(', ')}`),
  ];
}
