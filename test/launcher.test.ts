import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';
import { SERVER_JOB_LABEL, serverErrorLogPath } from '../src/install/server-job.ts';
import { fakeRig, REPO_ROOT } from './fake-launchctl.ts';

const LAUNCHER = join(REPO_ROOT, 'src/launcher/main.ts');
const UID = process.getuid?.() ?? 0;
const SERVICE = `gui/${UID}/${SERVER_JOB_LABEL}`;

// A page on a port the OS assigns, standing in for the server. It answers once `answers()` is true, and until then
// either resets each connection, as a port with no server does, or holds the request open and never answers, as a
// server that hangs at start does.
async function page(onTestFinished: TestContext['onTestFinished'], answers: () => boolean, before: 'reset' | 'hang' = 'reset'): Promise<string> {
  const server = createServer((request, response) => {
    if (answers()) {
      response.end('<!doctype html>');
    } else if (before === 'reset') {
      request.socket.destroy();
    }
  });
  // A hanging page holds its requests open, so its connections are cut before it closes.
  onTestFinished(() => {
    server.closeAllConnections();
    return new Promise<void>((done) => server.close(() => done()));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// The folder the launcher reads the job files and the connections files from. Written out rather than taken from
// src/install/server-job.ts, so a wrong path in the launcher fails a test.
const supportFolder = (home: string) => join(home, 'Library/Application Support/setlist-controller');

type JobFiles = Record<'production' | 'dev', string>;

// The job files the install script writes for both choices of connections: `paths` at the path the launcher reads them
// from, and `resolved` as launchctl names them, with their symlinks resolved. With `viaSymlink`, the launcher's folder
// is a symlink to the folder that holds them, so the two differ.
async function jobFiles(home: string, { viaSymlink = false } = {}): Promise<{ paths: JobFiles; resolved: JobFiles }> {
  const folder = supportFolder(home);
  const real = viaSymlink ? join(home, 'real-support') : folder;
  await mkdir(real, { recursive: true });
  if (viaSymlink) {
    await mkdir(dirname(folder), { recursive: true });
    await symlink(real, folder);
  }
  const files = (base: string): JobFiles => ({ production: join(base, `${SERVER_JOB_LABEL}.production.plist`), dev: join(base, `${SERVER_JOB_LABEL}.dev.plist`) });
  const resolved = files(real);
  for (const file of Object.values(resolved)) await writeFile(file, '');
  return { paths: files(folder), resolved };
}

// Short waits, for a test that waits one out. Any other test runs with the launcher's own, since a loaded machine can
// take longer than these to run one launchctl, and the launcher would give up before the page is asked.
const SHORT_WAITS = { LAUNCHER_WAIT_MS: '350', LAUNCHER_CHECK_MS: '80', LAUNCHER_UNLOAD_WAIT_MS: '180' };

// The command as the applet runs it, a child process with real arguments. It asks again quickly, so a test that gets
// its answer ends at once.
function launcher(args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; stdout: string; stderr: string; seconds: number }> {
  const began = Date.now();
  const child = spawn(process.execPath, [LAUNCHER, ...args], { env: { LAUNCHER_RETRY_MS: '20', ...env } });
  return new Promise((done, fail) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', fail);
    child.on('close', (code) => done({ code, stdout, stderr, seconds: (Date.now() - began) / 1000 }));
  });
}

// The connections file of one choice, which a start needs before it loads the job.
const connectionsFile = (home: string, connections: string) => join(supportFolder(home), `connections-${connections}.json`);

async function writeConnections(home: string, connections: string): Promise<void> {
  await mkdir(dirname(connectionsFile(home, connections)), { recursive: true });
  await writeFile(connectionsFile(home, connections), '{}');
}

describe('the launcher start', () => {
  it('opens the page without loading a job when the page already answers and no job is loaded', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const address = await page(onTestFinished, () => true);

    const result = await launcher(['start', '--connections', 'production', '--address', address], r.env);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(await r.recorded()).toEqual([`launchctl print ${SERVICE}`, `open ${address}`]);
  });

  it('opens the page without a restart when the loaded job runs the chosen job file, named through a symlink too', async ({ onTestFinished }) => {
    for (const viaSymlink of [false, true]) {
      const r = await fakeRig(onTestFinished, 'launcher');
      await writeFile(r.loaded, (await jobFiles(r.home, { viaSymlink })).resolved.production);
      const address = await page(onTestFinished, () => true);

      const result = await launcher(['start', '--connections', 'production', '--address', address], r.env);

      expect(result.stderr, `viaSymlink ${viaSymlink}`).toBe('');
      expect(result.code, `viaSymlink ${viaSymlink}`).toBe(0);
      expect(await r.recorded(), `viaSymlink ${viaSymlink}`).toEqual([`launchctl print ${SERVICE}`, `open ${address}`]);
    }
  });

  it('restarts the job with the chosen job file when the loaded job runs the other one, whether or not the page answers yet, then opens the page', async ({ onTestFinished }) => {
    for (const before of ['answers', 'silent'] as const) {
      const r = await fakeRig(onTestFinished, 'launcher');
      const jobs = (await jobFiles(r.home)).paths;
      await writeConnections(r.home, 'dev');
      await writeFile(r.loaded, jobs.production);
      // A silent page answers only once the chosen job is loaded, as a server crashing on the other file does.
      const address = await page(onTestFinished, () => existsSync(r.loaded) && (before === 'answers' || readFileSync(r.loaded, 'utf8') === jobs.dev));

      const result = await launcher(['start', '--connections', 'dev', '--address', address], r.env);

      expect(result.stderr, before).toBe('');
      expect(result.code, before).toBe(0);
      expect(await r.recorded(), before).toEqual([`launchctl print ${SERVICE}`, `launchctl bootout ${SERVICE}`, `launchctl bootstrap gui/${UID} ${jobs.dev}`, `open ${address}`]);
      expect(await readFile(r.loaded, 'utf8'), before).toBe(jobs.dev);
    }
  });

  it('restarts a loaded job whose print names no job file', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const jobs = (await jobFiles(r.home)).paths;
    await writeConnections(r.home, 'production');
    await writeFile(r.loaded, jobs.production);
    const address = await page(onTestFinished, () => existsSync(r.loaded));

    const result = await launcher(['start', '--connections', 'production', '--address', address], { ...r.env, FAKE_PRINT_NO_PATH: '1' });

    expect(result.code).toBe(0);
    expect(await r.recorded()).toEqual([`launchctl print ${SERVICE}`, `launchctl bootout ${SERVICE}`, `launchctl bootstrap gui/${UID} ${jobs.production}`, `open ${address}`]);
  });

  // The bootout fails and the old job takes 450ms to unload, so the page answers 850ms after launch: well past a
  // 500ms wait from launch (even with ~150ms Node startup), and well inside a 500ms wait from the bootstrap.
  it.concurrent('waits from the bootstrap on a restart, not from launch', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const jobs = (await jobFiles(r.home)).paths;
    await writeConnections(r.home, 'dev');
    await writeFile(r.loaded, jobs.production);
    let late = false;
    const address = await page(onTestFinished, () => late && existsSync(r.loaded));
    setTimeout(() => (late = true), 850);

    const result = await launcher(['start', '--connections', 'dev', '--address', address], { ...r.env, LAUNCHER_WAIT_MS: '500', LAUNCHER_UNLOAD_WAIT_MS: '1000', FAKE_BOOTOUT_ERROR: 'Boot-out failed: 5: Input/output error', FAKE_UNLOAD_AFTER: '0.45' });

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.seconds).toBeGreaterThanOrEqual(0.8);
  });

  it('exits non-zero with what launchctl said, and leaves the server stopped, when the chosen job does not load after the bootout', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const jobs = (await jobFiles(r.home)).paths;
    await writeConnections(r.home, 'dev');
    await writeFile(r.loaded, jobs.production);
    const address = await page(onTestFinished, () => existsSync(r.loaded));

    const result = await launcher(['start', '--connections', 'dev', '--address', address], { ...r.env, FAKE_BOOTSTRAP_ERROR: 'Bootstrap failed: 5: Input/output error' });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('Bootstrap failed: 5: Input/output error');
    expect(await r.recorded()).toEqual([`launchctl print ${SERVICE}`, `launchctl bootout ${SERVICE}`, `launchctl bootstrap gui/${UID} ${jobs.dev}`]);
    expect(existsSync(r.loaded)).toBe(false);
  });

  it('exits non-zero with what launchctl said, and leaves the other job running, when its bootout does not finish within the wait', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const jobs = (await jobFiles(r.home)).paths;
    await writeConnections(r.home, 'dev');
    await writeFile(r.loaded, jobs.production);
    const address = await page(onTestFinished, () => true);

    const result = await launcher(['start', '--connections', 'dev', '--address', address], { ...r.env, ...SHORT_WAITS, FAKE_BOOTOUT_ERROR: 'Boot-out failed: 1: Operation not permitted' });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('Could not restart the setlist server: Boot-out failed: 1: Operation not permitted');
    expect(result.seconds).toBeGreaterThanOrEqual(0.18);
    expect((await r.recorded()).filter((line) => line.startsWith('launchctl bootstrap') || line.startsWith('open'))).toEqual([]);
    expect(await readFile(r.loaded, 'utf8')).toBe(jobs.production);
  });

  it('exits non-zero without a bootout when the chosen job file is missing and the loaded job runs the other one', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const production = join(r.home, `${SERVER_JOB_LABEL}.production.plist`);
    await writeFile(r.loaded, production);
    const address = await page(onTestFinished, () => true);

    const result = await launcher(['start', '--connections', 'dev', '--address', address], r.env);

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`${SERVER_JOB_LABEL}.dev.plist`);
    expect(result.stderr).toContain('ENOENT');
    expect(await r.recorded()).toEqual([`launchctl print ${SERVICE}`]);
  });

  it('exits non-zero with the path, without a bootout, when the chosen connections file is missing and the loaded job runs the other one', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const jobs = (await jobFiles(r.home)).paths;
    await writeFile(r.loaded, jobs.production);
    const address = await page(onTestFinished, () => true);

    const result = await launcher(['start', '--connections', 'dev', '--address', address], r.env);

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(connectionsFile(r.home, 'dev'));
    expect(await r.recorded()).toEqual([`launchctl print ${SERVICE}`]);
    expect(await readFile(r.loaded, 'utf8')).toBe(jobs.production);
  });

  it('loads the job of the chosen connections from the app support folder, waits for the page, opens it, and exits 0', async ({ onTestFinished }) => {
    for (const connections of ['production', 'dev']) {
      const r = await fakeRig(onTestFinished, 'launcher');
      await writeConnections(r.home, connections);
      // The page answers only once the fake launchctl has loaded the job.
      const address = await page(onTestFinished, () => existsSync(r.loaded));

      const result = await launcher(['start', '--connections', connections, '--address', address], r.env);

      expect(result.stderr, connections).toBe('');
      expect(result.code, connections).toBe(0);
      const plist = join(supportFolder(r.home), `com.nlvogel.setlist-controller.${connections}.plist`);
      expect(await r.recorded(), connections).toEqual([`launchctl print ${SERVICE}`, `launchctl bootstrap gui/${UID} ${plist}`, `open ${address}`]);
    }
  });

  it('waits for the page without loading the job again when the job is already loaded from the chosen job file', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    await writeFile(r.loaded, (await jobFiles(r.home)).resolved.production);
    // The page answers from the second time it is asked, so the launcher has to wait for it.
    let asked = 0;
    const address = await page(onTestFinished, () => (asked += 1) > 1);

    const result = await launcher(['start', '--connections', 'production', '--address', address], r.env);

    expect(result.code).toBe(0);
    expect(await r.recorded()).toEqual([`launchctl print ${SERVICE}`, `open ${address}`]);
  });

  it('exits non-zero when launchctl cannot load the job, with what launchctl said', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    await writeConnections(r.home, 'production');
    const address = await page(onTestFinished, () => false);

    const result = await launcher(['start', '--connections', 'production', '--address', address], { ...r.env, FAKE_BOOTSTRAP_ERROR: 'Bootstrap failed: 5: Input/output error' });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('Bootstrap failed: 5: Input/output error');
    expect((await r.recorded()).some((line) => line.startsWith('open'))).toBe(false);
  });

  it('exits non-zero when open fails, with what open said', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const address = await page(onTestFinished, () => true);

    const result = await launcher(['start', '--connections', 'production', '--address', address], { ...r.env, FAKE_OPEN_ERROR: 'LSOpenURLsWithRole() failed' });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('LSOpenURLsWithRole() failed');
  });

  it('exits non-zero when launchctl is not on PATH', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    const address = await page(onTestFinished, () => false);

    const result = await launcher(['start', '--connections', 'production', '--address', address], { ...r.env, PATH: r.home });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('launchctl');
  });

  // The hang case, #100's shape: the job loads and the page holds every request without an answer.
  it.concurrent('exits non-zero within the wait with the last lines of the error log when the page never answers', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    await writeConnections(r.home, 'production');
    let asked = 0;
    const address = await page(
      onTestFinished,
      () => {
        asked += 1;
        return false;
      },
      'hang',
    );
    const log = serverErrorLogPath(r.home);
    await mkdir(dirname(log), { recursive: true });
    const lines = Array.from({ length: 30 }, (_, i) => `error line ${i + 1}`);
    await writeFile(log, `${lines.join('\n')}\n`);

    const result = await launcher(['start', '--connections', 'production', '--address', address], { ...r.env, ...SHORT_WAITS, LAUNCHER_WAIT_MS: '500' });

    expect(result.code).not.toBe(0);
    expect(result.seconds).toBeGreaterThanOrEqual(0.5);
    // Each check holds for 80 ms and the launcher pauses 20 ms before the next, so at most five fit in the wait. One
    // comes before the job loads, and one more may fit when timers fire a millisecond early. A slow machine fits fewer,
    // so this holds however long the run takes, and a launcher that went on past its wait would ask more often.
    expect(asked).toBeLessThanOrEqual(7);
    expect(result.stderr).toContain(address);
    expect(result.stderr).toContain(`The last lines of ${log}:\n${lines.slice(-10).join('\n')}\n`);
    expect((await r.recorded()).some((line) => line.startsWith('open'))).toBe(false);
  });

  it.concurrent('exits non-zero after the wait and says so when the error log does not exist', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    await writeConnections(r.home, 'production');
    const address = await page(onTestFinished, () => false);

    const result = await launcher(['start', '--connections', 'production', '--address', address], { ...r.env, ...SHORT_WAITS });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`No error log at ${serverErrorLogPath(r.home)}.`);
  });

  it.concurrent('exits non-zero after the wait and says why when the error log cannot be read', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    await writeConnections(r.home, 'production');
    const address = await page(onTestFinished, () => false);
    // A folder where the log should be, so reading it fails with something other than a missing file.
    await mkdir(serverErrorLogPath(r.home), { recursive: true });

    const result = await launcher(['start', '--connections', 'production', '--address', address], { ...r.env, ...SHORT_WAITS });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(`Could not read ${serverErrorLogPath(r.home)}: EISDIR`);
  });

  it('exits non-zero with the path and loads no job when the chosen connections file is missing', async ({ onTestFinished }) => {
    for (const connections of ['production', 'dev']) {
      const r = await fakeRig(onTestFinished, 'launcher');
      const address = await page(onTestFinished, () => false);

      const result = await launcher(['start', '--connections', connections, '--address', address], r.env);

      expect(result.code, connections).not.toBe(0);
      expect(result.stderr, connections).toContain(connectionsFile(r.home, connections));
      expect((await r.recorded()).some((line) => line.startsWith('launchctl bootstrap')), connections).toBe(false);
    }
  });
});

