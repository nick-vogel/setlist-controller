import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import { startConnections } from '../../../../src/server/connections.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

const SET = { songs: [], warnings: [] };
const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
const releaseNaming = switcher.holdNaming();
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
try {
  connections.command({ kind: 'run-button', target: 'atem', button: 'start-recording' });
  assert.equal(switcher.recordingNames.length, 1);

  // Recording starts at the switcher while nameRecording is still in flight.
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'recording' });
  releaseNaming();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(
    switcher.recordingCommands,
    [],
    'Expected no startRecording command once the switcher already reports recording',
  );
} finally {
  await connections.stop();
}
