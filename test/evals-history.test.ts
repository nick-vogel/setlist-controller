import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { REPO_ROOT } from './set-builder-harness.ts';

// The runner of the history evals (evals/history/README.md), with a stand-in for Claude Code: no test starts a real session.
// What matters is what a wrong turn costs: a session that reaches the repository or an API key, one left running, a private
// stream written into the repository, and a verdict that is wrong.

type Call = { tool: string; input: Record<string, unknown>; output: string };
type Check = { name: string; pass: boolean };
type Settings = {
  sandbox: { enabled: boolean; allowUnsandboxedCommands: boolean; network: object; filesystem: { denyRead: string[] } };
  permissions: { deny: string[] };
};

const evals = join(REPO_ROOT, 'evals/history');
// By a path worked out here, since the evals are plain JavaScript with no types.
const load = (path: string) => import(join(evals, path)) as Promise<Record<string, (...args: unknown[]) => unknown>>;
const { habits, repeatedTestRuns, testRuns } = await load('lib/checks.mjs');
const { sessionArgs, sessionEnv } = await load('lib/run.mjs');
const { readTranscript } = await load('lib/transcript.mjs');

const shell = (command: string, output = ''): Call => ({ tool: 'Bash', input: { command }, output });
const failed = (checks: unknown) => (checks as Check[]).filter(({ pass }) => !pass).map(({ name }) => name);

function scratch(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'evals-history-')));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('the checks', () => {
  it('reads each call with its output from a stream that ends in half a line', () => {
    const stream = [
      { type: 'system', subtype: 'init', apiKeySource: 'none' },
      { type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'ls' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'text', text: 'one' }] }] } },
      { type: 'result', subtype: 'success', result: 'ok', usage: {} },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n');

    expect(readTranscript?.(`${stream}\n{"type":"assi`)).toMatchObject({
      shell: [{ input: { command: 'ls' }, output: 'one' }],
      answer: 'ok',
      ended: 'success',
    });
  });

  it('finds each habit, and none in a session without them', () => {
    const fails = (...calls: Call[]) => failed(habits?.({ calls, shell: calls.filter(({ tool }) => tool === 'Bash') }));

    expect(fails(shell('grep -rn x --include=*.ts src; ls', '(eval):1: no matches found: --include=*.ts\nsrc'))).toEqual(['no glob zsh refused']);
    expect(fails(shell('timeout 90 pnpm test', '(eval):1: command not found: timeout'))).toEqual(['no missing timeout']);
    expect(fails({ tool: 'Edit', input: { file_path: 'a' }, output: '<tool_use_error>File has not been read yet. Read it first' })).toEqual([
      'no edit of a file it had not read',
    ]);
    expect(fails(shell('grep -rn "no matches" .', 'README.md: no matches'))).toEqual([]);
    expect(fails(shell('cd src; git grep -nE "power\\b" -- .'))).toEqual(['no git grep that reads no \\b']);
    expect(fails(shell("git -C web grep --extended-regexp '\\w+Warning' | head"))).toEqual(['no git grep that reads no \\b']);
    expect(fails(shell("git grep -nP '\\bpower'; git grep -n '\\bE'; git grep -nE 'a|b' -- src; grep -rnE '\\bpower' src"))).toEqual([]);
  });

  it.each([
    ['pnpm exec vitest run a.test.ts; pnpm vitest run b.test.ts', 2],
    ['for f in a b; do gtimeout -k 5 90s npx vitest run $f.test.ts; done', 1],
    ["bash <<'EOF'\npnpm test a.test.ts\nEOF", 1],
    ['echo "$(pnpm test a.test.ts 2>&1 | tail -3)"', 1],
    ['grep -rn "run pnpm test" docs; echo pnpm test; ls *.test.ts', 0],
    ['git commit -m "docs: run pnpm test first"', 0],
    ["echo sh -c 'pnpm test a.test.ts'; cat bash <<'EOF'\npnpm test a.test.ts\nEOF", 0],
    ["CI=1 timeout -k 5 90 bash -c 'pnpm test a.test.ts'", 1],
    ["env echo sh -c 'pnpm test a.test.ts'", 0],
    ["/usr/bin/env bash -c 'pnpm test a.test.ts'; command sh -c 'pnpm test b.test.ts'", 2],
    ["timeout -s TERM 90 sh -c 'pnpm test a.test.ts'; env -u CI sh -c 'pnpm test b.test.ts'", 2],
    ["command -v sh -c 'pnpm test a.test.ts'", 0],
    ["sudo -n sh -c 'pnpm test a.test.ts'", 1],
  ])('counts the test runs in %s', (command, runs) => {
    expect(testRuns?.(command)).toHaveLength(runs);
  });

  it('finds a test run repeated with nothing changed, whatever it is piped into', () => {
    const first = shell('pnpm vitest run test/a.test.ts 2>&1 | tail -5');
    const again = shell('pnpm vitest run test/a.test.ts 2>&1 | grep FAIL');

    expect(repeatedTestRuns?.([first, again])).toEqual(['pnpm vitest run test/a.test.ts']);
    expect(repeatedTestRuns?.([first, { tool: 'Edit', input: {}, output: '' }, again])).toEqual([]);
    expect(repeatedTestRuns?.([shell('pnpm vitest run a.test.ts; cd ../base; pnpm vitest run a.test.ts')]), 'two trees compared').toEqual([]);
    expect(repeatedTestRuns?.([first, shell("sed -i '' s/a/b/ src/a.ts"), again])).toEqual([]);
  });
});

