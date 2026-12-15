import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { CONNECTIONS_CHOICES, connectionsConfigPath, isConnectionsChoice, SERVER_JOB_LABEL, serverErrorLogPath, serverJobPath, type ConnectionsChoice } from '../install/server-job.ts';

// The command the Setlist Controller app runs: `start` with the connections Nick picks when it opens, and `stop` when he
// quits it and picks Stop. It owns the server's life on the stage MacBook through the launchd job, so launchd still
// restarts a crash while the job is loaded, and nothing starts the server again once `stop` removes the job. The app
// shows what this prints on stderr in a dialog when it exits non-zero.

const USAGE = `Usage: node src/launcher/main.ts start --connections ${CONNECTIONS_CHOICES.join('|')} [--address <url>]
       node src/launcher/main.ts stop

start  Opens the setup screen. When the server's launchd job runs with the other connections, it removes that job,
       loads the job for the chosen connections from ~/Library/Application Support/setlist-controller, and waits up to
       15 seconds from then for the page. Otherwise, when the page does not answer, it loads the chosen job and waits
       for the page first, up to 15 seconds in all. It loads no job, and leaves a running server as it is, when the
       chosen connections file does not exist.
stop   Removes the server's launchd job, whichever connections it runs with, which stops the server until the next start.

--connections  The connections file the server reads, connections-production.json or connections-dev.json in the
               same folder. start needs it.
--address      The page start checks and opens, the setup screen at http://localhost:8080/setup by default.`;

const envMs = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

// The bound #285 sets on a start, from the moment the command runs: a server that has not answered by then is a failed
// start, a hang like #100 among them.
const WAIT_MS = envMs('LAUNCHER_WAIT_MS', 15_000);
// How long one check of the page may take, so a server that holds the request open cannot stretch the wait.
const CHECK_MS = envMs('LAUNCHER_CHECK_MS', 1_000);
const RETRY_MS = envMs('LAUNCHER_RETRY_MS', 250);
const LOG_LINES = 10;
// How long a bootout waits for a job that it failed on to finish unloading, as the install scripts wait.
const UNLOAD_WAIT_MS = envMs('LAUNCHER_UNLOAD_WAIT_MS', 5_000);

const began = Date.now();

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: { connections: { type: 'string' }, address: { type: 'string', default: 'http://localhost:8080/setup' } } });
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  process.exit(2);
}
const [subcommand, ...extra] = parsed.positionals;
const address = parsed.values.address;
const connections = parsed.values.connections;
const home = homedir();
const domain = `gui/${process.getuid?.() ?? 0}`;
const service = `${domain}/${SERVER_JOB_LABEL}`;

class LauncherError extends Error {}

// launchctl and open are found on PATH: an applet's shell has a PATH that still holds /bin and /usr/bin, where both
// live. A command that cannot run at all stops the launcher, since its exit code would say nothing.
function run(command: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => fail(new LauncherError(`Could not run ${command}: ${error.message}`)));
    child.on('close', (code) => done({ code, stdout, stderr: stderr.trim() }));
  });
}

// The job file the loaded job was loaded from, or undefined when no job is loaded. launchctl print names it on the
// service's own `path =` line, one tab in, with its symlinks resolved, beside `stdout path =` and `stderr path =` lines
// (observed on macOS 26.7, 2026-11-29).
// A loaded job whose print names no file gets '', which is never the chosen job file, so start restarts it.
async function loadedJobFile(): Promise<string | undefined> {
  const printed = await run('launchctl', ['print', service]);
  if (printed.code !== 0) return undefined;
  return /^\tpath = (.*)$/m.exec(printed.stdout)?.[1] ?? '';
}

const loaded = async () => (await loadedJobFile()) !== undefined;
const pause = (ms: number) => new Promise((wait) => setTimeout(wait, Math.max(0, ms)));

