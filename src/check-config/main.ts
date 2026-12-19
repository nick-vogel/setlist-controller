import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { atemKind, type SwitcherClient } from '../server/atem.ts';
import { loadConnectionsConfig } from '../server/connections-config.ts';
import { FLAGS, readFlags } from '../server/flags.ts';
import { loadPedalConfig } from '../server/pedal.ts';
import { targetKinds } from '../server/target-kinds.ts';
import { isPrivateAddress } from '../shared/address.ts';
import { DEV_CONNECTIONS_FILE, PRODUCTION_CONNECTIONS_FILE } from '../shared/setup.ts';

// pnpm check:config: reads the stage config the install script copies to the playback Mac, through the server's own
// loaders, target kinds and flag registry, and fails, naming the file, on anything the server would not take whole.
// It never starts a target, so it opens no connection. It also holds every host to an address in a range that names no
// place, since the folder is published (.claude/rules/public-repository.md). CI and the install script run it.
//
//   pnpm check:config [--folder <folder>]
//
// The folder is the repository's config folder unless --folder names another.

const CONNECTIONS_FILES = [PRODUCTION_CONNECTIONS_FILE, DEV_CONNECTIONS_FILE];
const PEDAL_FILE = 'pedal.json';

const { values } = parseArgs({ options: { folder: { type: 'string', default: resolve(import.meta.dirname, '../../config') } } });
const folder = resolve(values.folder);

// The ATEM's library is native and connects when its target starts. The check builds targets and never starts one, so
// this client is never asked to connect.
const neverConnects = (): SwitcherClient => {
  const refuse = () => {
    throw new Error('pnpm check:config opens no connection.');
  };
  return {
    connect: refuse,
    close: refuse,
    changeProgramInput: refuse,
    nameRecording: refuse,
    startRecording: refuse,
    stopRecording: refuse,
    onConnection() {},
    onGaveUp() {},
    onProgram() {},
    onRecording() {},
    programInput: () => null,
    inputs: () => [],
    info: () => null,
    recording: () => null,
  };
};

// The ProPresenter and lights kinds keep their picks beside the config they run with. A folder of its own keeps the
// check from reading or writing the real ones; the check starts no target, so it never reads the lights' store.
const scratch = await mkdtemp(join(tmpdir(), 'check-config-'));
const kinds = targetKinds({ atem: atemKind({ client: neverConnects }), appSupport: scratch });

const problems: string[] = [];

for (const name of CONNECTIONS_FILES) {
  const path = join(folder, name);
  const say = (problem: string) => problems.push(`${path}: ${problem}`);
  const loaded = await loadConnectionsConfig(path, kinds);
  if (loaded.config === 'missing') say('There is no file here.');
  loaded.problems.forEach(say);
  for (const target of loaded.targets) {
    if (target.kind === 'disabled') target.problems.forEach((problem) => say(`The setup screen would show "${target.name}" as not configured: ${problem}`));
  }
  loaded.midi.problems.forEach(say);
  readFlags(loaded.features, FLAGS).status().problems.forEach(say);
  hostProblems(loaded.config === 'loaded' ? await sections(path) : {}).forEach(say);
}

const pedalPath = join(folder, PEDAL_FILE);
const pedal = await loadPedalConfig(pedalPath);
pedal.problems.forEach((problem) => problems.push(`${pedalPath}: ${problem}`));

await rm(scratch, { recursive: true, force: true });

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
console.log(`The config in ${folder} is good: ${[...CONNECTIONS_FILES, PEDAL_FILE].join(', ')}.`);

// The file's target sections. The loader has already read it as JSON with a "targets" object.
async function sections(path: string): Promise<Record<string, unknown>> {
  return (JSON.parse(await readFile(path, 'utf8')) as { targets: Record<string, unknown> }).targets;
}

// Every "host" under the targets, at any depth, so the "host" of each entry of an eos "hosts" list too, that is not an
// address in an allowed range. Any other key, such as a "hosts" entry's "name", is a label, and is not checked.
function hostProblems(targets: Record<string, unknown>): string[] {
  const found: string[] = [];
  const walk = (where: string, value: unknown) => {
    if (Array.isArray(value)) value.forEach((item, index) => walk(`${where}[${index}]`, item));
    if (!isObject(value)) return;
    for (const [key, inner] of Object.entries(value)) {
      if (key === 'host' && !isAllowedAddress(inner)) {
        found.push(`targets.${where}.host is ${JSON.stringify(inner)}, and a host must be an IPv4 address in a private range (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16), in 127.0.0.0/8, or in a documentation range (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24). A name such as a .local name does not pass.`);
      } else if (key !== 'host') walk(`${where}.${key}`, inner);
    }
  };
  for (const [name, section] of Object.entries(targets)) walk(name, section);
  return found;
}

// RFC 1918, loopback, and the RFC 5737 documentation ranges: none of them reaches a place from the internet.
function isAllowedAddress(host: unknown): boolean {
  if (typeof host !== 'string') return false;
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
  if (!octets || octets.some((octet) => octet > 255)) return false;
  const [a, b, c] = octets;
  return isPrivateAddress(host) || a === 127 || (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
