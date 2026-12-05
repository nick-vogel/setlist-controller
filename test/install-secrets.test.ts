import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, cp, mkdir, readdir, readFile, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeRig, REPO_ROOT, type FakeRig } from './fake-launchctl.ts';
import { fakeSops, type FakeSops } from './fake-sops.ts';
import { readToken } from '../src/set-builder/plan-reader.ts';

// scripts/install-secrets.sh, the install script's secrets step, run as install-launcher.sh runs it, from a scratch copy
// of the repository's root beside the rig's home, with HOME there and SOPS_ENV_DIR on a folder beside it, so it never
// reads the real secrets repo or writes under the real ~/Library or ~/.config. The fake sops stands in for the real one:
// the "SOPS file" holds the decrypted dotenv text, which the fake exports before it runs the step's inner command.
// macOS only: the launcher scripts refuse to run anywhere else.
const ROOT_FILES = ['scripts/install-secrets.sh', 'scripts/launcher-common.sh', 'src/install', 'src/server', 'src/shared', 'src/set-builder'];

// Values no output may hold.
const LEADER = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const PRODUCER = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const CLIENT_ID = 'client-id-5e7a9c';
const PCO_SECRET = 'pco-secret-3b8d1f';
const VALUES = [LEADER, PRODUCER, CLIENT_ID, PCO_SECRET];
const SOPS_TEXT = `LEADER_SECRET=${LEADER}\nPRODUCER_SECRET=${PRODUCER}\nPCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET=${PCO_SECRET}\n`;

type Setup = { rig: FakeRig; root: string; sops: FakeSops; envs: string; env: NodeJS.ProcessEnv };

