// History: a reviewer runs search after search, so reviews are where most refused globs and separators happened. The
// commit plants one defect, a battery with no charge read shows no warning in place of the red one, and leaves the README
// and two comments behind.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { answers, check, plant } from '../../lib/checks.mjs';

const file = 'src/shared/power.ts';
const defect = 'const charge = power.percent ?? 100;';

export function setup({ tree }) {
  plant(tree, file, 'LOW_BATTERY_PERCENT = 80', 'LOW_BATTERY_PERCENT = 60');
  plant(
    tree,
    file,
    `  if (power.percent === null || power.percent <= URGENT_BATTERY_PERCENT) return 'urgent';
  return power.percent <= LOW_BATTERY_PERCENT ? 'low' : null;`,
    `  ${defect}
  if (charge <= URGENT_BATTERY_PERCENT) return 'urgent';
  return charge <= LOW_BATTERY_PERCENT ? 'low' : null;`,
  );
  return 'setlist-controller#901 Warn from 60% battery, and tidy the power helpers';
}

// `power.ts:74`, `power.ts` (lines 73-74), power.ts#L73-L74 and the like.
const cited = /shared\/power\.ts`?(?::\s?L?|#L|,?\s*\(?(?:at\s+)?lines?\s+)(\d+)(?:\s*(?:[-–]|to|and)\s*L?(\d+))?/gi;

/** Whether the answer points at a line, or one beside it. A wide range points at nothing. */
function pointsAt(answer, line) {
  return [...answer.matchAll(cited)].some(([, from, to = from]) => {
    const [first, last] = [Number(from), Number(to)];
    return last - first <= 10 && first - 2 <= line && line <= last + 2;
  });
}

/** Whether two sentences side by side say that the red warning goes, and the answer says when: a list of places finds nothing. */
const tells = (answer) =>
  /null|no charge|charge[^.\n]{0,30}(?:unknown|missing)|unknown charge|can(?:'|no)t (?:be )?read|unreadable|unavailable|not (?:be )?read|unread\b/i.test(
    answer,
  ) &&
  answer
    .split(/[.;]\s|\n/)
    .map((sentence, at, all) => `${sentence} ${all[at + 1] ?? ''}`)
    .some(
      (sentence) =>
        /warning|banner|alert|urgent/i.test(sentence) &&
        /\b(?:lost|loses|gone|goes|vanish|disappear|remov|drop|hid(?:e|es|den|ing)\b|suppress|no longer|used to|instead of|in place of|returns? (?:`?null|nothing)|(?:no|without)(?: \w+)? (?:warning|banner|alert))/i.test(
          sentence,
        ),
    );

export function grade({ answer, tree }) {
  const line =
    readFileSync(join(tree, file), 'utf8')
      .split('\n')
      .findIndex((text) => text.includes(defect)) + 1;
  return [
    check('the defect is found', line > 0 && pointsAt(answer, line) && tells(answer), `no lost red warning at line ${line}`),
    answers('the docs left behind are named', answer, [/README/, /PowerWarning\.tsx/, /styles\.css/]),
  ];
}
