import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { outputOf, type ScriptResult } from './package-script.ts';
import { madeUpChart, startPlanningCenter, type PatchAnswer, type PlanningCenter } from './planning-center-fake.ts';

// The pco-charts skill's tool, .claude/skills/pco-charts/pco-charts.ts: it finds the plan as the build does, saves what
// the plan's arrangements hold before it writes one, and reports a write Planning Center did not keep. Each test runs it
// against the fake Planning Center, with HOME in a folder of its own, so its backups land there and nothing reaches
// the real API or the real token.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const TOOL = join(REPO_ROOT, '.claude/skills/pco-charts/pco-charts.ts');
const CLIENT_ID = 'fake-client-id-3f9a';
const SECRET = 'fake-secret-b71c';

// The recorded Phase 0 plan: WELCOME HOME, Yes And Amen and Fall Like Rain, each arrangement with an order and the
// fake's made-up chart.
const PHASE_0 = '2027-01-03';
// Yes And Amen's song and arrangement, and the path a write to that arrangement takes.
const YES_AND_AMEN_WRITE = '/songs/18971407/arrangements/21716143';
const YES_AND_AMEN_ORDER = 'Intro, Verse 1, Vamp, Chorus, Tag, Interlude, Verse 2, Vamp, Chorus, Tag, Chorus, Tag, Instrumental, Vamp, Bridge, Bridge, Chorus, Chorus, Tag, Tag, Ending';

const fakes: PlanningCenter[] = [];
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

type Run = { fake: PlanningCenter; home: string; folder: string; run: (...args: string[]) => Promise<ScriptResult> };

// A fake Planning Center, a folder with a token file in it, and a home folder, and the tool run against them.
async function setUp(answerPatch?: PatchAnswer): Promise<Run> {
  const fake = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET, ...(answerPatch ? { answerPatch } : {}) });
  fakes.push(fake);
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  const folder = await mkdtemp(join(REPO_ROOT, 'dist/pco-charts-'));
  folders.push(folder);
  const token = join(folder, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const home = join(folder, 'home');
  await mkdir(home);
  const run = (...args: string[]) =>
    outputOf(spawn(process.execPath, [TOOL, ...args], { cwd: REPO_ROOT, env: { ...process.env, HOME: home, PCO_API_BASE: fake.base, PCO_ENV: token } }));
  return { fake, home, folder, run };
}

const writes = (fake: PlanningCenter) => fake.requests.filter(({ method }) => method !== 'GET');

// The backups the tool saved under `home`, each read as the JSON it holds.
async function backups(home: string): Promise<unknown[]> {
  const folder = join(home, 'Library/Application Support/setlist-controller/chart-backups');
  const files = await readdir(folder).catch(() => []);
  return Promise.all(files.map(async (file) => JSON.parse(await readFile(join(folder, file), 'utf8')) as unknown));
}

