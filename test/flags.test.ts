import { resolve } from 'node:path';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { loadConnectionsConfig } from '../src/server/connections-config.ts';
import { FLAGS, readFlags, type FlagDefinition, type Flags } from '../src/server/flags.ts';
import type { FlagsStatus } from '../src/shared/setup.ts';
import { NO_CONNECTIONS, startRig, type Rig } from './harness.ts';

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

const fixture = (name: string) => resolve(import.meta.dirname, 'fixtures/connections', name);
// The release flag on, and no entry for the ops flag.
const FEATURES = fixture('features.json');
// The release flag on, and a release flag the registry does not hold.
const UNKNOWN_NAME = fixture('features-unknown-name.json');
// The release flag "yes", not a boolean, and the ops flag on.
const BAD_VALUE = fixture('features-bad-value.json');
// A list of names in place of the block's object.
const NOT_OBJECT = fixture('features-not-object.json');
// The release flag on, beside a target's section with no "targets" object around it.
const NO_TARGETS_OBJECT = fixture('features-no-targets-object.json');
// A good targets object and no features block.
const NO_BLOCK = fixture('good.json');
// A trailing comma and no closing brace, so not JSON.
const NOT_JSON = fixture('not-json.json');
// The lights failover epic's release flag on (setlist-controller#98).
const LIGHTS_FAILOVER = fixture('features-lights-failover.json');

const SET: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
];

// A registry of one flag of each kind, as a flagged epic's tests pass one.
const REGISTRY: FlagDefinition[] = [
  { name: 'release_sample_feature', kind: 'release', default: false, epic: 'setlist-controller#1' },
  { name: 'ops_sample_switch', kind: 'ops', default: false },
];

// What the setup screen shows for the test registry with every flag off.
const ALL_OFF: FlagsStatus['flags'] = [
  { name: 'release_sample_feature', kind: 'release', value: false, epic: 'setlist-controller#1' },
  { name: 'ops_sample_switch', kind: 'ops', value: false },
];

const REAL_REGISTRY: readonly FlagDefinition[] = FLAGS;

const flagsWith = async (connectionsConfig: string) => {
  rig = await startRig(SET, {}, { connectionsConfig, flags: REGISTRY });
  return rig.flags();
};

describe('the features block in the connections config file', () => {
  it('gives each flag the value the setup screen shows, and a flag it leaves out reads off', async () => {
    rig = await startRig(SET, {}, { connectionsConfig: FEATURES, flags: REGISTRY });

    expect(await rig.flags()).toEqual({
      flags: [
        { name: 'release_sample_feature', kind: 'release', value: true, epic: 'setlist-controller#1' },
        { name: 'ops_sample_switch', kind: 'ops', value: false },
      ],
      problems: [],
    });
  });

  it('reads a flag it names on even when the file has no "targets" object, while the targets stay rejected', async () => {
    const status = await flagsWith(NO_TARGETS_OBJECT);

    expect(status).toEqual({ flags: [{ ...ALL_OFF[0], value: true }, ALL_OFF[1]], problems: [] });
    expect((await rig!.connectionsStatus()).config).toBe('invalid');
  });

  it('reports a name the registry does not hold, never lists or uses it, and still reads the known flag', async () => {
    const status = await flagsWith(UNKNOWN_NAME);

    expect(status.flags).toEqual([{ ...ALL_OFF[0], value: true }, ALL_OFF[1]]);
    expect(status.problems).toEqual(['"release_retired_feature" in the "features" block is not a flag this server knows, so it is not used.']);
  });

  it('reports a value that is not true or false, and reads that flag off', async () => {
    const status = await flagsWith(BAD_VALUE);

    expect(status.flags).toEqual([ALL_OFF[0], { ...ALL_OFF[1], value: true }]);
    expect(status.problems).toEqual(['The "release_sample_feature" flag in the "features" block needs to be true or false, so it reads off.']);
  });

  it('reports a block that is not an object once, and reads every flag off', async () => {
    const status = await flagsWith(NOT_OBJECT);

    expect(status.flags).toEqual(ALL_OFF);
    expect(status.problems).toEqual(['The "features" block in the connections config file needs to be an object, such as { "release_<feature>": true }, so every flag reads off.']);
  });
});

// The read function has no call site yet, so no route shows what it returns: it is read here, from
// the loader's own result, as the server builds it at start.
describe('the read function', () => {
  const reader = async (path: string) => readFlags((await loadConnectionsConfig(path, {})).features, REGISTRY);

  it('returns the value the block gives a flag, and off for a flag the block leaves out', async () => {
    const flags = await reader(FEATURES);

    expect(flags.read('release_sample_feature')).toBe(true);
    expect(flags.read('ops_sample_switch')).toBe(false);
  });

  it('never uses a name the registry does not hold, even one the block turns on', async () => {
    const flags = await reader(UNKNOWN_NAME);

    expect(flags.read('release_retired_feature')).toBe(false);
    expect(flags.read('release_sample_feature')).toBe(true);
  });

  it("takes on the server's reader only a name the real registry holds, so a misspelt or removed name fails the typecheck", () => {
    expectTypeOf<'release_chart_veiw'>().not.toExtend<Parameters<Flags['read']>[0]>();
  });

  it('reads a flag with a bad value off, and the rest of the block as it stands', async () => {
    const flags = await reader(BAD_VALUE);

    expect(flags.read('release_sample_feature')).toBe(false);
    expect(flags.read('ops_sample_switch')).toBe(true);
  });

  it('reads every flag off when the block is not an object or the file has no block', async () => {
    for (const path of [NOT_OBJECT, NO_BLOCK, NO_CONNECTIONS, NOT_JSON]) {
      const flags = await reader(path);
      expect(REGISTRY.map((flag) => flags.read(flag.name))).toEqual([false, false]);
    }
  });
});