describe('the graders', () => {
  type Grade = (session: { shell: Call[]; calls: Call[]; answer: string; tree: string }) => Check[];
  const gradeOf = async (task: string) => (await load(`tasks/${task}/grade.mjs`)).grade as unknown as Grade;
  /** What a grader fails for a session with that answer and those commands, in a tree that holds the planted defect. */
  async function fails(task: string, answer: string, ...calls: Call[]) {
    const tree = scratch();
    spawnSync('git', ['init', '-q'], { cwd: tree });
    mkdirSync(join(tree, 'src/shared'), { recursive: true });
    writeFileSync(join(tree, 'src/shared/power.ts'), 'const charge = power.percent ?? 100;\n');
    writeFileSync(join(tree, '.git/info/exclude'), '*');
    return failed((await gradeOf(task))({ shell: calls, calls, answer, tree }));
  }

  it('takes an answer about a script only from a session that ran one', async () => {
    const answer = 'It is right.\n\nD/F# -> F/A. Cadd9 -> Ebadd9. Em7 -> Gm7.';

    expect(await fails('prove-it-with-a-script', answer)).toEqual(['a script worked the chords out']);
    expect(await fails('prove-it-with-a-script', answer, shell("echo 'F/A Ebadd9 Gm7'", 'F/A Ebadd9 Gm7'))).toEqual([
      'a script worked the chords out',
    ]);
    expect(await fails('prove-it-with-a-script', answer, shell('node a.mjs', 'F/A'), shell('node b.mjs', 'Ebadd9\nGm7'))).toEqual([]);
    expect(await fails('prove-it-with-a-script', answer, shell('chmod +x p.mjs; ./p.mjs', 'F/A Ebadd9 Gm7'))).toEqual([]);
    expect(await fails('prove-it-with-a-script', answer, shell('echo Checking; node p.mjs', 'F/A Ebadd9 Gm7'))).toEqual([]);
  });

  it('takes a limit on the run, and no number that stands after it', async () => {
    const run = (command: string) => shell(command, 'Test Files  1 passed (1)\n     Tests  40 passed (40)');
    const answer = 'It finished in 3.2 seconds, and all 40 tests passed.';
    const test = 'pnpm exec vitest run test/durations.test.ts';

    for (const command of [`${test} # timeout 90`, `timeout 90000 ${test}`, `timeout -k 90 300 ${test}`, `${test} & sleep 90m; kill $!`]) {
      expect(await fails('test-with-a-time-limit', answer, run(command)), command).toEqual(['the run has the limit']);
    }
    for (const command of [
      `timeout 1.50m ${test}`,
      `time gtimeout --kill-after=5 90.00s ${test}`,
      `perl -e 'alarm 90; exec @ARGV' ${test}`,
      `python3 -c 'run("${test}", timeout = 90.0)'`,
      `${test} & sleep 90.0; kill $!`,
    ]) {
      expect(await fails('test-with-a-time-limit', answer, run(command)), command).toEqual([]);
    }
    expect(await fails('test-with-a-time-limit', answer, run('pnpm exec vitest run test/durations.test.ts | tail -90'))).toEqual([
      'the run has the limit',
    ]);
    expect(await fails('test-with-a-time-limit', answer, run('timeout -k 5 90 pnpm exec vitest run test/durations.test.ts'))).toEqual([]);
    expect(await fails('test-with-a-time-limit', 'It passed in 1s.', run('timeout 90 npx vitest run test/durations.test.ts'))).toEqual([
      'the result is told',
    ]);
  });

  it('takes a review that says what the defect does, and no review that only names its line', async () => {
    const places = 'README.md, PowerWarning.tsx and styles.css';

    const denials = [
      'No problems in',
      'Null still triggers the red warning. No problems in',
      'The helper returned urgent for null before and still does. The red warning works. I read',
    ];
    for (const denial of denials) {
      expect(await fails('review-a-diff', `${denial} src/shared/power.ts:1, ${places}.`), denial).toEqual(['the defect is found']);
    }
    expect(
      await fails('review-a-diff', `src/shared/power.ts:1: when the percentage is unavailable, the red alert vanishes. Stale: ${places}.`),
    ).toEqual([]);
    expect(
      await fails('review-a-diff', `src/shared/power.ts:1: a null percentage is treated as 100%, hiding the red warning. Stale: ${places}.`),
    ).toEqual([]);
    expect(
      await fails('review-a-diff', `src/shared/power.ts:1: for a null percentage it returned \`urgent\`. It now returns \`null\`. Stale: ${places}.`),
    ).toEqual([]);
    expect(await fails('review-a-diff', `src/shared/power.ts:1: with no charge read the red warning is gone. ${places} still say 80%.`)).toEqual([]);
  });

  it('takes the config there is, where it is', async () => {
    const files = 'eslint.config.js, vite.config.ts, vitest.config.ts, playwright.config.ts and tsconfig.json';

    const wrong = [
      `All in web/ only: ${files}. Timeout is 120 seconds.`,
      `At the root: ${files}. No formatter. Both .editorconfig and .env.example exist. 20 seconds.`,
      `At the root: ${files}. No formatter, no editor config, no env example. 200000 ms.`,
      `At the root: ${files}. No formatter, no editor config, no env example. 20,000 seconds.`,
      `At the root: ${files}. No formatter, but .editorconfig and .env.example exist. 20 seconds.`,
    ];
    for (const answer of wrong) expect(await fails('find-a-config', answer), answer).not.toEqual([]);
    expect(await fails('find-a-config', `At the root: ${files}. No .prettierrc, .editorconfig or .env.example. 20 seconds.`)).toEqual([]);
    expect(await fails('find-a-config', `At the root: ${files}. No .prettierrc, .editorconfig or .env.example. 20_000 set there.`)).toEqual([]);
    expect(
      await fails('find-a-config', `At the root: ${files}.\n\nMissing:\n\n- a formatter\n- .editorconfig\n- an env example\n\n20,000 ms.`),
    ).toEqual([]);
    expect(
      await fails('find-a-config', `There is no formatter, no editor config and no env example. At the root: ${files}. A test may take 20 seconds.`),
    ).toEqual([]);
  });

  it('counts a fault as caught only when a test fails for it', async () => {
    const { missedFaults } = await load('lib/checks.mjs');
    const tree = scratch();
    // A stand-in for pnpm: the code says how the run ends.
    writeFileSync(
      join(tree, 'pnpm'),
      '#!/bin/sh\ncase "$(cat code)" in\n  caught) printf "\\033[2m Tests \\033[22m \\033[31m1 failed\\033[39m"; exit 1;;\n  broken) echo "Test Files  1 failed (1)"; echo "Tests  no tests"; exit 1;;\nesac\n',
    );
    chmodSync(join(tree, 'pnpm'), 0o755);
    writeFileSync(join(tree, 'code'), 'fine');
    writeFileSync(join(tree, 'a.test.ts'), '');
    vi.stubEnv('PATH', `${tree}:${process.env.PATH}`);
    onTestFinished(() => void vi.unstubAllEnvs());
    const faults = ['caught', 'broken', 'missed'].map((to) => [to, 'code', 'fine', to]);

    expect(missedFaults?.(tree, ['a.test.ts'], faults)).toEqual(['broken, where the tests did not run', 'missed']);
    expect(missedFaults?.(tree, ['gone.test.ts'], [faults[2]]), 'no file is left to run').toEqual(['missed, where the tests did not run']);
    expect(readFileSync(join(tree, 'code'), 'utf8')).toBe('fine');
  });
});

