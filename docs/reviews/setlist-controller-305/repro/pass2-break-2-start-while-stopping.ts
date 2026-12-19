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
  return { connections, clock, row: () => connections.rows()[0]! };
}

// Case A: Start pressed while stopping; switcher ignores Start and finishes stopping to idle at 1s.
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'stopping' } });
  switcher.ignoreRecordingCommands();
  const { connections, clock, row } = await startRig(switcher);
  try {
    connections.command({ kind: 'run-button', target: 'atem', button: 'start-recording' });
    clock.advance(1000);
    switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: null });
    clock.advance(5000);
    assert.deepEqual(
      row().problems,
      ['The ATEM has not started recording 5 seconds after Start recording.'],
      'Expected 5s Start check to turn row red after Start was ignored during stopping',
    );
  } finally {
    await connections.stop();
  }
}

// Case B: Start pressed while stopping; switcher stays stopping past 5s, then finishes stopping to idle at 6s.
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'stopping' } });
  switcher.ignoreRecordingCommands();
  const { connections, clock, row } = await startRig(switcher);
  try {
    connections.command({ kind: 'run-button', target: 'atem', button: 'start-recording' });
    clock.advance(5000);
    assert.deepEqual(
      row().problems,
      ['The ATEM has not started recording 5 seconds after Start recording.'],
      'Expected 5s Start check to turn row red when still stopping after 5s',
    );
    clock.advance(1000);
    switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: null });
    assert.deepEqual(
      row().problems,
      ['The ATEM has not started recording 5 seconds after Start recording.'],
      'Expected 5s Start problem to stay on the row when stopping finishes to idle',
    );
  } finally {
    await connections.stop();
  }
}
