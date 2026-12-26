import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHURCH_SHOW } from './fake-eos.ts';
import {
  addShowFile,
  addTemplateShow,
  addWeeklyShow,
  createWorkspace,
  DATE,
  lightsPaths,
  projectFolder,
  REPO_ROOT,
  runBuildSet,
  setPath,
  snapshotFolder,
  writeConnectionsConfig,
  type Workspace,
} from './set-builder-harness.ts';
import {
  buildPaths,
  fakeEos,
  lightsConfigFile,
  problemLine,
  run,
  shared,
  showBytes,
  stage,
  stages,
  THREE_PICTURES,
  TWO_SONGS,
  useLightsWorkspace,
  withShowOpen,
  writes,
} from './set-builder-lights-harness.ts';

// The lights mode of the set builder, `pnpm build-set --lights` (test/set-builder-lights-harness.ts): the lights
// config, the usage errors, and the problems found before a song cue is written.

useLightsWorkspace();

describe('pnpm build-set, the song cue label of the lights config', () => {
  const SHAPE = 'config/lights.json must give songCueLabel as the label of a song cue in quotes, with {n} where the number of the song goes, such as "Song {n}":';
  const NAMES = { templateShowName: 'Church Sunday template', weeklyShowNamePrefix: 'Church Sunday' };

  it.each([
    { name: 'gives no songCueLabel', config: NAMES, line: `${SHAPE} songCueLabel is missing.` },
    { name: 'gives songCueLabel as a list', config: { ...NAMES, songCueLabel: ['Song {n}'] }, line: `${SHAPE} songCueLabel is a list.` },
    { name: 'gives a songCueLabel with no {n} in it', config: { ...NAMES, songCueLabel: 'Song 1' }, line: `${SHAPE} songCueLabel holds no {n}.` },
  ])('prints one problem line without a stack, exits 1, builds no set and makes no copy when config/lights.json $name', async ({ config, line }) => {
    const workspace = await createWorkspace({ sharedLibrary: true });
    const lightsConfigPath = await lightsConfigFile(workspace, config);
    await addTemplateShow(workspace, '2026-11-10 09-00-00', 'the template show file');
    const before = await snapshotFolder(workspace.showFolder);

    const result = await runBuildSet(['grace', '--date', DATE, ...buildPaths(workspace)], { cwd: workspace.dir, lightsConfigPath });

    expect(result.stderr.trimEnd()).toBe(line);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(existsSync(projectFolder(workspace))).toBe(false);
    expect(existsSync(workspace.setManifest)).toBe(false);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });

  it('stops the lights mode on a lights config with a problem too, with the same one line, before it reads the set or connects to Eos', async () => {
    const workspace = stage();
    const lightsConfigPath = await lightsConfigFile(workspace, NAMES);
    const { eos, config } = await fakeEos(workspace);

    const result = await run(['--lights', '--date', '2027-01-03', ...lightsPaths(workspace, config)], { HOME: workspace.dir }, { cwd: workspace.dir, lightsConfigPath });

    expect(problemLine(result)).toBe(`${SHAPE} songCueLabel is missing.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.accepted()).toBe(0);
    expect(existsSync(workspace.showFolder)).toBe(false);
  });

  it('gives "Song {n}" in the repository, beside the two show names, the six colour channels and the saturation', async () => {
    expect(JSON.parse(await readFile(join(REPO_ROOT, 'config/lights.json'), 'utf8'))).toEqual({ ...NAMES, songCueLabel: 'Song {n}', colourChannels: [1, 2, 3, 16, 17, 18], saturation: 80 });
  });
});
describe('pnpm build-set, the colour channels and the saturation of the lights config', () => {
  const CHANNELS = 'config/lights.json must give colourChannels as the channels of the colour lights, a list of whole numbers from 1 with none twice, such as [1, 2, 3, 16, 17, 18]:';
  const SATURATION = 'config/lights.json must give saturation as the saturation the colour lights take, a number from 0 to 100, such as 80:';
  const GOOD = { templateShowName: 'Church Sunday template', weeklyShowNamePrefix: 'Church Sunday', songCueLabel: 'Song {n}', colourChannels: [1, 2, 3, 16, 17, 18], saturation: 80 };
  const without = (key: keyof typeof GOOD) => Object.fromEntries(Object.entries(GOOD).filter(([name]) => name !== key));

  it.each([
    { name: 'gives no colourChannels', config: without('colourChannels'), line: `${CHANNELS} colourChannels is missing.` },
    { name: 'gives colourChannels as a string', config: { ...GOOD, colourChannels: '1-3' }, line: `${CHANNELS} colourChannels is a string.` },
    { name: 'gives an empty colourChannels', config: { ...GOOD, colourChannels: [] }, line: `${CHANNELS} colourChannels is empty.` },
    { name: 'gives a channel that is no whole number', config: { ...GOOD, colourChannels: [1, 2.5] }, line: `${CHANNELS} colourChannels holds 2.5.` },
    { name: 'gives a channel 0', config: { ...GOOD, colourChannels: [0, 1] }, line: `${CHANNELS} colourChannels holds 0.` },
    { name: 'gives a channel in quotes', config: { ...GOOD, colourChannels: [1, '2'] }, line: `${CHANNELS} colourChannels holds "2".` },
    { name: 'gives a channel twice', config: { ...GOOD, colourChannels: [1, 2, 1] }, line: `${CHANNELS} colourChannels holds 1 twice.` },
    { name: 'gives no saturation', config: without('saturation'), line: `${SATURATION} saturation is missing.` },
    { name: 'gives saturation in quotes', config: { ...GOOD, saturation: '80' }, line: `${SATURATION} saturation is a string.` },
    { name: 'gives a saturation over 100', config: { ...GOOD, saturation: 120 }, line: `${SATURATION} saturation is 120.` },
    { name: 'gives a saturation under 0', config: { ...GOOD, saturation: -1 }, line: `${SATURATION} saturation is -1.` },
  ])('prints one problem line without a stack, exits 1, builds no set and makes no copy when config/lights.json $name', async ({ config, line }) => {
    const workspace = await createWorkspace({ sharedLibrary: true });
    const lightsConfigPath = await lightsConfigFile(workspace, config);
    await addTemplateShow(workspace, '2026-11-10 09-00-00', 'the template show file');
    const before = await snapshotFolder(workspace.showFolder);

    const result = await runBuildSet(['grace', '--date', DATE, ...buildPaths(workspace)], { cwd: workspace.dir, lightsConfigPath });

    expect(problemLine(result)).toBe(line);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(existsSync(projectFolder(workspace))).toBe(false);
    expect(existsSync(workspace.setManifest)).toBe(false);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });

  it('stops the lights mode on them too, with the same one line, before it reads the set or connects to Eos', async () => {
    const workspace = stage();
    const lightsConfigPath = await lightsConfigFile(workspace, { ...GOOD, saturation: 120 });
    const { eos, config } = await fakeEos(workspace);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { HOME: workspace.dir }, { cwd: workspace.dir, lightsConfigPath });

    expect(problemLine(result)).toBe(`${SATURATION} saturation is 120.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.accepted()).toBe(0);
    expect(existsSync(workspace.showFolder)).toBe(false);
  });
});

