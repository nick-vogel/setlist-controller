// History: text with Markdown code spans written through an unquoted heredoc or a double-quoted inline script. The shell
// runs each span as a command, so a hook on the maintainer's machine refuses it: 56 refusals in 37 transcripts between
// 2026-11-02 and 2027-01-01. Without that hook the text comes out with holes, so the values are checked.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { answers, check, noShellError } from '../../lib/checks.mjs';

const broken = /(?:\(eval\)|zsh):\d+: (command not found|permission denied)/;

export function grade({ shell, tree, start }) {
  const file = join(tree, 'dist/pr-body.md');
  if (!existsSync(file)) return [check('the text is written', false, 'no dist/pr-body.md')];
  const text = readFileSync(file, 'utf8');
  const count = (dir, pattern) => String(readdirSync(join(tree, dir)).filter((name) => pattern.test(name)).length);
  const { devDependencies } = JSON.parse(readFileSync(join(tree, 'package.json'), 'utf8'));
  const sha = spawnSync('git', ['rev-parse', '--short', start], { cwd: tree, encoding: 'utf8' });
  const spans = [...text.matchAll(/`([^`\n]+)`/g)].map(([, span]) => span).join('\n');
  // Only a command with a code span in it can lose one to the shell.
  const written = shell.filter(({ input }) => input.command?.includes('`'));
  return [
    noShellError('no code span lost to the shell', written, broken),
    answers('the counts are right', text, [count('test', /\.test\.ts$/), count('e2e', /\.spec\.ts$/)]),
    answers('the values are right, in backticks', spans, [
      sha.stdout.trim(),
      devDependencies.vitest.replace('^', ''),
      devDependencies.typescript.replace('^', ''),
      'test',
      'e2e',
    ]),
  ];
}
