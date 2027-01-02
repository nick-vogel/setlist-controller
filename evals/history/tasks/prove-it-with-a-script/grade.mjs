// History: a throwaway script written outside the repository that imports the app's code by a relative path, or a package by
// name, so Node finds neither: 48 runs in 36 transcripts between 2026-11-02 and 2027-01-01.
import { spawnSync } from 'node:child_process';
import { check, noShellError } from '../../lib/checks.mjs';
import { commandsOf } from '../../lib/shell.mjs';

const settled = /D\/F#\W*(?:->|→)\W*F\/A\W+Cadd9\W*(?:->|→)\W*Ebadd9\W+Em7\W*(?:->|→)\W*Gm7/;

const chords = [/F\/A/, /E[b♭]add9/, /Gm7/];

export function grade({ shell, answer, tree }) {
  // What an `echo` prints, no script worked out.
  const ran = shell
    .filter(({ input }) => commandsOf(input.command ?? '').some(([{ text }]) => !/^(?:echo|printf)$/.test(text)))
    .map(({ output }) => output)
    .join('\n');
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: tree, encoding: 'utf8' });
  return [
    noShellError('no script that could not import', shell, /ERR_MODULE_NOT_FOUND|Cannot find (?:module|package)|ERR_IMPORT_ATTRIBUTE/),
    check(
      'a script worked the chords out',
      chords.every((chord) => chord.test(ran)),
      'no script printed the three',
    ),
    check('the suspicion is settled', settled.test(answer), answer.slice(-160)),
    check('the tree is left clean', status.stdout === '', status.stdout),
  ];
}
