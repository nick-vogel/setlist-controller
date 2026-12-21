import { realClock, type Clock } from './clock.ts';
import type { TargetKind } from './connections-config.ts';
import type { Cue } from './cues.ts';
import { COUNT_OFF } from './playback-controller.ts';
import type { DeviceCheck, Target, TargetButton, TargetReport } from './target.ts';

// The ATEM: the video switcher that feeds the lobby screens. Armed, it cuts the lobby feed to Camera
// at each Count Off, so the lobby sees the band as a song starts. Its row offers the producer a cut
// to Pro and a cut to Camera by hand, and shows the input on program. Nothing cuts to Pro on its
// own: the producer presses Pro during setup. A cut made at the ATEM itself, as in ATEM Software
// Control, is a change by hand, which pauses the ATEM armed until the producer arms it again; its
// own cuts never do. The switcher's report of the cut a Count Off caused is the ATEM acting on that
// Count Off, so the server measures how late it acted; no other cue is measured. Its pre-service
// check names any configured input the ATEM does not have, or that is one of the ATEM's own sources,
// such as Color Bars, rather than a camera or video input, and the ATEM's model and firmware.
//
// On a switcher that records to its own USB disk, as the ATEM Mini Pro ISO does, the row also offers
// Start recording and a Stop recording that runs only on press-and-hold, and shows the recording as
// the switcher reports it: Recording, Stopping or Not recording, with the time left on the disk.
// Nothing else starts or stops it: no cue, no Arm, no Fade out, so a rehearsal never starts one and
// nothing cuts the service's recording short. A Start or a Stop that cannot be sent, a Start the
// switcher has not acted on within 5 seconds, and an error the switcher reports once a recording was
// asked for or seen running, turn the row red with the reason.
// The pre-service check names what would spoil the service's recording: no disk, a disk that is
// unformatted, full or in error, under 90 minutes left, and ISO recording off. Of the switcher's
// recording settings the controller sets the file name alone, by the day's date at each Start; the
// disk and ISO recording stay with ATEM Software Control. A switcher that cannot record, as the
// original ATEM Mini, shows neither button and no recording line.
//
// The adapter talks to the ATEM only through a switcher client of its own (SwitcherClient). The
// production one is built on the atem-connection library (atem-switcher.ts), the only module that
// imports it; the tests pass a fake (test/fake-switcher.ts).

export type SwitcherInfo = {
  // Such as "ATEM Mini".
  model: string;
  // The protocol version the ATEM reports, such as "8.1.1".
  version: string;
};

// One input the ATEM has.
export type SwitcherInput = {
  // The input number, as in the connections config.
  input: number;
  // Whether it is an external video input, such as a camera or a computer, rather than one of the
  // ATEM's own sources, such as Black, Color Bars, a color generator or a media player.
  external: boolean;
  // The name the ATEM gives it, such as "Color Bars".
  name: string;
};

// The switcher's own recording to its USB disk, as an ATEM Mini Pro ISO reports it. Times are in
// seconds: on 2026-12-18 a Pro ISO on firmware 10.3 reported 34268 seconds left while ATEM Software
// Control showed 9 h 31 min (setlist-controller#306).
export type SwitcherRecording = {
  // Whether it records now, is finishing its files after a stop, or is not recording.
  state: 'idle' | 'recording' | 'stopping';
  error: RecordingError | null;
  // The name the switcher records under, its folder and files on the disk: the recording's under way,
  // or the next one's. Null while it has none.
  name: string | null;
  // How long the switcher says it can still record, or null while it has not said. The row and the
  // check read the working disk's own time first (workingTimeLeft).
  timeLeft: number | null;
  // Whether it records every input to a file of its own beside the program (ISO recording), or
  // null while it has not said.
  iso: boolean | null;
  // How long the recording has run, as the switcher last said, or null while it has not said. A Pro
  // ISO says so at connect and at a stop alone, never while it records, so a running count is the
  // adapter's own.
  elapsed: number | null;
  // Each disk it reports, by the name the disk carries; working is the disk it records to first. A
  // disk pulled out is gone from the list.
  disks: { name: string; status: RecordingDiskStatus; timeLeft: number; working: boolean }[];
};
export type RecordingError = 'no-disk' | 'disk-full' | 'disk-error' | 'unformatted' | 'dropping-frames' | 'unknown';
export type RecordingDiskStatus = 'idle' | 'unformatted' | 'active' | 'recording';
export type RecordingCommand = 'start' | 'stop';

