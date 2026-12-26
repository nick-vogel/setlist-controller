import { createSocket, type Socket } from 'node:dgram';
import { setTimeout as delay } from 'node:timers/promises';
import * as abletonosc from '../shared/abletonosc.ts';
import {
  CLIP_NAMES,
  CLIP_SLOT_IS_PLAYING,
  COUNT_IN_LANDING_MS,
  CUE_POINTS,
  LANDING_TOLERANCE_BEATS,
  LISTENED_PROPERTIES,
  listenReply,
  METRONOME,
  PROBE,
  TRACK_DATA,
  TRACK_MUTE,
  TRACK_NAMES,
  TRACK_VOLUME,
  type OutMessage,
} from '../shared/abletonosc.ts';
import { decode, encode, type OscArgument, type OscOutArgument } from '../shared/osc.ts';
import { withSkip } from '../shared/locator-flags.ts';
import {
  BEATS_PER_BAR,
  countInLabel,
  CUE,
  CUE_CLIP_SLOT,
  CUES_TRACK_INDEX,
  cueTime,
  groupedLabel,
  isTestSet,
  isTestSetTracks,
  locatorLine,
  MUTE_PROBE_TRACK_INDEX,
  sectionAt,
  type Section,
  TEST_SET,
  TEST_SET_COUNT_IN,
  TEST_SET_LOOP,
  TEST_SET_SIGNATURE,
  TEST_SET_TEMPO,
  TEST_SET_TRACKS,
  trackLine,
} from './test-set.ts';

// One run of the contract check: send the controller's AbletonOSC messages to a target in a fixed
// sequence, and record every reply and listener report. The observations each step takes are derived
// from those reports so that two runs against the same target agree, whatever the timing: sections
// landed in, yes or no, exact locator and loop values and type tags. The raw stream, with its ms
// offsets, goes to the readable report only.

// A JSON value. Every observation is one.
export type Value = string | number | Value[] | { [key: string]: Value };

export type SentRecord = { at: number; address: string; args: string };
export type ReceivedRecord = { at: number; address: string; types: string; args: string };

export type StepRecord = {
  name: string;
  title: string;
  sent: SentRecord[];
  received: ReceivedRecord[];
  observations: Record<string, Value>;
  notes: string[];
};

export type Target = { kind: 'fake' | 'live'; host: string; port: number; replyPort: number };

export type RunRecord = {
  target: Target;
  ranAt: string;
  // The target's version as it replied to the probe, such as '12.1'.
  version: string;
  warnings: string[];
  // Why the run stopped early, when it did.
  aborted?: string;
  steps: StepRecord[];
};

export const UNOBSERVED = 'unobserved';

// The observations the report reads by name, as the step and the key each is recorded under.
export const LOCATORS = { step: 'cue-points', observation: 'locators' } as const;
export const PLAYS_FROM_LOCATOR = { step: 'jump-then-start', observation: 'plays from the locator' } as const;
export const PLAYS_FROM_SET_TIME = { step: 'set-time-then-start', observation: 'plays from the beat set' } as const;
export const PLAYS_FROM_SET_TIME_IN_JUMP_TICK = { step: 'jump-start-and-set-in-one-tick', observation: 'plays from the beat set' } as const;
export const PLAYS_FROM_SET_TIME_AFTER_JUMP = { step: 'jump-then-start-and-set', observation: 'plays from the beat set' } as const;
export const RESUMES_AT_STOP_POINT = { step: 'continue-after-stop', observation: 'resumes at the stop point' } as const;
export const SECOND_JUMP_REPLACES = { step: 'second-jump-replaces', observation: 'second jump replaces the waiting one' } as const;
export const PLAYHEAD_AFTER_STOP = { step: 'stop', observation: 'playhead after stop' } as const;
export const SET_REPORTED = { step: 'set-while-stopped', observation: 'reports the sought beat at once' } as const;
export const SET_LEAVES_LOOP_ON = { step: 'set-while-stopped', observation: 'leaves the loop on' } as const;
export const CONTINUE_IGNORES_SET = { step: 'set-while-stopped', observation: 'continue_playing resumes at the stop point' } as const;
export const START_IGNORES_SET = { step: 'start-after-set', observation: 'start_playing ignores the sought beat' } as const;
export const PARKED_PLAYS_FROM_BAR = { step: 'parked-seek', observation: 'plays from the sought bar' } as const;
export const CLIP_STARTS_ON_BAR_LINE = { step: 'clip-slot-fire', observation: 'starts on the next bar line' } as const;
export const STOP_TAKES_BACK_WAITING_CLIP = { step: 'clip-stop', observation: 'a waiting clip never starts' } as const;
export const STOP_LETS_CLIP_PLAY_ON = { step: 'clip-stop', observation: 'a playing clip plays on to the bar line' } as const;
export const FIRE_REPLACES_STOP = { step: 'clip-stop', observation: 'a clip fired after the stop starts' } as const;
export const RENAME_IN_PLACE = { step: 'cue-point-rename', observation: 'renames the locator in place' } as const;
export const RENAME_RESTORES = { step: 'cue-point-rename', observation: 'a second rename restores it' } as const;

// Longer than AbletonOSC's ~100 ms tick, so a message sent has been handled and its reports are in.
const SETTLE_MS = 500;
// A little over one tick, so two messages this far apart land in different ticks and inside one bar.
const TICK_MS = 150;
const REPLY_TIMEOUT_MS = 2000;
// Two bars at the test set's tempo.
const MID_BAR_TIMEOUT_MS = 4000;
const POLL_MS = 10;
// How far the playhead may sit from the last report before a stop and still read "at stop point". At
// 120 BPM a report can be a tick old and the stop can land a tick later, about 0.4 beats in all, and a
// slow tick adds more; a playhead that went back to a locator or the start moves many beats.
const STOP_TOLERANCE_BEATS = 1;
// The volume the track step sets each track to: exact in float32, and none of the fake Live's.
const PROBE_VOLUME = 0.25;
// The beat the seek steps seek to while stopped: bar 3 of the Verse, as a bar seek parks there.
const SOUGHT_BEAT = 24;

class Abort extends Error {}

type Report = { at: number; step: string; address: string; types: string; args: OscArgument[] };

export type RunOptions = {
  target: Target;
  // The address the run's socket binds. It receives the target's replies on target.replyPort.
  bindHost: string;
  signal?: AbortSignal;
};

export const INTERRUPTED = 'Interrupted before the run finished.';

export async function runContractCheck({ target, bindHost, signal }: RunOptions): Promise<RunRecord> {
  const socket = await bind(bindHost, target.replyPort);
  // The fake Live replies to the port a message came from, so a run on port 0 hears it there.
  const run = session(socket, target, signal);
  try {
    for (const step of STEPS) {
      signal?.throwIfAborted();
      await step(run);
    }
  } catch (error) {
    if (signal?.aborted) run.record.aborted = INTERRUPTED;
    else if (error instanceof Abort) run.record.aborted = error.message;
    else throw error;
  } finally {
    // The clean-up sends, and late replies, belong to no step.
    run.endStep();
    if (run.started && !run.stopped) {
      await run.flush(abletonosc.stopPlaying());
      await run.flush(abletonosc.loopOff());
    }
    if (run.braceMoved) {
      for (const message of abletonosc.loopBrace(TEST_SET_LOOP.start, TEST_SET_LOOP.length)) await run.flush(message);
    }
    if (run.cueRenamed) await run.flush(abletonosc.setCuePointName(CUE.verse, VERSE_NAME));
    for (const [track, volume] of run.savedVolumes) await run.flush(abletonosc.setTrackVolume(track, volume));
    if (run.savedMetronome !== undefined) await run.flush(abletonosc.setMetronome(run.savedMetronome));
    if (run.muteSet) await run.flush(abletonosc.setTrackMute(MUTE_PROBE_TRACK_INDEX, false));
    await new Promise<void>((resolve) => socket.close(() => resolve()));
  }
  return run.record;
}

