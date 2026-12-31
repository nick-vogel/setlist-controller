import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const connect = net.createConnection;
const log = console.error;
const lines = [];
const row = [];
let socket;
net.createConnection = () => {
  socket = new EventEmitter();
  socket.destroy = () => socket.emit('close');
  return socket;
};
syncBuiltinESMExports();
const { manualClock } = await import(pathToFileURL(resolve('src/server/clock.ts')));
const { eosKind } = await import(pathToFileURL(resolve('src/server/eos.ts')));
const clock = manualClock();
const { target } = eosKind({ clock }).create({ host: 'production-mac.local', cueList: 1 });
function fail(code) {
  const causes = ['2001:db8::2', '192.0.2.21'].map((host) => Object.assign(new Error('connect ' + code + ' ' + host + ':3032'), { code }));
  socket.emit('error', Object.assign(new AggregateError(causes, ''), { code }));
  socket.destroy();
}
try {
  console.error = (line) => lines.push(line);
  await target.start({ problem: (text) => row.push(text), status() {} });
  fail('ENETUNREACH');
  clock.advance(5000);
  clock.advance(3000);
  clock.advance(5000);
  fail('ECONNREFUSED');
} finally {
  await target.stop();
  console.error = log;
  net.createConnection = connect;
  syncBuiltinESMExports();
}
console.log({ row, lines });
assert.equal(lines.length, 3);
for (const [index, reason] of [/ENETUNREACH/, /no answer/, /ECONNREFUSED/].entries()) {
  assert.match(row[index], reason);
  assert.match(lines[index], reason);
}
