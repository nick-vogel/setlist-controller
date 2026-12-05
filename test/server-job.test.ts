import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appletSource, CANCEL_BUTTON, DEV_BUTTON, KEEP_RUNNING_BUTTON, PRODUCTION_BUTTON, STOP_BUTTON } from '../src/install/applet.ts';
import { SERVER_JOB_LABEL, serverErrorLogPath, serverJob, serverJobPath, type ServerJob } from '../src/install/server-job.ts';
import { fakeRig, REPO_ROOT, type FakeRig } from './fake-launchctl.ts';
import { fakeSops } from './fake-sops.ts';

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

// The install and uninstall scripts, run as Nick runs them, with the fakes first on PATH and HOME inside the worktree's
// dist, so neither loads, starts or unloads a real launchd job, builds, or writes under ~/Library or ~/Applications.
// They run from a scratch main checkout, whose origin is a bare repository beside it, since the install builds its
// release from the checkout's HEAD and refuses one with changes or off origin/main. git, plutil, osacompile and node are
// the real ones, so the release, the definition and the applet are what the stage MacBook gets. macOS only: the scripts
// refuse to run anywhere else, and osacompile ships with macOS.
// An install takes 2 to 3 seconds on the dev Mac (2026-12-03), most of it osacompile, and the pruning tests run six.
describe.skipIf(process.platform !== 'darwin')('the install and uninstall scripts', { timeout: 60_000 }, () => {
  const service = `gui/${process.getuid?.() ?? 0}/${SERVER_JOB_LABEL}`;
  const oldAgent = (home: string) => join(home, 'Library/LaunchAgents/com.nlvogel.setlist-controller.plist');
  const settings = (home: string) => join(home, 'Library/Application Support/setlist-controller');
  const releases = (home: string) => join(settings(home), 'releases');
  const currentRelease = (home: string) => readlinkSync(join(releases(home), 'current'));
  // Every entry in the releases folder, so a leftover build folder shows too.
  const releaseEntries = async (home: string) => (await readdir(releases(home))).sort();
  // The one job file from before the choice of connections, which read the server's default connections.json.
  const oldJob = (home: string) => join(settings(home), 'com.nlvogel.setlist-controller.plist');
  const jobFile = (home: string, connections: string) => join(settings(home), `com.nlvogel.setlist-controller.${connections}.plist`);
  const applet = (home: string) => join(home, 'Applications/Setlist Controller.app');
  const appletText = (home: string) => execFileSync('/usr/bin/osadecompile', [join(applet(home), 'Contents/Resources/Scripts/main.scpt')], { encoding: 'utf8' });
  const plistJson = (path: string) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8' })) as Record<string, unknown>;

  type Scratch = Awaited<ReturnType<typeof scratchCheckout>>;
  // Every file the scripts run.
  const SCRIPT_FILES = ['scripts/install-launcher.sh', 'scripts/install-config.sh', 'scripts/install-secrets.sh', 'scripts/uninstall-launcher.sh', 'scripts/launcher-common.sh', 'src/install', 'src/launcher', 'src/check-config', 'src/server', 'src/shared', 'src/set-builder', 'config'];

  async function copyScriptFiles(to: string) {
    for (const file of SCRIPT_FILES) {
      await mkdir(dirname(join(to, file)), { recursive: true });
      await cp(join(REPO_ROOT, file), join(to, file), { recursive: true });
    }
  }

  // A git hook that runs the tests sets GIT_DIR and its kin, which would point every git here at this repository. The
  // ceiling stops git at the rig's folder, so a git in a scratch folder whose .git is gone, as when a timed-out test's
  // cleanup removes it, never finds this repository above it and commits to it.
  function scratchGitEnv(rig: FakeRig): NodeJS.ProcessEnv {
    const env = Object.fromEntries(Object.entries(rig.env).filter(([name]) => !name.startsWith('GIT_')));
    return { ...env, GIT_CEILING_DIRECTORIES: dirname(dirname(rig.home)) };
  }

  // The main checkout, beside the rig's home so the home holds only what the install writes, with every file the scripts
  // run and one commit on main, pushed.
  async function scratchCheckout(rig: FakeRig) {
    const env = scratchGitEnv(rig);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { env, encoding: 'utf8', stdio: 'pipe' }).trim();
    const origin = join(dirname(rig.home), 'origin.git');
    const checkout = join(dirname(rig.home), 'checkout');
    git('init', '-q', '--bare', '-b', 'main', origin);
    git('init', '-q', '-b', 'main', checkout);
    git('-C', checkout, 'remote', 'add', 'origin', origin);
    await copyScriptFiles(checkout);
    let commits = 0;
    // A new commit, pushed to origin's main unless the test says otherwise, and its sha.
    const commit = async ({ push = true } = {}) => {
      commits += 1;
      await writeFile(join(checkout, 'release.txt'), `release ${commits}\n`);
      git('-C', checkout, 'add', '-A');
      git('-C', checkout, 'commit', '-q', '-m', `release ${commits}`);
      if (push) git('-C', checkout, 'push', '-q', 'origin', 'HEAD:main');
      return git('-C', checkout, 'rev-parse', 'HEAD');
    };
    const first = await commit();
    return { checkout, origin, env, git, commit, first };
  }

  // A scratch checkout with a release installed for each of its first `count` commits, oldest first, and their shas.
  async function installedReleases(rig: FakeRig, count: number) {
    const scratch = await scratchCheckout(rig);
    const shas = [scratch.first];
    await run(scratch, 'scripts/install-launcher.sh', rig);
    while (shas.length < count) {
      shas.push(await scratch.commit());
      await run(scratch, 'scripts/install-launcher.sh', rig);
    }
    return { scratch, shas };
  }

  async function run(scratch: Scratch, script: string, rig: FakeRig) {
    await rig.clearRecord();
    execFileSync(join(scratch.checkout, script), { env: scratch.env, cwd: rig.home, encoding: 'utf8', stdio: 'pipe' });
    return rig.recorded();
  }

  // A run that exits non-zero, with what it printed on stderr and the commands the fakes ran.
  async function failedRun(scratch: Scratch, rig: FakeRig, env: NodeJS.ProcessEnv = {}) {
    await rig.clearRecord();
    const result = spawnSync(join(scratch.checkout, 'scripts/install-launcher.sh'), { env: { ...scratch.env, ...env }, cwd: rig.home, encoding: 'utf8' });
    return { status: result.status, stderr: result.stderr, recorded: await rig.recorded() };
  }

  // Every file under a folder, by its path from there, with the text of each one whose bytes matter: osacompile stamps
  // the applet's files.
  async function tree(folder: string, bytes: (file: string) => boolean = () => true) {
    const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => relative(folder, join(entry.parentPath, entry.name)));
    const sorted = files.sort();
    return Object.fromEntries(await Promise.all(sorted.map(async (file) => [file, bytes(file) ? await readFile(join(folder, file), 'utf8') : ''] as const)));
  }

  it('removes the old login agent, builds the release, writes both job files and the applet, never starts the server, and reuses the release on a second run of the same commit', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    // The login agent from before the launcher, installed and loaded.
    await mkdir(dirname(oldAgent(rig.home)), { recursive: true });
    await writeFile(oldAgent(rig.home), 'the old agent');
    await writeFile(rig.loaded, '');

    const first = await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(first).toEqual(['pnpm install --frozen-lockfile', 'pnpm build', `launchctl print ${service}`, `launchctl bootout ${service}`, `launchctl print ${service}`]);
    expect(existsSync(oldAgent(rig.home))).toBe(false);
    expect(existsSync(rig.loaded)).toBe(false);
    expect(currentRelease(rig.home)).toBe(scratch.first);
    // The node the script's shell finds on PATH, a symlink kept as is, so a Homebrew upgrade keeps it working.
    const node = execFileSync('/bin/bash', ['-c', 'command -v node'], { env: rig.env, encoding: 'utf8' }).trim();
    for (const connections of ['production', 'dev'] as const) {
      expect(plistJson(jobFile(rig.home, connections)), connections).toStrictEqual(serverJob({ checkout: scratch.checkout, nodePath: node, home: rig.home, connections }));
    }

    // osacompile -s: the applet stays open, so its Dock dot shows while the server is up, and its quit handler runs.
    expect(plistJson(join(applet(rig.home), 'Contents/Info.plist')).OSAAppletStayOpen).toBe(true);
    expect(appletText(rig.home)).toContain(`quoted form of "${node}" & " " & quoted form of "${join(releases(rig.home), 'current/src/launcher/main.ts')}"`);

    const before = await tree(rig.home, (file) => !file.startsWith('Applications/'));
    const second = await run(scratch, 'scripts/install-launcher.sh', rig);

    // No install and no build: the release for the commit is there already.
    expect(second).toEqual([`launchctl print ${service}`]);
    expect(await tree(rig.home, (file) => !file.startsWith('Applications/'))).toStrictEqual(before);
    expect(Object.keys(before).filter((file) => file.startsWith('Library/LaunchAgents'))).toEqual([]);
  });

  it("builds the release from the commit's files in a folder under releases, never in the checkout, and points current at it", async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await writeFile(join(scratch.checkout, 'ignored.txt'), 'not committed');
    await writeFile(join(scratch.checkout, '.git/info/exclude'), 'ignored.txt\n');

    await run(scratch, 'scripts/install-launcher.sh', rig);

    const release = join(releases(rig.home), scratch.first);
    expect(await releaseEntries(rig.home)).toEqual([scratch.first, 'current'].sort());
    expect(readlinkSync(join(releases(rig.home), 'current'))).toBe(scratch.first);
    expect(readFileSync(join(release, 'release.txt'), 'utf8')).toBe('release 1\n');
    expect(readFileSync(join(release, 'dist/web/index.html'), 'utf8')).toMatch(new RegExp(`^built from ${releases(rig.home)}/`));
    expect(existsSync(join(release, 'ignored.txt'))).toBe(false);
    expect(existsSync(join(release, '.git'))).toBe(false);
    expect(existsSync(join(scratch.checkout, 'dist'))).toBe(false);
  });

  // The 29 November service: the app's one job passed no --connections-config, so the server read connections.json,
  // and ProPresenter and the lights never connected.
  it("writes a Production job that names connections-production.json and a Dev job that names connections-dev.json, both under the one label", async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await run(scratch, 'scripts/install-launcher.sh', rig);

    const production = plistJson(jobFile(rig.home, 'production'));
    const dev = plistJson(jobFile(rig.home, 'dev'));

    expect((production.ProgramArguments as string[]).slice(-2)).toEqual(['--connections-config', `${rig.home}/Library/Application Support/setlist-controller/connections-production.json`]);
    expect((dev.ProgramArguments as string[]).slice(-2)).toEqual(['--connections-config', `${rig.home}/Library/Application Support/setlist-controller/connections-dev.json`]);
    expect([production.Label, dev.Label]).toEqual(['com.nlvogel.setlist-controller', 'com.nlvogel.setlist-controller']);
  });

  // setlist-controller#54: a pull, a branch switch or a build in the checkout changed what the stage ran on its next
  // restart.
  it('leaves releases/current and what the Production job and the applet run as they were, after a branch switch and a build in the checkout', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await run(scratch, 'scripts/install-launcher.sh', rig);
    const current = join(releases(rig.home), 'current');
    const before = await tree(current);
    const production = plistJson(jobFile(rig.home, 'production'));

    scratch.git('-C', scratch.checkout, 'checkout', '-q', '-b', 'other');
    await writeFile(join(scratch.checkout, 'release.txt'), 'another branch\n');
    scratch.git('-C', scratch.checkout, 'commit', '-q', '-am', 'another branch');
    execFileSync('pnpm', ['build'], { env: scratch.env, cwd: scratch.checkout, stdio: 'pipe' });

    expect(readFileSync(join(scratch.checkout, 'dist/web/index.html'), 'utf8')).toContain(scratch.checkout);
    expect(await tree(current)).toStrictEqual(before);
    expect(realpathSync(production.WorkingDirectory as string)).toBe(join(realpathSync(releases(rig.home)), scratch.first));
    expect((production.ProgramArguments as string[])[1]).toBe(join(production.WorkingDirectory as string, 'src/server/main.ts'));
  });

  // Each refusal comes after a good install with the server running, so "changes nothing" covers the release in use.
  async function installedAndRunning(rig: FakeRig) {
    const scratch = await scratchCheckout(rig);
    await run(scratch, 'scripts/install-launcher.sh', rig);
    await writeFile(rig.loaded, jobFile(rig.home, 'production'));
    return { scratch, before: { releases: await releaseEntries(rig.home), production: readFileSync(jobFile(rig.home, 'production'), 'utf8') } };
  }

  async function expectNothingChanged(rig: FakeRig, scratch: Scratch, before: { releases: string[]; production: string }) {
    expect(await releaseEntries(rig.home)).toEqual(before.releases);
    expect(currentRelease(rig.home)).toBe(scratch.first);
    expect(readFileSync(jobFile(rig.home, 'production'), 'utf8')).toBe(before.production);
    expect(existsSync(rig.loaded)).toBe(true);
  }

  it('refuses a checkout with changes, a changed file or a new one, and changes nothing', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { scratch, before } = await installedAndRunning(rig);

    for (const [file, text] of [['release.txt', 'changed\n'], ['new.txt', 'new\n']] as const) {
      const committed = readFileSync(join(scratch.checkout, 'release.txt'), 'utf8');
      await writeFile(join(scratch.checkout, file), text);

      const result = await failedRun(scratch, rig);

      expect(result.status, file).not.toBe(0);
      expect(result.stderr, file).toContain(file);
      expect(result.recorded, file).toEqual([]);
      await expectNothingChanged(rig, scratch, before);
      await writeFile(join(scratch.checkout, 'release.txt'), committed);
      await rm(join(scratch.checkout, 'new.txt'), { force: true });
    }
  });

  it('refuses a commit that origin/main does not hold after a fetch, and installs it once origin/main holds it', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { scratch, before } = await installedAndRunning(rig);
    const unpushed = await scratch.commit({ push: false });

    const result = await failedRun(scratch, rig);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(unpushed);
    expect(result.stderr).toContain('origin/main');
    expect(result.recorded).toEqual([]);
    await expectNothingChanged(rig, scratch, before);

    // Pushed by its path, which leaves the checkout's origin/main where it was, so only the script's fetch can see it.
    scratch.git('-C', scratch.checkout, 'push', '-q', scratch.origin, 'HEAD:main');
    await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(currentRelease(rig.home)).toBe(unpushed);
  });

  it('refuses when it cannot fetch origin, and changes nothing', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { scratch, before } = await installedAndRunning(rig);
    scratch.git('-C', scratch.checkout, 'remote', 'set-url', 'origin', join(dirname(rig.home), 'gone.git'));

    const result = await failedRun(scratch, rig);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('origin');
    expect(result.recorded).toEqual([]);
    await expectNothingChanged(rig, scratch, before);
  });

  it('leaves current, the releases and the running server as they were when the build fails, and shows the build error', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { scratch, before } = await installedAndRunning(rig);
    await scratch.commit();

    const result = await failedRun(scratch, rig, { FAKE_BUILD_ERROR: 'vite: the build broke' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('vite: the build broke');
    // No stop of the running server.
    expect(result.recorded).toEqual(['pnpm install --frozen-lockfile', 'pnpm build']);
    await expectNothingChanged(rig, scratch, before);
  });

  it('keeps the five newest releases, so the sixth prunes the oldest', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { shas } = await installedReleases(rig, 6);

    expect(await releaseEntries(rig.home)).toEqual([...shas.slice(1), 'current'].sort());
    expect(currentRelease(rig.home)).toBe(shas[5]);
  });

  // setlist-controller#55 goes back to the release in use before current, so a reinstall of an older commit makes its
  // release the newest, and the one it replaced stays.
  it('counts a reused release as new when it becomes current, so the release before it is kept', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { scratch, shas } = await installedReleases(rig, 5);
    scratch.git('-C', scratch.checkout, 'checkout', '-q', scratch.first);
    await run(scratch, 'scripts/install-launcher.sh', rig);
    scratch.git('-C', scratch.checkout, 'checkout', '-q', 'main');
    shas.push(await scratch.commit());

    await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(await releaseEntries(rig.home)).toEqual([shas[0], ...shas.slice(2), 'current'].sort());
  });

  // A clock set back between installs makes the new release older than the ones before it.
  it('never prunes the release current points to, even when it is the oldest', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { scratch, shas } = await installedReleases(rig, 5);
    const tomorrow = Date.now() / 1000 + 86_400;
    for (const [index, sha] of shas.entries()) await utimes(join(releases(rig.home), sha), tomorrow + index, tomorrow + index);
    shas.push(await scratch.commit());

    await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(currentRelease(rig.home)).toBe(shas[5]);
    expect(await releaseEntries(rig.home)).toEqual([...shas.slice(1), 'current'].sort());
  });

  it('deletes the job file from before the choice of connections', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await mkdir(settings(rig.home), { recursive: true });
    await writeFile(oldJob(rig.home), 'the old job');

    await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(existsSync(oldJob(rig.home))).toBe(false);
  });

  it("replaces connections.json and its Dev targets with the repository's connections-dev.json", async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await mkdir(settings(rig.home), { recursive: true });
    await writeFile(join(settings(rig.home), 'connections.json'), '{"targets": {}}');

    await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(existsSync(join(settings(rig.home), 'connections.json'))).toBe(false);
    expect(readFileSync(join(settings(rig.home), 'connections-dev.json'), 'utf8')).toBe(readFileSync(join(REPO_ROOT, 'config/connections-dev.json'), 'utf8'));
  });

  // The secrets step with a SOPS file under SOPS_ENV_DIR and the fake sops first on PATH, which exports the file's lines.
  async function withSopsFile(rig: FakeRig, scratch: Scratch, text: string) {
    const sops = await fakeSops(dirname(rig.home));
    const envs = join(dirname(rig.home), 'envs');
    await mkdir(join(envs, 'setlist-controller'), { recursive: true });
    await writeFile(join(envs, 'setlist-controller/local.env'), text);
    scratch.env = { ...scratch.env, ...sops.env, PATH: `${sops.bin}:${scratch.env.PATH ?? ''}`, SOPS_ENV_DIR: envs };
  }
  const SOPS_TEXT = 'LEADER_SECRET=0f1e2d3c4b5a69788796a5b4c3d2e1f0\nPRODUCER_SECRET=a1b2c3d4e5f60718293a4b5c6d7e8f90\nPCO_CLIENT_ID=client-id-5e7a9c\nPCO_SECRET=pco-secret-3b8d1f\n';

  it('writes the leader and producer secrets and the token file from the SOPS file through its secrets step', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await withSopsFile(rig, scratch, SOPS_TEXT);

    await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(readFileSync(join(settings(rig.home), 'leader-secret'), 'utf8')).toBe('0f1e2d3c4b5a69788796a5b4c3d2e1f0\n');
    expect(readFileSync(join(settings(rig.home), 'producer-secret'), 'utf8')).toBe('a1b2c3d4e5f60718293a4b5c6d7e8f90\n');
    expect(readFileSync(join(rig.home, '.config/setlist-controller/pco.env'), 'utf8')).toBe('PCO_CLIENT_ID=client-id-5e7a9c\nPCO_SECRET=pco-secret-3b8d1f\n');
  });

  it('leaves current, the running server and the secrets as they were when the secrets step fails after the build', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const { scratch, before } = await installedAndRunning(rig);
    await scratch.commit();
    await withSopsFile(rig, scratch, SOPS_TEXT.replace('PRODUCER_SECRET=a1b2', 'PRODUCER_SECRET=A1B2'));

    const result = await failedRun(scratch, rig);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('PRODUCER_SECRET is not 32 lowercase hex characters.');
    // The build ran, and no stop of the running server.
    expect(result.recorded).toEqual(['pnpm install --frozen-lockfile', 'pnpm build']);
    expect(currentRelease(rig.home)).toBe(scratch.first);
    expect(readFileSync(jobFile(rig.home, 'production'), 'utf8')).toBe(before.production);
    expect(existsSync(rig.loaded)).toBe(true);
    expect(existsSync(join(settings(rig.home), 'leader-secret'))).toBe(false);
  });

  it("installs the repository's three config files with the release", async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);

    await run(scratch, 'scripts/install-launcher.sh', rig);

    for (const file of ['connections-production.json', 'connections-dev.json', 'pedal.json']) {
      expect(readFileSync(join(settings(rig.home), file), 'utf8'), file).toBe(readFileSync(join(scratch.checkout, 'config', file), 'utf8'));
    }
  });

  it('stops before it changes anything, naming the file, when the config fails pnpm check:config', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await run(scratch, 'scripts/install-launcher.sh', rig);
    await writeFile(rig.loaded, '');
    await writeFile(join(scratch.checkout, 'config/pedal.json'), '{ "switches": { "4": { "message": "B0 53 7F" } } }');
    await scratch.commit();
    const before = await tree(rig.home, (file) => !file.startsWith('Applications/'));

    const result = await failedRun(scratch, rig);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(join(scratch.checkout, 'config/pedal.json'));
    // No install, no build and no stop of the running job.
    expect(result.recorded).toEqual([]);
    expect(existsSync(rig.loaded)).toBe(true);
    expect(await tree(rig.home, (file) => !file.startsWith('Applications/'))).toStrictEqual(before);
  });

  it('stops before it changes anything, naming both paths, when connections.json and connections-dev.json both exist', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await mkdir(settings(rig.home), { recursive: true });
    await writeFile(join(settings(rig.home), 'connections.json'), 'the old default');
    await writeFile(join(settings(rig.home), 'connections-dev.json'), 'the Dev file');
    await writeFile(oldJob(rig.home), 'the old job');
    await writeFile(rig.loaded, '');

    const result = await failedRun(scratch, rig);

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
  // landed and its worktree went, the app could neither start nor stop the server.
  it('refuses to install from a linked git worktree before it changes anything, naming the main checkout, and installs from the main checkout', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    const lane = join(dirname(rig.home), 'lane');
    scratch.git('-C', scratch.checkout, 'worktree', 'add', '-q', lane);

    const refused = spawnSync(join(lane, 'scripts/install-launcher.sh'), { env: scratch.env, cwd: rig.home, encoding: 'utf8' });

    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain(realpathSync(scratch.checkout));
    // No install, no build, no stop of a running job, and no release, job file or applet.
    expect(await rig.recorded()).toEqual([]);
    expect(existsSync(settings(rig.home))).toBe(false);
    expect(existsSync(applet(rig.home))).toBe(false);

    await run(scratch, 'scripts/install-launcher.sh', rig);

    expect(realpathSync(plistJson(jobFile(rig.home, 'dev')).WorkingDirectory as string)).toBe(realpathSync(scratch.checkout));
    expect(appletText(rig.home)).toContain(`"${join(releases(rig.home), 'current/src/launcher/main.ts')}"`);
  });

  it('refuses a copy with no git, since it has no commit of main to release, and changes nothing', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const copy = join(dirname(rig.home), 'copy');
    await copyScriptFiles(copy);
    const env = scratchGitEnv(rig);

    const refused = spawnSync(join(copy, 'scripts/install-launcher.sh'), { env, cwd: rig.home, encoding: 'utf8' });

    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('not a git checkout');
    expect(await rig.recorded()).toEqual([]);
    expect(existsSync(settings(rig.home))).toBe(false);
  });

  it('removes the job, the applet, both job files, the releases, the old job file and an old login agent on uninstall, and keeps the logs and the connections files', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-launcher');
    const scratch = await scratchCheckout(rig);
    await run(scratch, 'scripts/install-launcher.sh', rig);
    const jobs = ['production', 'dev'].map((connections) => jobFile(rig.home, connections));
    expect(jobs.filter((job) => existsSync(job))).toEqual(jobs);
    expect(existsSync(releases(rig.home))).toBe(true);
    const log = serverErrorLogPath(rig.home);
    await writeFile(log, 'an error\n');
    await writeFile(join(settings(rig.home), 'connections-production.json'), '{"targets": {}}');
    await writeFile(oldJob(rig.home), 'the old job');
    await mkdir(dirname(oldAgent(rig.home)), { recursive: true });
    await writeFile(oldAgent(rig.home), 'the old agent');
    await writeFile(rig.loaded, '');

    expect(await run(scratch, 'scripts/uninstall-launcher.sh', rig)).toEqual([`launchctl print ${service}`, `launchctl bootout ${service}`, `launchctl print ${service}`]);
    expect(existsSync(rig.loaded)).toBe(false);
    expect(existsSync(applet(rig.home))).toBe(false);
    expect(jobs.filter((job) => existsSync(job))).toEqual([]);
    expect(existsSync(releases(rig.home))).toBe(false);
    expect(existsSync(oldJob(rig.home))).toBe(false);
    expect(existsSync(oldAgent(rig.home))).toBe(false);
    expect(readFileSync(log, 'utf8')).toBe('an error\n');
    expect(readFileSync(join(settings(rig.home), 'connections-production.json'), 'utf8')).toBe('{"targets": {}}');

    // Again, with nothing left to remove.
    expect(await run(scratch, 'scripts/uninstall-launcher.sh', rig)).toEqual([`launchctl print ${service}`]);
  });
});

// The applet's quit handler, compiled by the real osacompile and loaded with `load script`, which runs none of its
// handlers by itself, so neither the launcher nor a dialog runs.
describe.skipIf(process.platform !== 'darwin')('the applet', () => {
  const code = (text: string) => Buffer.from(text, 'latin1').readUInt32BE();

  async function compiled(onTestFinished: Parameters<typeof fakeRig>[0]) {
    const rig = await fakeRig(onTestFinished, 'applet');
    const app = join(rig.home, 'Setlist Controller.app');
    execFileSync('/usr/bin/osacompile', ['-s', '-o', app], { input: appletSource({ home: HOME, nodePath: NODE }), stdio: ['pipe', 'pipe', 'pipe'] });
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