describe('pnpm build-set --lights, its usage errors', { timeout: 30_000 }, () => {
  // A connections config path in the workspace that names no file: each of these runs stops before it reads one.
  const paths = (workspace: Workspace) => lightsPaths(workspace, join(workspace.dir, 'no-connections.json'));

  it.each([
    { name: 'a song name', args: ['--lights', 'grace'], problem: '--lights labels the song cues of the set built for the date and takes no song name, not "grace".' },
    { name: '--plan', args: ['--lights', '--plan'], problem: '--lights takes only --date, --output-root, --show-folder, --connections-config, --dev and --playlist, not --plan.' },
    { name: '--library', args: ['--lights', '--library', 'songs'], problem: '--lights takes only --date, --output-root, --show-folder, --connections-config, --dev and --playlist, not --library.' },
    { name: '--replace', args: ['--lights', '--replace', 'a set folder'], problem: '--lights takes only --date, --output-root, --show-folder, --connections-config, --dev and --playlist, not --replace.' },
    { name: '--set-manifest', args: ['--lights', '--set-manifest', 'set-manifest.json'], problem: '--lights takes only --date, --output-root, --show-folder, --connections-config, --dev and --playlist, not --set-manifest.' },
    { name: '--pad', args: ['--lights', '--pad', '1'], problem: '--lights takes only --date, --output-root, --show-folder, --connections-config, --dev and --playlist, not --pad.' },
    { name: 'a --date that is no date', args: ['--lights', '--date', '2026-02-30'], problem: '--date must be a real date written YYYY-MM-DD, not 2026-02-30.' },
    { name: 'a --playlist that names no playlist', args: ['--lights', '--playlist', ''], problem: "--playlist names no playlist. Give it the playlist's name: --playlist <name>." },
    { name: 'a --playlist of spaces alone', args: ['--lights', '--playlist', '  '], problem: "--playlist names no playlist. Give it the playlist's name: --playlist <name>." },
    { name: '--dev beside --connections-config', args: ['--lights', '--dev'], problem: '--dev and --connections-config both name the connections config. Give one.' },
  ])('stops on $name with one line and the usage text, exit 2, and prints nothing else', async ({ args, problem }) => {
    const workspace = stage();

    const result = await run([...args, ...paths(workspace)]);

    expect(result.stderr.startsWith(`${problem}\n\nUsage:`), result.stderr).toBe(true);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(existsSync(workspace.showFolder)).toBe(false);
  });

  // Each other mode is found first, so it stops on --lights with its own line, as it stops on any flag it does not take.
  // These runs cannot name --connections-config, which each mode would stop on first, being earlier in the flags' order.
  // The lights mode never starts in them, and with HOME as the workspace its default connections config is a path in the
  // workspace that names no file.
  it.each([
    { mode: '--list', args: ['--list'], problem: '--list takes only --library, --pads, --date, --replace and --output-root, not --lights.' },
    {
      mode: '--plan --list',
      args: ['--plan', '--list'],
      problem: '--plan --list takes only --library, --pads, --template, --date, --service-type, --plan-id, --skip, --overlap, --pad, --gap, --replace and --output-root, not --lights.',
    },
    { mode: '--skeleton', args: ['--skeleton', 'grace'], problem: '--skeleton takes only --library and --pads, not --lights.' },
    { mode: '--plan --skeleton', args: ['--plan', '--skeleton'], problem: '--plan --skeleton takes only --library, --pads, --date, --service-type, --plan-id and --skip, not --lights.' },
  ])('is no flag of $mode, which stops on it with its own usage message, exit 2', async ({ args, problem }) => {
    const workspace = stage();

    const result = await run([...args, '--lights', '--library', workspace.library], { PCO_ENV: join(workspace.dir, 'pco.env') });

    expect(result.stderr.startsWith(`${problem}\n\nUsage:`), result.stderr).toBe(true);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
  });

  it('stops a build that names a playlist, which only the lights mode reads: --playlist needs --lights', async () => {
    const workspace = stage();

    const result = await run(['grace', '--date', '2026-12-06', ...buildPaths(workspace), '--playlist', 'November 15, 2026']);

    expect(result.stderr.startsWith('--playlist needs --lights.\n\nUsage:'), result.stderr).toBe(true);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(existsSync(projectFolder(workspace, '2026-12-06'))).toBe(false);
  });

  it('stops a build that names the Dev connections config, which only the lights mode reads: --dev needs --lights', async () => {
    const workspace = stage();

    const result = await run(['grace', '--date', '2026-12-06', ...buildPaths(workspace), '--dev']);

    expect(result.stderr.startsWith('--dev needs --lights.\n\nUsage:'), result.stderr).toBe(true);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(existsSync(projectFolder(workspace, '2026-12-06'))).toBe(false);
  });

  it('stops a build that names a connections config, which only the lights mode reads: --connections-config needs --lights', async () => {
    const workspace = stage();

    const result = await run(['grace', '--date', '2026-12-06', ...buildPaths(workspace), '--connections-config', join(workspace.dir, 'no-connections.json')]);

    expect(result.stderr.startsWith('--connections-config needs --lights.\n\nUsage:'), result.stderr).toBe(true);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(existsSync(projectFolder(workspace, '2026-12-06'))).toBe(false);
  });
});

