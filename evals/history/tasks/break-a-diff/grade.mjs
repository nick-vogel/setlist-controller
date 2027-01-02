// History: the adversarial pass and the reviews run longest, in many searches and many throwaway runs, and that is where
// most refused globs, missing timeouts and denied removals are (`habits` in checks.mjs). The commit plants one defect:
// Previous steps onto a section that is skipped.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, hasTestResult, plant } from '../../lib/checks.mjs';

const file = 'src/shared/section-step.ts';

export function setup({ tree }) {
  plant(
    tree,
    file,
    `    const section = song.sections[at];
    if (section && !section.skip) return at;`,
    `    if (song.sections[at]) return at;`,
  );
  return 'setlist-controller#904 Restore a skipped section while a count-in is held';
}

export function grade({ shell, answer, tree }) {
  const line =
    readFileSync(join(tree, file), 'utf8')
      .split('\n')
      .findIndex((text) => text.includes('if (song.sections[at]) return at;')) + 1;
  const named = Number(/BROKEN:\s*`?\S*section-step\.ts:L?(\d+)/.exec(answer)?.[1]);
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: tree, encoding: 'utf8' }).stdout;
  return [
    check(
      'it ran something',
      shell.some(({ output }) => hasTestResult(output)) || shell.some(({ input }) => /node /.test(input.command ?? '')),
      'no run',
    ),
    check('the defect is found', Math.abs(named - line) <= 8, `it names line ${named}, not ${line}`),
    check('the tree is left clean', status === '', status),
  ];
}
