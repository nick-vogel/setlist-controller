import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { PRO_ISO_RECORDING, fakeSwitcher } from '../../../../test/fake-switcher.ts';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeHarness(switcher: ReturnType<typeof fakeSwitcher>) {
  const created = atemKind({ client: () => switcher, clock: manualClock() }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
  if (!('target' in created)) throw new Error('Expected target');
  const state = { problem: null as string | null, lines: null as string[] | null };
  const report: TargetReport = {
    status() {},
    changedByHand() {},
    movedOut() {},
    switched() {},
    state(lines) {
      state.lines = lines;
    },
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

// 1. A switcher that stops reporting a recording while online must clear any recording pressProblem.
{
  const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
  switcher.failRecordingCommands('Socket process is not open');
  const { target, state, report } = makeHarness(switcher);
  await target.start(report);

  target.runButton('start-recording');
  await flush();
  assert.equal(state.problem, 'The ATEM could not start recording: Socket process is not open.');

  switcher.setRecording(null);
  try {
    assert.equal(state.problem, null, `Row stayed red with buttons=${JSON.stringify(target.buttons.map((b) => b.id))}`);
  } catch (error) {
    failures.push(`Case 1 (null recording leaks pressProblem): ${(error as Error).message}`);
  }
  await target.stop();
}

// 2. A switcher that stops reporting a recording while nameRecording is in flight must not still send startRecording().
{
  const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
  const releaseNaming = switcher.holdNaming();
  const { target, report } = makeHarness(switcher);
  await target.start(report);

  target.runButton('start-recording');
  switcher.setRecording(null);
  releaseNaming();
  await flush();

  try {
    assert.deepEqual(switcher.recordingCommands, []);
  } catch (error) {
    failures.push(`Case 2 (null recording still sends startRecording after nameRecording): ${(error as Error).message}`);
  }
  await target.stop();
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('PASS: losing recording capability while online clears recording state and retires in-flight presses');