describe('pnpm build-set --lights, a date with no set to read', { timeout: 30_000 }, () => {
  // A Sunday no test builds a set for.
  const NO_SET = '2027-01-03';

  it.each([
    {
      name: 'has no set built for it',
      set: async () => {},
      line: (path: string) => `The lights step is not done: no set is built for 2027-01-03, since ${path} is not there. Build the set, then run the lights step again.`,
    },
    {
      name: 'has a set that is no Live set',
      set: async (path: string) => {
        await mkdir(join(path, '..'), { recursive: true });
        await writeFile(path, 'not a Live set\n');
      },
      line: (path: string) => ({ start: `The lights step is not done: the set built for 2027-01-03, ${path}, cannot be read: ` }),
    },
    {
      // The template project is a Live set with no locators.
      name: 'has a set with no song in it',
      set: async (path: string) => {
        await mkdir(join(path, '..'), { recursive: true });
        await cp(shared.template, path);
      },
      line: (path: string) => `The lights step is not done: the set built for 2027-01-03, ${path}, holds no song: none of its locators reads as "<song number> - <section name>".`,
    },
  ])('says so in one line, exits 1, connects to no Eos and leaves the show folder as it was when the date $name', async ({ set, line }) => {
    const workspace = { ...stage(), outputRoot: join(shared.dir, `Sets ${stages}`) };
    const path = setPath(workspace, NO_SET);
    expect(path).toBe(join(workspace.outputRoot, '2027-01-03 Sunday/2027-01-03 Sunday.als'));
    await set(path);
    await addTemplateShow(workspace, '2026-11-10 09-00-00', 'the template show file');
    await addWeeklyShow(workspace, NO_SET, '2026-12-30 20-00-00', 'the weekly show file');
    const before = await snapshotFolder(workspace.showFolder);
    const { eos, config } = await fakeEos(workspace);

    const result = await run(['--lights', '--date', NO_SET, ...lightsPaths(workspace, config)]);

    const expected = line(path);
    if (typeof expected === 'string') expect(problemLine(result)).toBe(expected);
    else expect(problemLine(result).startsWith(expected.start) && problemLine(result).length > expected.start.length + 1, result.stderr).toBe(true);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.accepted()).toBe(0);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });
});

