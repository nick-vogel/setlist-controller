import { spawn } from 'node:child_process';
import { Socket } from 'node:dgram';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toReport } from '../src/contract/report.ts';
import { INTERRUPTED, playsFromSetTime, RENAME_IN_PLACE, RENAME_RESTORES, runContractCheck, type RunRecord } from '../src/contract/run.ts';
import { CUE, TEST_SET, TEST_SET_COUNT_IN, TEST_SET_LOOP, TEST_SET_SIGNATURE, TEST_SET_TEMPO, TEST_SET_TRACKS } from '../src/contract/test-set.ts';
import { startFakeLive, type FakeLive } from '../src/fake-live/fake-live.ts';
import type { OscMessage } from '../src/shared/osc.ts';

let live: FakeLive | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  await live?.close();
  live = undefined;
});

const REPO_ROOT = resolve(import.meta.dirname, '..');

const START = '/live/song/start_playing';
const CONTINUE = '/live/song/continue_playing';
const JUMP = '/live/song/cue_point/jump';
const STOP = '/live/song/stop_playing';
const LOOP = '/live/song/set/loop';
const TRACK_DATA = '/live/song/get/track_data';
const GET_VOLUME = '/live/track/get/volume';
const SET_VOLUME = '/live/track/set/volume';
const GET_METRONOME = '/live/song/get/metronome';
const SET_METRONOME = '/live/song/set/metronome';
const TRACK_NAMES = '/live/song/get/track_names';
const GET_MUTE = '/live/track/get/mute';
const SET_MUTE = '/live/track/set/mute';
const FIRE = '/live/clip_slot/fire';
const SET_TIME = '/live/song/set/current_song_time';
const SET_NAME = '/live/song/cue_point/set/name';

// The contract run against the in-process fake Live, as `main.ts run --target fake` starts it, and
// interrupted once the fake Live has received a message that matches, by default once the run has
// started Live playing. The fake Live starts with the metronome and the count-in setting as given,
// and loses the first message to the address given.
async function interruptedRun(
  interruptOnce: (message: OscMessage) => boolean = (message) => message.address === START,
  tracks = TEST_SET_TRACKS,
  timeout = 5000,
  { metronome = false, lose, countInDuration = TEST_SET_COUNT_IN }: { metronome?: boolean; lose?: string; countInDuration?: number } = {},
) {
  live = await startFakeLive({
    cuePoints: TEST_SET,
    tempo: TEST_SET_TEMPO,
    signature: TEST_SET_SIGNATURE,
    loop: { on: false, ...TEST_SET_LOOP },
    tracks,
    metronome,
    countInDuration,
    clock: 'realtime',
    port: 0,
  });
  if (lose) live.loseNext(lose);
  const interrupted = new AbortController();
  const running = runContractCheck({
    target: { kind: 'fake', host: '127.0.0.1', port: live.port, replyPort: 0 },
    bindHost: '127.0.0.1',
    signal: interrupted.signal,
  });
  await vi.waitFor(() => expect(live?.received.some(interruptOnce)).toBe(true), { timeout });
  return { running, interrupt: () => interrupted.abort() };
}

// The contract run against the fake Live, with atRename called as the fake Live receives the step's first rename, after
// it records it and before it acts on it. The run has sent the rename and the locator read after it and is waiting on
// the reply, so whatever atRename does lands between the step's two renames, with no race against the run's timers.
async function runAtRename(atRename: (fake: FakeLive, interrupt: () => void) => void) {
  live = await startFakeLive({
    cuePoints: TEST_SET,
    tempo: TEST_SET_TEMPO,
    signature: TEST_SET_SIGNATURE,
    loop: { on: false, ...TEST_SET_LOOP },
    tracks: TEST_SET_TRACKS,
    metronome: false,
    countInDuration: TEST_SET_COUNT_IN,
    clock: 'realtime',
    port: 0,
  });
  const fake = live;
  const interrupted = new AbortController();
  const interrupt = () => interrupted.abort();
  // The fake Live records each message it receives with received.push before it acts on it.
  const record = fake.received.push.bind(fake.received);
  let renamed = false;
  fake.received.push = (...messages) => {
    const count = record(...messages);
    if (!renamed && messages.some((message) => message.address === SET_NAME)) {
      renamed = true;
      atRename(fake, interrupt);
    }
    return count;
  };
  const running = runContractCheck({
    target: { kind: 'fake', host: '127.0.0.1', port: fake.port, replyPort: 0 },
    bindHost: '127.0.0.1',
    signal: interrupted.signal,
  });
  return { live: fake, running, interrupt };
}

