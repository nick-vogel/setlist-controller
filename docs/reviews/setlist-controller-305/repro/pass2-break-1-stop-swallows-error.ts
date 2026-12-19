import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import { startConnections } from '../../../../src/server/connections.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

const SET = { songs: [], warnings: [] };

async function startRig(switcher: ReturnType<typeof fakeSwitcher>) {
  const clock = manualClock();
  const created = atemKind({ client: () => switcher, clock }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
  if (!('target' in created)) throw new Error(`unexpected config problems: ${created.problems.join(', ')}`);
  const connections = startConnections({
    targets: [{ kind: 'ready', target: created.target }],
    clock,
    set: () => SET,
    current: () => null,
    bar: () => 4,
    meters: () => new Map(),
    position: () => null,
    dueAt: () => null,
    predict: () => null,
    tempo: () => 120,
    loop: () => null,
    playsOn: () => false,
    following: () => 'end',
    onChange() {},
  });
  await connections.start();
  return { connections, row: () => connections.rows()[0]! };
}

// Case A: Stop recording held while recording, then switcher reports idle with disk-error.
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'recording' } });
  switcher.ignoreRecordingCommands();
  const { connections, row } = await startRig(switcher);
  try {
    connections.command({ kind: 'run-button', target: 'atem', button: 'stop-recording' });
    switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: 'disk-error' });
    assert.deepEqual(
      row().problems,
      ["The ATEM stopped recording: its disk reports an error."],
      'Expected disk error on stop to turn the row red',
    );
  } finally {
    await connections.stop();
  }
}

// Case B: Stop recording held while recording with dropping-frames (switcher has not stopped yet).
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'recording', error: 'dropping-frames' } });
  switcher.ignoreRecordingCommands();
  const { connections, row } = await startRig(switcher);
  try {
    assert.deepEqual(row().problems, ['The ATEM is dropping frames while it records.']);
    connections.command({ kind: 'run-button', target: 'atem', button: 'stop-recording' });
    assert.deepEqual(
      row().problems,
      ['The ATEM is dropping frames while it records.'],
      'Expected dropping-frames problem to stay on the row while still recording',
    );
  } finally {
    await connections.stop();
  }
}