// Whether the page answers. The server has no health route, so a successful answer from the page is the check.
async function answers(timeoutMs: number): Promise<boolean> {
  try {
    const response = await fetch(address, { signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

async function open(): Promise<void> {
  const opened = await run('open', [address]);
  if (opened.code !== 0) throw new LauncherError(`Could not open ${address}: ${opened.stderr}`);
}

async function logTail(path: string): Promise<string> {
  try {
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    return `The last lines of ${path}:\n${lines.slice(-LOG_LINES).join('\n')}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return `No error log at ${path}.`;
    return `Could not read ${path}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

// A job loaded without its connections file starts a server that reads no connections, so the launcher refuses before
// it changes any job: on a restart, the server that runs stays up.
async function bootstrap(connections: ConnectionsChoice, { restart }: { restart: boolean }): Promise<void> {
  const config = connectionsConfigPath(home, connections);
  if (!existsSync(config)) throw new LauncherError(`The connections file ${config} is not there. Write it, then open the app again.`);
  if (restart) await bootout('Could not restart the setlist server');
  const job = serverJobPath(home, connections);
  const bootstrapped = await run('launchctl', ['bootstrap', domain, job]);
  if (bootstrapped.code !== 0) throw new LauncherError(`Could not load the setlist server's job from ${job}: ${bootstrapped.stderr}`);
}

// Removes the job by its label, whichever job file loaded it, and fails with `failure` and what launchctl said.
async function bootout(failure: string): Promise<void> {
  const removed = await run('launchctl', ['bootout', service]);
  if (removed.code === 0) return;
  // bootout fails for a job that is not loaded, and for one that is still unloading. Either way the server is stopped
  // once the job is gone.
  const deadline = Date.now() + UNLOAD_WAIT_MS;
  for (;;) {
    if (!(await loaded())) return;
    if (Date.now() >= deadline) throw new LauncherError(`${failure}: ${removed.stderr}`);
    await pause(RETRY_MS);
  }
}

// launchctl names the loaded job file with its symlinks resolved, so the chosen one is resolved before the two are
// compared. A chosen job file that cannot be resolved fails start before the bootout, so the running server stays up.
async function resolvedJobFile(job: string): Promise<string> {
  try {
    return await realpath(job);
  } catch (error) {
    throw new LauncherError(`Could not read the setlist server's job at ${job}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function openOnceAnswering(deadline: number): Promise<void> {
  while (deadline - Date.now() > 0) {
    if (await answers(Math.min(CHECK_MS, deadline - Date.now()))) return open();
    await pause(Math.min(RETRY_MS, deadline - Date.now()));
  }
  throw new LauncherError(`The setlist server did not answer at ${address} within ${WAIT_MS / 1000} seconds.\n${await logTail(serverErrorLogPath(home))}`);
}

async function start(connections: ConnectionsChoice): Promise<void> {
  const job = serverJobPath(home, connections);
  const loadedFrom = await loadedJobFile();
  if (loadedFrom === undefined) {
    // A page that answers with no job loaded is a server started by hand, which is not the app's to restart.
    if (await answers(CHECK_MS)) return open();
    await bootstrap(connections, { restart: false });
    return openOnceAnswering(began + WAIT_MS);
  }
  // A loaded job with the chosen job file is already starting the server, or restarting it after a crash, so it is only
  // waited for.
  if (loadedFrom === (await resolvedJobFile(job))) return openOnceAnswering(began + WAIT_MS);
  await bootstrap(connections, { restart: true });
  // The wait after a restart runs from the bootstrap, since the bootout's unload wait has its own bound.
  return openOnceAnswering(Date.now() + WAIT_MS);
}

const stop = () => bootout('Could not stop the setlist server');

function chosenCommand(): (() => Promise<void>) | undefined {
  if (extra.length > 0) return undefined;
  if (subcommand === 'start') return connections !== undefined && isConnectionsChoice(connections) ? () => start(connections) : undefined;
  if (subcommand === 'stop') return connections === undefined ? stop : undefined;
  return undefined;
}

const chosen = chosenCommand();
if (chosen === undefined) {
  console.error(USAGE);
  process.exit(2);
}
try {
  await chosen();
  process.exit(0);
} catch (error) {
  if (!(error instanceof LauncherError)) throw error;
  console.error(error.message);
  process.exit(1);
}
