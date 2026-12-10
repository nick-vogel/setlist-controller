import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { outputOf } from '../../../../test/package-script.ts';
import { startPlanningCenter } from '../../../../test/planning-center-fake.ts';

const REPO = resolve(import.meta.dirname, '../../../..');
const TOOL = join(REPO, '.claude/skills/pco-charts/pco-charts.ts');
const CLIENT_ID = 'fake-client-id-3f9a';
const SECRET = 'fake-secret-b71c';
const PHASE_0 = '2027-01-03';

const dir = await mkdtemp(join(tmpdir(), 'repro-266-5-'));
let fake: Awaited<ReturnType<typeof startPlanningCenter>> | undefined;
try {
  const token = join(dir, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const home = join(dir, 'home');
  await mkdir(home);
  const chart = join(dir, 'chart.txt');
  await writeFile(chart, 'VERSE 1\n[G]Words\n');

  fake = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET });
  const res = await outputOf(
    spawn(process.execPath, [TOOL, 'toString', 'Yes And Amen', chart, 'G', '--date', PHASE_0], {
      cwd: REPO,
      env: { ...process.env, HOME: home, PCO_API_BASE: fake.base, PCO_ENV: token },
    }),
  );

  assert.equal(res.code, 2, `expected exit 2 for unknown command "toString", got exit ${res.code} (PATCHes: ${fake.requests.filter((r) => r.method === 'PATCH').length})`);
  assert.equal(fake.requests.length, 0, `expected zero API requests for unknown command "toString", got ${fake.requests.length}`);
} finally {
  await fake?.close();
  await rm(dir, { recursive: true, force: true });
}