// Matches a message of the listen step, the step after the rename step.
const listening = (message: OscMessage) => message.address.startsWith('/live/song/start_listen/');

const observation = (record: Awaited<ReturnType<typeof runContractCheck>>, key: { step: string; observation: string }) =>
  record.steps.find((step) => step.name === key.step)?.observations[key.observation];

// The test set's tracks at the volumes the fake Live starts them at.
const START_VOLUMES = [0.75, 0.5, 1, 1];

const afterStart = () => {
  const received = live?.received ?? [];
  return received.slice(received.findIndex((message) => message.address === START) + 1);
};

describe('the contract check', () => {
  it('stops Live and turns the loop off when it is interrupted after Live started playing', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    await vi.waitFor(() => expect(afterStart().map((message) => message.address)).toEqual(expect.arrayContaining([STOP, LOOP])));
    expect(afterStart().find((message) => message.address === LOOP)?.args).toEqual([0]);
  }, 10_000);

  it('records that a jump then start_playing plays from the locator, and that continue_playing after a stop and a jump resumes at the stop point', async () => {
    // The first jump the fake Live receives after the run's continue_playing is the next step's, so by
    // then the continue-after-stop step has recorded what it saw.
    const { running, interrupt } = await interruptedRun(
      (message) => {
        const received = live?.received ?? [];
        const continued = received.findIndex((candidate) => candidate.address === CONTINUE);
        return continued >= 0 && message.address === JUMP && received.indexOf(message) > continued;
      },
      TEST_SET_TRACKS,
      22_000,
    );

    interrupt();
    const record = await running;

    const observed = (step: string, observation: string) => record.steps.find((candidate) => candidate.name === step)?.observations[observation];
    expect(observed('jump-then-start', 'plays from the locator')).toBe('yes');
    expect(observed('continue-after-stop', 'resumes at the stop point')).toBe('yes');
  }, 28_000);

  // The nth set current_song_time the run sends ends the step that sends it, and the first jump after
  // it is the next step's, so by then that step has recorded what it saw. The set-time steps run in
  // this order: set-time-then-start, jump-start-and-set-in-one-tick, jump-then-start-and-set.
  const afterSet = (count: number) => (message: OscMessage) => {
    const received = live?.received ?? [];
    const sets = received.flatMap((candidate, index) => (candidate.address === SET_TIME ? [index] : []));
    return sets.length >= count && message.address === JUMP && received.indexOf(message) > sets[count - 1]!;
  };
  const observationsOf = (record: RunRecord, step: string) => record.steps.find((candidate) => candidate.name === step)?.observations;

  // A set current_song_time while stopped moves the playhead alone, so start_playing plays from the
  // start marker the step before left on the Verse's locator (setlist-controller-archive#619, Live
  // 12.4.16). And a set sent in the tick of a jump while stopped and a start_playing plays from the
  // beat set, as Live 12.4.16 did on the contract test set (the run of 2026-12-03,
  // setlist-controller#195); that step judges only the reports after the jump's landing on the Verse's
  // locator. Both are what the fake Live models. One run covers both, since the steps run in order.
  it('records that a set current_song_time while stopped then start_playing does not play from that beat, but a jump while stopped, start_playing and a set in one tick does', async () => {
    const { running, interrupt } = await interruptedRun(afterSet(2), TEST_SET_TRACKS, 14_000);

    interrupt();
    const record = await running;

    const received = live?.received ?? [];
    const firstSet = received.findIndex((message) => message.address === SET_TIME);
    expect(received.slice(firstSet, firstSet + 2)).toEqual([
      { address: SET_TIME, args: [20], types: 'f' },
      { address: START, args: [], types: '' },
    ]);
    // The one-tick step jumps to the Chorus first, so its jump to the Verse moves Live, then sends the
    // three back to back.
    const step = record.steps.find((candidate) => candidate.name === 'jump-start-and-set-in-one-tick');
    expect((step?.sent ?? []).map(({ address, args }) => [address, args]).slice(0, 4)).toEqual([
      [JUMP, `${CUE.chorus} (int32)`],
      [JUMP, `${CUE.verse} (int32)`],
      [START, ''],
      [SET_TIME, '20 (float32)'],
    ]);
    expect(observationsOf(record, 'set-time-then-start')).toMatchObject({ playing: 'yes', section: 'Verse', 'plays from the beat set': 'no' });
    expect(observationsOf(record, 'jump-start-and-set-in-one-tick')).toMatchObject({ playing: 'yes', section: 'Verse', 'plays from the beat set': 'yes' });
    const report = toReport(record);
    expect(report).toContain('| A set current_song_time while stopped then start_playing plays from that beat | no | no |');
    expect(report).toContain('| A jump while stopped, start_playing and set current_song_time in one tick play from that beat | yes | yes |');
  }, 18_000);

  // The count-in's own sequence: a jump to the locator while stopped, then, once Live reports it,
  // start_playing and the set back to back, which plays from the beat set.
  it("records that the count-in's jump, then its start and set once Live reports the jump, plays from that beat", async () => {
    const { running, interrupt } = await interruptedRun(afterSet(3), TEST_SET_TRACKS, 18_000);

    interrupt();
    const record = await running;

    const step = record.steps.find((candidate) => candidate.name === 'jump-then-start-and-set');
    const sent = (step?.sent ?? []).map(({ address, args }) => [address, args]);
    expect(sent.slice(0, 4)).toEqual([
      [JUMP, `${CUE.chorus} (int32)`],
      [JUMP, `${CUE.verse} (int32)`],
      [START, ''],
      [SET_TIME, '20 (float32)'],
    ]);
    // The start goes once the fake Live has reported the jump's move to the Verse's locator at 16.
    const landing = step?.received.find((report) => report.address === '/live/song/get/current_song_time' && report.args === '16');
    const started = step?.sent.find((message) => message.address === START);
    expect(landing).toBeDefined();
    expect(landing!.at).toBeLessThanOrEqual(started!.at);
    expect(observationsOf(record, 'jump-then-start-and-set')).toMatchObject({
      playing: 'yes',
      section: 'Verse',
      'landing reported': 'yes',
      'plays from the beat set': 'yes',
    });
    expect(toReport(record)).toContain(
      '| A jump while stopped, then start_playing and set current_song_time together once Live reports the jump, plays from that beat | yes | yes |',
    );
  }, 22_000);

  it("warns when Live's count-in setting is not the test set's None", async () => {
    const { running, interrupt } = await interruptedRun(undefined, TEST_SET_TRACKS, 5000, { countInDuration: 2 });

    interrupt();
    const record = await running;

    expect(record.warnings).toEqual(["Live's count-in setting is 2 Bars, not the test set's None."]);
    expect(observationsOf(record, 'listen')?.['count_in_duration']).toEqual({
      'reported at once': 'yes',
      address: '/live/song/get/count_in_duration',
      types: 'i',
      value: 2,
    });
  }, 10_000);

  it('records how a set current_song_time while stopped behaves, as the fake Live assumes from setlist-controller-archive#619', async () => {
    // The parked seek step starts Live in the Chorus again once it has recorded what it saw: the third
    // start_playing after the first set current_song_time to the sought bar, beat 24. The count-in
    // steps before the seek steps set beat 20, so they do not count. Every seek step has recorded its
    // own by then.
    const { running, interrupt } = await interruptedRun(
      (message) => {
        const received = live?.received ?? [];
        const firstSet = received.findIndex((candidate) => candidate.address === SET_TIME && candidate.args[0] === 24);
        return firstSet >= 0 && message.address === START && received.slice(firstSet).filter((candidate) => candidate.address === START).length >= 3;
      },
      TEST_SET_TRACKS,
      25_000,
    );

    interrupt();
    const record = await running;

    const observed = (step: string, observation: string) => record.steps.find((candidate) => candidate.name === step)?.observations[observation];
    expect(observed('set-while-stopped', 'reports the sought beat at once')).toBe('yes');
    expect(observed('set-while-stopped', 'leaves the loop on')).toBe('yes');
    expect(observed('set-while-stopped', 'continue_playing resumes at the stop point')).toBe('yes');
    expect(observed('start-after-set', 'start_playing ignores the sought beat')).toBe('yes');
    expect(observed('parked-seek', 'plays from the sought bar')).toBe('yes');
    // The parked seek: the jump while stopped, then the start and the set back to back.
    const parked = live?.received.filter((message) => [JUMP, START, SET_TIME].includes(message.address)).slice(-5, -2);
    expect(parked?.map((message) => [message.address, ...message.args])).toEqual([
      [JUMP, 1],
      [START],
      [SET_TIME, 24],
    ]);
  }, 30_000);

  it("covers the fade's track messages, and leaves every volume as it found it", async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    expect(live?.received.filter((message) => message.address === TRACK_DATA)).toEqual([
      { address: TRACK_DATA, args: [0, -1, 'track.name', 'track.is_grouped'], types: 'iiss' },
    ]);
    // Read every volume, set each to a quarter, read them back, set each back, and read them again.
    const read = [0, 1, 2, 3].map((track) => [GET_VOLUME, track]);
    const volumeMessages = live?.received
      .filter((message) => message.address === GET_VOLUME || message.address === SET_VOLUME)
      .map((message) => [message.address, ...message.args]);
    expect(volumeMessages).toEqual([
      ...read,
      [SET_VOLUME, 0, 0.25],
      [SET_VOLUME, 1, 0.25],
      [SET_VOLUME, 2, 0.25],
      [SET_VOLUME, 3, 0.25],
      ...read,
      [SET_VOLUME, 0, 0.75],
      [SET_VOLUME, 1, 0.5],
      [SET_VOLUME, 2, 1],
      [SET_VOLUME, 3, 1],
      ...read,
    ]);
    expect(live?.volumes()).toEqual(START_VOLUMES);
    expect(record.steps.find((step) => step.name === 'track-volumes')?.observations).toEqual({
      'reply types': 'sFsTsFsF',
      tracks: [
        ['Group', 'not grouped'],
        ['Grouped', 'grouped'],
        ['Single', 'not grouped'],
        ['CUES', 'not grouped'],
      ],
      'track names reply types': 'ssss',
      'track names': ['Group', 'Grouped', 'Single', 'CUES'],
      'volume reply types': 'if',
      'answers with its index': 'yes',
      'reads back the volume set': 'yes',
      'set back to the volume read': 'yes',
    });
    expect(record.warnings).toEqual([]);
  }, 10_000);

  it("covers the guide's mute on the Single track, and leaves it unmuted", async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    // Read Single's mute, mute it with an int, read it back, unmute it with an int, read it again.
    expect(live?.received.filter((message) => message.address === GET_MUTE || message.address === SET_MUTE)).toEqual([
      { address: GET_MUTE, args: [2], types: 'i' },
      { address: SET_MUTE, args: [2, 1], types: 'ii' },
      { address: GET_MUTE, args: [2], types: 'i' },
      { address: SET_MUTE, args: [2, 0], types: 'ii' },
      { address: GET_MUTE, args: [2], types: 'i' },
    ]);
    expect(live?.mutes()).toEqual([false, false, false, false]);
    expect(record.steps.find((step) => step.name === 'track-mute')?.observations).toEqual({
      'mute reply types': 'iF iT',
      'reads back the mute set': 'yes',
      'set back': 'yes',
    });
    // The step runs before anything plays.
    const addresses = live?.received.map((message) => message.address) ?? [];
    expect(addresses.lastIndexOf(GET_MUTE)).toBeLessThan(addresses.indexOf(START));
  }, 10_000);

  it('unmutes the track when it is interrupted after it muted it', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_MUTE);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.mutes()).toEqual([false, false, false, false]));
    expect(live?.received.filter((message) => message.address === SET_MUTE).at(-1)?.args).toEqual([2, 0]);
  }, 10_000);

  // Edit mode's skip and restore rename a locator (setlist-controller#61): the run renames the Verse with a +SKIP and
  // back, and reads the locators after each, as setlist-controller-archive#619 section 3 found real Live does.
  it('records that a locator rename lands in place and a second rename restores it, and leaves the Verse as it found it', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    expect(live?.received.filter((message) => message.address === SET_NAME)).toEqual([
      { address: SET_NAME, args: [1, '1 - Verse +SKIP'], types: 'is' },
      { address: SET_NAME, args: [1, '1 - Verse'], types: 'is' },
    ]);
    expect(observation(record, RENAME_IN_PLACE)).toBe('yes');
    expect(observation(record, RENAME_RESTORES)).toBe('yes');
    expect(live?.cuePoints()).toEqual(TEST_SET);
    // The step runs before anything plays.
    const addresses = live?.received.map((message) => message.address) ?? [];
    expect(addresses.lastIndexOf(SET_NAME)).toBeLessThan(addresses.indexOf(START));
    expect(toReport(record)).toContain('A locator renamed with cue_point/set/name keeps its index and beat');
  }, 10_000);

  it('records that a rename did not land in place when Live loses it', async () => {
    const { running, interrupt } = await interruptedRun(listening, TEST_SET_TRACKS, 5000, { lose: SET_NAME });

    interrupt();
    const record = await running;

    expect(live?.lost.map((message) => message.args)).toEqual([[1, '1 - Verse +SKIP']]);
    expect(observation(record, RENAME_IN_PLACE)).toBe('no');
    expect(observation(record, RENAME_RESTORES)).toBe('yes');
  }, 10_000);

  it('records that a second rename did not restore the Verse when Live loses it, and puts the name back itself', async () => {
    const { live: fake, running, interrupt } = await runAtRename((fake) => fake.loseNext(SET_NAME));
    await vi.waitFor(() => expect(fake.received.some(listening)).toBe(true), { timeout: 5000 });

    interrupt();
    const record = await running;

    expect(fake.lost.map((message) => message.args)).toEqual([[1, '1 - Verse']]);
    expect(observation(record, RENAME_IN_PLACE)).toBe('yes');
    expect(observation(record, RENAME_RESTORES)).toBe('no');
    await vi.waitFor(() => expect(fake.cuePoints()).toEqual(TEST_SET));
  }, 10_000);

  it("puts the Verse's name back when it is interrupted between the step's two renames", async () => {
    const { live: fake, running } = await runAtRename((_fake, interrupt) => interrupt());

    expect((await running).aborted).toBe(INTERRUPTED);
    await vi.waitFor(() => expect(fake.cuePoints()).toEqual(TEST_SET));
    // The step's own second rename never went: the run was interrupted before it, so the clean-up sent this one.
    expect(fake.received.filter((message) => message.address === SET_NAME).map((message) => message.args)).toEqual([
      [1, '1 - Verse +SKIP'],
      [1, '1 - Verse'],
    ]);
  }, 10_000);

  it('reads the track names the controller finds the CUES track by', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    await running;

    expect(live?.received.filter((message) => message.address === TRACK_NAMES)).toEqual([{ address: TRACK_NAMES, args: [], types: '' }]);
  }, 10_000);

  it('records that a fired clip starts on the next bar line, from the CUES track first slot', async () => {
    // The stop the continue-after-stop step sends first comes after the fire step has recorded what it
    // saw. The run takes about 14 s to get there, the metronome step included.
    const { running, interrupt } = await interruptedRun(
      (message) => {
        const received = live?.received ?? [];
        const fired = received.findIndex((candidate) => candidate.address === FIRE);
        return fired >= 0 && message.address === STOP && received.indexOf(message) > fired;
      },
      TEST_SET_TRACKS,
      18_000,
    );

    interrupt();
    const record = await running;

    expect(live?.received.filter((message) => message.address === FIRE)).toEqual([{ address: FIRE, args: [3, 0], types: 'ii' }]);
    expect(record.steps.find((step) => step.name === 'clip-slot-fire')?.observations).toEqual({
      'is_playing reply types': 'iiF iiT',
      'playing before the bar line': 'no',
      'playing after the bar line': 'yes',
      'starts on the next bar line': 'yes',
    });
    expect(toReport(record)).toContain('| A fired clip starts on the next bar line | yes | yes |');
    expect(toReport(record)).toContain('- CUES (not grouped)');
  }, 24_000);

  it("warns when the set's tracks are not the test set's, naming both lists", async () => {
    // The metronome and mute steps both run before Live starts, and with no track at the mute step's index the mute
    // step waits out its reply, so this run takes longer than the default wait to start Live.
    const { running, interrupt } = await interruptedRun(
      undefined,
      [
        { name: 'Drums', grouped: false, volume: 0.75 },
        { name: 'Kick', grouped: true, volume: 0.5 },
      ],
      8000,
    );

    interrupt();
    const record = await running;

    expect(record.warnings).toEqual([
      "The tracks are Drums (not grouped), Kick (grouped), not the test set's Group (not grouped), Grouped (grouped), Single (not grouped), CUES (not grouped).",
    ]);
  }, 10_000);

  it('covers the metronome message, and leaves the metronome as it found it', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    const metronomeMessages = live?.received
      .filter((message) => message.address === GET_METRONOME || message.address === SET_METRONOME)
      .map((message) => [message.address, ...message.args]);
    expect(metronomeMessages).toEqual([[GET_METRONOME], [SET_METRONOME, 1], [GET_METRONOME], [SET_METRONOME, 0], [GET_METRONOME]]);
    expect(live?.metronome()).toBe(false);
    expect(record.steps.find((step) => step.name === 'metronome')?.observations).toEqual({
      'reply types': 'T',
      'reads back on': 'yes',
      'set back as it was': 'yes',
    });
  }, 10_000);

  it('turns a metronome that was on off and on again, and leaves it on', async () => {
    const { running, interrupt } = await interruptedRun(undefined, undefined, 8000, { metronome: true });

    interrupt();
    const record = await running;

    expect(live?.received.filter((message) => message.address === SET_METRONOME).map((message) => message.args)).toEqual([[0], [1], [1]]);
    expect(live?.metronome()).toBe(true);
    expect(record.steps.find((step) => step.name === 'metronome')?.observations['reads back on']).toBe('yes');
  }, 10_000);

  it('records that the metronome does not read back on when Live never gets a metronome set', async () => {
    const { running, interrupt } = await interruptedRun(undefined, undefined, 8000, { metronome: true, lose: SET_METRONOME });

    interrupt();
    const record = await running;

    expect(record.steps.find((step) => step.name === 'metronome')?.observations['reads back on']).toBe('no');
  }, 10_000);

  it('turns the metronome back off when it is interrupted after it turned it on', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_METRONOME);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.metronome()).toBe(false));
  }, 10_000);

  it('sets every volume back when it is interrupted after it changed one', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_VOLUME);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.volumes()).toEqual(START_VOLUMES));
  }, 10_000);

  it('still finishes the run when a clean-up send fails', async () => {
    const { running, interrupt } = await interruptedRun();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(Socket.prototype, 'send').mockImplementation(function (this: Socket, ...args: unknown[]) {
      const callback = args.at(-1);
      if (typeof callback === 'function') callback(new Error('send failed'));
    } as Socket['send']);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(logged).toHaveBeenCalledWith('Contract check: UDP socket error', expect.objectContaining({ message: 'send failed' }));
  }, 10_000);

  it('leaves the last complete report as it was when Ctrl-C stops a run, and writes the partial one beside it', async () => {
    await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
    const dir = await mkdtemp(join(REPO_ROOT, 'dist/contract-'));
    try {
      const out = join(dir, 'rep');
      const complete = '{ "complete": true }\n';
      await writeFile(`${out}.json`, complete);
      const child = spawn(process.execPath, [join(REPO_ROOT, 'src/contract/main.ts'), 'run', '--target', 'fake', '--out', out], { stdio: 'ignore' });
      const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
      setTimeout(() => child.kill('SIGINT'), 1000);

      expect(await exited).toBe(130);
      expect(await readFile(`${out}.json`, 'utf8')).toBe(complete);
      expect(existsSync(`${out}.interrupted.json`)).toBe(true);
      expect(existsSync(`${out}.interrupted.md`)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);
});

// The judgement of the set-time steps, fed the playhead reports real Live sent after the sends in the
// contract run of 2026-12-03 (Live 12.4.16, the contract test set, at be29ebe). The jump's landing
// report on the Verse's locator at 16 is left out when the step names it, so the rest say where Live
// played from.
describe('whether Live plays from the beat set', () => {
  const at = (...beats: number[]) => beats.map((value) => ({ beats: value }));
  const verse = 16;

  it("reads yes on the count-in step's reports, the landing at 16 then the bar from 20", () => {
    expect(playsFromSetTime(at(16, 20.012, 20.052, 20.072, 20.092), 'yes', { beat: 20, landing: verse })).toBe('yes');
  });

  it("reads yes on the one-tick step's reports, all in the bar from 20", () => {
    expect(playsFromSetTime(at(20.014, 20.054, 20.094, 20.114), 'yes', { beat: 20, landing: verse })).toBe('yes');
  });

  it('reads no when Live ignores the set and plays on from the landing, since 16.004 is not the landing', () => {
    expect(playsFromSetTime(at(16, 16.004, 16.024, 16.064), 'yes', { beat: 20, landing: verse })).toBe('no');
  });

  it("reads no on the stopped set's reports, which name no landing", () => {
    expect(playsFromSetTime(at(16.004, 16.024, 16.064), 'yes', { beat: 20 })).toBe('no');
  });

  it('reads no when Live is not playing', () => {
    expect(playsFromSetTime(at(20.014, 20.054), 'no', { beat: 20, landing: verse })).toBe('no');
  });

  it('reads unobserved when the landing is the only report', () => {
    expect(playsFromSetTime(at(16), 'yes', { beat: 20, landing: verse })).toBe('unobserved');
  });
});
