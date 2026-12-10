import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { outputOf } from '../../../../test/package-script.ts';
import { readFixtures, startPlanningCenter, type Fixture } from '../../../../test/planning-center-fake.ts';

const REPO = resolve(import.meta.dirname, '../../../..');
const TOOL = join(REPO, '.claude/skills/pco-charts/pco-charts.ts');
const CLIENT_ID = 'fake-client-id-3f9a';
const SECRET = 'fake-secret-b71c';
const PHASE_0 = '2027-01-03';

const dir = await mkdtemp(join(tmpdir(), 'repro-266-1-'));
let fake1: Awaited<ReturnType<typeof startPlanningCenter>> | undefined;
let fake2: Awaited<ReturnType<typeof startPlanningCenter>> | undefined;
try {
  const token = join(dir, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const home = join(dir, 'home');
  await mkdir(home);
  const chart = join(dir, 'chart.txt');
  await writeFile(chart, 'VERSE 1\n[G]Words\n');

  const run = (base: string, args: string[]) =>
    outputOf(spawn(process.execPath, [TOOL, ...args], { cwd: REPO, env: { ...process.env, HOME: home, PCO_API_BASE: base, PCO_ENV: token } }));

  fake1 = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET });
  const writeRes = await run(fake1.base, ['chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0]);
  assert.equal(writeRes.code, 0, writeRes.stderr);

  const backupDir = join(home, 'Library/Application Support/setlist-controller/chart-backups');
  const [backupName] = await readdir(backupDir);
  assert.ok(backupName, 'expected backup file');
  const backupFile = join(backupDir, backupName);
  const backupJson = JSON.parse(await readFile(backupFile, 'utf8')) as { planId?: string };

  const fixtures = await readFixtures();
  const withSecondPlan: Fixture[] = fixtures.map((f) => {
    if (!f.path.includes('/plans?filter=future')) return f;
    const body = structuredClone(f.body) as { data: { id: string; type: string; attributes: Record<string, unknown> }[] };
    const existing = body.data.find((p) => String(p.attributes.sort_date).startsWith(PHASE_0));
    if (existing) {
      body.data.push({
        ...structuredClone(existing),
        id: '99999999',
        attributes: { ...existing.attributes, title: 'Evening Service', sort_date: `${PHASE_0}T18:00:00Z` },
      });
    }
    return { ...f, body };
  });

  fake2 = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET, fixtures: withSecondPlan });
  const restoreRes = await run(fake2.base, ['restore', backupFile, 'Yes And Amen']);

  assert.equal(backupJson.planId, '92852532', `backup omitted resolved planId (got ${String(backupJson.planId)})`);
  assert.equal(restoreRes.code, 0, `restore failed after a second plan was added on ${PHASE_0}: ${restoreRes.stderr.trim()}`);
  assert.match(restoreRes.stdout, /Yes And Amen: kept/);
} finally {
  await fake1?.close();
  await fake2?.close();
  await rm(dir, { recursive: true, force: true });
}
