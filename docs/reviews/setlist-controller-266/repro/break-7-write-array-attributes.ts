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

const dir = await mkdtemp(join(tmpdir(), 'repro-266-7-'));
let fake: Awaited<ReturnType<typeof startPlanningCenter>> | undefined;
try {
  const token = join(dir, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const home = join(dir, 'home');
  await mkdir(home);

  fake = await startPlanningCenter({
    clientId: CLIENT_ID,
    secret: SECRET,
    answerPatch: () => ({ status: 200, body: { data: { type: 'NotArrangement', id: 'wrong', attributes: [] } } }),
  });

  const backupFile = join(dir, 'empty-backup.json');
  await writeFile(
    backupFile,
    JSON.stringify({
      date: PHASE_0,
      serviceType: 'Service',
      songs: [{ title: 'Yes And Amen', songId: '18971407', arrangementId: '21716143', held: { chord_chart: null, chord_chart_key: null, sequence: [] } }],
    }),
  );

  const res = await outputOf(
    spawn(process.execPath, [TOOL, 'restore', backupFile, 'Yes And Amen'], {
      cwd: REPO,
      env: { ...process.env, HOME: home, PCO_API_BASE: fake.base, PCO_ENV: token },
    }),
  );

  assert.equal(res.code, 1, `expected exit 1 on malformed attributes=[] response, got exit ${res.code} stdout=${JSON.stringify(res.stdout)}`);
  assert.match(res.stderr, /cannot be read\. The write may have landed/, `expected unreadable write error, got stderr=${JSON.stringify(res.stderr)}`);
} finally {
  await fake?.close();
  await rm(dir, { recursive: true, force: true });
}