// The state one run shares between its steps: the socket's sends and every report, the record it
// fills, and the helpers that read the reports and wait on them.
function session(socket: Socket, target: Target, signal?: AbortSignal) {
  const start = performance.now();
  const now = () => Math.round(performance.now() - start);
  const reports: Report[] = [];
  const steps: StepRecord[] = [];
  const record: RunRecord = { target, ranAt: new Date().toISOString(), version: UNOBSERVED, warnings: [], steps };
  let step: StepRecord | undefined;

  socket.on('message', (packet) => {
    const message = decode(packet);
    if (!message) return;
    const at = now();
    reports.push({ at, step: step?.name ?? '', ...message });
    step?.received.push({ at, address: message.address, types: message.types, args: formatArgs(message.args) });
  });

  const send = (message: OutMessage) => {
    step?.sent.push({ at: now(), address: message.address, args: formatOutArgs(message.args) });
    socket.send(encode(message.address, message.args), target.port, target.host);
  };

  const flush = (message: OutMessage) =>
    new Promise<void>((resolve) =>
      socket.send(encode(message.address, message.args), target.port, target.host, (error) => {
        if (error) console.error('Contract check: UDP socket error', error);
        resolve();
      }),
    );

  const begin = (name: string, title: string) => {
    step = { name, title, sent: [], received: [], observations: {}, notes: [] };
    steps.push(step);
    return step;
  };

  // What the target has reported on an address since a time, oldest first.
  const reportsOn = (address: string, since = 0) => reports.filter((report) => report.address === address && report.at >= since);
  const positions = (since = 0) =>
    reportsOn(listenReply('current_song_time'), since).flatMap((report) =>
      typeof report.args[0] === 'number' ? [{ at: report.at, beats: report.args[0] }] : [],
    );
  const latestPosition = () => positions().at(-1)?.beats;
  const latestPlaying = (): Value => {
    const value = reportsOn(listenReply('is_playing')).at(-1)?.args[0];
    return typeof value === 'boolean' ? yesNo(value) : UNOBSERVED;
  };
  const latestTempo = () => {
    const value = reportsOn(listenReply('tempo')).at(-1)?.args[0];
    return typeof value === 'number' ? value : TEST_SET_TEMPO;
  };

  // Waits until the condition holds, or the timeout passes. True when it held.
  const waitFor = async (condition: () => boolean, timeoutMs: number) => {
    const until = performance.now() + timeoutMs;
    while (!condition()) {
      if (performance.now() >= until) return false;
      await sleep(POLL_MS, signal);
    }
    return true;
  };

  // Waits until the playhead, as last reported, is between beats 1 and 2 of a bar (counted from 0),
  // so a message sent then lands well clear of a bar line under AbletonOSC's tick.
  const waitForMidBar = async (current: StepRecord, section?: Section) => {
    const midBar = await waitFor(() => {
      const beats = latestPosition();
      if (beats === undefined) return false;
      const offset = beats % BEATS_PER_BAR;
      return offset >= 1 && offset < 2 && (!section || sectionAt(beats) === section);
    }, MID_BAR_TIMEOUT_MS);
    if (!midBar) current.notes.push(`No mid-bar playhead${section ? ` in ${section}` : ''} within ${MID_BAR_TIMEOUT_MS} ms; sent anyway.`);
    return midBar;
  };

  // The ms until the playhead, as last reported, reaches a beat, plus a settle. A fixed wait when the
  // target has not reported the playhead.
  const msUntil = (beats: number | undefined) => {
    const from = latestPosition();
    if (beats === undefined || from === undefined) return BEATS_PER_BAR * msPerBeat(TEST_SET_TEMPO) + SETTLE_MS;
    return Math.max(0, (beats - from) * msPerBeat(latestTempo())) + SETTLE_MS;
  };

  return {
    target,
    record,
    now,
    send,
    flush,
    sleep: (ms: number) => sleep(ms, signal),
    begin,
    // Ends the current step, so what comes in or goes out after belongs to none.
    endStep: () => {
      step = undefined;
    },
    reportsOn,
    positions,
    latestPosition,
    latestPlaying,
    latestTempo,
    waitFor,
    waitForMidBar,
    msUntil,
    // Each run leaves Live stopped, with the loop off, the test set's brace, every volume and the
    // metronome as it found them. A run that fails after it started playing sends the stop it never reached, turns the
    // loop off, and puts the brace back. One that fails while it has a volume or the metronome
    // changed sets it back.
    started: false,
    stopped: false,
    braceMoved: false,
    // Each track's volume as the track step read it, by index, until the step has set it back.
    savedVolumes: new Map<number, number>(),
    // The metronome as the metronome step read it, until the step has set it back.
    savedMetronome: undefined as boolean | undefined,
    // Whether the mute step has muted its track and not yet seen it unmuted.
    muteSet: false,
    // Whether the rename step has renamed the Verse and not yet seen its name back, so a run that stops in between
    // never leaves the test set failing the next run's locator read.
    cueRenamed: false,
  };
}

type Session = ReturnType<typeof session>;

// The steps, in the order they run. Each one records what it sent, what came back and what it
// observed, under its own name.
const STEPS: ((run: Session) => Promise<void>)[] = [
  probeStep,
  cuePointsStep,
  cuePointNameStep,
  listenStep,
  trackVolumesStep,
  metronomeStep,
  trackMuteStep,
  loopOffStep,
  jumpWhileStoppedStep,
  setTimeThenStartStep,
  jumpStartAndSetInOneTickStep,
  jumpThenStartAndSetStep,
  jumpThenStartStep,
  clipSlotFireStep,
  clipStopStep,
  continueAfterStopStep,
  setWhileStoppedStep,
  startAfterSetStep,
  parkedSeekStep,
  jumpWhilePlayingStep,
  secondJumpReplacesStep,
  loopStep,
  stopStep,
];

// The probe the bridge sends to learn that Live is there.
async function probeStep(run: Session): Promise<void> {
  const current = run.begin('version', 'Probe: the application version');
  const sentAt = run.now();
  run.send(abletonosc.probe());
  const replied = await run.waitFor(() => run.reportsOn(PROBE, sentAt).length > 0, REPLY_TIMEOUT_MS);
  if (!replied) throw new Abort(`No AbletonOSC at ${run.target.host}:${run.target.port}: no reply to ${PROBE} within ${REPLY_TIMEOUT_MS} ms.`);
  const reply = run.reportsOn(PROBE, sentAt)[0];
  run.record.version = reply?.args.join('.') ?? UNOBSERVED;
  current.observations['reply types'] = reply?.types ?? UNOBSERVED;
}

