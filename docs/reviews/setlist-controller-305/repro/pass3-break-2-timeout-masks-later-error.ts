import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { PRO_ISO_RECORDING, fakeSwitcher } from '../../../../test/fake-switcher.ts';

// Proves Break 2 (pass 3): when Start recording times out after 5 seconds and the switcher then
// reports the actual recording error (such as disk-error or no-disk), the generic 5-second timeout
// message permanently masks the switcher's own reason.
const clock = manualClock();
const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
switcher.ignoreRecordingCommands();
const created = atemKind({ client: () => switcher, clock }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
if (!('target' in created)) throw new Error('failed to create ATEM target');
const { target } = created;

let lastProblem: string | null = null;
const report: TargetReport = {
  status() {},
  changedByHand() {},
  movedOut() {},
  switched() {},
  state() {},
  indicator() {},
  actedOn() {},
  missed() {},
  problem(p) {
    lastProblem = p;
  },
  pick() {},
  fileChanged() {},
};

try {
  await target.start(report);
  target.runButton('start-recording');
  for (let i = 0; i < 5; i++) await Promise.resolve();

  clock.advance(5000);
  assert.equal(lastProblem, 'The ATEM has not started recording 5 seconds after Start recording.');

  // Switcher reports the actual fault after the 5-second fallback fired.
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: 'disk-error' });
  assert.equal(
    lastProblem,
    'The ATEM stopped recording: its disk reports an error.',
    `Expected switcher's actual error to replace 5-second timeout, got: ${JSON.stringify(lastProblem)}`,
  );
} finally {
  await target.stop();
}
