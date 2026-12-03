import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { atemKind, type SwitcherClient } from '../server/atem.ts';
import { loadConnectionsConfig } from '../server/connections-config.ts';
import { FLAGS, readFlags } from '../server/flags.ts';
import { loadPedalConfig } from '../server/pedal.ts';
import { targetKinds } from '../server/start-up.ts';

// pnpm check:config: reads the stage config the install script copies to the playback Mac, through the server's own
// loaders, target kinds and flag registry, and fails, naming the file, on anything the server would not take whole.
// It never starts a target, so it opens no connection. It also holds every host to an address in a range that names no
// place, since the folder is published (.claude/rules/public-repository.md). CI and the install script run it.
//
//   pnpm check:config [--folder <folder>]
//
// The folder is the repository's config folder unless --folder names another.

const CONNECTIONS_FILES = ['connections-production.json', 'connections-dev.json'];
const PEDAL_FILE = 'pedal.json';

const { values } = parseArgs({ options: { folder: { type: 'string', default: resolve(import.meta.dirname, '../../config') } } });
const folder = resolve(values.folder);

// The ATEM's library is native and connects when its target starts. The check builds targets and never starts one, so
// this client is never asked to connect.
const neverConnects = (): SwitcherClient => {
  const refuse = () => {
    throw new Error('pnpm check:config opens no connection.');
  };
  return { connect: refuse, close: refuse, changeProgramInput: refuse, onConnection() {}, onGaveUp() {}, onProgram() {}, programInput: () => null, inputs: () => [], info: () => null };
};

// The ProPresenter kind keeps its picks beside the config it runs with. A folder of its own keeps the check from
// reading or writing the real one.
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

// Every "host" under the targets, the "host" of each entry of a "hosts" list included, that is not an address in an
// allowed range. An entry's "name" is a label, and is not checked.
function hostProblems(targets: Record<string, unknown>): string[] {
  const found: string[] = [];
  const check = (where: string, host: unknown) => {
    if (!isAllowedAddress(host)) {
      found.push(`${where} is ${JSON.stringify(host)}, and a host must be an IPv4 address in a private range (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16), in 127.0.0.0/8, or in a documentation range (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24). A name such as a .local name does not pass.`);
    }
  };
  for (const [name, section] of Object.entries(targets)) {
    if (!isObject(section)) continue;
    if (Object.hasOwn(section, 'host')) check(`The "${name}" target's "host"`, section.host);
    if (!Object.hasOwn(section, 'hosts')) continue;
    if (!Array.isArray(section.hosts)) {
      found.push(`The "${name}" target's "hosts" needs to be a list of { "name": ..., "host": ... } entries.`);
      continue;
    }
    section.hosts.forEach((entry: unknown, index) => check(`The "${name}" target's "hosts" entry ${index + 1}'s "host"`, isObject(entry) ? entry.host : undefined));
  }
  return found;
}

// RFC 1918, loopback, and the RFC 5737 documentation ranges: none of them reaches a place from the internet.
function isAllowedAddress(host: unknown): boolean {
  if (typeof host !== 'string') return false;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const [a, b, c] = match.slice(1).map(Number) as [number, number, number, number];
  if (match.slice(1).some((octet) => Number(octet) > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 127 || (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
