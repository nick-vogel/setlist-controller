import { homedir } from 'node:os';
import { join } from 'node:path';
import { LEADER_SECRET_FILE, PRODUCER_SECRET_FILE } from '../server/leader-secret.ts';
import { tokenFilePath, tokenValues } from '../set-builder/plan-reader.ts';

// The rules the install's secrets step and the seed command share: the four names in the SOPS file, the three files they
// become, where the server and the build read them today, and the check every value passes before any file is written.

export const SECRET_NAMES = ['LEADER_SECRET', 'PRODUCER_SECRET', 'PCO_CLIENT_ID', 'PCO_SECRET'] as const;
export type SecretName = (typeof SECRET_NAMES)[number];
export type Secrets = Record<SecretName, string>;

// The server's own rule for a leader or producer secret, in src/server/leader-secret.ts, which the install leaves as it is:
// 128 bits as 32 lowercase hex characters.
const SECRET = /^[0-9a-f]{32}$/;

// The three files, by the home folder the process has: the leader and producer secrets in the app support folder, and the
// token file at its default path, the one the build reads when PCO_ENV names none.
export function secretPaths(): { leader: string; producer: string; token: string } {
  const support = join(homedir(), 'Library', 'Application Support', 'setlist-controller');
  return { leader: join(support, LEADER_SECRET_FILE), producer: join(support, PRODUCER_SECRET_FILE), token: tokenFilePath(undefined, homedir()) };
}

// The token file's text for the two values, which tokenValues reads back as the same two.
export function tokenText(secrets: Secrets): string {
  return `PCO_CLIENT_ID=${secrets.PCO_CLIENT_ID}\nPCO_SECRET=${secrets.PCO_SECRET}\n`;
}

// The four values from `env`, or the first problem with them, naming the name and never the value: a name missing or
// empty, a leader or producer secret that is not 32 lowercase hex characters, or a token value the token file cannot hold
// as it is, such as one with a line break or a # after a space, which the build's reader would cut or drop.
export function validate(env: Partial<Record<string, string>>): { ok: true; secrets: Secrets } | { ok: false; problem: string } {
  for (const name of SECRET_NAMES) {
    const value = env[name];
    if (value === undefined || value === '') return { ok: false, problem: `${name} is missing or empty.` };
    if ((name === 'LEADER_SECRET' || name === 'PRODUCER_SECRET') && !SECRET.test(value)) {
      return { ok: false, problem: `${name} is not 32 lowercase hex characters.` };
    }
    if ((name === 'PCO_CLIENT_ID' || name === 'PCO_SECRET') && tokenValues(`${name}=${value}`).get(name) !== value) {
      return { ok: false, problem: `${name} holds a character the token file cannot keep as it is, such as a line break, a space or quote at either end, or a # after a space.` };
    }
  }
  return { ok: true, secrets: Object.fromEntries(SECRET_NAMES.map((name) => [name, env[name]!])) as Secrets };
}
