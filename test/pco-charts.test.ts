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

type Backup = { date: string; songs: { title: string; chord_chart: string | null; chord_chart_key: string | null; sequence: string[] }[] };

// The backups the tool saved under `home`.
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
    expect(saved?.songs.map(({ title, chord_chart, chord_chart_key }) => ({ title, chord_chart, chord_chart_key }))).toEqual(
      [
        ['WELCOME HOME', '36313264'],
        ['Yes And Amen', YES_AND_AMEN_ARRANGEMENT],
        ['Fall Like Rain', '36302201'],
      ].map(([title = '', id = '']) => ({ title, ...madeUpChart(id) })),
    );
    expect(saved?.songs[1]?.sequence).toEqual(YES_AND_AMEN_ORDER);
  });

  it('writes an order of the sections named', async () => {
    const { fake, run } = await setUp();

    const result = await run(['order', 'Yes And Amen', 'Intro', 'Verse 1', 'Ending', '--date', PHASE_0]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key none | order Intro, Verse 1, Ending');
    expect(sent(fake)).toEqual([arrangementWrite({ sequence: ['Intro', 'Verse 1', 'Ending'] })]);
  });

  it("restores a song from a backup on the backup's own date, an empty chart, no key and no order included", async () => {
    const { fake, folder, run } = await setUp();
    const backup = join(folder, 'backup.json');
    await writeFile(backup, JSON.stringify({ date: PHASE_0, songs: [{ title: 'Yes And Amen', chord_chart: null, chord_chart_key: null, sequence: [] }] }));

    const result = await run(['restore', backup, 'Yes And Amen']);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key none | order none');
    expect(sent(fake)).toEqual([arrangementWrite({ chord_chart: null, chord_chart_key: null, sequence: [] })]);
  });

  it('exits 1 and says NOT kept when Planning Center answers with something other than what it was sent, keeping the backup', async () => {
    const { home, chart, run } = await setUp(() => ({ status: 200, body: { data: { type: 'Arrangement', id: YES_AND_AMEN_ARRANGEMENT, attributes: { chord_chart: 'Other words', chord_chart_key: 'G' } } } }));

    const result = await run(['chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0]);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain('Yes And Amen: NOT kept');
    expect(await backups(home)).toHaveLength(1);
  });

  describe('a write that fails exits 1 with one line, keeping the backup', () => {
    const cases: { name: string; answer: PatchAnswer; env?: NodeJS.ProcessEnv; line: (base: string) => string }[] = [
      { name: 'a status that is not ok', answer: () => ({ status: 422, body: { errors: [{ status: '422' }] } }), line: () => `Planning Center answered 422 to PATCH ${YES_AND_AMEN_WRITE}.` },
      {
        name: 'a refused token',
        answer: () => ({ status: 401, body: { errors: [{ status: '401' }] } }),
        line: () => 'Planning Center refused the token in',
      },
      {
        name: 'no answer within the timeout',
        answer: () => ({ hang: true }),
        env: { PCO_TIMEOUT_MS: '500' },
        line: (base) => `Planning Center at ${base} did not answer within 0.5 seconds.`,
      },
      { name: 'a dropped connection', answer: () => ({ drop: true }), line: (base) => `Cannot reach Planning Center at ${base}.` },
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
        const { fake, home, chart, run } = await setUp(answer);

        const result = await run(['chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0], env);

        expect(result.code).toBe(1);
        expect(result.stderr.split('\n').filter(Boolean)).toHaveLength(1);
        expect(result.stderr.startsWith(line(fake.base)), result.stderr).toBe(true);
        expect(await backups(home)).toHaveLength(1);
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

    it('when the backup to restore cannot be read, or holds no such song', async () => {
      const { fake, folder, run } = await setUp();
      const notJson = join(folder, 'not-json.json');
      await writeFile(notJson, 'not json');
      const otherSong = join(folder, 'other-song.json');
      await writeFile(otherSong, JSON.stringify({ date: PHASE_0, songs: [{ title: 'Fall Like Rain', chord_chart: null, chord_chart_key: null, sequence: [] }] }));

      const unreadable = await run(['restore', notJson, 'Yes And Amen']);
      const missing = await run(['restore', otherSong, 'Yes And Amen']);

      expect(unreadable.code).toBe(1);
      expect(unreadable.stderr).toMatch(new RegExp(`^Nothing was written: ${notJson} cannot be read as a backup, `));
      expect(missing.code).toBe(1);
      expect(missing.stderr).toBe(`Nothing was written: ${otherSong} holds no song "Yes And Amen".\n`);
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

    it('and asks nothing of Planning Center on a date that is not real or an empty --plan-id, exit 2, as the build', async () => {
      const { fake, run } = await setUp();

      const badDate = await run(['show', '--date', '2027-02-30']);
      const emptyPlan = await run(['show', '--date', PHASE_0, '--plan-id=']);

      expect(badDate.code).toBe(2);
      expect(badDate.stderr).toMatch(/^--date must be a real date written YYYY-MM-DD, not 2027-02-30\./);
      expect(emptyPlan.code).toBe(2);
      expect(emptyPlan.stderr).toMatch(/^--plan-id names no plan\./);
      expect(fake.requests).toEqual([]);
    });
  });
});