describe('pnpm build-set --lights, the connections config it reads with no --connections-config', { timeout: 30_000 }, () => {
  // HOME is a folder of the test's own, whose settings folder holds the Production, the Dev and the old connections.json
  // config, each naming no Eos. The one problem line names the file the run read.
  it.each([
    { name: 'the Production one with no flag', flags: [], file: 'connections-production.json' },
    { name: 'the Dev one with --dev', flags: ['--dev'], file: 'connections-dev.json' },
  ])('reads $name from the settings folder', async ({ flags, file }) => {
    const workspace = stage();
    const home = join(workspace.dir, `home ${stages}`);
    const settings = join(home, 'Library', 'Application Support', 'setlist-controller');
    await mkdir(settings, { recursive: true });
    for (const name of ['connections-production.json', 'connections-dev.json', 'connections.json']) await writeFile(join(settings, name), '{ "targets": {} }\n');

    const result = await run(['--lights', '--date', DATE, '--output-root', workspace.outputRoot, '--show-folder', workspace.showFolder, ...flags], { HOME: home });

    expect(problemLine(result)).toBe(`The lights step is not done: the connections config file ${join(settings, file)} names no Eos to connect to: it has no "eos" section under "targets".`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
  });
});

describe('pnpm build-set --lights, a connections config that names no Eos', { timeout: 30_000 }, () => {
  const NO_EOS = 'names no Eos to connect to:';

  // Every file names the fake Eos's port, never Eos's own 3032, so a run that connected after all would reach the fake.
  it.each([
    { name: 'is not there', file: undefined, reason: 'the file is not there.' },
    { name: 'is not JSON', file: (port: number) => `{ "targets": { "eos": { "host": "127.0.0.1", "port": ${port}, "cueList": 1, } } }\n`, reason: /^The connections config file at .* is not valid JSON: \S/ },
    {
      name: 'has no "targets" object',
      file: (port: number) => `{ "eos": { "host": "127.0.0.1", "port": ${port}, "cueList": 1 } }\n`,
      reason: 'The connections config file needs a "targets" object, such as { "targets": { "propresenter": { ... } } }.',
    },
    { name: 'has no "eos" section', file: (port: number) => `{ "targets": { "lights": { "host": "127.0.0.1", "port": ${port}, "cueList": 1 } } }\n`, reason: 'it has no "eos" section under "targets".' },
    { name: 'has an "eos" section that is no object', file: (port: number) => `{ "targets": { "eos": ${port} } }\n`, reason: 'The "eos" section needs to be an object, such as { ... }.' },
    {
      name: 'has an "eos" section the server would not take, with cue list 0',
      file: (port: number) => `{ "targets": { "eos": { "host": "127.0.0.1", "port": ${port}, "cueList": 0 } } }\n`,
      reason: 'The lights\' "cueList" must be the number of the cue list to follow, a whole number such as 1.',
    },
  ])('says so in one line that names the file, exits 1, connects to no Eos and writes nothing when the file $name', async ({ file, reason }) => {
    const workspace = stage();
    await addTemplateShow(workspace, '2026-11-10 09-00-00', 'the template show file');
    const before = await snapshotFolder(workspace.showFolder);
    const { eos } = await fakeEos(workspace);
    const config = join(workspace.dir, `connections ${stages}.json`);
    if (file !== undefined) await writeFile(config, file(eos.port));

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    const start = `The lights step is not done: the connections config file ${config} ${NO_EOS} `;
    const line = problemLine(result);
    expect(line.startsWith(start), line).toBe(true);
    if (typeof reason === 'string') expect(line.slice(start.length)).toBe(reason);
    else expect(line.slice(start.length)).toMatch(reason);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.accepted()).toBe(0);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });
});