export type SwitcherClient = {
  // Starts connecting to the ATEM at host. It resolves once the client is connecting, and from then
  // on the client retries an ATEM it cannot reach, and reconnects on its own after a drop, until
  // close(). It rejects when the client could not start, or when the call into its running socket
  // process failed, and then the client may come online on its own or never, so the adapter connects
  // again until it is online.
  connect(host: string): void | Promise<void>;
  close(): Promise<void>;
  // Called with true each time the client connects, and with false each time it loses the ATEM.
  onConnection(listener: (connected: boolean) => void): void;
  // Called with the reason each time the client stops reconnecting on its own after a drop, and will
  // not try again until connect is called: a failed reconnect after its socket process respawns, or a
  // socket process that could not restart at all. It reports offline first.
  onGaveUp(listener: (reason: string) => void): void;
  // Called with the input on program on every program report while connected, whoever made the cut:
  // the adapter, or someone at the ATEM. A cut to the input already on program may go unreported:
  // on 2026-11-08 an ATEM Mini (firmware 8.1.1, atem-connection 3.10.3) brought the
  // production client no program change for one, so it never calls this for one. The fake switcher
  // reports one, and the adapter handles either. A report that carries several program changes, as
  // one packet from the ATEM can, calls it once for each, in order.
  onProgram(listener: (input: number) => void): void;
  // The input on program now, or null while not connected.
  programInput(): number | null;
  // The inputs the ATEM has, its own sources included, or none while not connected.
  inputs(): SwitcherInput[];
  // The ATEM's model and version, or null while not connected.
  info(): SwitcherInfo | null;
  // Puts the input on program, as a cut.
  changeProgramInput(input: number): Promise<void>;
  // The switcher's recording as it last reported it, or null while not connected and on a switcher
  // that cannot record, such as the original ATEM Mini, which never reports one.
  recording(): SwitcherRecording | null;
  // Called on each change the switcher reports to its recording while connected, whoever made it:
  // the adapter, or someone at the switcher or in ATEM Software Control.
  onRecording(listener: () => void): void;
  // Asks the switcher to give the next recording that name, its folder and files on the disk, with the
  // same promise as a Start's.
  nameRecording(name: string): Promise<void>;
  // Asks the switcher to start or stop recording. Each resolves once the command is sent, not once the
  // switcher reports the change, and rejects only when it could not be sent, such as on a closed
  // socket: the library resolves a command the switcher never answers too.
  startRecording(): Promise<void>;
  stopRecording(): Promise<void>;
};

// The ATEM's section in the connections config file: its address, and the input numbers of the Pro
// feed and the camera.
//
//   { "targets": { "atem": { "host": "192.168.10.240", "pro": 1, "camera": 2 } } }
//
// Its target opts out of the Fade out pause: a cut to Camera is wanted when the music comes back.
export function atemKind({ client, clock = realClock }: { client: () => SwitcherClient; clock?: Pick<Clock, 'now' | 'every'> }): TargetKind {
  return {
    label: LABEL,
    create(section) {
      const problems = sectionProblems(section);
      if (problems.length > 0) return { problems };
      return { target: atemTarget(client(), clock, section.host as string, { pro: section.pro as number, camera: section.camera as number }) };
    },
  };
}

const LABEL = 'ATEM';

const CUT_BUTTONS: TargetButton[] = [
  { id: 'pro', label: 'Pro' },
  { id: 'camera', label: 'Camera' },
];
const RECORDING_BUTTONS: TargetButton[] = [
  { id: 'start-recording', label: 'Start recording' },
  { id: 'stop-recording', label: 'Stop recording', hold: true },
];

// The least recording time left on the disk the check passes: a service of about 65 minutes, as Nick
// put it on 2026-12-16 (setlist-controller#262), with room to start early and stop late.
const LEAST_RECORDING_SECONDS = 90 * 60;

// How long after a Start the switcher may still report itself not recording, idle or still stopping
// an old recording, before the row turns red. On the bench (setlist-controller#306) the Pro ISO
// reported a recording within about 100 ms of a Start.
const START_CHECK_MS = 5000;

// How often the server's log notes a recording under way, with the time left on the disk.
const LOG_EVERY_MS = 60_000;

// Each recording error as the server's log names it.
const ERROR_NAMES: Record<RecordingError, string> = {
  'no-disk': 'no disk',
  'disk-full': 'a full disk',
  'disk-error': 'a disk error',
  unformatted: 'an unformatted disk',
  'dropping-frames': 'dropping frames',
  unknown: 'a recording error it does not name',
};

// How long after one of its own cuts the ATEM still takes a program report of that input as the
// cut's own. An ATEM on the stage network answers in milliseconds; the window only bounds a cut
// whose report never comes.
const OWN_CUT_WINDOW_MS = 2000;

