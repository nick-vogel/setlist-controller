import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { startFakeLive } from '../../../../src/fake-live/fake-live.ts';
import { startServer } from '../../../../src/server/server.ts';

const root = await mkdtemp(join(tmpdir(), 'gzip-alias-'));
const plain = Buffer.from('console.log(1)');
const gzip = gzipSync(plain);
const live = await startFakeLive({ cuePoints: [] });
let server;

function read(accept) {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port: server.httpPort, path: '/app.js', agent: false, headers: { 'accept-encoding': accept } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve([res.statusCode, res.headers['content-encoding'], Buffer.concat(chunks)]));
    }).on('error', reject);
  });
}

try {
  await writeFile(join(root, 'app.js'), plain);
  await writeFile(join(root, 'app.js.gz'), gzip);
  server = await startServer({
    httpHost: '127.0.0.1', httpPort: 0, oscSendPort: live.port, oscReceivePort: 0, webRoot: root,
    connectionsConfigPath: join(root, 'missing.json'), leaderSecret: '1'.repeat(32), producerSecret: '2'.repeat(32),
  });
  const cases = ['gzip;q=0, *', 'x-gzip;q=0, *', 'X-Gzip', 'xgzip'];
  const answers = await Promise.all(cases.map(read));
  console.log(cases.map((name, i) => [name, answers[i][1] ?? 'plain']));
  assert.deepEqual(answers, [[200, undefined, plain], [200, undefined, plain], [200, 'gzip', gzip], [200, undefined, plain]]);
} finally {
  await server?.close();
  await live.close();
  await rm(root, { recursive: true, force: true });
}
