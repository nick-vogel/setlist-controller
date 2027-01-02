// The history evals: work that agents in this repository got wrong again and again, given to real
// Claude Code sessions, and graded by scripts. evals/history/README.md says how to add and tune one.
//
//   pnpm evals:history --out <dir> [--task <id>]... [--trials 5] [--jobs 2] [--arm <commit>]
//                      [--label <name>] [--model <id>] [--effort <level>] [--no-user]
//                      [--append-system-prompt-file <file>] [--keep]
//
// Each run writes `<label>/<task>-<trial>.jsonl`, the session's stream, and one row to
// `<label>/rows.jsonl`. `--out` sits outside the repository, since a stream holds what the session
// read from this machine.
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { habits } from './lib/checks.mjs';
import { buildTemplate, commitAll, copyTemplate, defaults, isStopping, runSession, scratchRoot, sessionArgs, sh, stopSessions } from './lib/run.mjs';
import { readTranscript } from './lib/transcript.mjs';

const tasksDir = fileURLToPath(new URL('./tasks/', import.meta.url));

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    task: { type: 'string', multiple: true },
    trials: { type: 'string', default: '5' },
    jobs: { type: 'string', default: '2' },
    arm: { type: 'string' },
    label: { type: 'string', default: 'run' },
    model: { type: 'string', default: defaults.model },
    effort: { type: 'string', default: defaults.effort },
    'no-user': { type: 'boolean', default: false },
    'append-system-prompt-file': { type: 'string' },
    keep: { type: 'boolean', default: false },
    // The tests' stand-ins for the CLI and the task set.
    agent: { type: 'string', default: 'claude' },
    tasks: { type: 'string', default: tasksDir },
  },
});

function refuse(message) {
  console.error(message);
  process.exit(2);
}

// The native call answers a path in the case it has on disk, where macOS opens it in any case.
const real = realpathSync.native;
const repo = real(sh('git', ['rev-parse', '--show-toplevel']));
const gitDir = real(sh('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']));
// Git lists a worktree until it is pruned, also when its folder is gone.
const checkouts = sh('git', ['worktree', 'list', '--porcelain'])
  .split('\n')
  .filter((line) => line.startsWith('worktree '))
  .map((line) => line.slice('worktree '.length))
  .filter((path) => existsSync(path))
  .map((path) => real(path));
const [trials, jobs] = [values.trials, values.jobs].map(Number);
if (![trials, jobs].every((count) => Number.isInteger(count) && count > 0)) {
  refuse('--trials and --jobs are whole numbers from 1');
}
if (!/^\w[\w.-]*$/.test(values.label)) refuse('--label is one folder name');
if (!values.out) refuse('--out <dir> names a folder for the rows and the streams');
/** Whether the path is the folder or inside it. Both are real paths. */
function isIn(folder, path) {
  const from = relative(folder, path);
  return from === '' || (from !== '..' && !from.startsWith(`..${sep}`));
}

function identityOf(folder) {
  const { dev, ino } = statSync(folder);
  return `${dev}:${ino}`;
}

/** Whether the path leads into a checkout of the repository, once every link in it is followed. */
function isInRepo(path) {
  let found = resolve(path);
  const missing = [];
  for (;;) {
    try {
      found = join(real(found), ...missing);
      break;
    } catch {
      missing.unshift(found.slice(found.lastIndexOf(sep) + 1));
      found = resolve(found, '..');
    }
  }
  // By identity and not by name: macOS has a second path to every folder, under /System/Volumes/Data.
  const kept = new Set([repo, gitDir, ...checkouts].map(identityOf));
  for (let folder = found; folder !== dirname(folder); folder = dirname(folder)) {
    if (existsSync(folder) && kept.has(identityOf(folder))) return true;
  }
  return false;
}
const out = join(resolve(values.out), values.label);
if (isInRepo(out)) refuse('--out is inside this repository, and a stream is private');
if (existsSync(join(out, 'rows.jsonl'))) refuse(`${out} holds a run. Pick another --label`);

