import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { PRO_ISO_RECORDING, fakeSwitcher } from '../../../../test/fake-switcher.ts';

// Proves Break 3 (pass 3): when a switcher stops reporting a recording (recording() -> null) while
// remaining online, takeRecordingReport() returns early without calling forgetRecording(), leaving
// a failed Start's red problem permanently stuck with no Stop button to dismiss it, and allowing an
// in-flight nameRecording() to still send startRecording() afterward.
const origError = console.error;
console.error = () => {};

function setup(switcher: ReturnType<typeof fakeSwitcher>) {
  const created = atemKind({ client: () => switcher, clock: manualClock() }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
  if (!('target' in created)) throw new Error('failed to create ATEM target');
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
  return { target: created.target, report, problem: () => lastProblem };
}

try {
  // Part A: failed Start leaves red row stuck after recording() becomes null
  {
    const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
    switcher.failRecordingCommands('Socket process is not open');
    const { target, report, problem } = setup(switcher);
    try {
      await target.start(report);
      target.runButton('start-recording');
      for (let i = 0; i < 5; i++) await Promise.resolve();
      assert.equal(problem(), 'The ATEM could not start recording: Socket process is not open.');

      switcher.setRecording(null);
      assert.equal(target.buttons.some((b) => b.id === 'stop-recording'), false);
      assert.equal(problem(), null, `Red recording problem remained stuck with no Stop button: ${JSON.stringify(problem())}`);
    } finally {
      await target.stop();
    }
  }

  // Part B: in-flight nameRecording still sends startRecording after recording() becomes null
  {
    const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
    const release = switcher.holdNaming();
    const { target, report } = setup(switcher);
    try {
      await target.start(report);
      target.runButton('start-recording');
      switcher.setRecording(null);
      release();
      for (let i = 0; i < 5; i++) await Promise.resolve();
      assert.deepEqual(switcher.recordingCommands, [], `Sent startRecording after recording() became null: ${JSON.stringify(switcher.recordingCommands)}`);
    } finally {
      await target.stop();
    }
  }
} finally {
  console.error = origError;
}