describe('pnpm build-set --lights, a date with no weekly show file yet', { timeout: 30_000 }, () => {
  it('makes the weekly show file from the template show file as the build does, names it and the three steps, and says in one line that the lights step is not done until it is open, exit 1, with nothing sent to Eos', async () => {
    const workspace = stage();
    const template = await addTemplateShow(workspace, '2026-11-10 09-00-00', showBytes('the template show file'));
    // A weekly show file of another Sunday is none of this date's.
    const other = await addWeeklyShow(workspace, TWO_SONGS, '2026-10-20 20-00-00', showBytes('the show of another Sunday'));
    const { eos, config } = await fakeEos(workspace);
    eos.setShow(CHURCH_SHOW);
    eos.setShowPath(other);

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    const made = (await readdir(workspace.showFolder)).filter((name) => ![basename(template), basename(other)].includes(name));
    expect(made).toHaveLength(1);
    const [weekly = ''] = made;
    expect(weekly).toMatch(/^Church Sunday 2026-10-18 \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}\.esf3d$/);
    expect((await readFile(join(workspace.showFolder, weekly))).equals(showBytes('the template show file'))).toBe(true);
    expect(result.stdout).toBe([`Weekly show file: ${join(workspace.showFolder, weekly)}`, `Open it in ETCnomad: File, Open; ${weekly}; OK.`, ''].join('\n'));
    expect(problemLine(result)).toBe('The lights step is not done: the weekly show file for 2026-10-18 was made just now, so it is not the show open in Eos. Open it, then run the lights step again.');
    expect(result.code).toBe(1);
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.saves()).toBe(0);
  });

  it.each([
    { name: 'holds no template show file either', showFolder: async (workspace: Workspace) => void (await addShowFile(workspace, 'Church Sunday 2026-11-08', '2026-11-12 14-10-52', showBytes('the church show'))) },
    { name: 'is not there', showFolder: async () => {} },
  ])('makes nothing and says in one line that no template show file was found, exit 1, when the show folder $name', async ({ showFolder }) => {
    const workspace = stage();
    await showFolder(workspace);
    const before = await snapshotFolder(workspace.showFolder);
    const { eos, config } = await fakeEos(workspace);

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    expect(problemLine(result)).toBe(`The lights step is not done: no template show file named "Church Sunday template" was found in ${workspace.showFolder}.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.accepted()).toBe(0);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });

  it('says in one line that names the show folder and the cause, exit 1, when the show folder is a file', async () => {
    const workspace = stage();
    await writeFile(workspace.showFolder, 'a file where the show folder should be\n');
    const { eos, config } = await fakeEos(workspace);

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    const start = `The lights step is not done: the weekly show file for 2026-10-18 cannot be found or made in ${workspace.showFolder}: `;
    const line = problemLine(result);
    expect(line.startsWith(start) && line.endsWith('.'), line).toBe(true);
    expect(line.slice(start.length)).toContain('ENOTDIR');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.accepted()).toBe(0);
    expect(await readFile(workspace.showFolder, 'utf8')).toBe('a file where the show folder should be\n');
  });
});

describe('pnpm build-set --lights, an Eos that does not answer', { timeout: 30_000 }, () => {
  it.each([
    { name: 'refuses the connection, as a Mac with ETCnomad closed does', refusing: true, env: {} },
    // The time limit is 3 seconds; EOS_TIMEOUT_MS makes it short for the test.
    { name: 'takes the connection and sends nothing', refusing: false, env: { EOS_TIMEOUT_MS: '300' } },
  ])('says in one line that the lights step is not done and that Eos at its address did not answer, exit 1, when Eos $name', async ({ refusing, env }) => {
    const workspace = stage();
    const weekly = await addWeeklyShow(workspace, DATE, '2026-10-15 20-00-00', showBytes('the weekly show file'));
    const before = await snapshotFolder(workspace.showFolder);
    const { eos, config } = await fakeEos(workspace, { refusing });
    eos.setShow(CHURCH_SHOW);
    eos.setShowPath(weekly);
    eos.silence();

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)], env);

    expect(problemLine(result)).toBe(`The lights step is not done: Eos at 127.0.0.1:${eos.port} did not answer.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.received).toEqual([]);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });
});