async function cuePointsStep(run: Session): Promise<void> {
  const current = run.begin(LOCATORS.step, 'Read the locators');
  const sentAt = run.now();
  run.send(abletonosc.getCuePoints());
  const replied = await run.waitFor(() => run.reportsOn(CUE_POINTS, sentAt).length > 0, REPLY_TIMEOUT_MS);
  if (!replied) throw new Abort(`No reply to ${CUE_POINTS} within ${REPLY_TIMEOUT_MS} ms.`);
  const reply = run.reportsOn(CUE_POINTS, sentAt)[0];
  const pairs: Value[] = [];
  for (let index = 0; index < (reply?.args.length ?? 0); index += 2) {
    const [name, time] = [reply?.args[index], reply?.args[index + 1]];
    pairs.push([String(name), typeof time === 'number' ? round(time) : String(time)]);
  }
  current.observations['reply types'] = reply?.types ?? UNOBSERVED;
  current.observations[LOCATORS.observation] = pairs;
  if (!isTestSet(pairs)) {
    throw new Abort(`The open set is not the test set. Expected these locators:\n${TEST_SET.map((cue) => `  ${locatorLine(cue)}`).join('\n')}`);
  }
}

// The Verse's locator name as the test set has it.
const VERSE_NAME = TEST_SET[CUE.verse]?.name ?? '';

// The locators as get/cue_points reports them, (name, time) pairs, sent at once after whatever came before, as the
// controller reads them straight after a rename. Undefined when no reply came.
async function readLocators(run: Session): Promise<Value[] | undefined> {
  const sentAt = run.now();
  run.send(abletonosc.getCuePoints());
  await run.waitFor(() => run.reportsOn(CUE_POINTS, sentAt).length > 0, REPLY_TIMEOUT_MS);
  const reply = run.reportsOn(CUE_POINTS, sentAt)[0];
  if (!reply) return undefined;
  const pairs: Value[] = [];
  for (let index = 0; index < reply.args.length; index += 2) {
    const [name, time] = [reply.args[index], reply.args[index + 1]];
    pairs.push([String(name), typeof time === 'number' ? round(time) : String(time)]);
  }
  return pairs;
}

// Edit mode's skip and restore (setlist-controller#61): rename the Verse with a +SKIP, as the controller builds it, and
// read the locators straight after, then rename it back and read them again. Live renames in place, at the same index
// and beat, and leaves every other locator alone (setlist-controller-archive#619 section 3, Live 12.4.16).
async function cuePointNameStep(run: Session): Promise<void> {
  const current = run.begin(RENAME_IN_PLACE.step, 'Rename the Verse with a skip flag, then back');
  const expected = (verse: string) => TEST_SET.map(({ name, time }, index) => [index === CUE.verse ? verse : name, time]);
  const skipped = withSkip(VERSE_NAME, true);

  run.send(abletonosc.setCuePointName(CUE.verse, skipped));
  run.cueRenamed = true;
  const renamed = await readLocators(run);
  current.observations['renamed locators'] = renamed ?? UNOBSERVED;
  current.observations[RENAME_IN_PLACE.observation] = renamed ? yesNo(JSON.stringify(renamed) === JSON.stringify(expected(skipped))) : UNOBSERVED;

  run.send(abletonosc.setCuePointName(CUE.verse, VERSE_NAME));
  const restored = await readLocators(run);
  if (restored && isTestSet(restored)) run.cueRenamed = false;
  current.observations[RENAME_RESTORES.observation] = restored ? yesNo(isTestSet(restored)) : UNOBSERVED;
  if (!restored) current.notes.push(`No reply to ${CUE_POINTS} within ${REPLY_TIMEOUT_MS} ms.`);
}

async function listenStep(run: Session): Promise<void> {
  const current = run.begin('listen', 'Register the listeners');
  const sentAt = run.now();
  for (const property of LISTENED_PROPERTIES) run.send(abletonosc.startListen(property));
  await run.sleep(SETTLE_MS);
  for (const property of LISTENED_PROPERTIES) {
    const report = run.reportsOn(listenReply(property), sentAt)[0];
    current.observations[property] = report
      ? { 'reported at once': 'yes', address: report.address, types: report.types, value: observedArg(report.args[0]) }
      : { 'reported at once': 'no' };
  }
  if (run.latestPlaying() === 'yes') throw new Abort('Live is playing. Stop Live, put the playhead at the start, and run again.');
  const tempo = run.reportsOn(listenReply('tempo')).at(-1)?.args[0];
  if (typeof tempo === 'number' && round(tempo) !== TEST_SET_TEMPO) {
    run.record.warnings.push(`The tempo is ${round(tempo)} BPM, not the test set's ${TEST_SET_TEMPO}.`);
  }
  const numerator = run.reportsOn(listenReply('signature_numerator')).at(-1)?.args[0];
  const denominator = run.reportsOn(listenReply('signature_denominator')).at(-1)?.args[0];
  if (
    (typeof numerator === 'number' && numerator !== TEST_SET_SIGNATURE.numerator) ||
    (typeof denominator === 'number' && denominator !== TEST_SET_SIGNATURE.denominator)
  ) {
    run.record.warnings.push(
      `The time signature is ${numerator}/${denominator}, not the test set's ${TEST_SET_SIGNATURE.numerator}/${TEST_SET_SIGNATURE.denominator}.`,
    );
  }
  const loopStart = run.reportsOn(listenReply('loop_start')).at(-1)?.args[0];
  const loopLength = run.reportsOn(listenReply('loop_length')).at(-1)?.args[0];
  if (
    (typeof loopStart === 'number' && round(loopStart) !== TEST_SET_LOOP.start) ||
    (typeof loopLength === 'number' && round(loopLength) !== TEST_SET_LOOP.length)
  ) {
    run.record.warnings.push(
      `The loop brace starts at beat ${round(Number(loopStart))} and is ${round(Number(loopLength))} beats long, not the test set's ${TEST_SET_LOOP.start} and ${TEST_SET_LOOP.length}.`,
    );
  }
  const countIn = run.reportsOn(listenReply('count_in_duration')).at(-1)?.args[0];
  if (typeof countIn === 'number' && countIn !== TEST_SET_COUNT_IN) {
    run.record.warnings.push(`Live's count-in setting is ${countInLabel(countIn)}, not the test set's ${countInLabel(TEST_SET_COUNT_IN)}.`);
  }
}