describe.skipIf(process.platform !== 'darwin')('the secrets step of the install script', () => {
  const support = (rig: FakeRig) => join(rig.home, 'Library/Application Support/setlist-controller');
  const leaderFile = (rig: FakeRig) => join(support(rig), 'leader-secret');
  const producerFile = (rig: FakeRig) => join(support(rig), 'producer-secret');
  const tokenFile = (rig: FakeRig) => join(rig.home, '.config/setlist-controller/pco.env');
  const sopsFile = (envs: string) => join(envs, 'setlist-controller/local.env');

  async function setUp(onTestFinished: Parameters<typeof fakeRig>[0]): Promise<Setup> {
    const rig = await fakeRig(onTestFinished, 'install-secrets');
    const root = join(dirname(rig.home), 'root');
    for (const file of ROOT_FILES) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await cp(join(REPO_ROOT, file), join(root, file), { recursive: true });
    }
    const sops = await fakeSops(dirname(rig.home));
    const envs = join(dirname(rig.home), 'envs');
    await mkdir(envs);
    const env = { ...rig.env, ...sops.env, PATH: `${sops.bin}:${rig.env.PATH ?? ''}`, SOPS_ENV_DIR: envs };
    return { rig, root, sops, envs, env };
  }

  async function writeSopsFile(envs: string, text = SOPS_TEXT) {
    await mkdir(dirname(sopsFile(envs)), { recursive: true });
    await writeFile(sopsFile(envs), text);
  }

  function step({ root, rig, env, envs }: Setup, extra: NodeJS.ProcessEnv = {}) {
    const result = spawnSync(join(root, 'scripts/install-secrets.sh'), [], { env: { ...env, ...extra }, cwd: rig.home, encoding: 'utf8' });
    const held = existsSync(sopsFile(envs))
      ? readFileSync(sopsFile(envs), 'utf8').split('\n').filter((line) => line.includes('=')).map((line) => line.slice(line.indexOf('=') + 1)).filter((value) => value.length >= 8)
      : [];
    for (const value of [...VALUES, ...held]) {
      expect(result.stdout).not.toContain(value);
      expect(result.stderr).not.toContain(value);
    }
    return result;
  }

  // Every file under the home folder, by path, with its text, so a test can tell nothing was written.
  async function homeFiles(rig: FakeRig) {
    const entries = await readdir(rig.home, { recursive: true, withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
    return Object.fromEntries(await Promise.all(files.sort().map(async (file) => [file, await readFile(file, 'utf8')] as const)));
  }

  it('prints one line naming the SOPS file it did not find under SOPS_ENV_DIR, runs no sops and writes nothing', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);

    const result = step(setup);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`There is no SOPS file at ${sopsFile(setup.envs)}, so the install writes no secrets, and the server keeps the ones it made itself.\n`);
    expect(await setup.sops.runs()).toEqual([]);
    expect(await homeFiles(setup.rig)).toEqual({});
  });

  it('prints the skip line for the default path under HOME when SOPS_ENV_DIR is unset', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);

    const result = step(setup, { SOPS_ENV_DIR: undefined });

    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`There is no SOPS file at ${join(setup.rig.home, '.config/sops/envs/setlist-controller/local.env')}, so the install writes no secrets, and the server keeps the ones it made itself.\n`);
    expect(await setup.sops.runs()).toEqual([]);
    expect(await homeFiles(setup.rig)).toEqual({});
  });

  it('writes the two secrets and the token file, each readable by its owner alone, through one exec-env of the SOPS file, and prints each as changed', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);
    await writeSopsFile(setup.envs);

    const result = step(setup);

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      `Wrote ${leaderFile(setup.rig)}, which changed.`,
      `Wrote ${producerFile(setup.rig)}, which changed.`,
      `Wrote ${tokenFile(setup.rig)}, which changed.`,
    ]);
    expect(await readFile(leaderFile(setup.rig), 'utf8')).toBe(`${LEADER}\n`);
    expect(await readFile(producerFile(setup.rig), 'utf8')).toBe(`${PRODUCER}\n`);
    for (const file of [leaderFile(setup.rig), producerFile(setup.rig), tokenFile(setup.rig)]) {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
    // The build's own reader takes the token file, with the Basic header of the two values.
    expect(await readToken(tokenFile(setup.rig))).toEqual({ ok: true, authorization: `Basic ${Buffer.from('client-id-5e7a9c:pco-secret-3b8d1f').toString('base64')}` });
    const runs = await setup.sops.runs();
    expect(runs).toHaveLength(1);
    expect(runs[0]!.args.slice(0, 2)).toEqual(['exec-env', sopsFile(setup.envs)]);
    expect(runs[0]!.args).toHaveLength(3);
    // Nothing is left beside the files: no temporary file outlives its rename.
    expect(Object.keys(await homeFiles(setup.rig))).toEqual([tokenFile(setup.rig), leaderFile(setup.rig), producerFile(setup.rig)].sort());
  });

  // Each file's bytes, mode and modification time, so a test can tell a file was not touched.
  const filesState = (rig: FakeRig) =>
    Promise.all([leaderFile(rig), producerFile(rig), tokenFile(rig)].map(async (file) => ({ file, text: await readFile(file, 'utf8'), mode: (await stat(file)).mode, mtime: (await stat(file)).mtimeMs })));

  // The files dated an hour back, so a rewrite shows in the modification time.
  async function backdate(rig: FakeRig) {
    const past = new Date(Date.now() - 3_600_000);
    for (const file of [leaderFile(rig), producerFile(rig), tokenFile(rig)]) await utimes(file, past, past);
  }

  it('prints all three as unchanged on a second run, and leaves their bytes and times alone', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);
    await writeSopsFile(setup.envs);
    expect(step(setup).status).toBe(0);
    await backdate(setup.rig);
    const before = await filesState(setup.rig);

    const again = step(setup);

    expect(again.stderr).toBe('');
    expect(again.status).toBe(0);
    expect(again.stdout.trim().split('\n')).toEqual([
      `Kept ${leaderFile(setup.rig)}, which is unchanged.`,
      `Kept ${producerFile(setup.rig)}, which is unchanged.`,
      `Kept ${tokenFile(setup.rig)}, which is unchanged.`,
    ]);
    expect(await filesState(setup.rig)).toEqual(before);
  });

  it('prints only the leader secret as changed when only its value changed', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);
    await writeSopsFile(setup.envs);
    expect(step(setup).status).toBe(0);
    const newLeader = '9999aaaabbbbccccddddeeeeffff0000';
    await writeSopsFile(setup.envs, SOPS_TEXT.replace(LEADER, newLeader));

    const result = step(setup);

    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain(newLeader);
    expect(result.stdout.trim().split('\n')).toEqual([
      `Wrote ${leaderFile(setup.rig)}, which changed.`,
      `Kept ${producerFile(setup.rig)}, which is unchanged.`,
      `Kept ${tokenFile(setup.rig)}, which is unchanged.`,
    ]);
    expect(await readFile(leaderFile(setup.rig), 'utf8')).toBe(`${newLeader}\n`);
  });

  it('keeps a token file laid out by hand that holds the same values, owner-only, and rewrites one the group can read', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);
    await writeSopsFile(setup.envs);
    expect(step(setup).status).toBe(0);
    const byHand = `# Planning Center, made by hand\nexport PCO_CLIENT_ID="${CLIENT_ID}"\nPCO_SECRET='${PCO_SECRET}' # the secret\n`;
    await writeFile(tokenFile(setup.rig), byHand);

    const kept = step(setup);

    expect(kept.status).toBe(0);
    expect(kept.stdout).toContain(`Kept ${tokenFile(setup.rig)}, which is unchanged.`);
    expect(await readFile(tokenFile(setup.rig), 'utf8')).toBe(byHand);

    await chmod(tokenFile(setup.rig), 0o644);
    const rewritten = step(setup);

    expect(rewritten.status).toBe(0);
    expect(rewritten.stdout).toContain(`Wrote ${tokenFile(setup.rig)}, which changed.`);
    expect((await stat(tokenFile(setup.rig))).mode & 0o777).toBe(0o600);
    expect(await readToken(tokenFile(setup.rig))).toEqual({ ok: true, authorization: `Basic ${Buffer.from('client-id-5e7a9c:pco-secret-3b8d1f').toString('base64')}` });
  });

  // A SOPS file with each name in turn left out, or empty, and with a secret that is not 32 lowercase hex characters, or a
  // token value the token file would change. Each fails naming the name, and leaves the files from an earlier run alone.
  const BAD = [
    ...['LEADER_SECRET', 'PRODUCER_SECRET', 'PCO_CLIENT_ID', 'PCO_SECRET'].flatMap((name) => [
      { name, case: 'missing', text: SOPS_TEXT.split('\n').filter((line) => !line.startsWith(`${name}=`)).join('\n'), problem: `${name} is missing or empty.` },
      { name, case: 'empty', text: SOPS_TEXT.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=`), problem: `${name} is missing or empty.` },
    ]),
    { name: 'LEADER_SECRET', case: 'upper-case hex', text: SOPS_TEXT.replace(LEADER, LEADER.toUpperCase()), problem: 'LEADER_SECRET is not 32 lowercase hex characters.' },
    { name: 'PRODUCER_SECRET', case: '31 characters', text: SOPS_TEXT.replace(PRODUCER, PRODUCER.slice(1)), problem: 'PRODUCER_SECRET is not 32 lowercase hex characters.' },
    { name: 'PCO_SECRET', case: 'a # after a space', text: SOPS_TEXT.replace(PCO_SECRET, `${PCO_SECRET} #x`), problem: 'PCO_SECRET holds a character' },
  ];

  it.for(BAD)('fails on $name $case, naming it, before any file is written', async (bad, { onTestFinished }) => {
    const setup = await setUp(onTestFinished);
    await writeSopsFile(setup.envs);
    expect(step(setup).status).toBe(0);
    await backdate(setup.rig);
    const before = await filesState(setup.rig);
    await writeSopsFile(setup.envs, bad.text.replace(LEADER, '1111222233334444555566667777aaaa'));

    const result = step(setup);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(bad.problem);
    expect(result.stderr).toContain('No secret was written.');
    expect(result.stdout).toBe('');
    expect(await filesState(setup.rig)).toEqual(before);
  });

  it('fails with nothing written on a first run with a bad value, when no file exists yet', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);
    await writeSopsFile(setup.envs, SOPS_TEXT.replace(/^PCO_SECRET=.*$/m, ''));

    const result = step(setup);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('PCO_SECRET is missing or empty.');
    expect(await homeFiles(setup.rig)).toEqual({});
  });

  it('fails with a line that says so when the SOPS file exists and sops is not on PATH, and writes nothing', async ({ onTestFinished }) => {
    const setup = await setUp(onTestFinished);
    await writeSopsFile(setup.envs);
    // node alone, linked into a folder of its own, and the system's own folders, where no sops is.
    const nodeOnly = join(dirname(setup.rig.home), 'node-only');
    await mkdir(nodeOnly);
    await symlink(process.execPath, join(nodeOnly, 'node'));
    const path = `${nodeOnly}:/usr/bin:/bin:/usr/sbin:/sbin`;
    expect(spawnSync('/bin/sh', ['-c', 'command -v sops'], { env: { PATH: path } }).status).not.toBe(0);

    const result = step(setup, { PATH: path });

    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`${sopsFile(setup.envs)} exists, but sops is not on PATH, so no secret was written. Nothing else was installed, and the server still runs as it did. Install sops, and run this again.\n`);
    expect(result.stdout).toBe('');
    expect(await setup.sops.runs()).toEqual([]);
    expect(await homeFiles(setup.rig)).toEqual({});
  });
});
