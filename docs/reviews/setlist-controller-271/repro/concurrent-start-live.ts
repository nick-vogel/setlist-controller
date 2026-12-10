import { startRig } from '../../../../test/harness.ts';

const SET = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
];

const rig = await startRig(SET);
await rig.stopLive();

const [first, second] = await Promise.allSettled([rig.startLive(), rig.startLive()]);
await rig.close();

if (first.status !== 'fulfilled') {
  console.error(`FAIL: first startLive() rejected: ${(first.reason as Error).message}`);
  process.exit(1);
}
if (second.status !== 'rejected' || (second.reason as Error).message !== 'The fake Live is already running') {
  const got = second.status === 'fulfilled' ? 'fulfilled' : (second.reason as Error).message;
  console.error(`FAIL: second concurrent startLive() got "${got}" instead of "The fake Live is already running"`);
  process.exit(1);
}

console.log('PASS: second concurrent startLive() rejected with "The fake Live is already running"');
