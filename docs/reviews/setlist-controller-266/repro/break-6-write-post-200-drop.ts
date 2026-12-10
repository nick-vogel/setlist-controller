import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { writeArrangement } from '../../../../src/set-builder/plan-reader.ts';

const server = createServer((req, res) => {
  if (req.url?.includes('/arrangements/drop-body')) {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
    res.write('{"data":{"type":"Arrangement"');
    setTimeout(() => res.socket?.destroy(), 20);
    return;
  }
  if (req.url?.includes('/arrangements/hang-body')) {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
    res.write('{"data":{"type":"Arrangement"');
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

try {
  const dropped = await writeArrangement({
    apiBase: base,
    authorization: 'Basic dGVzdDp0ZXN0',
    tokenFile: 'pco.env',
    timeoutMs: 300,
    ids: { songId: '1', arrangementId: 'drop-body' },
    change: { chord_chart: 'VERSE 1\n[G]Words' },
  });
  const timedOut = await writeArrangement({
    apiBase: base,
    authorization: 'Basic dGVzdDp0ZXN0',
    tokenFile: 'pco.env',
    timeoutMs: 200,
    ids: { songId: '1', arrangementId: 'hang-body' },
    change: { chord_chart: 'VERSE 1\n[G]Words' },
  });

  assert.equal(dropped.ok, false);
  assert.match(dropped.problem, /The write may have landed/, `dropped 200 body omitted warning: ${dropped.problem}`);
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.problem, /The write may have landed/, `timed-out 200 body omitted warning: ${timedOut.problem}`);
} finally {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
}
