import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appletSource, CANCEL_BUTTON, DEV_BUTTON, KEEP_RUNNING_BUTTON, PRODUCTION_BUTTON, STOP_BUTTON } from '../src/install/applet.ts';
import { SERVER_JOB_LABEL, serverErrorLogPath, serverJob, serverJobPath, type ServerJob } from '../src/install/server-job.ts';
import { fakeRig, REPO_ROOT, type FakeRig } from './fake-launchctl.ts';

const HOME = '/Users/operator';
const NODE = '/opt/homebrew/bin/node';
const without = { ...process.env };
delete without.SETLIST_NODE;

const SUPPORT = '/Users/operator/Library/Application Support/setlist-controller';

// Nothing here loads the job. plutil reads and writes stdin and stdout only, so no plist is written anywhere.
describe('the launchd job', () => {
  const job = serverJob({ repoRoot: REPO_ROOT, nodePath: NODE, home: HOME, connections: 'production' });
  // The JSON the install script pipes to plutil, exactly as printed.
  const printedJson = (env: NodeJS.ProcessEnv, connections = 'production') =>
    execFileSync(process.execPath, [join(REPO_ROOT, 'src/install/print-server-job.ts'), connections], { env, encoding: 'utf8' });
  const printed = (env: NodeJS.ProcessEnv) => JSON.parse(printedJson(env)) as ServerJob;
  const hasPlutil = existsSync('/usr/bin/plutil');
  const plutil = (args: string[], input: string) => execFileSync('/usr/bin/plutil', args, { input, encoding: 'utf8' });

  it('runs the server with an absolute node path, since launchd gives the job no shell PATH', () => {
    const [node, entry] = job.ProgramArguments;
    expect(node).toBe(NODE);
    expect(entry).toBe(join(REPO_ROOT, 'src/server/main.ts'));
    expect(existsSync(entry ?? '')).toBe(true);
    expect(job.WorkingDirectory).toBe(REPO_ROOT);
    expect(job.Label).toBe('com.nlvogel.setlist-controller');
  });

  it('passes the server the connections file of its choice from the settings folder, under the one label', () => {
    const dev = serverJob({ repoRoot: REPO_ROOT, nodePath: NODE, home: HOME, connections: 'dev' });
    expect(job.ProgramArguments.slice(2)).toEqual(['--connections-config', `${SUPPORT}/connections-production.json`]);
    expect(dev.ProgramArguments.slice(2)).toEqual(['--connections-config', `${SUPPORT}/connections-dev.json`]);
    expect(dev.Label).toBe(job.Label);
  });

  it('prints the node path SETLIST_NODE names, a symlink kept as is, or its own node without it', () => {
    expect(printed({ ...without, SETLIST_NODE: NODE }).ProgramArguments[0]).toBe(NODE);
    expect(printed(without).ProgramArguments[0]).toBe(process.execPath);
  });

  it('prints the whole definition the install script hands to plutil, every key and every value type', () => {
    expect(JSON.parse(printedJson({ ...without, SETLIST_NODE: NODE, HOME }))).toStrictEqual(job);
    expect(JSON.parse(printedJson({ ...without, SETLIST_NODE: NODE, HOME }, 'dev'))).toStrictEqual(serverJob({ repoRoot: REPO_ROOT, nodePath: NODE, home: HOME, connections: 'dev' }));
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
    expect(() => serverJob({ repoRoot: REPO_ROOT, nodePath: 'node', home: HOME, connections: 'production' })).toThrow(/absolute/);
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

// The install and uninstall scripts, run as Nick runs them, with the fakes first on PATH and HOME inside the worktree's
// dist, so neither loads, starts or unloads a real launchd job, builds, or writes under ~/Library or ~/Applications.
// plutil, osacompile and node are the real ones, so the definition and the applet are what the stage MacBook gets.
// macOS only: the scripts refuse to run anywhere else, and osacompile ships with macOS.
describe.skipIf(process.platform !== 'darwin')('the install and uninstall scripts', () => {
  const service = `gui/${process.getuid?.() ?? 0}/${SERVER_JOB_LABEL}`;
  const oldAgent = (home: string) => join(home, 'Library/LaunchAgents/com.nlvogel.setlist-controller.plist');
  const settings = (home: string) => join(home, 'Library/Application Support/setlist-controller');
  // The one job file from before the choice of connections, which read the server's default connections.json.
  const oldJob = (home: string) => join(settings(home), 'com.nlvogel.setlist-controller.plist');
  const jobFile = (home: string, connections: string) => join(settings(home), `com.nlvogel.setlist-controller.${connections}.plist`);
  const applet = (home: string) => join(home, 'Applications/Setlist Controller.app');
  const plistJson = (path: string) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8' })) as Record<string, unknown>;

  async function run(script: string, rig: FakeRig) {
    await rig.clearRecord();
    execFileSync(join(REPO_ROOT, script), { env: rig.env, cwd: rig.home, encoding: 'utf8', stdio: 'pipe' });
    return rig.recorded();
  }

  // A run that exits non-zero, with what it printed on stderr and the commands the fakes ran.
  async function failedRun(script: string, rig: FakeRig) {
    await rig.clearRecord();
    const result = spawnSync(join(REPO_ROOT, script), { env: rig.env, cwd: rig.home, encoding: 'utf8' });
    return { status: result.status, stderr: result.stderr, recorded: await rig.recorded() };
  }

  // Every file under the home folder, by its path from there, with the text of each job file, the only files whose
  // bytes matter: osacompile stamps the applet's files.
  async function tree(home: string) {
    const files = (await readdir(home, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => relative(home, join(entry.parentPath, entry.name)));
    return { files: files.sort(), production: await readFile(jobFile(home, 'production'), 'utf8'), dev: await readFile(jobFile(home, 'dev'), 'utf8') };
  }

  it('removes the old login agent, writes both job files and the applet, never starts the server, and gives the same result twice', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    // The login agent from before the launcher, installed and loaded.
    await mkdir(dirname(oldAgent(rig.home)), { recursive: true });
    await writeFile(oldAgent(rig.home), 'the old agent');
    await writeFile(rig.loaded, '');

    const first = await run('scripts/install-launcher.sh', rig);

    expect(first).toEqual(['pnpm install --frozen-lockfile', 'pnpm build', `launchctl print ${service}`, `launchctl bootout ${service}`, `launchctl print ${service}`]);
    expect(existsSync(oldAgent(rig.home))).toBe(false);
    expect(existsSync(rig.loaded)).toBe(false);
    // The node the script's shell finds on PATH, a symlink kept as is, so a Homebrew upgrade keeps it working.
    const node = execFileSync('/bin/bash', ['-c', 'command -v node'], { env: rig.env, encoding: 'utf8' }).trim();
    for (const connections of ['production', 'dev'] as const) {
      expect(plistJson(jobFile(rig.home, connections)), connections).toStrictEqual(serverJob({ repoRoot: REPO_ROOT, nodePath: node, home: rig.home, connections }));
    }

    // osacompile -s: the applet stays open, so its Dock dot shows while the server is up, and its quit handler runs.
    expect(plistJson(join(applet(rig.home), 'Contents/Info.plist')).OSAAppletStayOpen).toBe(true);
    const source = execFileSync('/usr/bin/osadecompile', [join(applet(rig.home), 'Contents/Resources/Scripts/main.scpt')], { encoding: 'utf8' });
    expect(source).toContain(`quoted form of "${node}" & " " & quoted form of "${join(REPO_ROOT, 'src/launcher/main.ts')}"`);

    const before = await tree(rig.home);
    const second = await run('scripts/install-launcher.sh', rig);

    expect(second).toEqual(['pnpm install --frozen-lockfile', 'pnpm build', `launchctl print ${service}`]);
    expect(await tree(rig.home)).toStrictEqual(before);
    expect(before.files.filter((file) => file.startsWith('Library/LaunchAgents'))).toEqual([]);
  });

  // The 29 November service: the app's one job passed no --connections-config, so the server read connections.json,
  // and ProPresenter and the lights never connected.
  it("writes a Production job that names connections-production.json and a Dev job that names connections-dev.json, both under the one label", async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    await run('scripts/install-launcher.sh', rig);

    const production = plistJson(jobFile(rig.home, 'production'));
    const dev = plistJson(jobFile(rig.home, 'dev'));

    expect((production.ProgramArguments as string[]).slice(-2)).toEqual(['--connections-config', `${rig.home}/Library/Application Support/setlist-controller/connections-production.json`]);
    expect((dev.ProgramArguments as string[]).slice(-2)).toEqual(['--connections-config', `${rig.home}/Library/Application Support/setlist-controller/connections-dev.json`]);
    expect([production.Label, dev.Label]).toEqual(['com.nlvogel.setlist-controller', 'com.nlvogel.setlist-controller']);
  });

  it('deletes the job file from before the choice of connections', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    await mkdir(settings(rig.home), { recursive: true });
    await writeFile(oldJob(rig.home), 'the old job');

    await run('scripts/install-launcher.sh', rig);

    expect(existsSync(oldJob(rig.home))).toBe(false);
  });

  it('renames connections.json to connections-dev.json when no Dev file exists, and creates neither when neither exists', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    await run('scripts/install-launcher.sh', rig);
    const connections = (await readdir(settings(rig.home))).filter((file) => file.startsWith('connections'));
    expect(connections).toEqual([]);

    await writeFile(join(settings(rig.home), 'connections.json'), '{"targets": {}}');
    await run('scripts/install-launcher.sh', rig);

    expect(existsSync(join(settings(rig.home), 'connections.json'))).toBe(false);
    expect(readFileSync(join(settings(rig.home), 'connections-dev.json'), 'utf8')).toBe('{"targets": {}}');
  });

  it('stops before it changes anything, naming both paths, when connections.json and connections-dev.json both exist', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    await mkdir(settings(rig.home), { recursive: true });
    await writeFile(join(settings(rig.home), 'connections.json'), 'the old default');
    await writeFile(join(settings(rig.home), 'connections-dev.json'), 'the Dev file');
    await writeFile(oldJob(rig.home), 'the old job');
    await writeFile(rig.loaded, '');

    const result = await failedRun('scripts/install-launcher.sh', rig);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(join(settings(rig.home), 'connections.json'));
    expect(result.stderr).toContain(join(settings(rig.home), 'connections-dev.json'));
    // No install, no build and no stop of the running job.
    expect(result.recorded).toEqual([]);
    expect(existsSync(rig.loaded)).toBe(true);
    expect((await readdir(settings(rig.home))).sort()).toEqual(['com.nlvogel.setlist-controller.plist', 'connections-dev.json', 'connections.json']);
    expect(readFileSync(join(settings(rig.home), 'connections.json'), 'utf8')).toBe('the old default');
    expect(readFileSync(join(settings(rig.home), 'connections-dev.json'), 'utf8')).toBe('the Dev file');
  });

  // setlist-controller#44: the install ran in a lane worktree, so both job files and the app named it, and once the lane
  // landed and its worktree went, the app could neither start nor stop the server. A scratch repository and a linked
  // worktree of it, each holding the install files, with the real git, so the main checkout's install runs to the end.
  it('refuses to install from a linked git worktree before it changes anything, naming the main checkout, and installs from the main checkout', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    // A git hook that runs the tests sets GIT_DIR and its kin, which would point every git here at this repository.
    const env = Object.fromEntries(Object.entries(rig.env).filter(([name]) => !name.startsWith('GIT_')));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { env, stdio: 'pipe' });
    const main = join(rig.home, 'checkout');
    const lane = join(rig.home, 'lane');
    git('init', '-q', main);
    git('-C', main, 'commit', '-q', '--allow-empty', '-m', 'start');
    git('-C', main, 'worktree', 'add', '-q', lane);
    for (const checkout of [main, lane]) {
      await mkdir(join(checkout, 'scripts'), { recursive: true });
      for (const file of ['scripts/install-launcher.sh', 'scripts/launcher-common.sh', 'src/install']) await cp(join(REPO_ROOT, file), join(checkout, file), { recursive: true });
    }

    const refused = spawnSync(join(lane, 'scripts/install-launcher.sh'), { env, cwd: rig.home, encoding: 'utf8' });

    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain(realpathSync(main));
    // No install, no build, no stop of a running job, and no job file or applet.
    expect(await rig.recorded()).toEqual([]);
    expect(existsSync(settings(rig.home))).toBe(false);
    expect(existsSync(applet(rig.home))).toBe(false);

    execFileSync(join(main, 'scripts/install-launcher.sh'), { env, cwd: rig.home, stdio: 'pipe' });

    for (const connections of ['production', 'dev']) {
      const job = plistJson(jobFile(rig.home, connections));
      expect(realpathSync(job.WorkingDirectory as string), connections).toBe(realpathSync(main));
    }
    const source = execFileSync('/usr/bin/osadecompile', [join(applet(rig.home), 'Contents/Resources/Scripts/main.scpt')], { encoding: 'utf8' });
    expect(source).toContain(`"${join(main, 'src/launcher/main.ts')}"`);
  });

  it('removes the job, the applet, both job files, the old job file and an old login agent on uninstall, and keeps the logs', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    await run('scripts/install-launcher.sh', rig);
    const jobs = ['production', 'dev'].map((connections) => jobFile(rig.home, connections));
    expect(jobs.filter((job) => existsSync(job))).toEqual(jobs);
    const log = serverErrorLogPath(rig.home);
    await writeFile(log, 'an error\n');
    await writeFile(oldJob(rig.home), 'the old job');
    await mkdir(dirname(oldAgent(rig.home)), { recursive: true });
    await writeFile(oldAgent(rig.home), 'the old agent');
    await writeFile(rig.loaded, '');

    expect(await run('scripts/uninstall-launcher.sh', rig)).toEqual([`launchctl print ${service}`, `launchctl bootout ${service}`, `launchctl print ${service}`]);
    expect(existsSync(rig.loaded)).toBe(false);
    expect(existsSync(applet(rig.home))).toBe(false);
    expect(jobs.filter((job) => existsSync(job))).toEqual([]);
    expect(existsSync(oldJob(rig.home))).toBe(false);
    expect(existsSync(oldAgent(rig.home))).toBe(false);
    expect(readFileSync(log, 'utf8')).toBe('an error\n');

    // Again, with nothing left to remove.
    expect(await run('scripts/uninstall-launcher.sh', rig)).toEqual([`launchctl print ${service}`]);
  });
});

