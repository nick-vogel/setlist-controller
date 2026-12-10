import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { outputOf, type ScriptResult } from './package-script.ts';
import { madeUpChart, startPlanningCenter, type PatchAnswer, type PlanningCenter } from './planning-center-fake.ts';

// The pco-charts skill's tool, .claude/skills/pco-charts/pco-charts.ts: it finds the plan as the build does, saves every
// arrangement of the plan exactly before it writes one, and reports a write Planning Center did not keep. Each test runs
// it against the fake Planning Center, with HOME in a folder of its own, so its backups land there and nothing reaches
// the real API or the real token. The fake's answers to a PATCH are made up, not recorded: whether Planning Center keeps
// a write is seen only against the real API, in the kept or NOT kept line the tool prints after each write.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const TOOL = join(REPO_ROOT, '.claude/skills/pco-charts/pco-charts.ts');
const CLIENT_ID = 'fake-client-id-3f9a';
const SECRET = 'fake-secret-b71c';

// The recorded Phase 0 plan: WELCOME HOME, Yes And Amen and Fall Like Rain, each arrangement with an order and the
// fake's made-up chart.
const PHASE_0 = '2027-01-03';
const YES_AND_AMEN_ARRANGEMENT = '21716143';
const YES_AND_AMEN_WRITE = `/songs/18971407/arrangements/${YES_AND_AMEN_ARRANGEMENT}`;
const YES_AND_AMEN_ORDER = ['Intro', 'Verse 1', 'Vamp', 'Chorus', 'Tag', 'Interlude', 'Verse 2', 'Vamp', 'Chorus', 'Tag', 'Chorus', 'Tag', 'Instrumental', 'Vamp', 'Bridge', 'Bridge', 'Chorus', 'Chorus', 'Tag', 'Tag', 'Ending'];
const CHART = 'VERSE 1\n[G]Words\n';

const fakes: PlanningCenter[] = [];
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

type Setup = { fake: PlanningCenter; home: string; folder: string; chart: string; run: (args: string[], env?: NodeJS.ProcessEnv) => Promise<ScriptResult> };

// A fake Planning Center, a folder with a token file and a chart file in it, and a home folder, and the tool run
// against them.
async function setUp(answerPatch?: PatchAnswer): Promise<Setup> {
  const fake = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET, ...(answerPatch ? { answerPatch } : {}) });
  fakes.push(fake);
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  const folder = await mkdtemp(join(REPO_ROOT, 'dist/pco-charts-'));
  folders.push(folder);
  const token = join(folder, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const chart = join(folder, 'yes-and-amen.chart');
  await writeFile(chart, CHART);
  const home = join(folder, 'home');
  await mkdir(home);
  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    outputOf(spawn(process.execPath, [TOOL, ...args], { cwd: REPO_ROOT, env: { ...process.env, HOME: home, PCO_API_BASE: fake.base, PCO_ENV: token, ...env } }));
  return { fake, home, folder, chart, run };
}

const writes = (fake: PlanningCenter) => fake.requests.filter(({ method }) => method !== 'GET');
const sent = (fake: PlanningCenter) => writes(fake).map(({ path, body }) => ({ path, body: JSON.parse(body ?? '') as unknown }));
const arrangementWrite = (attributes: unknown) => ({ path: YES_AND_AMEN_WRITE, body: { data: { type: 'Arrangement', id: YES_AND_AMEN_ARRANGEMENT, attributes } } });

type Held = { chord_chart: string | null; chord_chart_key: string | null; sequence: string[] };
type Backup = { date: string; serviceType: string; planId?: string; songs: { title: string; songId: string; arrangementId: string; held: Held }[] };

async function backups(home: string): Promise<Backup[]> {
  const folder = join(home, 'Library/Application Support/setlist-controller/chart-backups');
  const files = await readdir(folder).catch(() => []);
  return Promise.all(files.map(async (file) => JSON.parse(await readFile(join(folder, file), 'utf8')) as Backup));
}