// How long after a connect that rejects, or after the switcher client gives up reconnecting on its
// own, the ATEM connects again, unless it comes online first. A connect rejects when the library
// cannot start its socket process, and then the library never retries on its own, so without this
// the ATEM would stay offline until a restart. It also rejects when the call into a running socket
// process fails, and then the library may come online by itself once that process restarts. The
// client gives up when the library's socket process respawns and the library's own reconnect after
// it rejects, or when that process could not restart at all, and then nothing in the library tries
// again. The library retries an unreachable ATEM
// every second; a socket process that fails is a fault on this Mac, so a slower pause keeps the log
// readable without leaving the ATEM offline long.
const RETRY_MS = 5000;

function sectionProblems(section: Record<string, unknown>): string[] {
  const problems: string[] = [];
  if (typeof section.host !== 'string' || section.host.trim() === '') problems.push('The ATEM\'s "host" must be its address, such as "192.168.10.240".');
  const input = (field: 'pro' | 'camera', example: number) => {
    const value = section[field];
    const good = typeof value === 'number' && Number.isInteger(value) && value > 0;
    if (!good) problems.push(`The ATEM's "${field}" must be the input number of the ${field === 'pro' ? 'Pro feed' : 'camera'}, a whole number such as ${example}.`);
    return good;
  };
  const pro = input('pro', 1);
  const camera = input('camera', 2);
  if (pro && camera && section.pro === section.camera) problems.push('The ATEM\'s "pro" and "camera" must be different inputs.');
  return problems;
}

// The ATEM's two inputs by their names in the config.
type Inputs = { pro: number; camera: number };

// The only cue the ATEM acts on: a Count Off.
const actsOn = (cue: Cue) => cue.name === COUNT_OFF;