// The lights failover epic's release flag (setlist-controller#98), read from the real registry, as
// the server takes it with no registry of a test's own.
describe('release_lights_failover', () => {
  const LIGHTS_FAILOVER_FLAG = { name: 'release_lights_failover', kind: 'release', epic: 'setlist-controller#98' } as const;
  const realReader = async (path: string) => readFlags((await loadConnectionsConfig(path, {})).features, FLAGS);

  it('lists the flag off on the setup screen when the connections config has no features block', async () => {
    rig = await startRig(SET, {}, { connectionsConfig: NO_BLOCK });

    const status = await rig.flags();
    expect(status.flags).toContainEqual({ ...LIGHTS_FAILOVER_FLAG, value: false });
    expect(status.problems).toEqual([]);
  });

  it('lists the flag on when the features block turns it on, with no problem', async () => {
    rig = await startRig(SET, {}, { connectionsConfig: LIGHTS_FAILOVER });

    const status = await rig.flags();
    expect(status.flags).toContainEqual({ ...LIGHTS_FAILOVER_FLAG, value: true });
    expect(status.problems).toEqual([]);
  });

  it('reads off with no features block, and on when the block turns it on', async () => {
    expect((await realReader(NO_BLOCK)).read('release_lights_failover')).toBe(false);
    expect((await realReader(LIGHTS_FAILOVER)).read('release_lights_failover')).toBe(true);
  });

  it("takes the flag's name on the server's reader", () => {
    expectTypeOf<'release_lights_failover'>().toExtend<Parameters<Flags['read']>[0]>();
  });
});

describe('a connections config with no features block', () => {
  it.each([
    ['has no block', NO_BLOCK],
    ['is missing', NO_CONNECTIONS],
    ['is not JSON', NOT_JSON],
  ])('shows every flag off, with no flag problem, when the file %s', async (_, path) => {
    expect(await flagsWith(path)).toEqual({ flags: ALL_OFF, problems: [] });
  });
});

describe('the suite', () => {
  // The default rig reads no connections config, so a harness default or a shared fixture that turned
  // a flag on would fail here. Every default is off, by the contract below.
  it('runs with every flag in the registry at its registry default, off', async () => {
    rig = await startRig(SET);

    const status = await rig.flags();
    expect(status.flags.map(({ name, value }) => ({ name, value }))).toEqual(REAL_REGISTRY.map(({ name }) => ({ name, value: false })));
    expect(status.problems).toEqual([]);
  });
});

// What is wrong with a registry entry under the flag contract (eng-pipeline#87): a snake_case name
// that opens with its kind, a default of off, and for a release flag the epic's qualified issue
// reference. The types hold most of this; the check holds what a cast or a typo gets past them.
function contractProblems(flag: FlagDefinition): string[] {
  const problems: string[] = [];
  if (!/^(release|ops)(_[a-z0-9]+)+$/.test(flag.name)) problems.push(`${flag.name}: the name is not <kind>_<feature> in snake_case`);
  if (!flag.name.startsWith(`${flag.kind}_`)) problems.push(`${flag.name}: the name does not open with its kind, ${flag.kind}`);
  if (flag.default !== false) problems.push(`${flag.name}: the default is not off`);
  if (flag.kind === 'release' && !/^[a-z0-9][a-z0-9-]*#[1-9][0-9]*$/.test(flag.epic)) problems.push(`${flag.name}: the epic is not a <repo>#<n> reference`);
  return problems;
}

describe('the flag registry', () => {
  it('holds every flag under the contract: its name, its kind, off by default, and a release flag its epic', () => {
    expect(REAL_REGISTRY.flatMap(contractProblems)).toEqual([]);
    expect(new Set(REAL_REGISTRY.map((flag) => flag.name)).size).toBe(REAL_REGISTRY.length);
  });

  // The check is shown to catch each break on entries of its own, since the real registry holds only
  // entries that keep the contract.
  it('has a contract check that catches each way an entry can break it', () => {
    const broken = [
      { name: 'release_New_Thing', kind: 'release', default: false, epic: 'setlist-controller#1' },
      { name: 'ops_sample_switch', kind: 'release', default: false, epic: 'setlist-controller#1' },
      { name: 'ops_sample_switch', kind: 'ops', default: true },
      { name: 'release_sample_feature', kind: 'release', default: false, epic: '#67' },
    ] as unknown as FlagDefinition[];

    expect(broken.map((flag) => contractProblems(flag).length)).toEqual([1, 1, 1, 1]);
    expect(REGISTRY.flatMap(contractProblems)).toEqual([]);
  });
});
