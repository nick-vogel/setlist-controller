import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { PRO_ISO_RECORDING, fakeSwitcher } from '../../../../test/fake-switcher.ts';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeHarness(switcher: ReturnType<typeof fakeSwitcher>) {
  const created = atemKind({ client: () => switcher, clock: manualClock() }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
  if (!('target' in created)) throw new Error('Expected target');
  const state = { problem: null as string | null };
  const report: TargetReport = {
    status() {},
    changedByHand() {},
    movedOut() {},
    switched() {},
    state() {},
    indicator() {},
    actedOn() {},
    missed() {},
    problem(problem) {
      state.problem = problem;
    },
    pick() {},
    fileChanged() {},
  };
  return { target: created.target, state, report };
}

const failures: string[] = [];

// 1. Stale Start naming finishes after the switcher already started and stopped: must not send startRecording().
{
  const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
  const releaseNaming = switcher.holdNaming();
  const { target, report } = makeHarness(switcher);
  await target.start(report);

  target.runButton('start-recording');
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'recording' });
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle' });
  releaseNaming();
  await flush();

  try {
    assert.deepEqual(switcher.recordingCommands, []);
  } catch (error) {
    failures.push(`Case 1 (stale nameRecording sends startRecording after start+stop cycle): ${(error as Error).message}`);
  }
  await target.stop();
}

// 2. Stale startRecording() rejection arrives after the switcher recorded and stopped cleanly: must not turn row red with Stop disabled.
{
  const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
  let rejectStart!: (error: Error) => void;
  switcher.startRecording = () => new Promise<void>((_, reject) => {
    rejectStart = reject;
  });
  const { target, state, report } = makeHarness(switcher);
  await target.start(report);

  target.runButton('start-recording');
  await flush();
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'recording' });
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle' });
  rejectStart(new Error('old start timed out'));
  await flush();

  const stopDisabled = target.buttons.find((button) => button.id === 'stop-recording')?.disabled === true;
  try {
    assert.equal(state.problem, null, `Row turned red with stopDisabled=${stopDisabled}`);
  } catch (error) {
    failures.push(`Case 2 (stale startRecording rejection sticks red with Stop disabled): ${(error as Error).message}`);
  }
  await target.stop();
}

// 3. Stale stopRecording() rejection arrives after the switcher stopped and started a new recording: must not turn row red.
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'recording' } });
  let rejectStop!: (error: Error) => void;
  switcher.stopRecording = () => new Promise<void>((_, reject) => {
    rejectStop = reject;
  });
  const { target, state, report } = makeHarness(switcher);
  await target.start(report);

  target.runButton('stop-recording');
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle' });
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'recording' });
  rejectStop(new Error('old stop timed out'));
  await flush();

  try {
    assert.equal(state.problem, null);
  } catch (error) {
    failures.push(`Case 3 (stale stopRecording rejection turns row red on a new recording): ${(error as Error).message}`);
  }
  await target.stop();
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('PASS: stale presses are retired once the switcher reaches the requested state');
