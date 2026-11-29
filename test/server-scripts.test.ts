import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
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

// Runs a package script as Nick runs it, with HOME inside the worktree's dist and a fake dns-sd first on PATH, so the
// server never advertises setlist.local or reads the real settings folder. The other ports are ones the OS assigns. It
// returns that HOME and the connections config path the server's log names, and stops the server.
async function connectionsConfigOf(onTestFinished: TestContext['onTestFinished'], script: string): Promise<{ home: string; path: string }> {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  const folder = await mkdtemp(join(REPO_ROOT, 'dist/server-scripts-'));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const home = join(folder, 'home');
  const bin = join(folder, 'bin');
  await mkdir(home);
  await mkdir(bin);
  await writeFile(join(bin, 'dns-sd'), '#!/bin/sh\nexec sleep 600\n');
  await chmod(join(bin, 'dns-sd'), 0o755);

  const args = ['--http-port', '0', '--osc-send-port', String(await freeUdpPort()), '--osc-receive-port', '0', '--lateness-log', join(folder, 'cue-lateness.log')];
  // Its own process group, so the stop reaches the server under pnpm and its shell.
  const child = spawn('pnpm', ['--silent', script, ...args], { cwd: REPO_ROOT, env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ''}` }, detached: true });
  onTestFinished(() => {
    if (child.exitCode === null) process.kill(-(child.pid ?? 0), 'SIGTERM');
  });
  return new Promise((done, fail) => {
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const named = /^Connections config from (.*)$/m.exec(stdout);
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
