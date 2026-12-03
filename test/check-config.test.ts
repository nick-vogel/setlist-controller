import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FLAGS, type FlagDefinition } from '../src/server/flags.ts';
import { REPO_ROOT } from './set-builder-harness.ts';

// pnpm check:config as Nick and CI run it, against scratch folders of config files. Its hosts are stand-ins from the
// ranges the check allows.
const COMMAND = join(REPO_ROOT, 'src/check-config/main.ts');

const GOOD_CONNECTIONS = {
  midi: { pedal: 'MIDI Commander' },
  targets: {
    propresenter: { host: '192.168.1.20' },
    eos: { host: '10.0.0.5', cueList: 1, hosts: [{ name: 'Primary console', host: '172.16.4.9' }, { name: 'Backup', host: '192.0.2.7' }] },
    atem: { host: '127.0.0.1', pro: 2, camera: 1 },
  },
};
const GOOD_PEDAL = { switches: { '1': { message: ['B0 50 7F', 'B0 50 00'] }, '2': { message: 'B0 51 7F' } } };

let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

type Files = Partial<Record<'connections-production.json' | 'connections-dev.json' | 'pedal.json', unknown>>;

// A folder holding the three good files, with any of them replaced: a string is written as it is, null leaves the file
// out.
async function folder(replace: Files = {}) {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  dir = await mkdtemp(join(REPO_ROOT, 'dist/check-config-'));
  const files: Files = { 'connections-production.json': GOOD_CONNECTIONS, 'connections-dev.json': GOOD_CONNECTIONS, 'pedal.json': GOOD_PEDAL, ...replace };
  for (const [name, value] of Object.entries(files)) {
    if (value === null) continue;
    await writeFile(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  }
  return dir;
}

function check(at: string) {
  return spawnSync('node', [COMMAND, '--folder', at], { encoding: 'utf8' });
}

// The check's verdict on a folder whose production connections file has these targets.
async function withTargets(targets: Record<string, unknown>) {
  return check(await folder({ 'connections-production.json': { targets } }));
}

describe('pnpm check:config', () => {
  it('passes a folder whose three files the server would load whole, and leaves the folder as it was', async () => {
    const at = await folder();
    const result = check(at);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect((await readdir(at)).sort()).toEqual(['connections-dev.json', 'connections-production.json', 'pedal.json']);
  });

  it.each(['connections-production.json', 'connections-dev.json', 'pedal.json'] as const)('fails a folder with no %s, and names it', async (file) => {
    const result = check(await folder({ [file]: null }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(file);
  });

  it('fails a connections file that is not JSON, and names it', async () => {
    const result = check(await folder({ 'connections-dev.json': '{ "targets": ' }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-dev.json');
    expect(result.stderr).not.toContain('connections-production.json');
  });

  it('fails a connections file with no "targets" object, and names it', async () => {
    const result = check(await folder({ 'connections-production.json': { targets: [] } }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-production.json');
    expect(result.stderr).toContain('"targets"');
  });

  it('fails a target section the server would show as not configured, and names the file and the target', async () => {
    const result = await withTargets({ ...GOOD_CONNECTIONS.targets, eos: { host: '10.0.0.5' } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-production.json');
    expect(result.stderr).toContain('"cueList"');
  });

  it('fails a section for a kind of target the server does not know', async () => {
    const result = await withTargets({ ...GOOD_CONNECTIONS.targets, smoke: { host: '10.0.0.9' } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('"smoke"');
  });

  it('fails a bad "midi" entry, and names the file', async () => {
    const result = check(await folder({ 'connections-dev.json': { ...GOOD_CONNECTIONS, midi: { pedal: '' } } }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-dev.json');
    expect(result.stderr).toContain('"midi"');
  });

  it('fails a "features" block that is not an object, and names the file', async () => {
    const result = check(await folder({ 'connections-production.json': { ...GOOD_CONNECTIONS, features: ['release_x'] } }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-production.json');
    expect(result.stderr).toContain('"features"');
  });

  it('fails a flag name the registry lacks, and names the file and the flag', async () => {
    const result = check(await folder({ 'connections-production.json': { ...GOOD_CONNECTIONS, features: { release_no_such_flag: true } } }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-production.json');
    expect(result.stderr).toContain('release_no_such_flag');
  });

  // The registry is empty between flagged epics (src/server/flags.ts), and with no flag in it no value can reach the
  // value check, so this case runs while the registry holds one. Read as the wide type, since the registry's own type
  // knows its length.
  const registry: readonly FlagDefinition[] = FLAGS;
  it.skipIf(registry.length === 0)('fails a flag value that is not true or false, and names the file and the flag', async () => {
    const name = registry[0]!.name;
    const result = check(await folder({ 'connections-production.json': { ...GOOD_CONNECTIONS, features: { [name]: 'yes' } } }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-production.json');
    expect(result.stderr).toContain(name);
  });

  it('fails a pedal config the pedal loader rejects, and names the file', async () => {
    const result = check(await folder({ 'pedal.json': { switches: { '4': { message: 'B0 53 7F' } } } }));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('pedal.json');
    expect(result.stderr).toContain('"4"');
  });

  it.each([
    ['a public address', { propresenter: { host: '8.8.8.8' } }, '8.8.8.8'],
    ['an address just past 172.16.0.0/12', { propresenter: { host: '172.32.0.1' } }, '172.32.0.1'],
    ['a .local name', { propresenter: { host: 'production-mac.local' } }, 'production-mac.local'],
    ['a .local name in an eos "hosts" list', { eos: { host: '10.0.0.5', cueList: 1, hosts: [{ name: 'Console', host: 'console.local' }] } }, 'console.local'],
    ['a public address in an eos "hosts" list', { eos: { host: '10.0.0.5', cueList: 1, hosts: [{ name: 'Console', host: '1.2.3.4' }] } }, '1.2.3.4'],
    ['an IPv4 address with an octet past 255', { atem: { host: '10.0.0.256', pro: 2, camera: 1 } }, '10.0.0.256'],
    ['a host nested deeper in a section', { propresenter: { host: '192.168.1.20', backup: { host: '8.8.4.4' } } }, '8.8.4.4'],
  ])('fails %s as a host, and names the file and the host', async (_, targets, host) => {
    const result = await withTargets({ ...GOOD_CONNECTIONS.targets, ...targets });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('connections-production.json');
    expect(result.stderr).toContain(host);
  });

  it('passes a host in each allowed range, and never checks the name of a "hosts" entry', async () => {
    const hosts = ['10.255.255.255', '172.31.0.1', '192.168.0.1', '127.8.8.8', '192.0.2.1', '198.51.100.1', '203.0.113.254'];
    const result = await withTargets({
      ...GOOD_CONNECTIONS.targets,
      eos: { host: '10.0.0.5', cueList: 1, hosts: hosts.map((host) => ({ name: 'stage.example.com', host })) },
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('opens no connection to any target', async ({ onTestFinished }) => {
    let connections = 0;
    const listener = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    onTestFinished(() => void listener.close());
    const { port } = listener.address() as AddressInfo;
    const at = await folder({
      'connections-production.json': { targets: { propresenter: { host: '127.0.0.1', port }, eos: { host: '127.0.0.1', port, cueList: 1 }, atem: { host: '127.0.0.1', pro: 2, camera: 1 } } },
    });

    const child = spawn('node', [COMMAND, '--folder', at]);
    const [status] = (await once(child, 'exit')) as [number];
    await new Promise((settle) => setTimeout(settle, 200));

    expect(status).toBe(0);
    expect(connections).toBe(0);
  });

  it('runs from a checkout with no installed packages, as the install script runs it on a fresh clone', async ({ onTestFinished }) => {
    const bare = await mkdtemp(join(tmpdir(), 'check-config-bare-'));
    onTestFinished(() => rm(bare, { recursive: true, force: true }));
    for (const part of ['src/check-config', 'src/server', 'src/shared', 'config']) {
      await mkdir(dirname(join(bare, part)), { recursive: true });
      await cp(join(REPO_ROOT, part), join(bare, part), { recursive: true });
    }

    const result = spawnSync('node', [join(bare, 'src/check-config/main.ts')], { encoding: 'utf8' });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it("passes the repository's own config folder", () => {
    const result = spawnSync('pnpm', ['--silent', 'check:config'], { cwd: REPO_ROOT, encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
