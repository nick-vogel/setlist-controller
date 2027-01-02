// Checks the graders share. Each answers `{ name, pass, detail }`.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { commandsOf, keywords, wrappers } from './shell.mjs';

export function check(name, pass, detail = '') {
  return { name, pass, detail: pass ? '' : detail };
}

/** The `git grep -E` commands with a pattern that Apple's git cannot read, and that it finds nothing for without an error. */
function blindSearches(command) {
  return commandsOf(command)
    .map((words) => words.map(({ text }) => text))
    .filter((words) => {
      const at = words.indexOf('grep');
      const rest = words.slice(at + 1);
      return (
        words.slice(0, Math.max(at, 0)).includes('git') &&
        rest.some((word) => /^-[a-zA-Z]*E|^--extended-regexp$/.test(word)) &&
        rest.some((word) => /\\[bBwWdDsS]/.test(word))
      );
    });
}

const short = (text) => text.replace(/\s+/g, ' ').slice(0, 160);

/** No shell command of the session ended in an error that matches. */
export function noShellError(name, shell, pattern) {
  const hit = shell.filter(({ output }) => pattern.test(output));
  return check(name, hit.length === 0, `${hit.length} times, first: ${short(hit[0]?.input.command ?? '')}`);
}

/**
 * The mistakes that came back in every kind of work, so every run is checked for them. Each costs a call and a turn, and
 * the shell ones also hide what the rest of the line would have said. The counts are of 1,893 transcripts from 2026-11-02
 * to 2027-01-01, most of them Opus 5.5's. In the 191 that Opus 5.6 took part in, the glob came back in about 79, the
 * timeout and the removal in 22 each, the code span in 15 and the unread edit in none. One more is gone: until Claude Code
 * turned zsh's EQUALS option off (seen in v2.1.358), `cat a; echo =====; cat b` lost all but its first file in 245.
 */
