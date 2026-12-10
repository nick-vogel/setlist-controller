import { createSocket } from 'node:dgram';
import { startRig } from '../../../../test/harness.ts';

const SET = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
];

const rig = await startRig(SET);
const port = rig.live.port;
await rig.stopLive();

const starting = rig.startLive();
const closing = rig.close();
await Promise.allSettled([starting, closing]);

const probe = createSocket('udp4');
let bound = false;
try {
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.bind(port, '127.0.0.1', () => resolve());
  });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') bound = true;
  else throw error;
} finally {
  await new Promise<void>((resolve) => probe.close(() => resolve()));
}

if (bound) {
  console.error(`FAIL: port ${port} is still bound by an orphaned FakeLive after rig.close() resolved`);
  await rig.live.close().catch(() => {});
  process.exit(1);
}

console.log(`PASS: port ${port} is free after rig.close() resolved`);