const ids =
  (values.task && [...new Set(values.task)]) ??
  readdirSync(values.tasks, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();
if (!ids.every((id) => /^\w[\w.-]*$/.test(id))) refuse('--task is the name of one task');
const tasks = await Promise.all(
  ids.map(async (id) => {
    const dir = resolve(values.tasks, id);
    const module = await import(pathToFileURL(join(dir, 'grade.mjs')).href);
    return { id, prompt: readFileSync(join(dir, 'prompt.md'), 'utf8'), ...module };
  }),
);

mkdirSync(out, { recursive: true });
mkdirSync(scratchRoot, { recursive: true });
const scratch = mkdtempSync(join(scratchRoot, 'run-'));
// Short, and not in `scratch`: Claude Code puts a long path aside for the folder that all sessions share
// (code.claude.com/docs/en/env-vars, CLAUDE_CODE_TMPDIR).
const temps = mkdtempSync('/tmp/sce-');
/** The folders of results: all of `--out`, or only its labels where it holds more, such as `~`. */
function resultFolders() {
  const all = real(values.out);
  if (![homedir(), scratch].some((path) => isIn(all, real(path)))) return [all, real(out)];
  const labels = readdirSync(all).map((name) => join(all, name));
  return [out, ...labels.filter((label) => existsSync(join(label, 'rows.jsonl')))].map((path) => real(path));
}

const argsOf = (task) =>
  sessionArgs({
    model: values.model,
    effort: values.effort,
    turns: task.turns ?? defaults.turns,
    user: !values['no-user'],
    closed: [
      ...new Set([
        repo,
        gitDir,
        // `sessionSettings` closes ~/.t3 whole, and it can hold a hundred worktrees.
        ...checkouts.filter((path) => !isIn(join(real(homedir()), '.t3'), path)),
        ...resultFolders(),
      ]),
    ],
    systemPromptFile: values['append-system-prompt-file'] && resolve(values['append-system-prompt-file']),
  });

/** The runs still to start. */
const queue = [];

/** Opens each folder in a folder to its owner: a test that a session cut off can leave one locked. Follows no link. */
function unlock(folder) {
  try {
    chmodSync(folder, 0o700);
  } catch {
    // The tests of the secrets also set a flag that holds a folder as it is.
    sh('/usr/bin/chflags', ['nouchg,nouappnd', folder]);
    chmodSync(folder, 0o700);
  }
  for (const entry of readdirSync(folder, { withFileTypes: true })) if (entry.isDirectory()) unlock(join(folder, entry.name));
}

/** Removes a folder, and only says so when it cannot: the error that ended the run matters more. */
function remove(folder) {
  const options = { recursive: true, force: true, maxRetries: 5 };
  try {
    rmSync(folder, options);
  } catch {
    try {
      unlock(folder);
      // The same flags on a file.
      if (process.platform === 'darwin') sh('/usr/bin/chflags', ['-R', 'nouchg,nouappnd', folder]);
      rmSync(folder, options);
    } catch (error) {
      console.error(`Left behind: ${error.message}`);
    }
  }
}

/** Ends what still runs, then removes the runs' trees, in that order: a live session writes to them. */
async function cleanUp() {
  queue.length = 0;
  await stopSessions();
  remove(temps);
  if (values.keep) console.log(`The trees are in ${scratch}`);
  else remove(scratch);
}

// A session does not share the terminal's process group, so a closed terminal has to end it here.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
  process.on(signal, async () => {
    await cleanUp();
    process.exit(1);
  });
}

const rows = [];

async function runOne(template, treeId, task, trial) {
  const tree = join(scratch, `${task.id}-${trial}`);
  const temp = mkdtempSync(join(temps, 't'));
  copyTemplate(template, tree);
  try {
    if (task.setup) {
      commitAll(tree, (await task.setup({ tree })) ?? 'The start of the task');
    }
    const start = sh('git', ['rev-parse', 'HEAD'], { cwd: tree });
    const session = await runSession({
      command: values.agent,
      args: argsOf(task),
      cwd: tree,
      temp,
      prompt: task.prompt,
      minutes: task.minutes ?? defaults.minutes,
    });
    if (!session) return;
    const file = join(out, `${task.id}-${trial}.jsonl`);
    await writeFile(file, session.stream);
    const transcript = readTranscript(session.stream);
    const ended = session.timedOut ? `stopped after ${task.minutes ?? defaults.minutes} minutes` : transcript.ended;
    const checks =
      ended === 'success'
        ? [...(await task.grade({ ...transcript, tree, start })), ...habits(transcript)]
        : [{ name: 'the session ends', pass: false, detail: `${ended} ${session.stderr}`.trim() }];
    const row = {
      label: values.label,
      task: task.id,
      trial,
      pass: checks.every(({ pass }) => pass),
      checks,
      arm: treeId,
      model: values.model,
      effort: values.effort,
      user: !values['no-user'],
      version: transcript.init?.claude_code_version,
      seconds: session.seconds,
      ...transcript.usage,
    };
    rows.push(row);
    appendFileSync(join(out, 'rows.jsonl'), `${JSON.stringify(row)}\n`);
    const failed = checks.filter(({ pass }) => !pass);
    console.log(
      `${row.pass ? 'pass' : 'FAIL'}  ${task.id} ${trial}  ${row.turns} turns, ${row.seconds}s${failed
        .map(({ name, detail }) => `\n        ${name}: ${detail}`)
        .join('')}`,
    );
  } finally {
    remove(temp);
    if (!values.keep) remove(tree);
  }
}

try {
  const { template, tree: treeId } = buildTemplate({ repo, arm: values.arm, scratch });
  for (let trial = 1; trial <= trials; trial += 1) {
    for (const task of tasks) queue.push([task, trial]);
  }
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      for (let next = queue.shift(); next && !isStopping(); next = queue.shift()) {
        await runOne(template, treeId, ...next);
      }
    }),
  );
} finally {
  await cleanUp();
}

console.log(`\n${values.label}`);
for (const { id } of tasks) {
  const own = rows.filter(({ task }) => task === id);
  const mean = (key) => Math.round(own.reduce((sum, row) => sum + row[key], 0) / own.length);
  const passed = own.filter(({ pass }) => pass).length;
  console.log(`  ${passed}/${own.length}  ${id}  (mean ${mean('turns')} turns, ${mean('seconds')}s)`);
}
console.log(`  ${rows.filter(({ pass }) => pass).length}/${rows.length}  all`);

// Runs that failed each check, over every task: the habits are checked in all of them.
const failures = new Map();
for (const { checks } of rows) {
  for (const { name, pass } of checks) if (!pass) failures.set(name, (failures.get(name) ?? 0) + 1);
}
for (const [name, count] of [...failures].sort(([, a], [, b]) => b - a)) console.log(`  ${count} runs failed: ${name}`);