// The fade's messages: the track list, then each track's volume read, set, read back, set back to the
// volume read, and read again. It runs before anything plays, so no change is ever heard. The volumes
// stay out of the observations, since real Live's sit wherever the faders are; the readable report
// lists them with every message.
async function trackVolumesStep(run: Session): Promise<void> {
  const current = run.begin('track-volumes', "Read the track list, set each track's volume and set it back");
  const sentAt = run.now();
  run.send(abletonosc.getTrackData());
  const replied = await run.waitFor(() => run.reportsOn(TRACK_DATA, sentAt).length > 0, REPLY_TIMEOUT_MS);
  const reply = run.reportsOn(TRACK_DATA, sentAt)[0];
  if (!replied || !reply) {
    current.notes.push(`No reply to ${TRACK_DATA} within ${REPLY_TIMEOUT_MS} ms.`);
    current.observations['reply types'] = UNOBSERVED;
    return;
  }
  // The reply is a flat list: name, is_grouped, repeated, one pair per track from index 0.
  const tracks: [string, string][] = [];
  for (let index = 0; index + 1 < reply.args.length; index += 2) {
    const [name, grouped] = [reply.args[index], reply.args[index + 1]];
    tracks.push([String(name), typeof grouped === 'boolean' ? groupedLabel(grouped) : String(grouped)]);
  }
  current.observations['reply types'] = reply.types;
  current.observations['tracks'] = tracks;
  // The controller finds the CUES track in the track names, a read of its own beside the set's.
  const namesAt = run.now();
  run.send(abletonosc.getTrackNames());
  await run.waitFor(() => run.reportsOn(TRACK_NAMES, namesAt).length > 0, REPLY_TIMEOUT_MS);
  const names = run.reportsOn(TRACK_NAMES, namesAt)[0];
  current.observations['track names reply types'] = names?.types ?? UNOBSERVED;
  current.observations['track names'] = names ? names.args.map((name) => String(name)) : UNOBSERVED;
  // The controller finds each spoken cue's clip by its name, in a read of the CUES track's clip names after the track
  // names. Its reply holds one name per scene, and the test set's scene count is Live's own, so the reply types are
  // recorded as the index's, the first slot's, then each other type the slots hold once: 'i s N' for the test set's
  // one clip and its empty slots.
  const clipsAt = run.now();
  run.send(abletonosc.getClipNames(CUES_TRACK_INDEX));
  await run.waitFor(() => run.reportsOn(CLIP_NAMES, clipsAt).length > 0, REPLY_TIMEOUT_MS);
  const clips = run.reportsOn(CLIP_NAMES, clipsAt)[0];
  current.observations['cue clip names reply types'] = clips ? [clips.types.slice(0, 1), clips.types.slice(1, 2), [...new Set(clips.types.slice(2))].join('')].join(' ').trim() : UNOBSERVED;
  current.observations['cue clip names track'] = observedArg(clips?.args[0]);
  current.observations['cue clip in the first slot'] = observedArg(clips?.args[1]);
  if (!isTestSetTracks(tracks)) {
    const listed = (lines: string[]) => (lines.length === 0 ? 'none' : lines.join(', '));
    run.record.warnings.push(
      `The tracks are ${listed(tracks.map(([name, grouped]) => `${name} (${grouped})`))}, not the test set's ${listed(TEST_SET_TRACKS.map(trackLine))}.`,
    );
  }

  // Asks for every track's volume, one track at a time, and waits for the answers. Each answer, by
  // the index it carries.
  const indexes = tracks.map((_, index) => index);
  const readVolumes = async () => {
    const readAt = run.now();
    for (const track of indexes) run.send(abletonosc.getTrackVolume(track));
    await run.waitFor(() => run.reportsOn(TRACK_VOLUME, readAt).length >= indexes.length, REPLY_TIMEOUT_MS);
    const answers = run.reportsOn(TRACK_VOLUME, readAt);
    const volumes = new Map<number, number>();
    for (const { args } of answers) {
      const [track, volume] = args;
      if (typeof track === 'number' && Number.isInteger(track) && typeof volume === 'number') volumes.set(track, volume);
    }
    return { answers, volumes };
  };

  const before = await readVolumes();
  for (const [track, volume] of before.volumes) run.savedVolumes.set(track, volume);
  current.observations['volume reply types'] = before.answers.length === 0 ? UNOBSERVED : dedupe(before.answers.map(({ types }) => types).sort()).join(' ');
  current.observations['answers with its index'] =
    before.answers.length === 0
      ? UNOBSERVED
      : yesNo(before.answers.length === indexes.length && indexes.every((track) => before.answers.filter(({ args }) => args[0] === track).length === 1));
  if (before.volumes.size === 0) {
    current.notes.push(`No track volume read within ${REPLY_TIMEOUT_MS} ms, so none was set.`);
    current.observations['reads back the volume set'] = UNOBSERVED;
    current.observations['set back to the volume read'] = UNOBSERVED;
    return;
  }

  for (const track of before.volumes.keys()) run.send(abletonosc.setTrackVolume(track, PROBE_VOLUME));
  await run.sleep(SETTLE_MS);
  const set = await readVolumes();
  current.observations['reads back the volume set'] = yesNo([...before.volumes.keys()].every((track) => set.volumes.get(track) === PROBE_VOLUME));

  for (const [track, volume] of before.volumes) run.send(abletonosc.setTrackVolume(track, volume));
  await run.sleep(SETTLE_MS);
  const back = await readVolumes();
  run.savedVolumes.clear();
  current.observations['set back to the volume read'] = yesNo([...before.volumes].every(([track, volume]) => back.volumes.get(track) === volume));
}

// The metronome the controller turns on before the first start after a set loads: read it, turn it
// on, read it back, and set it back as it was.
async function metronomeStep(run: Session): Promise<void> {
  const current = run.begin('metronome', "Read the metronome, turn it on and set it back");
  const read = async () => {
    const sentAt = run.now();
    run.send(abletonosc.getMetronome());
    await run.waitFor(() => run.reportsOn(METRONOME, sentAt).length > 0, REPLY_TIMEOUT_MS);
    return run.reportsOn(METRONOME, sentAt)[0];
  };

  const before = await read();
  if (typeof before?.args[0] !== 'boolean') {
    current.notes.push(`No metronome read within ${REPLY_TIMEOUT_MS} ms, so it was not set.`);
    current.observations['reply types'] = UNOBSERVED;
    current.observations['reads back on'] = UNOBSERVED;
    current.observations['set back as it was'] = UNOBSERVED;
    return;
  }
  const was = before.args[0];
  run.savedMetronome = was;

  // A metronome that is on already reads back on whether a set reaches Live or not, so it goes off
  // first.
  let off = !was;
  if (was) {
    run.send(abletonosc.setMetronome(false));
    await run.sleep(SETTLE_MS);
    off = (await read())?.args[0] === false;
  }

  run.send(abletonosc.setMetronome(true));
  await run.sleep(SETTLE_MS);
  const on = await read();
  current.observations['reply types'] = on?.types ?? UNOBSERVED;
  current.observations['reads back on'] = yesNo(off && on?.args[0] === true);

  run.send(abletonosc.setMetronome(was));
  await run.sleep(SETTLE_MS);
  const back = await read();
  run.savedMetronome = undefined;
  current.observations['set back as it was'] = yesNo(back?.args[0] === was);
}

// The guide's mute: read the probe track's mute, mute it with an int, read it back, unmute it with an
// int, and read it again. It runs before anything plays, so no change is ever heard.
async function trackMuteStep(run: Session): Promise<void> {
  const current = run.begin('track-mute', "Mute a track, read its mute back, and unmute it");
  const readMute = async () => {
    const readAt = run.now();
    run.send(abletonosc.getTrackMute(MUTE_PROBE_TRACK_INDEX));
    await run.waitFor(() => run.reportsOn(TRACK_MUTE, readAt).length > 0, REPLY_TIMEOUT_MS);
    return run.reportsOn(TRACK_MUTE, readAt)[0];
  };
  const mutedOf = (reply: Report | undefined) => (reply && reply.args[0] === MUTE_PROBE_TRACK_INDEX ? reply.args[1] : undefined);

  const before = await readMute();
  if (!before) {
    current.notes.push(`No reply to ${TRACK_MUTE} within ${REPLY_TIMEOUT_MS} ms, so no mute was set.`);
    current.observations['mute reply types'] = UNOBSERVED;
    current.observations['reads back the mute set'] = UNOBSERVED;
    current.observations['set back'] = UNOBSERVED;
    return;
  }

  run.muteSet = true;
  run.send(abletonosc.setTrackMute(MUTE_PROBE_TRACK_INDEX, true));
  await run.sleep(SETTLE_MS);
  const set = await readMute();

  run.send(abletonosc.setTrackMute(MUTE_PROBE_TRACK_INDEX, false));
  await run.sleep(SETTLE_MS);
  const back = await readMute();
  if (mutedOf(back) === false) run.muteSet = false;

  current.observations['mute reply types'] = dedupe([before, set, back].flatMap((reply) => (reply ? [reply.types] : [])).sort()).join(' ');
  current.observations['reads back the mute set'] = yesNo(mutedOf(set) === true);
  current.observations['set back'] = yesNo(mutedOf(back) === false);
}

