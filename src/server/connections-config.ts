import { readFile } from 'node:fs/promises';
import { FLAGS, readFlags, type FlagDefinition, type Flags } from './flags.ts';
import type { Target } from './target.ts';

// The connections config file: each connection target's address and settings, read once at start, as
// the pedal config is. It is JSON, with one section per target under "targets", keyed by the
// target's kind:
//
//   { "targets": { "propresenter": { ... } } }
//
// Beside "targets", an optional "features" block gives the feature flags' values (flags.ts).
//
// Each kind defines its own section's fields, and its factory in the registry checks them and builds
// the adapter. A section for a kind the registry does not hold, or one its factory rejects, disables
// that target alone: it shows as not configured, with the problem, and every other target starts.
// This is deliberately softer than the pedal config, where any problem rejects the whole file. Only
// a problem with the file itself, such as a file that is not JSON, starts no target.
//
// Beside "targets", an optional "midi" entry names the MIDI source each consumer hears, by its exact
// CoreMIDI name as the setup screen's MIDI monitor shows it:
//
//   { "midi": { "pedal": "MIDI Commander" }, "targets": { ... } }
//
// With no source named, the pedal hears nothing. A bad MIDI entry names no source and disables no
// target: its problems show in the setup screen's pedal section.

// One kind of target, such as ProPresenter. Its factory checks the section and builds the adapter,
// whose name is the kind, or says what is wrong with the section, as sentences for the setup screen.
// It gets the server's feature flags (flags.ts) too; a kind that reads no flag leaves them out, and a
// caller that passes none, such as a test or the set build, reads every flag off. It gets the place
// the section was read from too, the path of the connections config file as the server was given it,
// which the lights key their kept pick by; a kind that keeps nothing leaves it out, and a caller that
// passes none keeps nothing.
export type TargetKind = {
  // What the panels show for a target of this kind, such as "ProPresenter".
  label: string;
  create(section: Record<string, unknown>, flags?: Flags, place?: SectionPlace): { target: Target } | { problems: string[] };
};

// Where a section was read from: the connections config file's path.
export type SectionPlace = { configPath: string };

// The registry: each kind the server can build, by its key in the file.
export type TargetKinds = Record<string, TargetKind>;

// A target the file names: built and ready to start, or disabled with the reasons why.
export type ConfiguredTarget = { kind: 'ready'; target: Target } | { kind: 'disabled'; name: string; label: string; problems: string[] };

export type ConnectionsConfig = {
  // The path the server was given, whether or not a file is there.
  configPath: string;
  // Missing: no file, so no targets. Invalid: the file itself was rejected, so no targets.
  config: 'loaded' | 'missing' | 'invalid';
  // The file's own problems. Each one means no target starts. A section's problems sit on its
  // disabled target.
  problems: string[];
  // In the file's order.
  targets: ConfiguredTarget[];
  midi: MidiSources;
  // The file's "features" block as it stands, for the flags (flags.ts) to read. Undefined when the
  // file has no block, or is missing, unreadable, or not a JSON object. A file with a block and no
  // "targets" object still gives its block: the flags do not depend on the targets.
  features?: unknown;
  // The server's one reader of the feature flags, from that block, which each kind's factory got.
  flags: Flags;
};

// The MIDI source each consumer hears, by its exact CoreMIDI name, or null for none, and each problem
// with the file's MIDI entry, as sentences for the setup screen.
export type MidiSources = { pedal: string | null; problems: string[] };

const noSources = (): MidiSources => ({ pedal: null, problems: [] });

const EXAMPLE = '{ "targets": { "propresenter": { ... } } }';

// The flags are read from the file's "features" block, by the registry given, the server's own by
// default, once, before any section is built. Never throws: a missing or broken file is a status for
// the panels, not a reason to stop.
export async function loadConnectionsConfig(path: string, kinds: TargetKinds, registry: readonly FlagDefinition[] = FLAGS): Promise<ConnectionsConfig> {
  const none = (config: 'missing' | 'invalid', problems: string[] = [], features?: unknown): ConnectionsConfig => ({ configPath: path, config, problems, targets: [], midi: noSources(), features, flags: readFlags(features, registry) });

  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return none('missing');
    return none('invalid', [`Could not read the connections config file at ${path}: ${(error as Error).message}`]);
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return none('invalid', [`The connections config file at ${path} is not valid JSON: ${(error as Error).message}`]);
  }

  const features = isObject(value) ? value.features : undefined;
  const sections = isObject(value) ? value.targets : undefined;
  if (!isObject(sections)) return none('invalid', [`The connections config file needs a "targets" object, such as ${EXAMPLE}.`], features);

  const flags = readFlags(features, registry);
  const targets = Object.entries(sections).map(([name, section]) => configure(name, section, kinds, flags, { configPath: path }));
  return { configPath: path, config: 'loaded', problems: [], targets, midi: midiSources((value as Record<string, unknown>).midi), features, flags };
}

// The file's MIDI entry, when it has one. A pedal name that is not a name names no source; a key the
// entry does not take is a problem, and the pedal's source is still read.
function midiSources(entry: unknown): MidiSources {
  if (entry === undefined) return noSources();
  if (!isObject(entry)) return { pedal: null, problems: ['The "midi" entry needs to be an object, such as { "pedal": "MIDI Commander" }.'] };
  const problems: string[] = [];
  let pedal: string | null = null;
  if (Object.hasOwn(entry, 'pedal')) {
    if (typeof entry.pedal === 'string' && entry.pedal.trim() !== '') pedal = entry.pedal;
    else problems.push('The "midi" entry\'s "pedal" needs to be the pedal\'s MIDI source name, such as "MIDI Commander".');
  }
  for (const key of Object.keys(entry)) {
    if (key !== 'pedal') problems.push(`"${key}" is not part of the "midi" entry, which names only the "pedal" source.`);
  }
  return { pedal, problems };
}

function configure(name: string, section: unknown, kinds: TargetKinds, flags: Flags, place: SectionPlace): ConfiguredTarget {
  const kind = Object.hasOwn(kinds, name) ? kinds[name] : undefined;
  if (!kind) {
    const known = Object.keys(kinds);
    const listed = known.length === 0 ? 'This server knows no target kinds yet.' : `The kinds it knows are ${known.map((key) => `"${key}"`).join(', ')}.`;
    return { kind: 'disabled', name, label: name, problems: [`"${name}" is not a kind of connection target this server knows. ${listed}`] };
  }
  const disabled = (problems: string[]): ConfiguredTarget => ({ kind: 'disabled', name, label: kind.label, problems });
  if (!isObject(section)) return disabled([`The "${name}" section needs to be an object, such as { ... }.`]);
  try {
    const made = kind.create(section, flags, place);
    return 'target' in made ? { kind: 'ready', target: made.target } : disabled(made.problems);
  } catch (error) {
    return disabled([`The "${name}" section could not be read: ${error instanceof Error ? error.message : String(error)}`]);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
