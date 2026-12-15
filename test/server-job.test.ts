import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serverErrorLogPath, serverJob, serverJobPath, type ServerJob } from '../src/install/server-job.ts';
import { REPO_ROOT } from './fake-launchctl.ts';

const HOME = '/Users/operator';
const NODE = '/opt/homebrew/bin/node';
const without = { ...process.env };
delete without.SETLIST_NODE;

const SUPPORT = '/Users/operator/Library/Application Support/setlist-controller';

// Nothing here loads the job. plutil reads and writes stdin and stdout only, so no plist is written anywhere.
describe('the launchd job', () => {
  const job = serverJob({ checkout: REPO_ROOT, nodePath: NODE, home: HOME, connections: 'production' });
  const dev = serverJob({ checkout: REPO_ROOT, nodePath: NODE, home: HOME, connections: 'dev' });
  // The JSON the install script pipes to plutil, exactly as printed.
  const printedJson = (env: NodeJS.ProcessEnv, connections = 'production') =>
    execFileSync(process.execPath, [join(REPO_ROOT, 'src/install/print-server-job.ts'), connections], { env, encoding: 'utf8' });
  const printed = (env: NodeJS.ProcessEnv) => JSON.parse(printedJson(env)) as ServerJob;
  const hasPlutil = existsSync('/usr/bin/plutil');
  const plutil = (args: string[], input: string) => execFileSync('/usr/bin/plutil', args, { input, encoding: 'utf8' });

  // setlist-controller#54: the stage ran the dev checkout, so a pull, a branch switch or a build there changed what the
  // next restart ran.
  it('runs the Production server from releases/current, its program and its working directory, never the checkout', () => {
    expect(job.ProgramArguments.slice(0, 2)).toEqual([NODE, `${SUPPORT}/releases/current/src/server/main.ts`]);
    expect(job.WorkingDirectory).toBe(`${SUPPORT}/releases/current`);
  });

  it('runs the Dev server from the checkout, with an absolute node path, since launchd gives the job no shell PATH', () => {
    const [node, entry] = dev.ProgramArguments;
    expect(node).toBe(NODE);
    expect(entry).toBe(join(REPO_ROOT, 'src/server/main.ts'));
    expect(existsSync(entry ?? '')).toBe(true);
    expect(dev.WorkingDirectory).toBe(REPO_ROOT);
  });

  it('passes the server the connections file of its choice from the settings folder, under the one label', () => {
    expect(job.ProgramArguments.slice(2)).toEqual(['--connections-config', `${SUPPORT}/connections-production.json`]);
    expect(dev.ProgramArguments.slice(2)).toEqual(['--connections-config', `${SUPPORT}/connections-dev.json`]);
    expect([job.Label, dev.Label]).toEqual(['com.nlvogel.setlist-controller', 'com.nlvogel.setlist-controller']);
  });

  it('prints the node path SETLIST_NODE names, a symlink kept as is, or its own node without it', () => {
    expect(printed({ ...without, SETLIST_NODE: NODE }).ProgramArguments[0]).toBe(NODE);
    expect(printed(without).ProgramArguments[0]).toBe(process.execPath);
  });

  it('prints the whole definition the install script hands to plutil, every key and every value type', () => {
    expect(JSON.parse(printedJson({ ...without, SETLIST_NODE: NODE, HOME }))).toStrictEqual(job);
    expect(JSON.parse(printedJson({ ...without, SETLIST_NODE: NODE, HOME }, 'dev'))).toStrictEqual(dev);
  });

  it('refuses to print a definition without a choice of connections, or with one it does not know', () => {
    for (const args of [[], ['prod']]) {
      expect(() => execFileSync(process.execPath, [join(REPO_ROOT, 'src/install/print-server-job.ts'), ...args], { env: without, encoding: 'utf8', stdio: 'pipe' }), args.join(' ')).toThrow(/production\|dev/);
    }
  });

  // plutil ships with macOS, so this runs on the dev and stage Macs and skips anywhere else.
  it.skipIf(!hasPlutil)('converts to a property list that plutil passes, with booleans and the integer kept as such', () => {
    const xml = plutil(['-convert', 'xml1', '-o', '-', '-'], printedJson({ ...without, SETLIST_NODE: NODE, HOME }));
    expect(() => plutil(['-lint', '-'], xml)).not.toThrow();
    expect(JSON.parse(plutil(['-convert', 'json', '-o', '-', '-'], xml))).toStrictEqual(job);
  });

  it('refuses a node path that is not absolute', () => {
    expect(() => serverJob({ checkout: REPO_ROOT, nodePath: 'node', home: HOME, connections: 'production' })).toThrow(/absolute/);
  });

  it('lives in the app support folder, one file for each choice, so login never loads it, and starts the server when the launcher loads it', () => {
    expect(serverJobPath(HOME, 'production')).toBe(`${SUPPORT}/com.nlvogel.setlist-controller.production.plist`);
    expect(serverJobPath(HOME, 'dev')).toBe(`${SUPPORT}/com.nlvogel.setlist-controller.dev.plist`);
    expect(job.RunAtLoad).toBe(true);
  });

  it('restarts the server about a second after a crash', () => {
    expect(job.KeepAlive).toBe(true);
    // launchd's default throttle spawns a job at most once every 10 seconds.
    expect(job.ThrottleInterval).toBe(1);
  });

  it("writes the server's output to a log folder under ~/Library/Logs", () => {
    expect(job.StandardOutPath).toBe('/Users/operator/Library/Logs/setlist-controller/server.log');
    expect(job.StandardErrorPath).toBe('/Users/operator/Library/Logs/setlist-controller/server.error.log');
    expect(serverErrorLogPath(HOME)).toBe(job.StandardErrorPath);
  });
});
