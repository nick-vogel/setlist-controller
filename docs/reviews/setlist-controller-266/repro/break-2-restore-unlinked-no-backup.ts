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

const dir = await mkdtemp(join(tmpdir(), 'repro-266-2-'));
let fake: Awaited<ReturnType<typeof startPlanningCenter>> | undefined;
try {
  const token = join(dir, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const home = join(dir, 'home');
  await mkdir(home);

  const fixtures: Fixture[] = [
    ...(await readFixtures()),
    {
      path: '/songs/18971407/arrangements/555',
      status: 200,
      body: {
        data: {
          type: 'Arrangement',
          id: '555',
          attributes: { chord_chart: 'VERSE 1\n[D]Current state of 555', chord_chart_key: 'D', sequence: ['Intro', 'Verse 1'] },
        },
      },
    },
  ];
  fake = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET, fixtures });

  const backupFile = join(dir, 'old-backup.json');
  await writeFile(
    backupFile,
    JSON.stringify({
      date: PHASE_0,
      serviceType: 'Service',
      songs: [{ title: 'Yes And Amen', songId: '18971407', arrangementId: '555', held: { chord_chart: 'OLD', chord_chart_key: 'G', sequence: ['Intro'] } }],
    }),
  );

  const res = await outputOf(
    spawn(process.execPath, [TOOL, 'restore', backupFile, 'Yes And Amen'], {
      cwd: REPO,
      env: { ...process.env, HOME: home, PCO_API_BASE: fake.base, PCO_ENV: token },
    }),
  );
  assert.equal(res.code, 0, res.stderr);

  const backupDir = join(home, 'Library/Application Support/setlist-controller/chart-backups');
  const [savedName] = await readdir(backupDir);
  assert.ok(savedName, 'expected pre-restore backup file');
  const saved = JSON.parse(await readFile(join(backupDir, savedName), 'utf8')) as {
    songs: { arrangementId: string; held: { chord_chart: string | null } }[];
  };

  const backedUp555 = saved.songs.find((s) => s.arrangementId === '555');
  assert.ok(
    backedUp555 !== undefined && backedUp555.held.chord_chart === 'VERSE 1\n[D]Current state of 555',
    `restore overwrote arrangement 555 without backing up its current state (backed up: ${saved.songs.map((s) => s.arrangementId).join(', ')})`,
  );
} finally {
  await fake?.close();
  await rm(dir, { recursive: true, force: true });
}
