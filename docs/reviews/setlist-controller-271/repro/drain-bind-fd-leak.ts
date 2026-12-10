import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { startRig } from '../../../../test/harness.ts';

const SET = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
];

const ipv4Fds = () => {
  const out = execFileSync('lsof', ['-nP', '-a', '-p', String(process.pid), '-i4'], { encoding: 'utf8' });
  return out.trim().split('\n').slice(1).length;
};

const rig = await startRig(SET);
const port = rig.live.port;
await rig.stopLive();

const squatter = createSocket('udp4');
await new Promise<void>((resolve) => squatter.bind(port, '127.0.0.1', () => resolve()));

const before = ipv4Fds();
for (let attempt = 0; attempt < 5; attempt += 1) {
  await rig.startLive().catch(() => {});
}
const after = ipv4Fds();

await new Promise<void>((resolve) => squatter.close(() => resolve()));
await rig.close();

const leaked = after - before;
if (leaked > 0) {
  console.error(`FAIL: 5 failed startLive() calls leaked ${leaked} open IPv4 socket fd(s) (${before} -> ${after})`);
  process.exit(1);
}

console.log(`PASS: 0 leaked IPv4 socket fds (${before} -> ${after})`);
