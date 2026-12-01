import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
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
// environment never advertises setlist.local or reads the real settings folder. The fake dns-sd runs the given shell
// lines, and by default waits. The folder goes when the test ends.
async function sandbox(onTestFinished: TestContext['onTestFinished'], dnsSd = 'exec sleep 600'): Promise<{ folder: string; home: string; env: NodeJS.ProcessEnv }> {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  const folder = await mkdtemp(join(REPO_ROOT, 'dist/server-scripts-'));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const home = join(folder, 'home');
  const bin = join(folder, 'bin');
  await mkdir(home);
  await mkdir(bin);
  await writeFile(join(bin, 'dns-sd'), `#!/bin/sh\n${dnsSd}\n`);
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

// Starts src/server/main.ts as launchd does, with the given flags and environment, and stops it when the test ends.
function startServer(onTestFinished: TestContext['onTestFinished'], flags: string[], env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  const child = spawn(process.execPath, ['src/server/main.ts', ...flags], { cwd: REPO_ROOT, env });
  onTestFinished(() => {
    if (child.exitCode === null) child.kill('SIGTERM');
  });
  return child;
}

// What a server that exits on its own wrote to stderr, and its exit code.
function stderrAndExit(child: ChildProcessWithoutNullStreams): Promise<{ stderr: string; code: number | null }> {
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));
  return new Promise((done, fail) => {
    child.on('error', fail);
    child.on('close', (code) => done({ stderr, code }));
  });
}

// What the server wrote to one stream up to and including the line that holds the given text.
function untilLineWith(child: ChildProcessWithoutNullStreams, stream: 'stdout' | 'stderr', text: string): Promise<string> {
  return new Promise((done, fail) => {
    let written = '';
    child[stream].on('data', (chunk) => {
      written += chunk;
      const at = written.indexOf(text);
      if (at !== -1 && written.indexOf('\n', at) !== -1) done(written.slice(0, written.indexOf('\n', at) + 1));
    });
    child.on('error', fail);
    child.on('close', (code) => fail(new Error(`The server exited with ${code} before it wrote ${text} to ${stream}:\n${written}`)));
  });
}

describe('the server started with no --connections-config', () => {
  it('exits 2 with one line on stderr that names the flag, and no stack trace', async ({ onTestFinished }) => {
    const { folder, env } = await sandbox(onTestFinished);
    const child = startServer(onTestFinished, await flagsButConnectionsConfig(folder), env);

    const { stderr, code } = await stderrAndExit(child);

    expect(code).toBe(2);
    expect(stderr.trim().split('\n')).toEqual([expect.stringMatching(/--connections-config/)]);
  });
});

// The local time a log line opens with: ISO 8601 to the millisecond, with the offset (setlist-controller#46). The
// service scorecard places each event in a service by it.
const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}([+-]\d{2}:\d{2})) /;

// The lines that carry no time: a native library's own, written to the file descriptor past the server's streams
// (docs/install.md). On Linux, as in CI, there is no sequencer, so at every start ALSA prints one line and the MIDI
// library's RtMidi prints another, each followed by a blank line, as on the Mac it wraps its warnings in blank lines. A
// blank line the server writes carries the time, so an empty line can only be native.
const NATIVE_LINE = /^(ALSA lib |Midi(In|Out)\w*::|$)/;

// Each line but a native library's opens with a stamp at the given offset, for a time between the two given, so a fixed
// or a UTC stamp fails.
function expectStamped(text: string, offset: string, from: number, to: number) {
  const lines = text
    .trimEnd()
    .split('\n')
    .filter((line) => !NATIVE_LINE.test(line));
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
    const latenessLog = join(folder, 'cue-lateness.log');
    const from = Date.now();
    const child = startServer(onTestFinished, [...(await flagsButConnectionsConfig(folder)), '--connections-config', join(folder, 'connections.json')], { ...env, TZ: BEHIND.TZ });

    // The start-up lines end with the lateness log's path, which the flags put in the folder.
    const stdout = await untilLineWith(child, 'stdout', latenessLog);

    expectStamped(stdout, BEHIND.offset, from, Date.now());
  });

  it('opens a line on stderr with the local time too, at an offset with half an hour in it', async ({ onTestFinished }) => {
    const { folder, env } = await sandbox(onTestFinished);
    const from = Date.now();
    const child = startServer(onTestFinished, await flagsButConnectionsConfig(folder), { ...env, TZ: AHEAD_BY_HALF_HOURS.TZ });

    const { stderr, code } = await stderrAndExit(child);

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
    const child = startServer(onTestFinished, [...flags, '--connections-config', join(folder, 'connections.json')], { ...env, TZ: BEHIND.TZ });

    const { stderr, code } = await stderrAndExit(child);

    expect(code).toBe(1);
    expect(stderr).toMatch(/EADDRINUSE/);
    expect(stderr.trimEnd().split('\n').length).toBeGreaterThan(1);
    expectStamped(stderr, BEHIND.offset, from, Date.now());
  });

  it("opens a line dns-sd writes to stderr with the time too, since it shares the server's error log", async ({ onTestFinished }) => {
    const { folder, env } = await sandbox(onTestFinished, 'echo "dns-sd in this test" >&2\nexec sleep 600');
    const from = Date.now();
    const child = startServer(onTestFinished, [...(await flagsButConnectionsConfig(folder)), '--connections-config', join(folder, 'connections.json')], { ...env, TZ: BEHIND.TZ });

    const stderr = await untilLineWith(child, 'stderr', 'dns-sd in this test');

    expectStamped(stderr, BEHIND.offset, from, Date.now());
  });
});