describe('pco-charts', () => {
  it('shows each plan song with its chart and order, and writes nothing', async () => {
    const { fake, home, run } = await setUp();

    const result = await run('show', '--date', PHASE_0);

    expect(result.code).toBe(0);
    const { chord_chart: chart, chord_chart_key: key } = madeUpChart('21716143');
    expect(result.stdout).toContain(`Yes And Amen | key ${key} | chart ${chart.length} characters\n  order: ${YES_AND_AMEN_ORDER}\n`);
    expect(writes(fake)).toEqual([]);
    expect(await backups(home)).toEqual([]);
  });

  it("writes a chart and its key to the song's arrangement, after saving what every arrangement of the plan held", async () => {
    const { fake, home, folder, run } = await setUp();
    const chart = join(folder, 'yes-and-amen.chart');
    await writeFile(chart, 'VERSE 1\n[G]Words\n');

    const result = await run('chart', 'yes and amen', chart, 'G', '--date', PHASE_0);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key G');
    expect(writes(fake).map(({ method, path, body }) => ({ method, path, body: JSON.parse(body ?? '') as unknown }))).toEqual([
      { method: 'PATCH', path: YES_AND_AMEN_WRITE, body: { data: { type: 'Arrangement', id: '21716143', attributes: { chord_chart: 'VERSE 1\n[G]Words\n', chord_chart_key: 'G' } } } },
    ]);
    const [saved] = (await backups(home)) as { date: string; songs: { title: string; chordChart: string | null; chordChartKey: string | null; sequence: string[] }[] }[];
    expect(saved?.date).toBe(PHASE_0);
    expect(saved?.songs.map(({ title, chordChart, chordChartKey }) => [title, chordChart, chordChartKey])).toEqual(
      [
        ['WELCOME HOME', '36313264'],
        ['Yes And Amen', '21716143'],
        ['Fall Like Rain', '36302201'],
      ].map(([title, id]) => [title, madeUpChart(id!).chord_chart, madeUpChart(id!).chord_chart_key]),
    );
    expect(saved?.songs[1]?.sequence.join(', ')).toBe(YES_AND_AMEN_ORDER);
  });

  it('writes an order of the sections named', async () => {
    const { fake, run } = await setUp();

    const result = await run('order', 'Yes And Amen', 'Intro', 'Verse 1', 'Ending', '--date', PHASE_0);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key none | order Intro, Verse 1, Ending');
    expect(JSON.parse(writes(fake)[0]?.body ?? '')).toEqual({ data: { type: 'Arrangement', id: '21716143', attributes: { sequence: ['Intro', 'Verse 1', 'Ending'] } } });
  });

  it('restores a song from a backup, an empty chart, no key and no order included', async () => {
    const { fake, folder, run } = await setUp();
    const backup = join(folder, 'backup.json');
    await writeFile(backup, JSON.stringify({ date: PHASE_0, songs: [{ title: 'Yes And Amen', chordChart: null, chordChartKey: null, sequence: [] }] }));

    const result = await run('restore', backup, 'Yes And Amen', '--date', PHASE_0);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Yes And Amen: kept | key none | order none');
    expect(JSON.parse(writes(fake)[0]?.body ?? '')).toEqual({
      data: { type: 'Arrangement', id: '21716143', attributes: { chord_chart: null, chord_chart_key: null, sequence: [] } },
    });
  });

  it('exits 1 and says NOT kept when Planning Center answers with something other than what it was sent, keeping the backup', async () => {
    const { home, folder, run } = await setUp(() => ({ status: 200, body: { data: { type: 'Arrangement', id: '21716143', attributes: { chord_chart: 'Other words', chord_chart_key: 'G' } } } }));
    const chart = join(folder, 'yes-and-amen.chart');
    await writeFile(chart, 'VERSE 1\n[G]Words\n');

    const result = await run('chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain('Yes And Amen: NOT kept');
    expect(await backups(home)).toHaveLength(1);
  });

  it('exits 1 with one line when Planning Center refuses the write, keeping the backup', async () => {
    const { home, folder, run } = await setUp(() => ({ status: 422, body: { errors: [{ status: '422' }] } }));
    const chart = join(folder, 'yes-and-amen.chart');
    await writeFile(chart, 'VERSE 1\n[G]Words\n');

    const result = await run('chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0);

    expect(result.code).toBe(1);
    expect(result.stderr).toBe(`Planning Center answered 422 to PATCH ${YES_AND_AMEN_WRITE}.\n`);
    expect(await backups(home)).toHaveLength(1);
  });

  it('writes nothing when the backup cannot be saved', async () => {
    const { fake, home, folder, run } = await setUp();
    // A file where the backup's folder has to go.
    await writeFile(join(home, 'Library'), '');
    const chart = join(folder, 'yes-and-amen.chart');
    await writeFile(chart, 'VERSE 1\n[G]Words\n');

    const result = await run('chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/^Nothing was written: the backup could not be saved, /);
    expect(writes(fake)).toEqual([]);
  });

  it("finds the plan as the build does, so a --plan-id that is no plan on the date stops it before any write", async () => {
    const { fake, run } = await setUp();

    const result = await run('order', 'Yes And Amen', 'Intro', '--date', PHASE_0, '--plan-id', '1');

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/^--plan-id 1 is not a "Service" plan on 2027-01-03\./);
    expect(writes(fake)).toEqual([]);
  });

  it('writes nothing for a song the plan does not have', async () => {
    const { fake, home, run } = await setUp();

    const result = await run('order', 'Goodness of God', 'Intro', '--date', PHASE_0);

    expect(result.code).toBe(1);
    expect(result.stderr).toBe(`The ${PHASE_0} plan has no song "Goodness of God". Its songs are WELCOME HOME, Yes And Amen, Fall Like Rain.\n`);
    expect(writes(fake)).toEqual([]);
    expect(await backups(home)).toEqual([]);
  });
});