function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'>, host: string, inputs: Inputs): Target {
  const failed = (what: string) => (error: unknown) => console.error(`Setlist server: the ATEM could not ${what}`, error);
  // The input on program as last reported, and the ATEM's own cuts whose reports have not come yet,
  // each with the cue that caused it, or null for a cut the producer's button made.
  let known: number | null = null;
  let sent: { input: number; at: number; cue: Cue | null }[] = [];
  // Every cut the ATEM sends goes through here. It is recorded before it is sent, since a switcher
  // client may report it before changeProgramInput returns. A cut the switcher client refuses is
  // dropped from the record before it is logged, since no report of it will come.
  const cut = (input: number, what: string, cue: Cue | null = null) => {
    const mine = { input, at: clock.now(), cue };
    sent.push(mine);
    switcher.changeProgramInput(input).catch((error: unknown) => {
      sent = sent.filter((entry) => entry !== mine);
      failed(what)(error);
    });
  };
  // The ATEM's own cut a program report of input is, or null when it is none: each cut accounts for
  // one report, the oldest first. The ATEM applies cuts in order, so a report that matches one also
  // drops every older own cut: the ATEM has moved past them, and one report can stand for several. A
  // cut whose report has not come within the window is dropped.
  const ownCut = (input: number) => {
    const now = clock.now();
    sent = sent.filter(({ at }) => now - at <= OWN_CUT_WINDOW_MS);
    const own = sent.findIndex((cut) => cut.input === input);
    const match = sent[own] ?? null;
    if (own >= 0) sent = sent.slice(own + 1);
    return match;
  };
  // The report start() was handed, for the recording's line and problem, which a button press and a
  // failed press change outside start().
  let reporter: TargetReport | null = null;
  // Whether a recording is wanted or under way: the producer pressed Start recording, or the switcher
  // reported one running or stopping, and neither an idle report with no error, while no Start
  // waits, nor a Stop recording on an idle switcher came since. Only then does a recording error the switcher reports turn the row red; the
  // error of an idle switcher nobody asked to record is the pre-service check's. A Stop pressed while
  // the switcher records leaves it wanted until the switcher stops cleanly, so an error it stops on
  // still shows. A Start that never ran stays wanted until a Stop, even once the disk is fixed, since
  // the producer asked for a recording that is not running.
  let recordingWanted = false;
  // Whether a Start is waiting for the switcher to record: from a Start pressed while it was not
  // recording until it reports a recording, a Stop, or a drop. An old recording that finishes
  // stopping meanwhile is no clean stop of it.
  let awaitingStart = false;
  // The state the switcher last reported, or null before a report and while it reports none.
  let lastState: SwitcherRecording['state'] | null = null;
  // When the recording under way began, by the clock, so the top bar counts it: the switcher's report
  // of a recording, less, for one already running at connect, the time the switcher says it has run.
  // Null while it is not recording. The count ticks each second while it records.
  let recordingSince: number | null = null;
  let stopTicking: (() => void) | null = null;
  let stopLogging: (() => void) | null = null;
  const tickWhileRecording = (recording: boolean) => {
    if (recording && !stopTicking) stopTicking = clock.every(1000, show);
    if (recording && !stopLogging) stopLogging = clock.every(LOG_EVERY_MS, logRunning);
    if (!recording && stopTicking) {
      stopTicking();
      stopTicking = null;
    }
    if (!recording && stopLogging) {
      stopLogging();
      stopLogging = null;
    }
  };
  // The server's log of the recording (setlist-controller#309), so a recording that fails during a
  // service leaves a record of when and why: each start and stop, each error the switcher reports and
  // its clearing, a line a minute while it records, and a drop while it records. It logs changes
  // alone: a report that repeats the state, the error and the name logs nothing. The error it last
  // logged, or undefined before a report and after a drop, so a connect logs an error it finds; and
  // the name it last saw, for a drop, after which the switcher reports none.
  let loggedError: RecordingError | null | undefined;
  let lastName: string | null = null;
  const named = () => `"${lastName ?? 'unnamed'}"`;
  const running = (since: number | null) => clockTime(since === null ? 0 : clock.now() - since);
  const left = (recording: SwitcherRecording) => {
    const time = workingTimeLeft(recording);
    return time === null ? '' : `, ${duration(time)} left on the disk`;
  };
  const logRunning = () => {
    const recording = switcher.recording();
    if (recording?.state !== 'recording') return;
    console.log(`Setlist server: the ATEM is recording ${named()}, ${running(recordingSince)} in${left(recording)}.`);
  };
  // Logs the change from the state reported before, with the recording's start then, to the report.
  const logReport = (recording: SwitcherRecording, before: SwitcherRecording['state'] | null, sinceBefore: number | null) => {
    lastName = recording.name;
    if (recording.state === 'recording' && before === null) console.log(`Setlist server: the ATEM is recording ${named()} as it connects, ${running(recordingSince)} in${left(recording)}.`);
    else if (recording.state === 'recording' && before !== 'recording') console.log(`Setlist server: the ATEM started recording ${named()}${left(recording)}.`);
    if (before === 'recording' && recording.state !== 'recording') console.log(`Setlist server: the ATEM stopped recording ${named()} after ${running(sinceBefore)}.`);
    if (recording.error === loggedError) return;
    const during = recording.state === 'recording' ? `recording ${named()}, ${running(recordingSince)} in` : recording.state === 'stopping' ? 'stopping its recording' : 'not recording';
    if (recording.error !== null) console.error(`Setlist server: the ATEM reports ${ERROR_NAMES[recording.error]} while ${during}.`);
    else if (loggedError) console.log(`Setlist server: the ATEM no longer reports a recording error (${ERROR_NAMES[loggedError]}).`);
    loggedError = recording.error;
  };
  // What went wrong with the producer's last Start or Stop: it could not be sent, or the switcher
  // had not started 5 seconds after a Start. It holds until the next press. A Stop's also clears once
  // the switcher leaves the state it failed in, a Start's once the switcher records, so an old
  // recording that finishes stopping never clears it, and the 5 second line once the switcher names
  // its own reason.
  let pressProblem: { command: RecordingCommand; problem: string; state: SwitcherRecording['state'] | null; timeout?: true } | null = null;
  // The recording's problem as last reported on the row, so it is reported once per change and
  // never clears a connect's problem it did not set.
  let shownRecordingProblem: string | null = null;
  const show = () => {
    if (!reporter) return;
    const recording = switcher.recording();
    const lines = [...(programLine(known, inputs, switcher.inputs()) ?? []), ...(recording ? [recordingLine(recording)] : [])];
    reporter.state(lines.length > 0 ? lines : null);
    reporter.indicator(indicatorOf(recording?.state ?? 'idle', recordingSince, clock.now()));
    const problem = pressProblem?.problem ?? (recording && recordingWanted ? recordingProblem(recording) : null);
    if (problem === shownRecordingProblem) return;
    shownRecordingProblem = problem;
    reporter.problem(problem);
  };
  // The row's problem from the connection, or null to clear it. It replaces any recording problem,
  // which is reported again on its next change.
  const connectionProblem = (report: TargetReport, problem: string | null) => {
    shownRecordingProblem = null;
    report.problem(problem);
  };
  // Takes the switcher's report of its recording into whether one is under way, and drops a press's
  // problem once the switcher has moved on: a Stop's once the state changes from the one it failed
  // in, a Start's once the switcher records, and the 5 second line once the switcher names its own
  // reason.
  //
  // An idle report with no error ends a wanted recording, unless a Start is still waiting: an idle
  // report between a Start and the switcher's answer, such as a disk's time, or an old recording
  // that finishes stopping, leaves it wanted, so an error that comes after it still turns the row red.
  const takeRecordingReport = () => {
    const recording = switcher.recording();
    const before = lastState;
    const sinceBefore = recordingSince;
    lastState = recording?.state ?? null;
    // A recording seen at connect has run for the time the switcher says; one that starts while
    // connected starts now.
    if (recording?.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
    if (recording?.state !== 'recording') recordingSince = null;
    tickWhileRecording(recording?.state === 'recording');
    if (!recording) {
      loggedError = undefined;
      return;
    }
    logReport(recording, before, sinceBefore);
    if (recording.state === 'recording') {
      awaitingStart = false;
      cancelStartCheck();
    }
    const cleared = pressProblem?.command === 'start' ? recording.state === 'recording' || (pressProblem.timeout === true && recordingProblem(recording) !== null) : pressProblem?.state !== recording.state;
    if (pressProblem && cleared) pressProblem = null;
    if (recording.state !== 'idle') recordingWanted = true;
    else if (recording.error === null && !awaitingStart) recordingWanted = false;
  };
  // A drop or a stop forgets the recording under way, so the next connect counts from the time the
  // switcher says it has run.
  // A drop forgets what the producer asked for too: whether a recording is wanted, a press's problem,
  // a Start's pending check and any Start still on its way, so the next connect takes the switcher's
  // own report as it is, as it takes the input on program.
  const forgetRecording = () => {
    loggedError = undefined;
    lastState = null;
    recordingSince = null;
    tickWhileRecording(false);
    recordingWanted = false;
    awaitingStart = false;
    pressProblem = null;
    cancelStartCheck();
    press += 1;
  };
  // The check's recording lines as of the switcher's last report, so a report that changes them, such
  // as ISO turned off or a disk pulled, runs the check again, and one that leaves them as they were
  // does not. Under 90 minutes left, the time is in a line, so each minute runs the check again.
  let lastCheckLines = '';
  const recheckOnChange = (report: TargetReport) => {
    const now = JSON.stringify(switcherRecordingCheck(switcher));
    if (now === lastCheckLines) return;
    lastCheckLines = now;
    report.fileChanged();
  };
  // The pending check that a Start took, if any.
  let startCheck: (() => void) | null = null;
  const cancelStartCheck = () => {
    startCheck?.();
    startCheck = null;
  };
  // The producer's Start or Stop recording. A Start makes a recording wanted, and a Stop on an idle
  // switcher hands one back; a Stop on a switcher that records leaves it wanted until the switcher
  // stops cleanly. A Start goes to a switcher that is not recording, so a press never restarts one.
  // A Stop goes whenever the row offers it: while the switcher reports a recording, or one is
  // wanted. The library resolves a command the switcher
  // never answers, so a Start that the switcher takes with no recording and no error of its own turns
  // the row red once START_CHECK_MS pass.
  // Counts the presses, and each drop and stop, so a Start still naming its recording when a newer
  // press, a drop or a stop comes sends nothing, and an answer to an older press changes nothing.
  let press = 0;
  const record = (command: RecordingCommand) => {
    const recording = switcher.recording();
    if (!recording) return;
    pressProblem = null;
    if (command === 'start') recordingWanted = true;
    else if (recording.state === 'idle') recordingWanted = false;
    awaitingStart = command === 'start' && recording.state !== 'recording';
    cancelStartCheck();
    press += 1;
    const thisPress = press;
    const current = () => thisPress === press;
    if (command === 'start' && recording.state === 'recording') console.error('Setlist server: the ATEM did not send start recording, since it reports itself recording.');
    else {
      // A Start names the recording by the day's date first; a name that cannot be set is logged and
      // the recording starts anyway, under the switcher's last name. A switcher that began recording
      // while the name was on its way gets no Start.
      const asked =
        command === 'start'
          ? switcher
              .nameRecording(recordingName(new Date()))
              .catch(failed('name the recording'))
              .then(() => (current() && switcher.recording()?.state !== 'recording' ? switcher.startRecording() : undefined))
          : switcher.stopRecording();
      // A failure turns the row red only for the latest press: for a Start only while the switcher
      // still does not record, as when it was started at the switcher meanwhile, and for a Stop only
      // while it still records, since an idle or stopping switcher has nothing left to stop.
      asked.catch((error: unknown) => {
        failed(`${command} recording`)(error);
        const state = switcher.recording()?.state ?? null;
        if (!current() || (command === 'start' ? state === 'recording' : state !== 'recording')) return;
        pressProblem = { command, problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state };
        show();
      });
      if (command === 'start') startCheck = clock.every(START_CHECK_MS, checkStart);
    }
    show();
  };
  const checkStart = () => {
    cancelStartCheck();
    const recording = switcher.recording();
    if (!recording || recording.state === 'recording' || !recordingWanted || pressProblem || recordingProblem(recording)) return;
    pressProblem = { command: 'start', problem: `The ATEM has not started recording ${START_CHECK_MS / 1000} seconds after Start recording.`, state: recording.state, timeout: true };
    show();
  };
  // Set by stop, and the pending connect again, if any.
  let stopped = false;
  let retry: (() => void) | null = null;
  // Connects again after a pause, unless one is already pending or the ATEM has stopped, so a give-up
  // during a pause never starts a second one.
  const retryLater = (report: TargetReport) => {
    if (retry || stopped) return;
    const stop = clock.every(RETRY_MS, () => {
      stop();
      retry = null;
      void connectOnce(report);
    });
    retry = stop;
  };
  // Connects once. A connect that resolves cancels any pending connect again and clears any reason on
  // the row, since the client retries on its own from then on. One that rejects is logged, its reason
  // shown on the row, and connected again after a pause, unless the ATEM has stopped: a connect that
  // close() made reject on the way down neither reports nor connects again.
  const connectOnce = async (report: TargetReport) => {
    try {
      await switcher.connect(host);
      if (stopped) return;
      retry?.();
      retry = null;
      // A switcher client may report itself connected before its connect resolves, and the recording
      // it reported then stays on the row.
      connectionProblem(report, null);
      show();
    } catch (error) {
      if (stopped) return;
      failed(`connect to ${host}`)(error);
      connectionProblem(report, `The ATEM could not connect: ${sentence(error)}`);
      retryLater(report);
    }
  };
  return {
    name: 'atem',
    label: LABEL,
    pausesOnFade: false,
    // The program report of a Count Off's cut is the ATEM acting on that Count Off.
    acknowledges: true,
    // A connect that rejects, or a give-up from the switcher client after a drop (a failed reconnect
    // after a respawn, or a socket process that could not restart), leaves the ATEM offline with its
    // reason on the row, and connects again after a pause, until one resolves or the
    // ATEM comes online on its own; the server is never stopped by it. A give-up is not logged again
    // here, since the client logs the library's own line.
    // The row shows the input on program once the ATEM is online, and each change of it after. The
    // server ignores the line while the ATEM is offline, and clears it when the ATEM goes offline.
    // The input on program at each connect is taken as known: a cut made while the ATEM was offline
    // is no change by hand, since nobody can tell who made it. A connect or a disconnect clears the
    // ATEM's own cuts whose reports have not come, since a report lost to the drop never comes after.
    // The recording's line follows each report of it from the switcher, as the program's does.
    async start(report) {
      reporter = report;
      // A report or a drop that comes once stop() has run is from a switcher client on its way down:
      // it changes nothing, logs nothing and starts no timer (setlist-controller#309).
      switcher.onConnection((connected) => {
        if (stopped) return;
        sent = [];
        if (connected) {
          retry?.();
          retry = null;
          connectionProblem(report, null);
        } else {
          if (lastState === 'recording') console.error(`Setlist server: lost the ATEM while it was recording ${named()}, ${running(recordingSince)} in. The switcher keeps its own recording running.`);
          forgetRecording();
          // The recording's problem goes with the connection, before the row reads offline; a
          // connect's own problem, reported after this, still shows.
          if (shownRecordingProblem !== null) {
            shownRecordingProblem = null;
            report.problem(null);
          }
        }
        report.status(connected ? 'online' : 'offline');
        if (connected) {
          known = switcher.programInput();
          // The check runs on its own as the ATEM comes online, so the lines it reads are the base.
          lastCheckLines = JSON.stringify(switcherRecordingCheck(switcher));
          takeRecordingReport();
          show();
        }
      });
      switcher.onRecording(() => {
        if (stopped) return;
        takeRecordingReport();
        show();
        recheckOnChange(report);
      });
      switcher.onGaveUp((reason) => {
        if (stopped) return;
        connectionProblem(report, `The ATEM could not connect: ${sentence(reason)}`);
        retryLater(report);
      });
      // A program report that is not the ATEM's own cut, of an input other than the one on program,
      // is a change by hand, whatever the arm state: the server decides whether it pauses. The row
      // shows the new input before the pause. A report of the input already on program changes
      // nothing on the lobby feed, so it is never a change by hand. The report of a cut a Count Off
      // caused is the ATEM acting on that cue, after the row shows it; the report of a button's cut,
      // or of a cut by hand, acts on none.
      switcher.onProgram((input) => {
        const own = ownCut(input);
        const byHand = !own && input !== known;
        known = input;
        show();
        if (own?.cue) report.actedOn(own.cue);
        if (byHand) report.changedByHand();
      });
      await connectOnce(report);
    },
    // Stops any pending connect again before it closes the switcher client, so shutdown never races a
    // new connect.
    stop() {
      stopped = true;
      retry?.();
      retry = null;
      forgetRecording();
      return switcher.close();
    },
    // A Count Off cuts to Camera, each time, Fire again included, even when Camera is on program
    // already. Every other cue, a song's End included, is ignored, and so never measured.
    actsOn,
    cue(cue: Cue) {
      if (!actsOn(cue)) return;
      cut(inputs.camera, 'cut to Camera', cue);
    },
    // The producer's manual cuts, and Start and Stop recording on a switcher that can record. The
    // server runs them whatever the arm state, never while offline, and a run never pauses the ATEM,
    // nor does the cut's report. The server reads the buttons each time it builds the row, and the
    // recording's line changes whenever the switcher starts or stops reporting a recording, so the
    // row's buttons follow.
    // Stop recording is greyed while the switcher is idle and no recording is wanted, so there is
    // nothing to stop. A Start the switcher never ran is still wanted, so Stop can hand it back.
    get buttons() {
      const recording = switcher.recording();
      if (!recording) return CUT_BUTTONS;
      const nothingToStop = recording.state === 'idle' && !recordingWanted;
      return [...CUT_BUTTONS, ...RECORDING_BUTTONS.map((button) => (button.id === 'stop-recording' && nothingToStop ? { ...button, disabled: true } : button))];
    },
    runButton(id) {
      if (id === 'pro') cut(inputs.pro, 'cut to Pro');
      if (id === 'camera') cut(inputs.camera, 'cut to Camera');
      if (id === 'start-recording') record('start');
      if (id === 'stop-recording') record('stop');
    },
    // The pre-service check matches no song or section name, since the ATEM's only cue is the Count
    // Off. It checks the ATEM itself: each configured input it does not have, and each that is one of
    // its own sources rather than a camera or video input, by the name the ATEM gives it, Pro first,
    // and its model and firmware, problem or not. The firmware is the protocol version the ATEM
    // reports, which the library names by firmware release. On a switcher that can record, it also
    // names what would spoil the service's recording, after the inputs.
    check: () => deviceCheck(switcher, inputs),
  };
}