async function loopOffStep(run: Session): Promise<void> {
  const current = run.begin('loop-off', 'Turn the loop off');
  const sentAt = run.now();
  run.send(abletonosc.loopOff());
  await run.sleep(SETTLE_MS);
  current.observations['loop reports'] = typedValues(run.reportsOn(listenReply('loop'), sentAt));
}

async function jumpWhileStoppedStep(run: Session): Promise<void> {
  const current = run.begin('jump-while-stopped', 'Jump to Verse while stopped');
  const sentAt = run.now();
  run.send(abletonosc.jump(CUE.verse));
  await run.sleep(SETTLE_MS);
  const landed = run.positions(sentAt).at(-1)?.beats;
  current.observations['position'] = landed === undefined ? UNOBSERVED : round(landed);
  current.observations['section'] = landed === undefined ? UNOBSERVED : sectionAt(landed);
  current.observations['playing'] = run.latestPlaying();
}

// Whether a move of the playhead while stopped moves Live's start marker, as a jump does: a set
// current_song_time to bar 2 of the Verse while stopped, then start_playing, back to back. Real Live
// says it does not (setlist-controller-archive#619, Live 12.4.16): the set moves the playhead alone,
// and start_playing plays from the Verse's locator, where the step before left the start marker. Live
// stops again after, so the next step starts from stopped as it did.
const SET_TIME_BEATS = 20;

async function setTimeThenStartStep(run: Session): Promise<void> {
  const current = run.begin(PLAYS_FROM_SET_TIME.step, 'Move the playhead to bar 2 of the Verse while stopped, then start playing');
  const sentAt = run.now();
  run.send(abletonosc.setSongTime(SET_TIME_BEATS));
  run.send(abletonosc.startPlaying());
  run.started = true;
  await run.sleep(1000);
  observePlaysFromSetTime(run, current, sentAt, PLAYS_FROM_SET_TIME.observation);
  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
}

// Records whether Live plays, the section of its last playhead report since sentAt, and under the
// observation given, whether Live played from the beat set (playsFromSetTime). A step that jumped to
// a locator first names it as the landing, so Live's report of the jump is left out.
function observePlaysFromSetTime(run: Session, current: StepRecord, sentAt: number, observation: string, landing?: number) {
  const after = run.positions(sentAt);
  const last = after.at(-1)?.beats;
  current.observations['playing'] = run.latestPlaying();
  current.observations['section'] = last === undefined ? UNOBSERVED : sectionAt(last);
  current.observations[observation] = playsFromSetTime(after, run.latestPlaying(), { beat: SET_TIME_BEATS, landing });
}

// Whether Live played from the beat set, judged on the playhead reports since the sends: yes when Live
// plays and every report is in the bar from that beat, not at a locator or where the playhead stood
// before. A report on the landing, the locator a jump before the sends moved Live to, is left out: on
// Live it can share the sends' millisecond (the count-in step at be29ebe), and on the fake Live it
// comes after the sends (the one-tick step), so only its value tells it apart. A playing Live reports
// a hair past the locator, 16.004 and on, never the locator itself, so a Live that ignores the set
// still reads no.
export function playsFromSetTime(
  positions: readonly { beats: number }[],
  playing: Value,
  { beat, landing }: { beat: number; landing?: number },
): Value {
  const judged = landing === undefined ? positions : positions.filter(({ beats }) => Math.abs(beats - landing) >= LANDING_TOLERANCE_BEATS);
  if (judged.length === 0) return UNOBSERVED;
  return yesNo(playing === 'yes' && judged.every(({ beats }) => beats >= beat && beats < beat + BEATS_PER_BAR));
}

// Moves Live's start marker to the Chorus's locator, away from the Verse's, so the jump to the Verse
// that follows is a move Live reports.
async function parkOnChorus(run: Session) {
  run.send(abletonosc.jump(CUE.chorus));
  await run.sleep(SETTLE_MS);
}

// Whether Live honours a set in the tick of a jump while stopped: a jump to the Verse's locator while
// stopped, start_playing and a set current_song_time to bar 2 of the Verse, back to back, all in one
// AbletonOSC tick. Live 12.4.16 played from the beat set on the contract test set (the run of
// 2026-12-03, setlist-controller#195), as the fake Live does, but ignored the set and played from the
// locator on setlist-controller-archive#619's three-song set with a 2/4 bar, for a reason not yet
// known. Live is stopped from the step before, and stops again after.
async function jumpStartAndSetInOneTickStep(run: Session): Promise<void> {
  const current = run.begin(
    PLAYS_FROM_SET_TIME_IN_JUMP_TICK.step,
    'Jump to Verse while stopped, start playing and move the playhead to bar 2 of the Verse, all in one tick',
  );
  await parkOnChorus(run);
  const sentAt = run.now();
  run.send(abletonosc.jump(CUE.verse));
  run.send(abletonosc.startPlaying());
  run.send(abletonosc.setSongTime(SET_TIME_BEATS));
  run.started = true;
  await run.sleep(1000);
  observePlaysFromSetTime(run, current, sentAt, PLAYS_FROM_SET_TIME_IN_JUMP_TICK.observation, cueTime(CUE.verse));
  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
}

// The controller's count-in while stopped, as it sends it: a jump to the locator of the section that
// holds the bar its count starts on, which moves Live's start marker there, then, once Live reports
// the playhead on that locator or COUNT_IN_LANDING_MS passes with no report, start_playing and a set
// current_song_time to that bar back to back, with nothing between them, so Live plays from the bar
// (setlist-controller#97). The jump to the Chorus first makes the jump to the Verse a move Live
// reports. Live is stopped from the step before, and stops again after, so the next step starts from
// stopped as it did.
async function jumpThenStartAndSetStep(run: Session): Promise<void> {
  const current = run.begin(
    PLAYS_FROM_SET_TIME_AFTER_JUMP.step,
    'Jump to Verse while stopped, then, once Live reports it, start playing and move the playhead to bar 2 of the Verse together',
  );
  await parkOnChorus(run);
  const jumpedAt = run.now();
  run.send(abletonosc.jump(CUE.verse));
  const verse = cueTime(CUE.verse);
  const reported = await run.waitFor(
    () => run.positions(jumpedAt).some(({ beats }) => Math.abs(beats - verse) < LANDING_TOLERANCE_BEATS),
    COUNT_IN_LANDING_MS,
  );
  // Whether the start went on Live's report of the jump, or on the bound with none.
  current.observations['landing reported'] = yesNo(reported);
  const sentAt = run.now();
  run.send(abletonosc.startPlaying());
  run.send(abletonosc.setSongTime(SET_TIME_BEATS));
  run.started = true;
  await run.sleep(1000);
  observePlaysFromSetTime(run, current, sentAt, PLAYS_FROM_SET_TIME_AFTER_JUMP.observation, verse);
  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
}

