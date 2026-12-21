import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

function noopReport() {
  return {
    status() {},
    changedByHand() {},
    movedOut() {},
    switched() {},
    state() {},
    indicator() {},
    actedOn() {},
    missed() {},
    problem() {},
    pick() {},
    fileChanged() {},
  };
}

function captureLogs() {
  const lines = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...args) => lines.push(['out', args.map(String).join(' ')]);
  console.error = (...args) => lines.push(['error', args.map(String).join(' ')]);
  return {
    lines,
    restore() {
      console.log = origLog;
      console.error = origErr;
    },
  };
}

function createTarget(client, clock) {
  const created = atemKind({ client: () => client, clock }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
  if ('problems' in created) throw new Error(created.problems.join('; '));
  return created.target;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

// Case A: Start pressed in controller while nameRecording is in flight; switcher starts recording
// "Rehearsal" meanwhile, then nameRecording completes with today's name (the race in test/atem.test.ts:1741).
{
  const cap = captureLogs();
  const clock = manualClock();
  const sw = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, name: 'Rehearsal' } });
  const release = sw.holdNaming();
  const target = createTarget(sw, clock);
  await target.start(noopReport());

  target.runButton('start-recording');
  sw.setRecording({ ...PRO_ISO_RECORDING, name: 'Rehearsal', state: 'recording' });
  release();
  await flush();
  assert.deepEqual(sw.recordingCommands, []);

  clock.advance(65_000);
  sw.setRecording({ ...sw.recording(), state: 'idle' });
  await target.stop();
  cap.restore();

  assert.deepEqual(cap.lines, [
    ['out', 'Setlist server: the ATEM started recording "Rehearsal", 3 h 0 min left on the disk.'],
    ['out', 'Setlist server: the ATEM is recording "Rehearsal", 1:00 in, 3 h 0 min left on the disk.'],
    ['out', 'Setlist server: the ATEM stopped recording "Rehearsal" after 1:05.'],
  ]);
}

// Case B: Switcher reports the next recording's name on the stop report itself.
{
  const cap = captureLogs();
  const clock = manualClock();
  const sw = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, name: 'Service' } });
  const target = createTarget(sw, clock);
  await target.start(noopReport());

  sw.setRecording({ ...PRO_ISO_RECORDING, name: 'Service', state: 'recording' });
  clock.advance(30_000);
  sw.setRecording({ ...PRO_ISO_RECORDING, name: 'Next', state: 'idle' });
  await target.stop();
  cap.restore();

  assert.deepEqual(cap.lines, [
    ['out', 'Setlist server: the ATEM started recording "Service", 3 h 0 min left on the disk.'],
    ['out', 'Setlist server: the ATEM stopped recording "Service" after 0:30.'],
  ]);
}