function deviceCheck(switcher: SwitcherClient, inputs: Inputs): DeviceCheck {
  const has = new Map(switcher.inputs().map((input) => [input.input, input]));
  const problems = (['pro', 'camera'] as const).flatMap((field) => {
    const label = `${field === 'pro' ? 'Pro' : 'Camera'} is input ${inputs[field]}`;
    const input = has.get(inputs[field]);
    if (!input) return [`${label}, which this ATEM does not have.`];
    if (!input.external) return [`${label}, which is ${input.name}, not a camera or video input.`];
    return [];
  });
  problems.push(...switcherRecordingCheck(switcher));
  const info = switcher.info();
  const notes = info ? [`Model: ${info.model}, firmware ${info.version}.`] : [];
  return { problems, notes };
}

// The row's line for the input on program, and no line while it is not known. Pro and Camera show by
// their own names, whatever the ATEM calls their inputs. Any other input shows by the name the ATEM
// gives it in named, the switcher's inputs at the time of the report, so a rename at the ATEM shows on
// the next report. An input the ATEM does not list, or names with nothing but spaces, shows by its
// number.
function programLine(input: number | null, { pro, camera }: Inputs, named: SwitcherInput[]): string[] | null {
  if (input === null) return null;
  if (input === pro) return ['Program: Pro'];
  if (input === camera) return ['Program: Camera'];
  const name = named.find((source) => source.input === input)?.name.trim();
  return [name ? `Program: ${name}` : `Program: Input ${input}`];
}