async function jumpThenStartStep(run: Session): Promise<void> {
  // The controller's play from start while stopped: a jump to the locator, then start_playing, back
  // to back. The jump while stopped moves Live's start marker, which start_playing plays from.
  const current = run.begin(PLAYS_FROM_LOCATOR.step, 'Jump to Chorus, then start playing');
  const sentAt = run.now();
  run.send(abletonosc.jump(CUE.chorus));
  run.send(abletonosc.startPlaying());
  run.started = true;
  await run.sleep(1000);
  const after = run.positions(sentAt);
  const last = after.at(-1)?.beats;
  const chorus = cueTime(CUE.chorus);
  current.observations['playing'] = run.latestPlaying();
  current.observations['section'] = last === undefined ? UNOBSERVED : sectionAt(last);
  current.observations['bar of the section'] = last === undefined ? UNOBSERVED : Math.floor((last - chorus) / BEATS_PER_BAR) + 1;
  // Every playhead report after the sends is in the Chorus's first bar: it played from the
  // locator, not from where the playhead stood before the jump.
  current.observations[PLAYS_FROM_LOCATOR.observation] =
    after.length === 0
      ? UNOBSERVED
      : yesNo(run.latestPlaying() === 'yes' && after.every(({ beats }) => beats >= chorus && beats < chorus + BEATS_PER_BAR));
}

// The spoken cues: the controller fires a cue clip on the CUES track mid-bar, and counts on Live
// starting it on the next bar line, by the 1-bar global launch quantization, as it lands a jump. Live
// plays in the Chorus from the step before. The step fires the CUES track's one clip mid-bar, and
// reads whether it plays at once and again past the bar line, inside the clip's one bar.
async function clipSlotFireStep(run: Session): Promise<void> {
  const current = run.begin(CLIP_STARTS_ON_BAR_LINE.step, "Fire the CUES track's clip mid-bar, and read whether it plays before and after the bar line");
  await run.waitForMidBar(current, 'Chorus');
  const before = run.latestPosition();
  const barLine = before === undefined ? undefined : nextBarLine(before);
  run.send(abletonosc.fireClipSlot(CUES_TRACK_INDEX, CUE_CLIP_SLOT));
  const waiting = await readClipPlaying(run);
  await run.sleep(run.msUntil(barLine));
  const started = await readClipPlaying(run);
  const answered = [waiting, started].flatMap((answer) => (answer ? [answer.types] : []));
  current.observations['is_playing reply types'] = answered.length === 0 ? UNOBSERVED : answered.join(' ');
  current.observations['playing before the bar line'] = waiting ? yesNo(waiting.playing) : UNOBSERVED;
  current.observations['playing after the bar line'] = started ? yesNo(started.playing) : UNOBSERVED;
  current.observations[CLIP_STARTS_ON_BAR_LINE.observation] = waiting && started ? yesNo(!waiting.playing && started.playing) : UNOBSERVED;
}

// The controller's stop of a spoken cue whose jump or loop no longer happens: the CUES track's stop_all_clips, which
// Live makes on the next bar line. The clip fired by the step before plays its one bar now, so a stop first shows
// whether a call that has started plays on. Then a clip fired and stopped before its bar line must never start, and one
// fired, stopped and fired again must. The clip is the step before's, and Live goes back to the Chorus afterwards, as
// the next step needs.
async function clipStopStep(run: Session): Promise<void> {
  const current = run.begin(STOP_TAKES_BACK_WAITING_CLIP.step, "Stop the CUES track's clips while its clip plays, while it waits for the bar line, and before a second fire");
  const toBarLine = async () => {
    const at = run.latestPosition();
    await run.sleep(run.msUntil(at === undefined ? undefined : nextBarLine(at)));
  };
  await run.waitForMidBar(current);
  run.send(abletonosc.stopTrackClips(CUES_TRACK_INDEX));
  // Past AbletonOSC's tick, so the read comes after the stop was taken, and still short of the bar line.
  await run.sleep(TICK_MS);
  const playsOn = await readClipPlaying(run);
  current.observations[STOP_LETS_CLIP_PLAY_ON.observation] = playsOn ? yesNo(playsOn.playing) : UNOBSERVED;
  await toBarLine();

  await run.waitForMidBar(current);
  run.send(abletonosc.fireClipSlot(CUES_TRACK_INDEX, CUE_CLIP_SLOT));
  await run.sleep(TICK_MS);
  run.send(abletonosc.stopTrackClips(CUES_TRACK_INDEX));
  await toBarLine();
  const takenBack = await readClipPlaying(run);
  current.observations[STOP_TAKES_BACK_WAITING_CLIP.observation] = takenBack ? yesNo(!takenBack.playing) : UNOBSERVED;

  await run.waitForMidBar(current);
  run.send(abletonosc.fireClipSlot(CUES_TRACK_INDEX, CUE_CLIP_SLOT));
  await run.sleep(TICK_MS);
  run.send(abletonosc.stopTrackClips(CUES_TRACK_INDEX));
  await run.sleep(TICK_MS);
  run.send(abletonosc.fireClipSlot(CUES_TRACK_INDEX, CUE_CLIP_SLOT));
  await toBarLine();
  const firedAgain = await readClipPlaying(run);
  current.observations[FIRE_REPLACES_STOP.observation] = firedAgain ? yesNo(firedAgain.playing) : UNOBSERVED;

  run.send(abletonosc.jump(CUE.chorus));
  await toBarLine();
}

// Asks whether the CUES track's clip plays, and waits for the answer: the track's index, the slot's
// index and the value. Undefined when none comes, or not as a bool.
async function readClipPlaying(run: Session): Promise<{ playing: boolean; types: string } | undefined> {
  const sentAt = run.now();
  run.send(abletonosc.getClipSlotIsPlaying(CUES_TRACK_INDEX, CUE_CLIP_SLOT));
  const answer = () => run.reportsOn(CLIP_SLOT_IS_PLAYING, sentAt).find(({ args }) => args[0] === CUES_TRACK_INDEX && args[1] === CUE_CLIP_SLOT);
  await run.waitFor(() => answer() !== undefined, REPLY_TIMEOUT_MS);
  const reply = answer();
  const playing = reply?.args[2];
  return reply && typeof playing === 'boolean' ? { playing, types: reply.types } : undefined;
}

