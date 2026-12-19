import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { PRO_ISO_RECORDING, fakeSwitcher } from '../../../../test/fake-switcher.ts';

// Proves Break 1 (pass 3): when a recording stops with a switcher error (either on its own, such as
// disk-full, or after Stop recording on disk-error) and the disk is later swapped for a healthy one
// (idle, error: null), recordingWanted stays true because takeRecordingReport() requires
// before !== 'idle'. Stop recording stays enabled on an idle healthy switcher with no Start waiting,
// and a subsequent idle disk pull turns the row red instead of staying in the pre-service check.
async function checkScenario(label: string, pressStopFirst: boolean, stopError: 'disk-full' | 'disk-error') {
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'recording' } });
  if (pressStopFirst) switcher.ignoreRecordingCommands();
  const created = atemKind({ client: () => switcher, clock: manualClock() }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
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
    if (pressStopFirst) target.runButton('stop-recording');

    // Recording stops on an error: row turns red.
    switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: stopError, timeLeft: 0 });
    assert.ok(lastProblem !== null, `${label}: expected red row on ${stopError}`);

    // Producer swaps in a healthy formatted USB disk: switcher is now idle with no error and no Start waiting.
    switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: null });
    assert.equal(lastProblem, null, `${label}: red row should clear when error clears`);

    const stopButton = target.buttons.find((button) => button.id === 'stop-recording');
    assert.equal(stopButton?.disabled, true, `${label}: Stop recording should be disabled on idle healthy switcher after recovery, got ${JSON.stringify(stopButton)}`);

    // Later, still idle with no Start pressed, unplugging the disk must stay in the pre-service check, not turn the row red.
    switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: 'no-disk', disks: [] });
    assert.equal(lastProblem, null, `${label}: later idle disk pull must not turn row red, got ${JSON.stringify(lastProblem)}`);
  } finally {
    await target.stop();
  }
}

await checkScenario('disk-full recovery', false, 'disk-full');
await checkScenario('Stop + disk-error recovery', true, 'disk-error');