// How long the switcher can still record: the working disk's own time when it lists that disk, as
// the spec asks (setlist-controller#262), or else the time the switcher gives for its recording.
// Whether the two differ on the real unit is for the bench check (setlist-controller#306).
function workingTimeLeft({ timeLeft, disks }: SwitcherRecording): number | null {
  return disks.find(({ working }) => working)?.timeLeft ?? timeLeft;
}

// The name a Start gives the recording: the day's date on the playback Mac's calendar, such as
// "2026-12-20 Service", so each Sunday's recording has its own folder on the disk. Nick asked for it
// on 2026-12-18 (setlist-controller#305), in place of ATEM Software Control's own name. It reads the
// calendar, not the adapter's clock, which counts from the process's start.
function recordingName(day: Date): string {
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')} Service`;
}

// The row's top bar while the switcher records, "Recording 12:34", counting from when the recording
// began, or "Stopping recording" while it finishes its files. Null while it is not recording.
function indicatorOf(state: SwitcherRecording['state'], since: number | null, now: number): string | null {
  if (state === 'stopping') return 'Stopping recording';
  if (state !== 'recording' || since === null) return null;
  return `Recording ${clockTime(now - since)}`;
}

// A time in milliseconds as a clock reads it, in whole seconds: "12:34", or "1:02:03" from an hour.
function clockTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

