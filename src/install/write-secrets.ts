import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { tokenValues } from '../set-builder/plan-reader.ts';
import { secretPaths, tokenText, validate } from './secrets.ts';

// The inner command of the install's secrets step, which scripts/install-secrets.sh runs inside sops exec-env, so the
// four values arrive in its environment and nowhere else. It checks all four before it writes any file, then writes the
// leader secret, the producer secret and the token file where the server and the build read them, each readable by its
// owner alone, by a temporary file beside it and a rename. A file that already holds its value, readable by its owner
// alone, is left as it is. It prints each file as changed or unchanged, by path, and never a value.

const checked = validate(process.env);
if (!checked.ok) {
  console.error(`The SOPS file's ${checked.problem} No secret was written. Nothing else was installed, and the server still runs as it did. Fix the value with sops edit, and run this again.`);
  process.exit(1);
}
const { secrets } = checked;
const paths = secretPaths();

type Target = { path: string; text: string; holds: (text: string) => boolean };
const targets: Target[] = [
  { path: paths.leader, text: `${secrets.LEADER_SECRET}\n`, holds: (text) => text.trim() === secrets.LEADER_SECRET },
  { path: paths.producer, text: `${secrets.PRODUCER_SECRET}\n`, holds: (text) => text.trim() === secrets.PRODUCER_SECRET },
  {
    path: paths.token,
    text: tokenText(secrets),
    // By the values the build's reader takes from it, so a token file laid out by hand with the same values is unchanged.
    holds: (text) => {
      const values = tokenValues(text);
      return values.get('PCO_CLIENT_ID') === secrets.PCO_CLIENT_ID && values.get('PCO_SECRET') === secrets.PCO_SECRET;
    },
  },
];

for (const target of targets) {
  if (await unchanged(target)) {
    console.log(`Kept ${target.path}, which is unchanged.`);
  } else {
    await place(target);
    console.log(`Wrote ${target.path}, which changed.`);
  }
}

// True when the file holds its value and only its owner can read or write it.
async function unchanged({ path, holds }: Target): Promise<boolean> {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined || !info.isFile() || (info.mode & 0o777) !== 0o600) return false;
  return holds(await readFile(path, 'utf8'));
}

// Writes the text beside the file, owner-only, and renames it over the file, so a reader sees the old file or the new
// one, whole.
async function place({ path, text }: Target): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const written = `${path}.${process.pid}.${randomBytes(4).toString('hex')}`;
  await writeFile(written, text, { mode: 0o600, flag: 'wx' });
  try {
    await rename(written, path);
  } finally {
    await rm(written, { force: true });
  }
}