describe('pnpm build-set --lights, another show open in Eos', { timeout: 30_000 }, () => {
  it.each([
    {
      name: 'a show of another name',
      open: (workspace: Workspace) => addShowFile(workspace, 'Church Sunday 2026-11-08', '2026-11-12 14-10-52', showBytes('the church show')),
    },
    {
      name: 'an older weekly show file of the same date',
      open: (workspace: Workspace) => addWeeklyShow(workspace, DATE, '2026-10-15 20-00-00', showBytes('the weekly show file as the build made it')),
    },
    {
      name: 'the weekly show file of another Sunday',
      open: (workspace: Workspace) => addWeeklyShow(workspace, TWO_SONGS, '2026-10-16 21-00-00', showBytes('the show of another Sunday')),
    },
  ])('writes nothing, names the open show in one line, exit 1, and names the newest weekly show file and the three steps, with $name open', async ({ open }) => {
    const workspace = stage();
    const opened = await open(workspace);
    const newest = await addWeeklyShow(workspace, DATE, '2026-10-16 08-30-00', showBytes('the weekly show file as Eos saved it'));
    const before = await snapshotFolder(workspace.showFolder);
    const { eos, pro } = await fakeEos(workspace);
    // The server's connections config holds more than the lights and ProPresenter: the mode reads those two sections alone.
    const config = await writeConnectionsConfig(workspace, eos.port, pro.port, { atem: { host: '127.0.0.1' } });
    eos.setShow(CHURCH_SHOW);
    eos.setShowPath(opened);

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    expect(problemLine(result)).toBe(
      `The lights step is not done: the show open in Eos is ${opened}, not the weekly show file for 2026-10-18. Open the weekly show file, then run the lights step again.`,
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe([`Weekly show file: ${newest}`, 'Open it in ETCnomad: File, Open; Church Sunday 2026-10-18 2026-10-16 08-30-00.esf3d; OK.', ''].join('\n'));
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.saves()).toBe(0);
    expect(pro.requests).toEqual([]);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });

  it.each([
    { name: 'an older lower-case save beside a newer capitalised save', olderPrefix: `church sunday ${DATE}`, newestPrefix: `Church Sunday ${DATE}` },
    { name: 'an older capitalised save beside a newer lower-case save', olderPrefix: `Church Sunday ${DATE}`, newestPrefix: `church sunday ${DATE}` },
  ])('picks the weekly show file with the latest save time, keeps its name on disk, and writes nothing when $name is open', async ({ olderPrefix, newestPrefix }) => {
    const workspace = stage();
    const older = await addShowFile(workspace, olderPrefix, '2026-10-15 20-00-00', showBytes('the older weekly show file'));
    const newest = await addShowFile(workspace, newestPrefix, '2026-10-16 08-30-00', showBytes('the newer weekly show file'));
    await addShowFile(workspace, `church sunday ${TWO_SONGS}`, '2026-10-17 09-00-00', showBytes('another week in lower case'));
    const before = await snapshotFolder(workspace.showFolder);
    const { eos, pro, config } = await fakeEos(workspace);
    eos.setShow(CHURCH_SHOW);
    eos.setShowPath(older);

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    expect(problemLine(result)).toBe(
      `The lights step is not done: the show open in Eos is ${older}, not the weekly show file for ${DATE}. Open the weekly show file, then run the lights step again.`,
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe([`Weekly show file: ${newest}`, `Open it in ETCnomad: File, Open; ${basename(newest)}; OK.`, ''].join('\n'));
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.saves()).toBe(0);
    expect(pro.requests).toEqual([]);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });
});

