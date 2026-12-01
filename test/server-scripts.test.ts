import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';
import { REPO_ROOT } from './fake-launchctl.ts';

// A UDP port nothing listens on, for the server to send Live's OSC to.
async function freeUdpPort(): Promise<number> {
  const socket = createSocket('udp4');
  await new Promise<void>((done) => socket.bind(0, '127.0.0.1', done));
  const { port } = socket.address();
  await new Promise<void>((done) => socket.close(done));
  return port;
}

// A folder inside the worktree's dist with a HOME and a fake dns-sd first on PATH, so a server started with its
// environment never advertises setlist.local or reads the real settings folder. The folder goes when the test ends.
async function sandbox(onTestFinished: TestContext['onTestFinished']): Promise<{ folder: string; home: string; env: NodeJS.ProcessEnv }> {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  const folder = await mkdtemp(join(REPO_ROOT, 'dist/server-scripts-'));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const home = join(folder, 'home');
  const bin = join(folder, 'bin');
  await mkdir(home);
  await mkdir(bin);
  await writeFile(join(bin, 'dns-sd'), '#!/bin/sh\nexec sleep 600\n');
  await chmod(join(bin, 'dns-sd'), 0o755);
  return { folder, home, env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ''}` } };
}

// Every flag but the connections config: the ports, Live's a UDP port nothing listens on and the OS's for the rest,
// and the lateness log in the folder.
const flagsButConnectionsConfig = async (folder: string) => ['--http-port', '0', '--osc-send-port', String(await freeUdpPort()), '--osc-receive-port', '0', '--lateness-log', join(folder, 'cue-lateness.log')];

// Runs a package script as Nick runs it, in a sandbox. It returns that HOME and the connections config path the
// server's log names, and stops the server.
async function connectionsConfigOf(onTestFinished: TestContext['onTestFinished'], script: string): Promise<{ home: string; path: string }> {
  const { folder, home, env } = await sandbox(onTestFinished);
  // Its own process group, so the stop reaches the server under pnpm and its shell.
  const child = spawn('pnpm', ['--silent', script, ...(await flagsButConnectionsConfig(folder))], { cwd: REPO_ROOT, env, detached: true });
  onTestFinished(() => {
    if (child.exitCode === null) process.kill(-(child.pid ?? 0), 'SIGTERM');
  });
  return new Promise((done, fail) => {
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      // After the line's time (setlist-controller#46).
      const named = /^\S+ Connections config from (.*)$/m.exec(stdout);
      if (named?.[1] !== undefined) done({ home, path: named[1] });
    });
    child.on('error', fail);
    child.on('close', (code) => fail(new Error(`pnpm ${script} exited with ${code} before it named its connections config:\n${stderr}`)));
  });
}

describe('the server scripts', () => {
  it('starts the server with connections-production.json from the settings folder on pnpm start', async ({ onTestFinished }) => {
    const { home, path } = await connectionsConfigOf(onTestFinished, 'start');

    expect(path).toBe(`${home}/Library/Application Support/setlist-controller/connections-production.json`);
  });

  it('starts the server with connections-dev.json from the settings folder on pnpm dev:server', async ({ onTestFinished }) => {
    const { home, path } = await connectionsConfigOf(onTestFinished, 'dev:server');

    expect(path).toBe(`${home}/Library/Application Support/setlist-controller/connections-dev.json`);
  });
});

describe('the server started with no --connections-config', () => {
  it('exits 2 with one line on stderr that names the flag, and no stack trace', async ({ onTestFinished }) => {
    const { folder, env } = await sandbox(onTestFinished);
    const child = spawn(process.execPath, ['src/server/main.ts', ...(await flagsButConnectionsConfig(folder))], { cwd: REPO_ROOT, env });
    onTestFinished(() => {
      if (child.exitCode === null) child.kill('SIGTERM');
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const code = await new Promise<number | null>((done, fail) => {
      child.on('error', fail);
      child.on('close', done);
    });

    expect(code).toBe(2);
    expect(stderr.trim().split('\n')).toEqual([expect.stringMatching(/--connections-config/)]);
  });
});

// The local time a log line opens with: ISO 8601 to the millisecond, with the offset (setlist-controller#46). The
// service scorecard places each event in a service by it.
const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}([+-]\d{2}:\d{2})) /;

// Each line opens with a stamp at the given offset, for a time between the two given, so a fixed or a UTC stamp fails.
function expectStamped(text: string, offset: string, from: number, to: number) {
  const lines = text.trimEnd().split('\n');
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    const stamp = STAMP.exec(line);
    expect(stamp, line).not.toBeNull();
    expect(stamp![2]).toBe(offset);
    const time = Date.parse(stamp![1]!);
    expect(time).toBeGreaterThanOrEqual(Math.floor(from / 1000) * 1000);
    expect(time).toBeLessThanOrEqual(to);
  }
}

// Fixed zones with no daylight saving, so the offset each test expects holds all year. Etc/GMT+5 is five hours
// behind UTC, as POSIX writes it.
const BEHIND = { TZ: 'Etc/GMT+5', offset: '-05:00' };
const AHEAD_BY_HALF_HOURS = { TZ: 'Asia/Kolkata', offset: '+05:30' };

describe('the server log', () => {
  it('opens every line on stdout with the local time, ISO 8601 to the millisecond with the offset', async ({ onTestFinished }) => {
    const { folder, env } = await sandbox(onTestFinished);
    const from = Date.now();
    const child = spawn(process.execPath, ['src/server/main.ts', ...(await flagsButConnectionsConfig(folder)), '--connections-config', join(folder, 'connections.json')], {
      cwd: REPO_ROOT,
      env: { ...env, TZ: BEHIND.TZ },
    });
    onTestFinished(() => {
      if (child.exitCode === null) child.kill('SIGTERM');
    });

    // The start-up lines end with the lateness log's path, which the flags put in the folder.
    const stdout = await new Promise<string>((done, fail) => {
      let text = '';
      child.stdout.on('data', (chunk) => {
        text += chunk;
        if (text.includes(`${join(folder, 'cue-lateness.log')}\n`)) done(text);
      });
      child.on('error', fail);
      child.on('close', (code) => fail(new Error(`The server exited with ${code} before its start-up lines:\n${text}`)));
    });

    expectStamped(stdout, BEHIND.offset, from, Date.now());
  });

  it('opens a usage error on stderr with the local time, ISO 8601 to the millisecond with the offset', async ({ onTestFinished }) => {
    const { folder, env } = await sandbox(onTestFinished);
    const from = Date.now();
    const child = spawn(process.execPath, ['src/server/main.ts', ...(await flagsButConnectionsConfig(folder))], { cwd: REPO_ROOT, env: { ...env, TZ: AHEAD_BY_HALF_HOURS.TZ } });
    onTestFinished(() => {
      if (child.exitCode === null) child.kill('SIGTERM');
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const code = await new Promise<number | null>((done, fail) => {
      child.on('error', fail);
      child.on('close', done);
    });

    expect(code).toBe(2);
    expectStamped(stderr, AHEAD_BY_HALF_HOURS.offset, from, Date.now());
  });

  it('opens every line of a crash on stderr with the time, the stack trace included, and still exits 1', async ({ onTestFinished }) => {
    const { folder, env } = await sandbox(onTestFinished);
    // The HTTP port is taken, so the server's start rejects and nothing catches it.
    const taken = createServer();
    await new Promise<void>((done) => taken.listen(0, '0.0.0.0', done));
    onTestFinished(() => new Promise<void>((done) => taken.close(() => done())));
    const port = (taken.address() as { port: number }).port;
    const flags = (await flagsButConnectionsConfig(folder)).map((flag, index, all) => (all[index - 1] === '--http-port' ? String(port) : flag));
    const from = Date.now();
    const child = spawn(process.execPath, ['src/server/main.ts', ...flags, '--connections-config', join(folder, 'connections.json')], {
      cwd: REPO_ROOT,
      env: { ...env, TZ: BEHIND.TZ },
    });
    onTestFinished(() => {
      if (child.exitCode === null) child.kill('SIGTERM');
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const code = await new Promise<number | null>((done, fail) => {
      child.on('error', fail);
      child.on('close', done);
    });

    expect(code).toBe(1);
    expect(stderr).toMatch(/EADDRINUSE/);
    expect(stderr.trimEnd().split('\n').length).toBeGreaterThan(1);
    expectStamped(stderr, BEHIND.offset, from, Date.now());
  });
});