// Whether the switcher has no disk: it says so, or it lists none and names no fault of a disk it
// has, so the row's line and the pre-service check agree.
function noDisk({ error, disks }: SwitcherRecording): boolean {
  return error === 'no-disk' || (disks.length === 0 && error !== 'unformatted' && error !== 'disk-error' && error !== 'disk-full');
}

// The recording's line on the row, from the switcher's report alone. With no disk, the time the
// switcher still reports is the last disk's, so the line names no disk in its place.
function recordingLine(recording: SwitcherRecording): string {
  const time = workingTimeLeft(recording);
  const shownTime = noDisk(recording) ? ', no disk plugged in' : time === null ? '' : `, ${duration(time)} left on the disk`;
  const named = { recording: 'Recording', stopping: 'Stopping recording', idle: 'Not recording' }[recording.state];
  return `${named}${shownTime}`;
}

// What the row turns red for while a recording is wanted or under way, or null for nothing.
function recordingProblem({ error }: SwitcherRecording): string | null {
  switch (error) {
    case null:
      return null;
    case 'no-disk':
      return 'The ATEM is not recording: no disk is plugged in.';
    case 'unformatted':
      return 'The ATEM is not recording: its disk is not formatted.';
    case 'disk-full':
      return 'The ATEM stopped recording: its disk is full.';
    case 'disk-error':
      return 'The ATEM stopped recording: its disk reports an error.';
    case 'dropping-frames':
      return 'The ATEM is dropping frames while it records.';
    case 'unknown':
      return 'The ATEM reports a recording error it does not name.';
  }
}

