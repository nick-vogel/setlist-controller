import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { outputOf } from '../../../../test/package-script.ts';
import { readFixtures, startPlanningCenter, type Fixture } from '../../../../test/planning-center-fake.ts';

const REPO = resolve(import.meta.dirname, '../../../..');
const TOOL = join(REPO, '.claude/skills/pco-charts/pco-charts.ts');
const CLIENT_ID = 'fake-client-id-3f9a';
const SECRET = 'fake-secret-b71c';
const PHASE_0 = '2027-01-03';

const dir = await mkdtemp(join(tmpdir(), 'repro-266-3-'));
let fake: Awaited<ReturnType<typeof startPlanningCenter>> | undefined;
try {
  const token = join(dir, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const home = join(dir, 'home');
  await mkdir(home);
  const chart = join(dir, 'chart.txt');
  await writeFile(chart, 'VERSE 1\n[G]Words\n');

  const fixtures: Fixture[] = (await readFixtures()).map((f) => {
    const body = structuredClone(f.body) as { data?: Record<string, unknown>[]; included?: Record<string, unknown>[] };
    const arr = Array.isArray(body?.included) ? body.included.find((r) => r.type === 'Arrangement' && r.id === '21716143') : undefined;
    const songItem = Array.isArray(body?.data) ? body.data.find((i) => (i.attributes as Record<string, unknown> | undefined)?.title === 'Yes And Amen') : undefined;
    if (!songItem || !arr) return f;
    const dupItem = structuredClone(songItem) as { id: string; attributes: Record<string, unknown>; relationships: { arrangement: { data: { id: string } } } };
    dupItem.id = '9990001';
    dupItem.attributes.sequence = 99;
    dupItem.relationships.arrangement.data.id = '999999';
    body.data!.push(dupItem);
    const dupArr = structuredClone(arr) as { id: string; attributes: Record<string, unknown> };
    dupArr.id = '999999';
    dupArr.attributes.name = 'Reprise';
    body.included!.push(dupArr);
    return { ...f, body };
  });

  fake = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET, fixtures });
  const res = await outputOf(
    spawn(process.execPath, [TOOL, 'chart', 'Yes And Amen', chart, 'G', '--date', PHASE_0], {
      cwd: REPO,
      env: { ...process.env, HOME: home, PCO_API_BASE: fake.base, PCO_ENV: token },
    }),
  );

  const patches = fake.requests.filter((r) => r.method === 'PATCH');
  assert.notEqual(res.code, 0, `expected failure on ambiguous duplicate song title, got exit 0 and PATCHes: ${patches.map((p) => p.path).join(', ')}`);
  assert.equal(patches.length, 0, `expected no PATCH on ambiguous duplicate song title, got ${patches.length}`);
} finally {
  await fake?.close();
  await rm(dir, { recursive: true, force: true });
}
