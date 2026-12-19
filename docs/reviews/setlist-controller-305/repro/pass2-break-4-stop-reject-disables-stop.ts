import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import { startConnections } from '../../../../src/server/connections.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

const SET = { songs: [], warnings: [] };
const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
switcher.ignoreRecordingCommands();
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
  const row = () => connections.rows()[0]!;
  connections.command({ kind: 'run-button', target: 'atem', button: 'start-recording' });
  clock.advance(5000);
  assert.deepEqual(row().problems, ['The ATEM has not started recording 5 seconds after Start recording.']);
  assert.notEqual(row().buttons.find((button) => button.id === 'stop-recording')?.disabled, true);

  switcher.failRecordingCommands('Socket process is not open');
  connections.command({ kind: 'run-button', target: 'atem', button: 'stop-recording' });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(row().problems, ['The ATEM could not stop recording: Socket process is not open.']);
  assert.notEqual(
    row().buttons.find((button) => button.id === 'stop-recording')?.disabled,
    true,
    'Expected Stop recording to remain enabled while reporting a Stop failure',
  );
} finally {
  await connections.stop();
}
