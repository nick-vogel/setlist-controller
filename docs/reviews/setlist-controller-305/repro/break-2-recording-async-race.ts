import assert from 'node:assert/strict';
import { atemKind, type SwitcherClient } from '../../../../src/server/atem.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

function makeReport() {
  const rec = { problem: null as string | null };
  const report: TargetReport = {
    status() {},
    changedByHand() {},
    movedOut() {},
    state() {},
    indicator() {},
    actedOn() {},
    missed() {},
    problem(p) {
      rec.problem = p;
    },
    pick() {},
    switched() {},
    fileChanged() {},
  };
  return { rec, report };
}

function makeTarget(client: SwitcherClient) {
  const created = atemKind({ client: () => client }).create({ host: '192.168.10.117', pro: 1, camera: 2 });
  assert('target' in created);
  return created.target;
}

const origError = console.error;
console.error = () => {};
try {
  // 1. Start -> Stop while nameRecording is in flight must not send startRecording after stopRecording.
  {
    const base = fakeSwitcher({ recording: PRO_ISO_RECORDING });
    base.ignoreRecordingCommands();
    let resolveName!: () => void;
    const switcher: SwitcherClient = {
      ...base,
      nameRecording: () => new Promise<void>((res) => { resolveName = res; }),
    };
    const target = makeTarget(switcher);
    await target.start(makeReport().report);

    target.runButton('start-recording');
    target.runButton('stop-recording');
    resolveName();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(base.recordingCommands, ['stop'], `Delayed startRecording ran after Stop: ${JSON.stringify(base.recordingCommands)}`);
  }

  // 2. Switcher starts recording while nameRecording is in flight must not send startRecording.
  {
    const base = fakeSwitcher({ recording: PRO_ISO_RECORDING });
    base.ignoreRecordingCommands();
    let resolveName!: () => void;
    const switcher: SwitcherClient = {
      ...base,
      nameRecording: () => new Promise<void>((res) => { resolveName = res; }),
    };
    const target = makeTarget(switcher);
    await target.start(makeReport().report);

    target.runButton('start-recording');
    base.setRecording({ ...PRO_ISO_RECORDING, state: 'recording' });
    resolveName();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(base.recordingCommands, [], `startRecording ran while already recording: ${JSON.stringify(base.recordingCommands)}`);
  }

  // 3. target.stop() while nameRecording is in flight must not call startRecording on closed switcher.
  {
    const base = fakeSwitcher({ recording: PRO_ISO_RECORDING });
    base.ignoreRecordingCommands();
    let rejectName!: (e: Error) => void;
    const switcher: SwitcherClient = {
      ...base,
      nameRecording: () => new Promise<void>((_, rej) => { rejectName = rej; }),
    };
    const target = makeTarget(switcher);
    await target.start(makeReport().report);

    target.runButton('start-recording');
    await target.stop();
    rejectName(new Error('Socket closed'));
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(base.recordingCommands, [], `startRecording ran after target.stop(): ${JSON.stringify(base.recordingCommands)}`);
  }

  // 4. Late startRecording rejection after switcher is already recording must not stick a red error.
  {
    const base = fakeSwitcher({ recording: PRO_ISO_RECORDING });
    let rejectStart!: (e: Error) => void;
    const switcher: SwitcherClient = {
      ...base,
      startRecording: () => new Promise<void>((_, rej) => { rejectStart = rej; }),
    };
    const target = makeTarget(switcher);
    const { rec, report } = makeReport();
    await target.start(report);

    target.runButton('start-recording');
    await new Promise((r) => setTimeout(r, 10));
    base.setRecording({ ...PRO_ISO_RECORDING, state: 'recording' });
    rejectStart(new Error('Command timed out'));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(rec.problem, null, `Late Start rejection stuck problem on active recording: ${JSON.stringify(rec.problem)}`);
  }
} finally {
  console.error = origError;
}
