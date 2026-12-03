import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeRig, REPO_ROOT, type FakeRig } from './fake-launchctl.ts';

// scripts/install-config.sh, the install script's config step, run as install-launcher.sh runs it, from a scratch copy
// of the repository's root beside the rig's home, with HOME there, so it never writes under the real ~/Library. The
// copy sits under this worktree's dist, so the check finds this worktree's node_modules. macOS only: the launcher
// scripts refuse to run anywhere else.
const FILES = ['connections-production.json', 'connections-dev.json', 'pedal.json'];
const ROOT_FILES = ['scripts/install-config.sh', 'scripts/launcher-common.sh', 'src/check-config', 'src/server', 'src/shared', 'config'];

describe.skipIf(process.platform !== 'darwin')('the config step of the install script', () => {
  const support = (rig: FakeRig) => join(rig.home, 'Library/Application Support/setlist-controller');

  async function scratchRoot(rig: FakeRig) {
    const root = join(dirname(rig.home), 'root');
    for (const file of ROOT_FILES) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await cp(join(REPO_ROOT, file), join(root, file), { recursive: true });
    }
    return root;
  }

  function step(root: string, rig: FakeRig, command: 'check' | 'install') {
    return spawnSync(join(root, 'scripts/install-config.sh'), [command], { env: rig.env, cwd: rig.home, encoding: 'utf8' });
  }

  const installed = (rig: FakeRig) => Promise.all(FILES.map((file) => readFile(join(support(rig), file), 'utf8')));
  const repository = (root: string) => Promise.all(FILES.map((file) => readFile(join(root, 'config', file), 'utf8')));

  it("copies the three files into the app support folder, replacing what is there, with a line for each file whose content changed", async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-config');
    const root = await scratchRoot(rig);
    await mkdir(support(rig), { recursive: true });
    await writeFile(join(support(rig), 'pedal.json'), 'a hand edit');
    await writeFile(join(support(rig), 'connections-dev.json'), await readFile(join(root, 'config/connections-dev.json'), 'utf8'));

    const result = step(root, rig, 'install');

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      `Installed ${join(support(rig), 'connections-production.json')}, whose content changed.`,
      `Installed ${join(support(rig), 'pedal.json')}, whose content changed.`,
    ]);
    expect(await installed(rig)).toEqual(await repository(root));
  });

  it('prints no line when no file changed', async ({ onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-config');
    const root = await scratchRoot(rig);
    expect(step(root, rig, 'install').status).toBe(0);

    const again = step(root, rig, 'install');

    expect(again.status).toBe(0);
    expect(again.stdout).toBe('');
    expect(await installed(rig)).toEqual(await repository(root));
  });

  it.for(['check', 'install'] as const)('fails on a config the check rejects, naming the file, and leaves the installed files as they were, with %s', async (command, { onTestFinished }) => {
    const rig = await fakeRig(onTestFinished, 'install-config');
    const root = await scratchRoot(rig);
    expect(step(root, rig, 'install').status).toBe(0);
    const before = await installed(rig);
    await writeFile(join(root, 'config/pedal.json'), '{ "switches": { "4": { "message": "B0 53 7F" } } }');
    await writeFile(join(root, 'config/connections-production.json'), '{ "targets": { "propresenter": { "host": "8.8.8.8" } } }');

    const result = step(root, rig, command);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(join(root, 'config/pedal.json'));
    expect(result.stderr).toContain('8.8.8.8');
    expect(result.stdout).toBe('');
    expect(await installed(rig)).toEqual(before);
  });
});
