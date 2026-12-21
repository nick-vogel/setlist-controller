import assert from 'node:assert/strict';
import { Atem, Commands, Enums } from '../../../../node_modules/atem-connection/dist/index.js';
import { atemKind } from '../../../../src/server/atem.ts';
import { atemSwitcher } from '../../../../src/server/atem-switcher.ts';
import { manualClock } from '../../../../src/server/clock.ts';

const { RecordingStatus, RecordingError, RecordingDiskStatus } = Enums;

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

const cap = captureLogs();
const clock = manualClock();
const atem = new Atem();
const socket = atem.client.socket;
const packet = (...commands) => socket.emit('receivedCommands', commands);
const status = (state, error, recordingTimeAvailable) =>
  new Commands.RecordingStatusUpdateCommand({ state, error, recordingTimeAvailable });

atem.connect = async () => {};
atem.destroy = async () => {};

const created = atemKind({ client: () => atemSwitcher(() => atem, () => true), clock }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
if ('problems' in created) throw new Error(created.problems.join('; '));
const target = created.target;
await target.start(noopReport());

const topology = new Commands.TopologyCommand({ mixEffects: 1, sources: 10, multiviewers: 0 });
packet(
  new Commands.VersionCommand(Enums.ProtocolVersion.V8_1_1),
  topology,
  new Commands.ProgramInputUpdateCommand(0, { source: 1 }),
  new Commands.RecordingSettingsUpdateCommand({ filename: 'Service', workingSet1DiskId: 1, workingSet2DiskId: 0, recordInAllCameras: false }),
  new Commands.RecordingDiskInfoUpdateCommand(1, { diskId: 1, volumeName: 'Disk 1', recordingTimeAvailable: 10800, status: RecordingDiskStatus.Active, isDelete: false }),
  status(RecordingStatus.Recording, RecordingError.None, 10800),
  new Commands.RecordingISOCommand(true),
  new Commands.InitCompleteCommand(),
);

// Single ATEM packet carrying a DroppingFrames update followed by Idle + MediaFull.
packet(
  status(RecordingStatus.Recording, RecordingError.DroppingFrames, 10790),
  status(RecordingStatus.Idle, RecordingError.MediaFull, 0),
);

await target.stop();
cap.restore();

assert.deepEqual(cap.lines.slice(1), [
  ['error', 'Setlist server: the ATEM reports dropping frames while recording "Service", 0:00 in.'],
  ['out', 'Setlist server: the ATEM stopped recording "Service" after 0:00.'],
  ['error', 'Setlist server: the ATEM reports a full disk while not recording.'],
]);