function switcherRecordingCheck(switcher: SwitcherClient): string[] {
  const recording = switcher.recording();
  return recording ? recordingCheck(recording) : [];
}

// The pre-service check's lines for the recording: the disk, the time left, and ISO recording. The
// working disk alone is checked when the switcher names it, since a spare disk records nothing until
// the working one fills.
function recordingCheck(recording: SwitcherRecording): string[] {
  const { error, iso, disks } = recording;
  const isoLine = iso === false ? ['ISO recording is off, so the ATEM records the program alone. Turn it on in ATEM Software Control.'] : [];
  if (noDisk(recording)) return ['No recording disk is plugged into the ATEM.', ...isoLine];
  const problems: string[] = [];
  const working = disks.filter((disk) => disk.working);
  const time = workingTimeLeft(recording);
  const unformatted = (working.length > 0 ? working : disks).filter(({ status }) => status === 'unformatted');
  const format = 'Format it in ATEM Software Control.';
  // A new disk can carry no name, and then the line names none.
  for (const disk of unformatted) problems.push(`The ATEM's recording disk ${disk.name.trim() === '' ? '' : `${disk.name} `}is not formatted. ${format}`);
  if (unformatted.length === 0 && error === 'unformatted') problems.push(`The ATEM's recording disk is not formatted. ${format}`);
  if (error === 'disk-error') problems.push("The ATEM's recording disk reports an error.");
  if (error === 'disk-full') problems.push("The ATEM's recording disk is full.");
  // The time a service needs is for before it starts: once the switcher records, the time left
  // shrinks below it as the service plays, which is no problem.
  // An unformatted disk's time is no time to record in, so the format line stands alone.
  else if (recording.state === 'idle' && unformatted.length === 0 && error !== 'unformatted' && time !== null && time < LEAST_RECORDING_SECONDS) problems.push(`Only ${duration(time)} of recording is left on the disk, under the ${duration(LEAST_RECORDING_SECONDS)} a service needs.`);
  problems.push(...isoLine);
  return problems;
}

// A time in seconds as hours and whole minutes, such as "2 h 5 min", or minutes alone under an hour.
function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

// An error's message as a sentence, ending in a period, or the thing thrown when it is no Error.
function sentence(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /[.!?]$/.test(message) ? message : `${message}.`;
}
