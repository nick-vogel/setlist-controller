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

const dir = await mkdtemp(join(tmpdir(), 'repro-266-8-'));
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
    const body = structuredClone(f.body) as { included?: Record<string, unknown>[] };
    const arr = Array.isArray(body?.included) ? body.included.find((r) => r.type === 'Arrangement' && r.id === '21716143') : undefined;
    if (!arr) return f;
    (arr.attributes as Record<string, unknown>).chord_chart = 'VERSE 1\n[G]Hi';
    (arr.attributes as Record<string, unknown>).chord_chart_key = '';
    return { ...f, body };
  });

  fake = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET, fixtures });
  const run = (args: string[]) =>
    outputOf(spawn(process.execPath, [TOOL, ...args], { cwd: REPO, env: { ...process.env, HOME: home, PCO_API_BASE: fake!.base, PCO_ENV: token } }));

  const showRes = await run(['show', '--date', PHASE_0]);
  const orderBlank = await run(['order', 'Yes And Amen', '   ', '--date', PHASE_0]);
  const chartBlankKey = await run(['chart', 'Yes And Amen', chart, '   ', '--date', PHASE_0]);

  assert.match(showRes.stdout, /Yes And Amen \| key none \|/, `show printed blank key instead of "key none": ${showRes.stdout}`);
  assert.equal(orderBlank.code, 2, `order accepted whitespace-only section with exit ${orderBlank.code}`);
  assert.equal(chartBlankKey.code, 2, `chart accepted whitespace-only key with exit ${chartBlankKey.code}`);
} finally {
  await fake?.close();
  await rm(dir, { recursive: true, force: true });
}
