import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Starts a package.json script with node itself, as pnpm runs it, since pnpm adds a few tenths of a second to each start
// (setlist-controller#227). pnpm runs a script from the repository root and gives it the two variables the commands read
// a relative path by: npm_lifecycle_event, the script's name, and INIT_CWD, the folder it was run in. Its own output is
// what `pnpm --silent` leaves, nothing. test/package-script.test.ts holds this to pnpm.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const SCRIPTS = (JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

/** The file a `node <file>` script runs, from package.json. */
export function scriptEntry(script: string): string {
  const match = /^node (\S+\.ts)$/.exec(SCRIPTS[script] ?? '');
  if (!match) throw new Error(`The package.json script ${script} is not "node <file>.ts": ${SCRIPTS[script]}`);
  return join(REPO_ROOT, match[1]!);
}

/** The script run with `args`, as `pnpm --silent <script>` run from `cwd` (the root by default) runs it. */
export function spawnScript(script: string, args: string[], { cwd = REPO_ROOT, env = process.env }: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, [scriptEntry(script), ...args], { cwd: REPO_ROOT, env: { ...env, npm_lifecycle_event: script, INIT_CWD: cwd } });
}