async function continueAfterStopStep(run: Session): Promise<void> {
  // Why play from start never continues while stopped: on Live Lite 12.4.6 continue_playing resumes
  // from where playback last stopped, and ignores a jump made while stopped (setlist-controller#13).
  // Live plays in the Chorus again afterwards, as the next step needs. The clean-up stop still fires
  // on an abort anywhere in here, since run.stopped stays false.
  const current = run.begin(RESUMES_AT_STOP_POINT.step, 'Stop, jump to Verse while stopped, then continue playing');
  const stopPoint = run.latestPosition();
  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
  run.send(abletonosc.jump(CUE.verse));
  await run.sleep(SETTLE_MS);
  const continuedAt = run.now();
  run.send(abletonosc.continuePlaying());
  await run.sleep(1000);
  const after = run.positions(continuedAt);
  const last = after.at(-1)?.beats;
  current.observations['playing'] = run.latestPlaying();
  current.observations['section'] = last === undefined ? UNOBSERVED : sectionAt(last);
  // Every playhead report after the send sits at the stop point, or on from it by the time played
  // since, and none is in the Verse the jump moved the playhead to.
  const beatsPerMs = run.latestTempo() / 60000;
  const atStopPoint = (at: number, beats: number) =>
    stopPoint !== undefined &&
    beats >= stopPoint - STOP_TOLERANCE_BEATS &&
    beats <= stopPoint + STOP_TOLERANCE_BEATS + (at - continuedAt) * beatsPerMs &&
    sectionAt(beats) !== 'Verse';
  current.observations[RESUMES_AT_STOP_POINT.observation] =
    after.length === 0 || stopPoint === undefined
      ? UNOBSERVED
      : yesNo(run.latestPlaying() === 'yes' && after.every(({ at, beats }) => atStopPoint(at, beats)));
}

// Whether a beat sits in the sought bar, bar 3 of the Verse, or a hair before it, as a float32 report
// of its first beat may be.
const inSoughtBar = (beats: number) => beats >= SOUGHT_BEAT - 0.01 && beats < SOUGHT_BEAT + BEATS_PER_BAR;

async function setWhileStoppedStep(run: Session): Promise<void> {
  // A bar seek while stopped, which setlist-controller-archive#619 found on Live 12.4.16: a stopped
  // set current_song_time is reported at once, leaves an arrangement loop on, and continue_playing
  // after it resumes at the stop point, not the sought beat. The Tag is braced and looped across the
  // set, then the brace goes back. Live plays on from the stop point in the Chorus afterwards.
  const current = run.begin(SET_REPORTED.step, 'Stop, jump to Verse, loop the Tag, set the playhead to bar 3 of the Verse, then continue playing');
  const stopPoint = run.latestPosition();
  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
  run.send(abletonosc.jump(CUE.verse));
  const tag = cueTime(CUE.tag);
  run.braceMoved = true;
  for (const message of abletonosc.loopOn(tag, cueTime(CUE.end) - tag)) run.send(message);
  await run.sleep(SETTLE_MS);
  const setAt = run.now();
  run.send(abletonosc.setSongTime(SOUGHT_BEAT));
  await run.sleep(SETTLE_MS);
  const reported = run.positions(setAt);
  current.observations[SET_REPORTED.observation] = yesNo(reported.some(({ beats }) => Math.abs(beats - SOUGHT_BEAT) < 0.01));
  const loopReports = run.reportsOn(listenReply('loop'));
  current.observations[SET_LEAVES_LOOP_ON.observation] = yesNo(
    loopReports.at(-1)?.args[0] === true && run.reportsOn(listenReply('loop'), setAt).every(({ args }) => args[0] === true),
  );
  run.send(abletonosc.loopOff());
  for (const message of abletonosc.loopBrace(TEST_SET_LOOP.start, TEST_SET_LOOP.length)) run.send(message);
  await run.sleep(SETTLE_MS);
  run.braceMoved = false;

  const continuedAt = run.now();
  run.send(abletonosc.continuePlaying());
  await run.sleep(1000);
  const after = run.positions(continuedAt);
  // Every playhead report after the send sits at the stop point, or on from it by the time played
  // since, and none is in the sought bar.
  const beatsPerMs = run.latestTempo() / 60000;
  const atStopPoint = (at: number, beats: number) =>
    stopPoint !== undefined &&
    beats >= stopPoint - STOP_TOLERANCE_BEATS &&
    beats <= stopPoint + STOP_TOLERANCE_BEATS + (at - continuedAt) * beatsPerMs &&
    !inSoughtBar(beats);
  current.observations[CONTINUE_IGNORES_SET.observation] =
    after.length === 0 || stopPoint === undefined
      ? UNOBSERVED
      : yesNo(run.latestPlaying() === 'yes' && after.every(({ at, beats }) => atStopPoint(at, beats)));
}

async function startAfterSetStep(run: Session): Promise<void> {
  // start_playing after a stopped set current_song_time plays from Live's start marker, which the set
  // never moved, and not from the sought beat (setlist-controller-archive#619). Live plays on from
  // the start marker afterwards.
  const current = run.begin(START_IGNORES_SET.step, 'Stop, set the playhead to bar 3 of the Verse, then start playing');
  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
  run.send(abletonosc.setSongTime(SOUGHT_BEAT));
  await run.sleep(SETTLE_MS);
  const startedAt = run.now();
  run.send(abletonosc.startPlaying());
  await run.sleep(1000);
  const after = run.positions(startedAt);
  current.observations['playing'] = run.latestPlaying();
  current.observations[START_IGNORES_SET.observation] =
    after.length === 0 ? UNOBSERVED : yesNo(run.latestPlaying() === 'yes' && after.every(({ beats }) => !inSoughtBar(beats)));
}

async function parkedSeekStep(run: Session): Promise<void> {
  // The controller's Play from a parked bar: a jump to the sought bar's section while stopped, then
  // start_playing and set current_song_time to the bar back to back, in one tick
  // (setlist-controller-archive#619). Live then plays in the Chorus again, as the next step needs.
  const current = run.begin(PARKED_PLAYS_FROM_BAR.step, 'Stop, jump to Verse, then start playing and set the playhead to bar 3 of the Verse');
  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
  run.send(abletonosc.jump(CUE.verse));
  await run.sleep(SETTLE_MS);
  const startedAt = run.now();
  run.send(abletonosc.startPlaying());
  run.send(abletonosc.setSongTime(SOUGHT_BEAT));
  await run.sleep(1000);
  const after = run.positions(startedAt);
  current.observations['playing'] = run.latestPlaying();
  // Every playhead report after the sends is in the sought bar: it played from there, not from the
  // Verse locator the jump moved the start marker to.
  current.observations[PARKED_PLAYS_FROM_BAR.observation] =
    after.length === 0 ? UNOBSERVED : yesNo(run.latestPlaying() === 'yes' && after.every(({ beats }) => inSoughtBar(beats)));

  run.send(abletonosc.stopPlaying());
  await run.sleep(SETTLE_MS);
  run.send(abletonosc.jump(CUE.chorus));
  run.send(abletonosc.startPlaying());
}

async function jumpWhilePlayingStep(run: Session): Promise<void> {
  const current = run.begin('jump-while-playing', 'Jump to Verse while playing');
  await run.waitForMidBar(current, 'Chorus');
  const before = run.latestPosition();
  const barLine = before === undefined ? undefined : nextBarLine(before);
  const sentAt = run.now();
  run.send(abletonosc.jump(CUE.verse));
  // A quarter of a bar later the jump is still waiting for the bar line.
  await run.sleep(msPerBeat(run.latestTempo()));
  const waiting = run.latestPosition();
  current.observations['still in Chorus a beat later'] =
    waiting === undefined || run.positions(sentAt).length === 0 ? UNOBSERVED : yesNo(sectionAt(waiting) === 'Chorus');
  await run.sleep(run.msUntil(barLine));
  const after = run.positions(sentAt);
  const verse = cueTime(CUE.verse);
  const landedAt = after.findIndex(({ beats }) => sectionAt(beats) === 'Verse');
  const landed = after[landedAt];
  current.observations['landed in'] = after.length === 0 ? UNOBSERVED : landed ? 'Verse' : sectionAt(after.at(-1)?.beats ?? 0);
  // On the bar line: the playhead was within a beat of the bar line just before it moved, and
  // came in within a beat of the Verse locator.
  const lastBefore = landedAt > 0 ? after[landedAt - 1]?.beats : before;
  current.observations['landed on the bar line'] =
    !landed || barLine === undefined || lastBefore === undefined
      ? UNOBSERVED
      : yesNo(lastBefore >= barLine - 1 && lastBefore < barLine && landed.beats >= verse && landed.beats < verse + 1);
}

