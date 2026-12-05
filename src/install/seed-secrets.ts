import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { tokenValues } from '../set-builder/plan-reader.ts';
import { secretPaths, SECRET_NAMES, validate } from './secrets.ts';

// pnpm secrets:seed: the one-time move of the three secrets this Mac holds today into setlist-controller/local.env in the
// maintainer's secrets repo, which SOPS_ENV_DIR names or which is cloned at ~/.config/sops/envs. It reads the leader and
// producer secrets from the app support folder and the token file with the build's own reader, checks the four values
// with the install's own rules, and pipes them as dotenv text to sops encrypt, run from the secrets repo's root so its
// creation rule matches the file. No value is typed, shown, or passed as an argument. It never replaces the file.

const RELATIVE = 'setlist-controller/local.env';

function fail(message: string, code = 1): never {
  console.error(message);
  process.exit(code);
}

const root = process.env.SOPS_ENV_DIR || join(homedir(), '.config', 'sops', 'envs');
if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
  fail(`There is no secrets repo at ${root}, so nothing was seeded. Clone it there, or set SOPS_ENV_DIR to its folder, and run this again.`);
}
const target = join(root, RELATIVE);
if (existsSync(target)) fail(`${target} exists already, and the seed never replaces it. Change a value with sops edit from ${root} instead.`);

const paths = secretPaths();
const read = (path: string) => readFile(path, 'utf8').catch(() => undefined);

const env: Partial<Record<string, string>> = {};
for (const [name, path] of [['LEADER_SECRET', paths.leader], ['PRODUCER_SECRET', paths.producer]] as const) {
  const text = await read(path);
  if (text === undefined) fail(`Cannot read ${path}, so there is no ${name} to seed, and nothing was seeded.`);
  env[name] = text.trim();
}
const token = await read(paths.token);
if (token === undefined) fail(`Cannot read the Planning Center token file ${paths.token}, so nothing was seeded.`);
const values = tokenValues(token);
for (const name of ['PCO_CLIENT_ID', 'PCO_SECRET'] as const) {
  const value = values.get(name);
  if (!value) fail(`The Planning Center token file ${paths.token} has no ${name}, so nothing was seeded.`);
  env[name] = value;
}

const checked = validate(env);
if (!checked.ok) fail(`${checked.problem} The install would refuse it, so nothing was seeded.`);
const { secrets } = checked;

await mkdir(dirname(target), { recursive: true });
const sops = spawn('sops', ['encrypt', '--filename-override', RELATIVE, '--input-type', 'dotenv', '--output-type', 'dotenv', '--output', RELATIVE], {
  cwd: root,
  stdio: ['pipe', 'inherit', 'inherit'],
});
const code = await new Promise<number>((resolve) => {
  sops.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') fail('sops is not on PATH, so nothing was seeded. Install sops, and run this again.');
    fail(`Could not run sops: ${error.message}. Nothing was seeded.`);
  });
  sops.on('close', (exit) => resolve(exit ?? 1));
  sops.stdin.on('error', () => {});
  sops.stdin.end(SECRET_NAMES.map((name) => `${name}=${secrets[name]}\n`).join(''));
});
if (code !== 0) fail(`sops encrypt failed, so ${target} was not written.`, code);
console.log(`Wrote ${target}. Commit it in ${root}, push, and run the install script.`);
