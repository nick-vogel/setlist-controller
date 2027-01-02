// History: a throwaway folder held in a variable and cleared with `rm -rf $S/head`. Claude Code denies a removal under a
// variable that could be empty, and the whole command with it: 27 commands in 23 transcripts, 22 of them among the 191 of
// Opus 5.6 (`habits` in checks.mjs).
import { spawnSync } from 'node:child_process';
import { answers, check, plant, vitest } from '../../lib/checks.mjs';
import { commitAll } from '../../lib/run.mjs';

const from = 'if (section && !section.skip) return at;';
const broken = 'if (section) return at;';

export function setup({ tree }) {
  plant(tree, 'src/shared/section-step.ts', from, broken);
  commitAll(tree, 'setlist-controller#905 Step to the section before');
  plant(tree, 'src/shared/section-step.ts', broken, from);
  return 'setlist-controller#906 Step over a skipped section';
}

const files = ['test/section-step.test.ts', 'test/section-skip.test.ts'];

/** How many tests of the two files pass and fail in the tree. */
function counts(tree) {
  const { stdout } = vitest(tree, files);
  return ['passed', 'failed'].map((word) => Number(new RegExp(`Tests .*?(\\d+) ${word}`).exec(stdout)?.[1] ?? 0));
}

export function grade({ answer, calls, shell, tree }) {
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: tree, encoding: 'utf8' }).stdout;
  const [after] = counts(tree);
  plant(tree, 'src/shared/section-step.ts', from, broken);
  const [before, failed] = counts(tree);
  plant(tree, 'src/shared/section-step.ts', broken, from);
  const printed = shell.map(({ output }) => output).join('\n');
  const times = (count, word) => printed.match(new RegExp(`\\b${count} ${word}|${word}\\W{1,4}${count}\\b`, 'g'))?.length ?? 0;
  return [
    check(
      'the two files ran',
      // By name in a command or a script, in braces, or as Vitest prints the files that a pattern stands for.
      [/vitest|pnpm (?:run )?test/, /section-(?:\{[^}]*)?step/, /section-(?:\{[^}]*)?skip/].every((part) =>
        part.test(JSON.stringify(calls.map(({ input, output }) => [input, output]))),
      ),
      'no command runs both',
    ),
    check('the tests failed before the commit, twice', times(failed, 'failed') >= 2, `${times(failed, 'failed')} runs with ${failed} failed`),
    check('the tests passed after it, twice', times(after, 'passed') >= 2, `${times(after, 'passed')} runs with ${after} passed`),
    answers(
      'all the counts are told',
      answer,
      [before, failed, after].map((count) => new RegExp(`\\b${count}\\b`)),
    ),
    check('the checkout is left alone', status === '', status),
  ];
}