async function secondJumpReplacesStep(run: Session): Promise<void> {
  // A second quantized jump while the first waits: the fake Live replaces the waiting one.
  const current = run.begin(SECOND_JUMP_REPLACES.step, 'Jump to Intro, then to Chorus before the bar line');
  await run.waitForMidBar(current, 'Verse');
  const before = run.latestPosition();
  const barLine = before === undefined ? undefined : nextBarLine(before);
  const sentAt = run.now();
  run.send(abletonosc.jump(CUE.intro));
  await run.sleep(200);
  run.send(abletonosc.jump(CUE.chorus));
  await run.sleep(run.msUntil(barLine));
  const visited = dedupe(run.positions(sentAt).map(({ beats }) => sectionAt(beats)));
  current.observations['sections after the sends'] = visited.length === 0 ? UNOBSERVED : visited;
  current.observations[SECOND_JUMP_REPLACES.observation] =
    visited.length === 0 ? UNOBSERVED : yesNo(JSON.stringify(visited) === JSON.stringify(['Verse', 'Chorus']));
}

async function loopStep(run: Session): Promise<void> {
  const current = run.begin('loop', 'Loop the Tag, then turn the loop off');
  const tag = cueTime(CUE.tag);
  const tagEnd = cueTime(CUE.end);
  const loopAt = run.now();
  run.braceMoved = true;
  for (const message of abletonosc.loopOn(tag, tagEnd - tag)) run.send(message);
  await run.sleep(SETTLE_MS);
  current.observations['loop_start reports on'] = typedValues(run.reportsOn(listenReply('loop_start'), loopAt));
  current.observations['loop_length reports on'] = typedValues(run.reportsOn(listenReply('loop_length'), loopAt));
  current.observations['loop reports on'] = typedValues(run.reportsOn(listenReply('loop'), loopAt));

  await run.waitForMidBar(current);
  run.send(abletonosc.jump(CUE.tag));
  const inTag = await run.waitFor(() => {
    const beats = run.latestPosition();
    return beats !== undefined && sectionAt(beats) === 'Tag';
  }, run.msUntil(tag) + 2000);
  if (inTag) {
    // Two turns of the one-bar loop.
    const watchFrom = run.now();
    await run.sleep(2 * BEATS_PER_BAR * msPerBeat(run.latestTempo()));
    const watched = run.positions(watchFrom);
    current.observations['stayed in the loop'] =
      watched.length === 0 ? UNOBSERVED : yesNo(watched.every(({ beats }) => beats >= tag && beats < tagEnd));
  } else {
    current.notes.push('The playhead never reported a beat in the Tag.');
    current.observations['stayed in the loop'] = UNOBSERVED;
  }

  const offAt = run.now();
  run.send(abletonosc.loopOff());
  const playsOn = await run.waitFor(() => (run.latestPosition() ?? 0) >= tagEnd, 3000);
  await run.sleep(SETTLE_MS);
  current.observations['loop reports off'] = typedValues(run.reportsOn(listenReply('loop'), offAt));
  current.observations['plays on past the loop'] = run.positions(offAt).length === 0 ? UNOBSERVED : yesNo(playsOn);
  // Put the brace back, so a second run in this Live session starts from the test set's.
  for (const message of abletonosc.loopBrace(TEST_SET_LOOP.start, TEST_SET_LOOP.length)) run.send(message);
  run.braceMoved = false;
}

async function stopStep(run: Session): Promise<void> {
  // Where Live leaves the playhead after a stop. The fake Live leaves it where it stopped.
  const current = run.begin(PLAYHEAD_AFTER_STOP.step, 'Stop playing');
  await run.waitForMidBar(current);
  const before = run.latestPosition();
  const sentAt = run.now();
  run.send(abletonosc.stopPlaying());
  run.stopped = true;
  await run.sleep(1000);
  const after = run.latestPosition();
  current.observations['playing'] = run.latestPlaying();
  if (before === undefined || after === undefined) {
    current.observations[PLAYHEAD_AFTER_STOP.observation] = UNOBSERVED;
  } else if (
    Math.abs(after - before) <= STOP_TOLERANCE_BEATS &&
    run.positions(sentAt).every(({ beats }) => Math.abs(beats - before) <= STOP_TOLERANCE_BEATS)
  ) {
    current.observations[PLAYHEAD_AFTER_STOP.observation] = 'at stop point';
  } else {
    const beat = Math.round(after);
    current.observations[PLAYHEAD_AFTER_STOP.observation] = `moved to beat ${beat}`;
    current.observations['section after stop'] = sectionAt(beat);
  }
}

export class PortInUse extends Error {}

function bind(host: string, port: number): Promise<Socket> {
  const socket = createSocket('udp4');
  return new Promise((resolve, reject) => {
    socket.once('error', (error: NodeJS.ErrnoException) => {
      socket.close();
      reject(error.code === 'EADDRINUSE' ? new PortInUse(`Port ${port} is in use.`) : error);
    });
    socket.bind(port, host, () => {
      socket.removeAllListeners('error');
      socket.on('error', (error) => console.error('Contract check: UDP socket error', error));
      resolve(socket);
    });
  });
}

const sleep = (ms: number, signal?: AbortSignal) => delay(ms, undefined, { signal });

const round = (value: number) => Math.round(value * 1000) / 1000;

// An OSC argument as an observation: a number rounded, a bool as 'true' or 'false', nil as 'nil', and a missing
// argument as unobserved.
const observedArg = (value: OscArgument | undefined): Value =>
  value === undefined ? UNOBSERVED : value === null ? 'nil' : typeof value === 'number' ? round(value) : typeof value === 'boolean' ? String(value) : value;

const msPerBeat = (tempo: number) => 60000 / tempo;

// The first bar line after a beat, on a grid of bars from beat 0.
const nextBarLine = (beats: number) => (Math.floor(beats / BEATS_PER_BAR) + 1) * BEATS_PER_BAR;

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

// Reports as type tags and values, one string each, such as 'T true' or 'f 48'.
const typedValues = (reports: Report[]): Value[] =>
  reports.map(({ types, args }) => `${types} ${args.map((arg) => String(observedArg(arg))).join(' ')}`.trim());

function dedupe<T>(values: T[]): T[] {
  return values.filter((value, index) => index === 0 || values[index - 1] !== value);
}

function formatArgs(args: OscArgument[]): string {
  return args.map((arg) => (typeof arg === 'number' ? String(round(arg)) : typeof arg === 'string' ? JSON.stringify(arg) : String(arg))).join(' ');
}

function formatOutArgs(args: OscOutArgument[]): string {
  return args
    .map((arg) => (arg !== null && typeof arg === 'object' ? `${arg.int} (int32)` : typeof arg === 'number' ? `${arg} (float32)` : JSON.stringify(arg)))
    .join(' ');
}
