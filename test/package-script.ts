import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Starts a package.json script with node itself, as pnpm runs it, since pnpm adds about 0.2 s to each start (0.36 s
// against 0.13 s for node on a 14-CPU Mac, setlist-controller#227). pnpm runs a script from the repository root and
// gives it the two variables the commands read a relative path by: npm_lifecycle_event, the script's name, and
// INIT_CWD, the folder it was run in. Its own output is what `pnpm --silent` leaves, nothing.
// test/package-script.test.ts holds this to pnpm.

export type ScriptResult = { code: number | null; stdout: string; stderr: string };

const REPO_ROOT = resolve(import.meta.dirname, '..');
const SCRIPTS = (JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

/** The file a `node <file>` script runs, from package.json. */
export function scriptEntry(script: string): string {
  const match = /^node (\S+\.ts)$/.exec(SCRIPTS[script] ?? '');
  if (!match) throw new Error(`The package.json script ${script} is not "node <file>.ts": ${SCRIPTS[script]}`);
  return join(REPO_ROOT, match[1]!);
}

/** The script run with `args`, as `pnpm --silent <script>` run from `cwd` (the root by default) runs it. `env` is added to
 * the test's own environment. */
export function spawnScript(script: string, args: string[], { cwd = REPO_ROOT, env = {} }: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, [scriptEntry(script), ...args], { cwd: REPO_ROOT, env: { ...process.env, ...env, npm_lifecycle_event: script, INIT_CWD: cwd } });
}

/** What the script prints and its exit code, run as spawnScript runs it. */
export function runScript(script: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<ScriptResult> {
  return outputOf(spawnScript(script, args, options));
}

/** What a child process prints and its exit code, once it has closed. */
export function outputOf(child: ChildProcessWithoutNullStreams): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}