describe('pco-charts', () => {
  it('shows each plan song with its chart and order, and writes nothing', async () => {
    const { fake, home, run } = await setUp();

    const result = await run(['show', '--date', PHASE_0]);

    const { chord_chart: chart, chord_chart_key: key } = madeUpChart(YES_AND_AMEN_ARRANGEMENT);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(`Yes And Amen | key ${key} | chart ${chart.length} characters\n  order: ${YES_AND_AMEN_ORDER.join(', ')}\n`);
    expect(writes(fake)).toEqual([]);
    expect(await backups(home)).toEqual([]);
  });

  it("writes a chart and its key to the song's arrangement, after saving every arrangement of the plan exactly", async () => {
    const { fake, home, chart, run } = await setUp();

    const result = await run(['chart', 'yes and amen', chart, 'G', '--date', PHASE_0]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key G');
    expect(sent(fake)).toEqual([arrangementWrite({ chord_chart: CHART, chord_chart_key: 'G' })]);
    const [saved] = await backups(home);
    expect(saved?.date).toBe(PHASE_0);
    expect(saved?.serviceType).toBe('Service');
    expect(saved?.songs.map(({ title, songId, arrangementId, held: { chord_chart, chord_chart_key } }) => ({ title, songId, arrangementId, chord_chart, chord_chart_key }))).toEqual(
      [
        ['WELCOME HOME', '30967094', '36313264'],
        ['Yes And Amen', '18971407', YES_AND_AMEN_ARRANGEMENT],
        ['Fall Like Rain', '30958360', '36302201'],
      ].map(([title = '', songId = '', arrangementId = '']) => ({ title, songId, arrangementId, ...madeUpChart(arrangementId) })),
    );
    expect(saved?.songs[1]?.held.sequence).toEqual(YES_AND_AMEN_ORDER);
  });

  it('writes an order of the sections named', async () => {
    const { fake, run } = await setUp();

    const result = await run(['order', 'Yes And Amen', 'Intro', 'Verse 1', 'Ending', '--date', PHASE_0]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key none | order Intro, Verse 1, Ending');
    expect(sent(fake)).toEqual([arrangementWrite({ sequence: ['Intro', 'Verse 1', 'Ending'] })]);
  });

  it("restores a song to the arrangement its backup names, with the backup's plan, an empty chart, no key and no order included", async () => {
    const { fake, folder, run } = await setUp();
    const backup = join(folder, 'backup.json');
    // An arrangement the plan no longer links, as after the plan item moved to another arrangement of the song.
    const held = { chord_chart: null, chord_chart_key: null, sequence: [] };
    await writeFile(backup, JSON.stringify({ date: PHASE_0, serviceType: 'Service', songs: [{ title: 'Yes And Amen', songId: '18971407', arrangementId: '555', held }] }));

    const result = await run(['restore', backup, 'Yes And Amen']);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key none | order none');
    expect(sent(fake)).toEqual([{ path: '/songs/18971407/arrangements/555', body: { data: { type: 'Arrangement', id: '555', attributes: held } } }]);
  });

  it('takes no plan option on restore, exit 2, since the backup names its plan', async () => {
    const { fake, folder, run } = await setUp();

    const result = await run(['restore', join(folder, 'backup.json'), 'Yes And Amen', '--date', PHASE_0]);

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^restore takes the plan options of its backup, and no others\./);
    expect(fake.requests).toEqual([]);
  });

  it('exits 1 and says NOT kept when Planning Center answers with something other than what it was sent, keeping the backup', async () => {
    const { home, chart, run } = await setUp(() => ({ status: 200, body: { data: { type: 'Arrangement', id: YES_AND_AMEN_ARRANGEMENT, attributes: { chord_chart: 'Other words', chord_chart_key: 'G' } } } }));

    const result = await run(['chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0]);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain('Yes And Amen: NOT kept');
    expect(await backups(home)).toHaveLength(1);
  });

  describe('a write that fails exits 1 with one line, keeping the backup', () => {
    // The folder of the test running now, for the token file a problem names.
    let folder = '';
    const cases: { name: string; answer: PatchAnswer; env?: NodeJS.ProcessEnv; line: (base: string) => string }[] = [
      { name: 'a status that is not ok', answer: () => ({ status: 422, body: { errors: [{ status: '422' }] } }), line: () => `Planning Center answered 422 to PATCH ${YES_AND_AMEN_WRITE}.` },
      {
        name: 'a refused token',
        answer: () => ({ status: 401, body: { errors: [{ status: '401' }] } }),
        line: () => `Planning Center refused the token in ${join(folder, 'pco.env')}. Make a new personal access token, put it in that file, and write it again.`,
      },
      {
        name: 'no answer within the timeout',
        answer: () => ({ hang: true }),
        env: { PCO_TIMEOUT_MS: '500' },
        line: (base) => `Planning Center at ${base} did not answer within 0.5 seconds. Write it while this Mac is on the internet, before it joins the stage network.`,
      },
      {
        name: 'a dropped connection',
        answer: () => ({ drop: true }),
        line: (base) => `Cannot reach Planning Center at ${base}. Write it while this Mac is on the internet, before it joins the stage network.`,
      },
      {
        name: 'an answer that cannot be read, which says the write may have landed',
        answer: () => ({ status: 200, raw: 'not json' }),
        line: () => `Planning Center sent an answer to PATCH ${YES_AND_AMEN_WRITE} that cannot be read. The write may have landed, so read the arrangement again before writing it.`,
      },
      {
        name: 'an answer with no arrangement in it, which says the write may have landed',
        answer: () => ({ status: 200, body: { data: null } }),
        line: () => `Planning Center sent an answer to PATCH ${YES_AND_AMEN_WRITE} that cannot be read. The write may have landed, so read the arrangement again before writing it.`,
      },
    ];
    for (const { name, answer, env, line } of cases) {
      it(name, async () => {
        const setup = await setUp(answer);
        folder = setup.folder;

        const result = await setup.run(['chart', 'Yes And Amen', setup.chart, 'G', '--date', PHASE_0], env);

        expect(result.code).toBe(1);
        expect(result.stderr).toBe(`${line(setup.fake.base)}\n`);
        expect(await backups(setup.home)).toHaveLength(1);
      });
    }
  });

  describe('writes nothing', () => {
    it('when the backup cannot be saved', async () => {
      const { fake, home, chart, run } = await setUp();
      // A file where the backup's folder has to go.
      await writeFile(join(home, 'Library'), '');

      const result = await run(['chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0]);

      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/^Nothing was written: the backup could not be saved, /);
      expect(writes(fake)).toEqual([]);
    });

    it('when the chart file cannot be read', async () => {
      const { fake, home, folder, run } = await setUp();

      const result = await run(['chart', 'Yes And Amen', join(folder, 'missing.chart'), 'G', '--date', PHASE_0]);

      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/^Nothing was written: ENOENT/);
      expect(writes(fake)).toEqual([]);
      expect(await backups(home)).toEqual([]);
    });

    it('when the backup to restore is not JSON', async () => {
      const { fake, folder, run } = await setUp();
      const backup = join(folder, 'not-json.json');
      await writeFile(backup, 'not json');

      const result = await run(['restore', backup, 'Yes And Amen']);

      expect(result.code).toBe(1);
      expect(result.stderr.startsWith(`Nothing was written: ${backup} cannot be read as a backup, `), result.stderr).toBe(true);
      expect(writes(fake)).toEqual([]);
    });

    it('when the backup to restore lacks a field a saved backup has', async () => {
      const { fake, folder, run } = await setUp();
      const backup = join(folder, 'no-chart.json');
      // A song with no chord_chart, which a write would leave out, so the restore would be partial.
      const held = { chord_chart_key: null, sequence: [] };
      await writeFile(backup, JSON.stringify({ date: PHASE_0, serviceType: 'Service', songs: [{ title: 'Yes And Amen', songId: '18971407', arrangementId: '21716143', held }] }));

      const result = await run(['restore', backup, 'Yes And Amen']);

      expect(result.code).toBe(1);
      expect(result.stderr).toBe(`Nothing was written: ${backup} is no backup this tool saved.\n`);
      expect(writes(fake)).toEqual([]);
    });

    it('when the backup to restore holds no such song', async () => {
      const { fake, folder, run } = await setUp();
      const backup = join(folder, 'other-song.json');
      const held = { chord_chart: null, chord_chart_key: null, sequence: [] };
      await writeFile(backup, JSON.stringify({ date: PHASE_0, serviceType: 'Service', songs: [{ title: 'Fall Like Rain', songId: '30958360', arrangementId: '36302201', held }] }));

      const result = await run(['restore', backup, 'Yes And Amen']);

      expect(result.code).toBe(1);
      expect(result.stderr).toBe(`Nothing was written: ${backup} holds no song "Yes And Amen".\n`);
      expect(writes(fake)).toEqual([]);
    });

    it('when a --plan-id is no plan on the date, since it finds the plan as the build does', async () => {
      const { fake, run } = await setUp();

      const result = await run(['order', 'Yes And Amen', 'Intro', '--date', PHASE_0, '--plan-id', '1']);

      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/^--plan-id 1 is not a "Service" plan on 2027-01-03\./);
      expect(writes(fake)).toEqual([]);
    });

    it('for a song the plan does not have', async () => {
      const { fake, home, run } = await setUp();

      const result = await run(['order', 'Goodness of God', 'Intro', '--date', PHASE_0]);

      expect(result.code).toBe(1);
      expect(result.stderr).toBe(`The ${PHASE_0} plan has no song "Goodness of God". Its songs are WELCOME HOME, Yes And Amen, Fall Like Rain.\n`);
      expect(writes(fake)).toEqual([]);
      expect(await backups(home)).toEqual([]);
    });

    it('and asks nothing of Planning Center on a date that is not real, exit 2, as the build', async () => {
      const { fake, run } = await setUp();

      const result = await run(['show', '--date', '2027-02-30']);

      expect(result.code).toBe(2);
      expect(result.stderr).toMatch(/^--date must be a real date written YYYY-MM-DD, not 2027-02-30\./);
      expect(fake.requests).toEqual([]);
    });

    it('and asks nothing of Planning Center on an empty --plan-id, exit 2, as the build', async () => {
      const { fake, run } = await setUp();

      const result = await run(['show', '--date', PHASE_0, '--plan-id=']);

      expect(result.code).toBe(2);
      expect(result.stderr).toMatch(/^--plan-id names no plan\./);
      expect(fake.requests).toEqual([]);
    });

    it.each([
      ['an option it does not take', ['show', '--nope'], '--nope'],
      ['a --date with no value', ['show', '--date'], '--date'],
    ])('and asks nothing of Planning Center on %s, exit 2 with one line naming it and the usage line', async (_name, args, option) => {
      const { fake, run } = await setUp();

      const result = await run(args);

      expect(result.code).toBe(2);
      const [problem, usage] = result.stderr.split('\n\n');
      expect(problem).toContain(option);
      expect(problem).not.toContain('\n');
      expect(usage).toMatch(/^Usage, from the repo root:/);
      expect(fake.requests).toEqual([]);
    });
  });
});
