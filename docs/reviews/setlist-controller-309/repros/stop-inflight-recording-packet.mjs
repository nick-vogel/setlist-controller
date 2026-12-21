import assert from 'node:assert/strict';
import { Atem, Commands, Enums } from '../../../../node_modules/atem-connection/dist/index.js';
import { atemKind } from '../../../../src/server/atem.ts';
import { atemSwitcher } from '../../../../src/server/atem-switcher.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

const { RecordingStatus, RecordingError, RecordingDiskStatus } = Enums;

function countingClock() {
  const base = manualClock();
  let active = 0;
  return {
    now: () => base.now(),
    advance: (ms) => base.advance(ms),
    activeTimers: () => active,
    every(ms, tick) {
      active += 1;
      let cancelled = false;
      const stop = base.every(ms, tick);
      return () => {
        if (!cancelled) {
          cancelled = true;
          active -= 1;
        }
        stop();
      };
    },
  };
}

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

// Case A: Real Atem + atemSwitcher where an in-flight recording packet arrives during async destroy()
// before the worker emits 'disconnect'.
{
  const cap = captureLogs();
  const clock = countingClock();
  const atem = new Atem();
  const socket = atem.client.socket;
  const packet = (...commands) => socket.emit('receivedCommands', commands);
  const status = (state, error, recordingTimeAvailable) =>
    new Commands.RecordingStatusUpdateCommand({ state, error, recordingTimeAvailable });

  let finishDisconnect = () => {};
  atem.connect = async () => {};
  atem.destroy = () =>
    new Promise((resolve) => {
      finishDisconnect = () => {
        socket.emit('disconnect');
        resolve();
      };
    });

  const target = createTarget(atemSwitcher(() => atem, () => true), clock);
  await target.start(noopReport());

  const topology = new Commands.TopologyCommand({ mixEffects: 1, sources: 10, multiviewers: 0 });
  packet(
    new Commands.VersionCommand(Enums.ProtocolVersion.V8_1_1),
    topology,
    new Commands.ProgramInputUpdateCommand(0, { source: 1 }),
    new Commands.RecordingSettingsUpdateCommand({ filename: 'Service', workingSet1DiskId: 1, workingSet2DiskId: 0, recordInAllCameras: false }),
    new Commands.RecordingDiskInfoUpdateCommand(1, { diskId: 1, volumeName: 'Disk 1', recordingTimeAvailable: 10800, status: RecordingDiskStatus.Active, isDelete: false }),
    status(RecordingStatus.Recording, RecordingError.None, 10800),
    new Commands.RecordingDurationUpdateCommand({ hours: 0, minutes: 5, seconds: 0, frames: 0, isDropFrame: false }),
    new Commands.RecordingISOCommand(true),
    new Commands.InitCompleteCommand(),
  );
  clock.advance(25_000);
  const beforeStop = cap.lines.length;

  const stopping = target.stop();
  // An in-flight recording time-left update arrives from the socket worker before disconnect completes.
  packet(status(RecordingStatus.Recording, RecordingError.None, 10775));
  const timersMidShutdown = clock.activeTimers();
  finishDisconnect();
  await stopping;

  cap.restore();
  const afterStop = cap.lines.slice(beforeStop);
  assert.deepEqual({ timersMidShutdown, afterStop }, { timersMidShutdown: 0, afterStop: [] });
}

// Case B: Client whose close() does not emit onConnection(false) leaves restarted timers leaked after stop().
{
  const cap = captureLogs();
  const clock = countingClock();
  const sw = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, name: 'Service', state: 'recording' } });
  let finishClose = async () => {};
  const origClose = sw.close;
  sw.close = () =>
    new Promise((resolve) => {
      finishClose = async () => {
        await origClose();
        resolve();
      };
    });

  const target = createTarget(sw, clock);
  await target.start(noopReport());
  const stopping = target.stop();
  sw.setRecording({ ...PRO_ISO_RECORDING, name: 'Service', state: 'recording', timeLeft: 10700 });
  await finishClose();
  await stopping;

  cap.restore();
  assert.equal(clock.activeTimers(), 0, `expected 0 leaked timers after stop() resolved, got ${clock.activeTimers()}`);
}
