import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { outputOf } from '../../../../test/package-script.ts';
import { startPlanningCenter } from '../../../../test/planning-center-fake.ts';

const REPO = resolve(import.meta.dirname, '../../../..');
const TOOL = join(REPO, '.claude/skills/pco-charts/pco-charts.ts');
const CLIENT_ID = 'fake-client-id-3f9a';
const SECRET = 'fake-secret-b71c';
const PHASE_0 = '2027-01-03';

const dir = await mkdtemp(join(tmpdir(), 'repro-266-4-'));
let fake: Awaited<ReturnType<typeof startPlanningCenter>> | undefined;
let proxy: ReturnType<typeof createServer> | undefined;
try {
  const token = join(dir, 'pco.env');
  await writeFile(token, `PCO_CLIENT_ID=${CLIENT_ID}\nPCO_SECRET='${SECRET}'\n`);
  await chmod(token, 0o600);
  const home = join(dir, 'home');
  await mkdir(home);
  const chart = join(dir, 'chart.txt');
  await writeFile(chart, 'VERSE 1\n[G]Words\n');

  fake = await startPlanningCenter({ clientId: CLIENT_ID, secret: SECRET });

  // Barrier proxy: releases the final readPlan response (item_notes) to both parallel processes on the same tick
  // so both reach save() inside the same millisecond.
  const waiting: (() => void)[] = [];
  proxy = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const upstream = await fetch(`${fake!.base}${req.url}`, {
      method: req.method,
      headers: {
        ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}),
        ...(req.headers['content-type'] ? { 'Content-Type': req.headers['content-type'] } : {}),
      },
      ...(req.method === 'GET' ? {} : { body }),
    });
    const text = await upstream.text();
    const finish = () => {
      res.writeHead(upstream.status, { 'content-type': 'application/json' });
      res.end(text);
    };
    if (req.method === 'GET' && req.url?.includes('item_notes')) {
      waiting.push(finish);
      if (waiting.length === 2) for (const release of waiting.splice(0)) release();
      return;
    }
    finish();
  });
  await new Promise<void>((r) => proxy!.listen(0, '127.0.0.1', r));
  const proxyBase = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

  const run = (song: string) =>
    outputOf(
      spawn(process.execPath, [TOOL, 'chart', song, chart, 'G', '--date', PHASE_0], {
        cwd: REPO,
        env: { ...process.env, HOME: home, PCO_API_BASE: proxyBase, PCO_ENV: token },
      }),
    );

  const [a, b] = await Promise.all([run('Yes And Amen'), run('WELCOME HOME')]);
  const backupFiles = await readdir(join(home, 'Library/Application Support/setlist-controller/chart-backups')).catch(() => []);
  assert.equal(a.code, 0, `first parallel write failed: ${a.stderr.trim()}`);
  assert.equal(b.code, 0, `second parallel write failed: ${b.stderr.trim()}`);
  assert.equal(backupFiles.length, 2, `expected 2 distinct backup files, got ${backupFiles.length}`);
} finally {
  proxy?.closeAllConnections();
  if (proxy) await new Promise<void>((r) => proxy!.close(() => r()));
  await fake?.close();
  await rm(dir, { recursive: true, force: true });
}