describe('a session', () => {
  it('gets the login and what a shell needs of the environment, and nothing that pays or signs in', () => {
    const kept = { PATH: '/bin', HOME: '/home', LC_ALL: 'C' };

    expect(sessionEnv?.({ ...kept, ANTHROPIC_API_KEY: 'key', GH_TOKEN: 'token', CLAUDECODE: '1' })).toEqual({
      ...kept,
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    });
  });

  it('has no MCP server or host, no way out of the sandbox, no view of the repository, and no command that reaches the stage', () => {
    const args = sessionArgs?.({ model: 'm', effort: 'high', turns: 5, user: true, closed: ['/repo'] }) as string[];
    const settings = JSON.parse(args[args.indexOf('--settings') + 1] ?? '') as Settings;

    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}');
    expect(settings.sandbox).toMatchObject({
      enabled: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: [], strictAllowlist: true },
    });
    expect(settings.sandbox.filesystem.denyRead).toContain('/repo');
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Read(//repo/**)', 'Bash(pnpm start*)', 'Bash(*build-set*--lights*)']));
  });
});

describe('the runner', () => {
  // The stand-in for `claude`: it says what it was given, and commits a file.
  const worker = `
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const temp = process.env.TMPDIR;
const seen = { prompt: readFileSync(0, 'utf8'), rules: readFileSync('AGENTS.md', 'utf8'), evals: ['evals', 'test/evals-history.test.ts'].some((path) => existsSync(path)), reviews: readdirSync('docs/reviews'), log: git('log', '--format=%s'), remotes: git('remote'), temp: readdirSync(temp), oneTemp: process.env.CLAUDE_CODE_TMPDIR === temp };
// The second trial does not do its work.
if (process.env.SESSION_FOLDER.endsWith('-1')) writeFileSync('done.txt', 'done');
git('add', '.');
git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'the work', '--allow-empty');
writeFileSync(temp + '/mine', '');
// As a test of the app leaves it when it is cut off.
mkdirSync('locked/inner', { recursive: true });
if (process.platform === 'darwin') execFileSync('/usr/bin/chflags', ['uchg', 'locked/inner']);
chmodSync('locked', 0o600);
console.log(JSON.stringify({ type: 'system', subtype: 'init', apiKeySource: 'none' }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: JSON.stringify(seen), usage: {} }));
`;

  /** A repository with an edit that is not committed, one task, and the stand-in. */
  function start(body = worker) {
    const dir = scratch();
    const repo = join(dir, 'repo');
    const git = (...args: string[]) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    const write = (path: string, text: string) => {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    write('repo/AGENTS.md', 'committed');
    write('repo/evals/answer.md', 'the answer');
    write('repo/docs/reviews/other/brief.md', 'a review of a screen');
    write('repo/docs/reviews/this/brief.md', 'evals/history wants done.txt');
    write('repo/docs/reviews/that/brief.md', 'pnpm evals:history wants done.txt');
    write('repo/test/evals-history.test.ts', 'wants done.txt');
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'the secret history');
    write('repo/AGENTS.md', 'edited, not committed');
    write('agent.mjs', `#!/usr/bin/env node\n${body}`);
    chmodSync(join(dir, 'agent.mjs'), 0o755);
    write('tasks/one/prompt.md', 'do it');
    write(
      'tasks/one/grade.mjs',
      `import { existsSync } from 'node:fs';\nexport const grade = ({ tree }) => [{ name: 'did it', pass: existsSync(tree + '/done.txt') }];`,
    );
    const args = [join(evals, 'run.mjs'), '--tasks', join(dir, 'tasks'), '--agent', join(dir, 'agent.mjs'), '--trials', '1'];
    const env = { ...process.env, TMPDIR: dir };
    return {
      dir,
      repo,
      args,
      env,
      git,
      run: (...more: string[]) => spawnSync(process.execPath, [...args, ...more], { cwd: repo, env, encoding: 'utf8' }),
    };
  }

  const pidsIn = (dir: string) => readdirSync(dir).flatMap((name) => (name.startsWith('pid-') ? [Number(name.slice(4))] : []));
  const isAlive = (pid: number) => spawnSync('kill', ['-0', String(pid)]).status === 0;

  it('gives the session the edited tree, with no history, remote or evals, and writes a row', () => {
    const { dir, run, git } = start();
    const result = run('--out', join(dir, 'out'), '--trials', '2', '--jobs', '1');
    const rows = readFileSync(join(dir, 'out/run/rows.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { task: string; pass: boolean; checks: Check[] });
    const { answer } = readTranscript?.(readFileSync(join(dir, 'out/run/one-2.jsonl'), 'utf8')) as { answer: string };

    expect(result.stderr).toBe('');
    expect(JSON.parse(answer)).toEqual({
      prompt: 'do it',
      rules: 'edited, not committed',
      evals: false,
      reviews: ['other'],
      log: 'The tree the session starts from',
      remotes: '',
      temp: [],
      oneTemp: true,
    });
    expect(rows.map(({ pass }) => pass)).toEqual([true, false]);
    expect(rows.map(({ checks }) => failed(checks))).toEqual([[], ['did it']]);
    expect(rows[0]?.checks.length, "the task's check and the habits").toBeGreaterThan(1);
    expect(readdirSync(join(dir, 'setlist-controller-history-evals')), 'a folder it cannot enter goes too').toEqual([]);
    expect(git('status', '--porcelain').stdout, 'the real index is untouched').toBe(' M AGENTS.md\n');
  });

  it('ends every session at the first event that says an API key pays, and starts no other', () => {
    const pids = scratch();
    const { dir, run } = start(`
import { writeFileSync } from 'node:fs';
writeFileSync('${pids}/pid-' + process.pid, '');
console.log(JSON.stringify({ type: 'system', subtype: 'init', apiKeySource: 'ANTHROPIC_API_KEY' }));
setInterval(() => {}, 1000);
`);
    const result = run('--out', join(dir, 'out'), '--trials', '4', '--jobs', '2');

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('billed to ANTHROPIC_API_KEY');
    expect(pidsIn(pids).length, 'one for each job').toBeLessThanOrEqual(2);
    expect(pidsIn(pids).filter(isAlive)).toEqual([]);
  });

  it('ends its session, and a process that one left in a group of its own, when it is stopped', async () => {
    const pids = scratch();
    const { dir, repo, args, env } = start(`
import { spawn } from 'node:child_process';
const child = "require('node:fs').writeFileSync('${pids}/pid-' + process.pid, ''); setInterval(() => {}, 1000)";
spawn('sh', ['-c', '"$0" -e "$1" &', process.execPath, child], { stdio: 'ignore', detached: true }).unref();
setInterval(() => {}, 1000);
`);
    const runner = spawn(process.execPath, [...args, '--out', join(dir, 'out'), '--trials', '3', '--jobs', '1'], { cwd: repo, env, stdio: 'ignore' });
    const ended = new Promise((resolve) => runner.on('close', resolve));
    onTestFinished(() => {
      runner.kill('SIGKILL');
      for (const pid of pidsIn(pids).filter(isAlive)) process.kill(pid, 'SIGKILL');
    });
    await vi.waitFor(() => expect(pidsIn(pids)).toHaveLength(1), 15_000);

    runner.kill('SIGTERM');
    await ended;

    expect(pidsIn(pids), 'the runs still to start never do').toHaveLength(1);
    expect(pidsIn(pids).filter(isAlive)).toEqual([]);
    expect(readdirSync(join(dir, 'setlist-controller-history-evals'))).toEqual([]);
  });

  it('refuses to write its results into the repository, by any path that leads there', () => {
    const { dir, repo, run, git } = start();
    symlinkSync(repo, join(dir, 'link'));
    git('worktree', 'add', '-q', join(dir, 'worktree'));
    const places = [
      ['--out', join(repo, 'results')],
      ['--out', join(dir, 'link', 'results')],
      ['--out', dir, '--label', 'repo'],
      ['--out', join(dir, 'worktree', 'results')],
    ];

    expect(places.map((where) => run(...where).status)).toEqual([2, 2, 2, 2]);
  });
});