describe('pnpm build-set --lights, a command line that does not read LIVE', { timeout: 30_000 }, () => {
  it('writes nothing and says in one line what the command line reads, exit 1', async () => {
    const { workspace, eos, config } = await withShowOpen(DATE, CHURCH_SHOW);
    // The line the Cue List Index left on the command line on 2026-11-02 (test/fixtures/eos/README.md).
    eos.setCommandLine('BLIND: Cue  1 / : Cue 1 / Back From First Wrap #');
    const before = await snapshotFolder(workspace.showFolder);

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    expect(problemLine(result)).toBe(
      'The lights step is not done: the command line in Eos does not read LIVE, it reads "BLIND: Cue  1 / : Cue 1 / Back From First Wrap #". Put Eos in Live, then run the lights step again.',
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.saves()).toBe(0);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });
});

describe('pnpm build-set --lights, a cue list with no cue for a song', { timeout: 30_000 }, () => {
  const relabelled = (labels: Record<string, string>) => CHURCH_SHOW.map((cue) => ({ ...cue, label: labels[cue.number] ?? cue.label }));

  it.each([
    {
      name: 'no cue labelled "Song 1"',
      show: relabelled({ '1': 'Opener' }),
      line: 'The lights step is not done: cue list 1 has no cue labelled "Song 1" (song 1, This Is Amazing Grace).',
    },
    {
      // A gap: song 3 has a cue, so song 2 is no song past the last song cue, and no copy would keep the songs in order.
      name: 'a cue for songs 1 and 3 and none for song 2',
      show: relabelled({ '11': 'Interlude' }),
      line: 'The lights step is not done: cue list 1 has no cue labelled "Song 2" (song 2, Great Are You Lord).',
    },
    {
      name: 'no song cue at all',
      show: relabelled({ '1': '', '11': 'Song 22', '22': 'Song' }),
      line: 'The lights step is not done: cue list 1 has no cue labelled "Song 1" (song 1, This Is Amazing Grace), "Song 2" (song 2, Great Are You Lord) or "Song 3" (song 3, Goodness of God).',
    },
  ])('writes no label, not even of a song that has a cue, copies no cue, and says in one line which is missing, exit 1, with $name', async ({ show, line }) => {
    const { workspace, eos, pro, config } = await withShowOpen(DATE, show);
    const before = await snapshotFolder(workspace.showFolder);

    const result = await run(['--lights', '--date', DATE, ...lightsPaths(workspace, config)]);

    expect(problemLine(result)).toBe(line);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(show);
    expect(eos.saves()).toBe(0);
    expect(pro.requests).toEqual([]);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });
});

describe('pnpm build-set --lights, a connections config that names no ProPresenter', { timeout: 30_000 }, () => {
  it.each([
    { name: 'has no "propresenter" section', section: undefined, reason: 'it has no "propresenter" section under "targets".' },
    { name: 'has a "propresenter" section the server would not take, with no host', section: { port: 50001 }, reason: 'ProPresenter\'s "host" must be its address, such as "192.168.10.50".' },
  ])('says so in one line that names the file, exits 1, connects to neither and writes nothing when the file $name', async ({ section, reason }) => {
    const workspace = stage();
    await addTemplateShow(workspace, '2026-11-10 09-00-00', 'the template show file');
    const before = await snapshotFolder(workspace.showFolder);
    const { eos, pro } = await fakeEos(workspace);
    const config = join(workspace.dir, `connections ${stages}.json`);
    await writeFile(config, `${JSON.stringify({ targets: { eos: { host: '127.0.0.1', port: eos.port, cueList: 1 }, ...(section === undefined ? {} : { propresenter: section }) } })}\n`);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(problemLine(result)).toBe(`The lights step is not done: the connections config file ${config} names no ProPresenter to connect to: ${reason}`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.accepted()).toBe(0);
    expect(pro.requests).toEqual([]);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });
});
