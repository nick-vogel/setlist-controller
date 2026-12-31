import assert from 'node:assert/strict';
import { once } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const listener = net.createServer();
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const { port } = listener.address();
listener.close();
await once(listener, 'close');

const connect = net.createConnection;
const log = console.error;
const lines = [];
let failure;
let problem;
net.createConnection = (options) => {
  const socket = connect(options);
  socket.once('error', (error) => { failure = error; });
  return socket;
};
syncBuiltinESMExports();
const { eosKind } = await import(pathToFileURL(resolve('src/server/eos.ts')));
const { target } = eosKind().create({ host: 'localhost', port, cueList: 1 });
const offline = Promise.withResolvers();
try {
  console.error = (line) => lines.push(line);
  await target.start({
    problem: (text) => { problem = text; },
    status: (state) => { if (state === 'offline') offline.resolve(); },
  });
  await offline.promise;
} finally {
  await target.stop();
  console.error = log;
  net.createConnection = connect;
  syncBuiltinESMExports();
}
assert.ok(failure instanceof AggregateError, 'Requires localhost resolving to both IPv4 and IPv6 with both attempts failing');
const codes = failure.errors.map((error) => error.code);
console.log({ codes, problem, lines });
assert.ok(codes.includes('ECONNREFUSED'));
assert.equal(lines.length, 1);
assert.match(problem, /ECONNREFUSED/);
assert.match(lines[0], /ECONNREFUSED/);