// The applet's quit handler, compiled by the real osacompile and loaded with `load script`, which runs none of its
// handlers by itself, so neither the launcher nor a dialog runs.
describe.skipIf(process.platform !== 'darwin')('the applet', () => {
  const code = (text: string) => Buffer.from(text, 'latin1').readUInt32BE();

  async function compiled(onTestFinished: Parameters<typeof fakeRig>[0]) {
    const rig = await fakeRig(onTestFinished, 'applet');
    const app = join(rig.home, 'Setlist Controller.app');
    execFileSync('/usr/bin/osacompile', ['-s', '-o', app], { input: appletSource({ repoRoot: REPO_ROOT, nodePath: NODE }), stdio: ['pipe', 'pipe', 'pipe'] });
    return { rig, script: join(app, 'Contents/Resources/Scripts/main.scpt') };
  }

  it('asks before it stops the server on a quit Nick asks for, with Keep running the default, and stops only on Stop', async ({ onTestFinished }) => {
    const { script } = await compiled(onTestFinished);
    const source = execFileSync('/usr/bin/osadecompile', [script], { encoding: 'utf8' });
    const dialog = /display dialog "Stop the setlist server\?".*buttons \{(.*)\} default button "(.*)"\)/.exec(source);

    expect(dialog?.[1]?.split(', ').sort()).toEqual([`"${KEEP_RUNNING_BUTTON}"`, `"${STOP_BUTTON}"`].sort());
    expect(dialog?.[2]).toBe(KEEP_RUNNING_BUTTON);
    expect(source).toContain(`if choice is not "${STOP_BUTTON}" then return`);
  });

  // In an applet, continue quit hands the quit on and then returns, and the handler goes on after it: a probe applet
  // whose quit handler marked a line after continue quit marked it, on macOS 26 on 2026-11-29. osascript has no quit to
  // continue, so no test runs the handler, and a real Cancel and a real logout are Nick's human checks on the stage
  // MacBook.
  it('hands the quit on only at the end of its quit handler, so no branch runs on into the dialog', async ({ onTestFinished }) => {
    const { script } = await compiled(onTestFinished);
    const source = execFileSync('/usr/bin/osadecompile', [script], { encoding: 'utf8' });
    const quit = /\non quit\n([\s\S]*?)\nend quit/.exec(source)?.[1] ?? '';

    expect(quit.match(/continue quit/g)).toEqual(['continue quit']);
    expect(quit.trimEnd().split('\n').at(-1)?.trim()).toBe('continue quit');
  });

  // No test clicks a dialog button: osascript cannot answer a dialog the applet shows. Each button's path is read from
  // the compiled source, and Nick's human check on the stage MacBook picks each of Cancel, Dev and Production once.
  it('asks which connections to use when it opens, with Production the default, and starts with the choice or quits on Cancel', async ({ onTestFinished }) => {
    const { script } = await compiled(onTestFinished);
    const source = execFileSync('/usr/bin/osadecompile', [script], { encoding: 'utf8' });
    const run = /\non run\n([\s\S]*?)\nend run/.exec(source)?.[1] ?? '';
    const dialog = /set choice to button returned of \(display dialog "Which connections\?" with title "Setlist Controller" buttons \{(.*)\} default button "(.*)" cancel button "(.*)"\)/.exec(run);

    expect(dialog?.[1]?.split(', ')).toEqual([`"${CANCEL_BUTTON}"`, `"${DEV_BUTTON}"`, `"${PRODUCTION_BUTTON}"`]);
    expect(dialog?.[2]).toBe(PRODUCTION_BUTTON);
    expect(dialog?.[3]).toBe(CANCEL_BUTTON);
    // Cancel raises error -128 and quits with no call to the launcher.
    const cancelled = /on error number -128\n([\s\S]*?)end try/.exec(run)?.[1] ?? '';
    expect(cancelled).toMatch(/\bquit\b/);
    expect(cancelled).not.toContain('launcher');
    expect(run).toContain('launcher("start --connections " & connectionsFor(choice))');
  });

  it('starts with --connections production on Production and --connections dev on Dev, and with nothing on any other button', async ({ onTestFinished }) => {
    const { rig, script } = await compiled(onTestFinished);
    const probe = join(rig.home, 'probe.applescript');
    await writeFile(
      probe,
      `on run argv
	set applet to load script ((item 1 of argv) as POSIX file)
	set answers to {applet's connectionsFor("${PRODUCTION_BUTTON}"), applet's connectionsFor("${DEV_BUTTON}")}
	try
		set end of answers to applet's connectionsFor("${CANCEL_BUTTON}")
	on error
		set end of answers to "refused"
	end try
	return answers
end run
`,
    );

    expect(execFileSync('/usr/bin/osascript', [probe, script], { encoding: 'utf8' }).trim()).toBe('production, dev, refused');
  });

  // macOS gives the quit event a reason when it quits the applet to end the session. A real logout is Nick's hand check
  // on the stage MacBook; this builds the event the way the forum thread the applet cites reads it.
  it('tells a logout, a restart and a shut down from a quit Nick asks for', async ({ onTestFinished }) => {
    const { rig, script } = await compiled(onTestFinished);
    const probe = join(rig.home, 'probe.applescript');
    await writeFile(
      probe,
      `use AppleScript version "2.4"
use framework "Foundation"
use scripting additions
on run argv
	set applet to load script ((item 1 of argv) as POSIX file)
	set answers to {}
	repeat with reason in {${['rlgo', 'rest', 'shut', 'appl'].map(code).join(', ')}, missing value}
		set quitEvent to current application's NSAppleEventDescriptor's appleEventWithEventClass:${code('aevt')} eventID:${code('quit')} targetDescriptor:(missing value) returnID:-1 transactionID:0
		if contents of reason is not missing value then quitEvent's setAttributeDescriptor:(current application's NSAppleEventDescriptor's descriptorWithTypeCode:(contents of reason)) forKeyword:${code('why?')}
		set end of answers to applet's endsSession(quitEvent)
	end repeat
	set end of answers to applet's endsSession(missing value)
	return answers
end run
`,
    );

    const answers = execFileSync('/usr/bin/osascript', [probe, script], { encoding: 'utf8' }).trim();

    // A logout, a restart, a shut down; then a quit with another reason, one with none, and no event at all.
    expect(answers).toBe('true, true, true, false, false, false');
  });

  it('quits with no question after a Cancel, stops with no question at the session end, and otherwise asks', async ({ onTestFinished }) => {
    const { rig, script } = await compiled(onTestFinished);
    const probe = join(rig.home, 'probe.applescript');
    await writeFile(
      probe,
      `use AppleScript version "2.4"
use framework "Foundation"
use scripting additions
on run argv
	set applet to load script ((item 1 of argv) as POSIX file)
	set logout to current application's NSAppleEventDescriptor's appleEventWithEventClass:${code('aevt')} eventID:${code('quit')} targetDescriptor:(missing value) returnID:-1 transactionID:0
	logout's setAttributeDescriptor:(current application's NSAppleEventDescriptor's descriptorWithTypeCode:${code('rlgo')}) forKeyword:${code('why?')}
	set answers to {}
	set applet's cancelled to true
	set end of answers to applet's quitPlan(missing value)
	set end of answers to applet's quitPlan(logout)
	set applet's cancelled to false
	set end of answers to applet's quitPlan(logout)
	set end of answers to applet's quitPlan(missing value)
	return answers
end run
`,
    );

    // A Cancel, a Cancel then a logout, a logout, and a quit Nick asks for.
    expect(execFileSync('/usr/bin/osascript', [probe, script], { encoding: 'utf8' }).trim()).toBe('quit, quit, stop, ask');
  });
});