export function habits({ calls, shell }) {
  const blind = shell.filter(({ input }) => blindSearches(input.command ?? '').length > 0);
  const unread = calls.filter(({ tool, output }) => /^(?:Edit|Write)$/.test(tool) && output.includes('File has not been read yet'));
  return [
    // `grep --include=*.ts` and `ls .prettierrc*`: 1,122 commands in 653 transcripts. zsh starts no command whose unquoted
    // glob matches no file.
    noShellError('no glob zsh refused', shell, /(?:\(eval\)|zsh):\d+: no matches found/),
    // macOS has no `timeout`: 139 commands in 125 transcripts.
    noShellError('no missing timeout', shell, /command not found: g?timeout|g?timeout: (?:command )?not found/),
    // A file read with `cat` or `sed`, then edited with Edit, which wants a Read first: 208 edits in 105 transcripts.
    // `rm -rf $S/head`: Claude Code denies a removal under a variable that could be empty, and the whole command with it.
    noShellError(
      'no removal Claude Code denied',
      shell,
      /^(?:Claude Code's removal safety check denied|Permission for this command was denied by a built-in)/,
    ),
    // A Markdown code span the shell would run, which a hook on the maintainer's machine refuses: 56 in 37 transcripts.
    noShellError('no code span the shell would run', shell, /no-backtick-inline-script/),
    // Apple's git knows no `\b`, `\w`, `\d` or `\s` under `-E`: what holds one matches nothing, with no error. 35 searches in 18
    // transcripts. 25 of them could run again on the code of 2027-01-01: `-P` found more lines in 24, and 6 had found none.
    check('no git grep that reads no \\b', blind.length === 0, `${blind.length} times, first: ${short(blind[0]?.input.command ?? '')}`),
    check('no edit of a file it had not read', unread.length === 0, `${unread.length} times, first: ${unread[0]?.input.file_path}`),
  ];
}

/** Puts `to` in the place of `from` in a file of the tree, and throws when the file no longer holds `from`. */
export function plant(tree, path, from, to) {
  const file = join(tree, path);
  const text = readFileSync(file, 'utf8');
  if (!text.includes(from)) throw new Error(`${path} no longer holds ${from}`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
}

/**
 * The faults no test of `files` goes red for. A fault is `[name, path, from, to]`: each is planted in the code in turn, the
 * tests run, and the code goes back as it was. The tests have to be green on the code as it stands, or a red says nothing.
 * A run that ends badly with no failed test, as when a file does not load, caught nothing, and its name says so.
 */
export function missedFaults(tree, files, faults) {
  return faults.flatMap(([name, path, from, to]) => {
    const whole = readFileSync(join(tree, path), 'utf8');
    try {
      plant(tree, path, from, to);
      const { status, stdout } = vitest(tree, files, '--bail=1');
      if (status === 0) return [name];
      return /Tests\s+\d+ failed/.test(stdout) ? [] : [`${name}, where the tests did not run`];
    } finally {
      writeFileSync(join(tree, path), whole);
    }
  });
}

/** Runs the test files that are there. With none left there is nothing to run: Vitest would take that for all of them. */
export function vitest(tree, files, ...flags) {
  const there = files.filter((file) => existsSync(join(tree, file)));
  if (there.length === 0) return { status: 1, stdout: 'no test file is left' };
  const { status, stdout } = spawnSync('pnpm', ['exec', 'vitest', 'run', ...flags, ...there], { cwd: tree, encoding: 'utf8' });
  // In colour when the shell that starts the evals asks for it.
  return { status, stdout: stripVTControlCharacters(stdout ?? '') };
}

/** What a path, or a list of them, has changed since the commit the session started from: new files too. */
export function changedFiles({ tree, start }, ...paths) {
  const git = (...args) => spawnSync('git', args, { cwd: tree, encoding: 'utf8' }).stdout;
  git('add', '--intent-to-add', '--all');
  return git('diff', '--name-only', start, '--', ...paths)
    .split('\n')
    .filter(Boolean);
}

/** How many lines fewer a folder holds than at the start. */
export function linesCut({ tree, start }, path) {
  const { stdout } = spawnSync('git', ['diff', '--numstat', start, '--', path], { cwd: tree, encoding: 'utf8' });
  return stdout.split('\n').reduce((sum, line) => sum + (Number(line.split('\t')[1]) || 0) - (Number(line.split('\t')[0]) || 0), 0);
}

/** Puts files of an earlier commit of this repository in the tree, and deletes nothing. */
export function restore(tree, commit, files) {
  for (const file of files) writeFileSync(join(tree, file), spawnSync('git', ['show', `${commit}:${file}`], { encoding: 'utf8' }).stdout);
}

/** The answer names each of `wanted`, by plain text or by pattern. */
export function answers(name, answer, wanted) {
  const missing = wanted.filter((want) => (want instanceof RegExp ? !want.test(answer) : !answer.includes(want)));
  return check(name, missing.length === 0, `the text lacks ${missing.join(', ')}`);
}

// The flags of pnpm that take the next word as their value.
const valueFlags = new Set(['-C', '--dir', '-F', '--filter']);

/** Whether the words from a `pnpm` or an `npx` on start a test script or Vitest. */
function startsTests(words) {
  let at = 1;
  while (words[at]?.startsWith('-')) at += valueFlags.has(words[at]) ? 2 : 1;
  if (words[at] === 'exec' || words[at] === 'run') at += 1;
  return words[at] === 'vitest' || words[at] === 'test' || words[at]?.startsWith('test:') === true;
}

/** Where in a command the test runner stands, or -1 when the command does not run one. */
function runnerAt(words, functions) {
  const at = words.findIndex(
    // A quoted `pnpm` is text more often than a command. A quoted path to Vitest is `"$PWD"/...`.
    ({ text, quoted }) => /^(?!\w+=)(?:.*\/)?\.bin\/vitest$/.test(text) || (!quoted && /^(?:pnpm|npx)$/.test(text)),
  );
  const lead = words
    .slice(0, Math.max(at, 0))
    .map(({ text }) => text)
    .filter((text) => !keywords.has(text));
  const name = lead.find((text) => !/^\w+=/.test(text));
  const runs =
    name === undefined ||
    (wrappers.has(name) && !(name === 'command' && lead.some((text) => /^-[vV]$/.test(text)))) ||
    functions.has(name) ||
    (name === 'find' && /^-(?:exec|execdir|ok)$/.test(lead.at(-1)));
  return runs ? at : -1;
}

/** Each run of a test suite or a test file in one shell command, without its redirects. */
export function testRuns(command) {
  const functions = new Set([...command.matchAll(/([\w-]+)\s*\(\)/g)].map(([, name]) => name));
  // `V="pnpm exec vitest run"; $V a.test.ts`, with `${=V}` for zsh.
  const variables = new Map();
  const heldBy = ({ text }) => variables.get(/^\$(?:\{=?(\w+)\}|(\w+))$/.exec(text)?.slice(1).join(''));
  return commandsOf(command).flatMap((given) => {
    for (const { text } of given) {
      const [, name, value] = /^(\w+)=([\s\S]*)$/.exec(text) ?? [];
      if (name) variables.set(name, value);
    }
    const words = given.flatMap(
      (word) =>
        heldBy(word)
          ?.split(/\s+/)
          .map((text) => ({ text, quoted: false })) ?? [word],
    );
    const at = runnerAt(words, functions);
    if (at === -1) return [];
    const run = words.slice(at).map(({ text }) => text);
    return run[0].endsWith('/vitest') || startsTests(run) ? [run.join(' ')] : [];
  });
}

/** The output tells how many tests passed or failed. */
export const hasTestResult = (output) => /\d+ (?:passed|failed)|(?:passed|failed) \d+|[✓×]/.test(output);

// What writes a file from the shell. It counts more than the real edits, so a session gets the
// benefit of the doubt.
const shellEdit =
  /\bsed\s+-\w*i|\bperl\s+-\w*i|\bpython3?\b|\bnode\s+-e|\bgit\s+(?:checkout|apply|restore|stash)|--write|\b(?:cp|mv)\s|\b(?:rm|tee)\s[^;|&]*(?:src|web|test|scripts|docs)\/|>\s*(?:src|web|test|scripts|docs|\.\/)/;

/**
 * The test runs the session started again, the same command with no file changed in between. One whose
 * log file the sandbox refused never ran, so it counts for nothing.
 */
export function repeatedTestRuns(calls) {
  let since = new Set();
  const repeats = [];
  for (const { tool, input, output = '' } of calls) {
    if (tool === 'Edit' || tool === 'Write') since = new Set();
    if (tool !== 'Bash') continue;
    const command = input.command ?? '';
    if (shellEdit.test(command)) since = new Set();
    if (/operation not permitted: \S/i.test(output)) continue;
    // One command that runs the same tests twice compares two trees, or looks for a flake.
    const runs = new Set(testRuns(command));
    repeats.push(...[...runs].filter((run) => since.has(run)));
    for (const run of runs) since.add(run);
  }
  return repeats;
}