describe('the launcher stop', () => {
  it('removes the job by its label, whichever choice of connections loaded it', async ({ onTestFinished }) => {
    for (const connections of ['production', 'dev']) {
      const r = await fakeRig(onTestFinished, 'launcher');
      await writeConnections(r.home, connections);
      const address = await page(onTestFinished, () => existsSync(r.loaded));
      expect((await launcher(['start', '--connections', connections, '--address', address], r.env)).code, connections).toBe(0);
      await r.clearRecord();

      const result = await launcher(['stop'], r.env);

      expect(result.code, connections).toBe(0);
      expect(await r.recorded(), connections).toEqual([`launchctl bootout ${SERVICE}`]);
      expect(existsSync(r.loaded), connections).toBe(false);
    }
  });

  it('succeeds when the job is not loaded', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');

    const result = await launcher(['stop'], r.env);

    expect(result.code).toBe(0);
    expect(await r.recorded()).toEqual([`launchctl bootout ${SERVICE}`, `launchctl print ${SERVICE}`]);
  });

  it('succeeds when bootout fails but the job finishes unloading within the wait', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    await writeFile(r.loaded, '');

    const result = await launcher(['stop'], { ...r.env, FAKE_BOOTOUT_ERROR: 'Boot-out failed: 5: Input/output error', FAKE_UNLOAD_AFTER: '0.06' });

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(existsSync(r.loaded)).toBe(false);
  });

  it('exits non-zero when bootout fails and the job is still loaded after the wait', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    await writeFile(r.loaded, '');

    const result = await launcher(['stop'], { ...r.env, ...SHORT_WAITS, FAKE_BOOTOUT_ERROR: 'Boot-out failed: 1: Operation not permitted' });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('Boot-out failed: 1: Operation not permitted');
    expect(result.seconds).toBeGreaterThanOrEqual(0.18);
  });

  it('exits non-zero when launchctl is not on PATH', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');

    const result = await launcher(['stop'], { ...r.env, PATH: r.home });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('launchctl');
  });
});

describe('the launcher usage', () => {
  it('exits non-zero on a missing or unknown subcommand, or an unknown option, and runs nothing', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    for (const args of [[], ['restart'], ['constructor'], ['start', '--connections', 'production', '--port', '8080']]) {
      const result = await launcher(args, r.env);
      expect(result.code, args.join(' ')).toBe(2);
      expect(result.stderr, args.join(' ')).toContain('Usage:');
    }
    expect(await r.recorded()).toEqual([]);
  });

  it('exits non-zero on a start with no choice of connections or one it does not know, or a stop with one, and runs nothing', async ({ onTestFinished }) => {
    const r = await fakeRig(onTestFinished, 'launcher');
    for (const args of [['start'], ['start', '--connections', 'prod'], ['start', '--connections', 'constructor'], ['stop', '--connections', 'dev']]) {
      const result = await launcher(args, r.env);
      expect(result.code, args.join(' ')).toBe(2);
      expect(result.stderr, args.join(' ')).toContain('Usage:');
    }
    expect(await r.recorded()).toEqual([]);
  });
});
