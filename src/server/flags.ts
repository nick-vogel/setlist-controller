import type { FlagsStatus } from '../shared/setup.ts';

// The server's feature flags, under the flag contract of eng-pipeline#87: one registry in code, one
// read function, every flag off by default. A release flag hides an epic's unfinished work until its
// production flip, and leaves the code with the epic's removal ticket, so a search for `release_`
// lists every flag still to go. An ops flag is a permanent switch and names no epic.
//
// A flag's value comes from the `features` block of the connections config file, beside its
// `targets`, read once at start with the rest of the file:
//
//   { "targets": { ... }, "features": { "release_<feature>": true } }
//
// So a flip is an edit of that file and a restart, and each environment's values live in its own
// file. The setup screen lists every flag with its value, and each problem with the block.

// A release flag names the epic whose work it hides, as a qualified issue reference such as
// `setlist-controller#67`.
export type ReleaseFlag = { name: `release_${string}`; kind: 'release'; default: false; epic: string };
export type OpsFlag = { name: `ops_${string}`; kind: 'ops'; default: false };
// The name is `<kind>_<feature>` in snake_case, and the default is always off, so a missing value
// never shows unfinished work.
export type FlagDefinition = ReleaseFlag | OpsFlag;

// The registry: every flag the server has. Each flagged epic's first ticket adds its release flag
// here, and the epic's removal ticket takes it out.
export const FLAGS = [
  // The lights fail over between two Macs during a service.
  { name: 'release_lights_failover', kind: 'release', default: false, epic: 'setlist-controller#98' },
] as const satisfies readonly FlagDefinition[];
export type FlagName = (typeof FLAGS)[number]['name'];

// The one way the server reads a flag. The connections config loader builds it and hands it to each
// target kind's factory; every other call site gets it from startServer.
export type Flags<Name extends string = FlagName> = {
  // The flag's value: the block's value for it, or its default, off. A name the registry does not
  // hold reads off too.
  read(name: Name): boolean;
  // Every registry flag with its value, and each problem with the block, for the setup screen.
  status(): FlagsStatus;
};

const EXAMPLE = '{ "release_<feature>": true }';

// The flags from the block, as the connections config loader read it: undefined when the file had
// no block, or when the file itself could not be read, in which case the connections section
// already shows the file's problem. Never throws: a wrong block is a status for the setup screen.
export function readFlags<const Registry extends readonly FlagDefinition[]>(features: unknown, registry: Registry): Flags<Registry[number]['name']> {
  const values = new Map<string, boolean>();
  const problems: string[] = [];
  if (features !== undefined && !isObject(features)) {
    problems.push(`The "features" block in the connections config file needs to be an object, such as ${EXAMPLE}, so every flag reads off.`);
  } else if (features !== undefined) {
    const known = new Set<string>(registry.map((flag) => flag.name));
    for (const [name, value] of Object.entries(features)) {
      if (!known.has(name)) problems.push(`"${name}" in the "features" block is not a flag this server knows, so it is not used.`);
      else if (typeof value !== 'boolean') problems.push(`The "${name}" flag in the "features" block needs to be true or false, so it reads off.`);
      else values.set(name, value);
    }
  }

  const read = (name: string) => values.get(name) ?? registry.find((flag) => flag.name === name)?.default ?? false;
  return {
    read,
    status: () => ({
      flags: registry.map((flag) => ({ name: flag.name, kind: flag.kind, value: read(flag.name), ...(flag.kind === 'release' ? { epic: flag.epic } : {}) })),
      problems: [...problems],
    }),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
