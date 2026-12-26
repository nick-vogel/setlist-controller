import { resolve } from 'node:path';
import { expect, vi } from 'vitest';
import { runContractCheck, type RunRecord } from '../src/contract/run.ts';
import { TEST_SET, TEST_SET_COUNT_IN, TEST_SET_LOOP, TEST_SET_SIGNATURE, TEST_SET_TEMPO, TEST_SET_TRACKS } from '../src/contract/test-set.ts';
import { startFakeLive, type FakeLive } from '../src/fake-live/fake-live.ts';
import type { OscMessage } from '../src/shared/osc.ts';

// What the contract check's test files share: the fake Live, the run against it, and the addresses they look for. The
// tests sit in several files so that the shards and the workers run them side by side (setlist-controller#227). Each
// test file closes the fake Live after each test with closeLive.

export let live: FakeLive | undefined;

export const REPO_ROOT = resolve(import.meta.dirname, '..');

export const START = '/live/song/start_playing';
export const CONTINUE = '/live/song/continue_playing';
export const JUMP = '/live/song/cue_point/jump';
export const STOP = '/live/song/stop_playing';
export const LOOP = '/live/song/set/loop';
export const TRACK_DATA = '/live/song/get/track_data';
export const GET_VOLUME = '/live/track/get/volume';
export const SET_VOLUME = '/live/track/set/volume';
export const GET_METRONOME = '/live/song/get/metronome';
export const SET_METRONOME = '/live/song/set/metronome';
export const TRACK_NAMES = '/live/song/get/track_names';
export const GET_MUTE = '/live/track/get/mute';
export const SET_MUTE = '/live/track/set/mute';
export const FIRE = '/live/clip_slot/fire';
export const STOP_CLIPS = '/live/track/stop_all_clips';
export const CLIP_NAMES = '/live/track/get/clips/name';
export const SET_TIME = '/live/song/set/current_song_time';
export const SET_NAME = '/live/song/cue_point/set/name';

// The contract run against the in-process fake Live, as `main.ts run --target fake` starts it, and
// interrupted once the fake Live has received a message that matches, by default once the run has
// started Live playing. The fake Live starts with the metronome and the count-in setting as given,
// and loses the first message to the address given.
export async function interruptedRun(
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
export async function runAtRename(atRename: (fake: FakeLive, interrupt: () => void) => void) {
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
export const listening = (message: OscMessage) => message.address.startsWith('/live/song/start_listen/');

export const observation = (record: Awaited<ReturnType<typeof runContractCheck>>, key: { step: string; observation: string }) =>
  record.steps.find((step) => step.name === key.step)?.observations[key.observation];

// The test set's tracks at the volumes the fake Live starts them at.
export const START_VOLUMES = [0.75, 0.5, 1, 1];

export const afterStart = () => {
  const received = live?.received ?? [];
  return received.slice(received.findIndex((message) => message.address === START) + 1);
};

// The nth set current_song_time the run sends ends the step that sends it, and the first jump after
// it is the next step's, so by then that step has recorded what it saw. The set-time steps run in
// this order: set-time-then-start, jump-start-and-set-in-one-tick, jump-then-start-and-set.
export const afterSet = (count: number) => (message: OscMessage) => {
  const received = live?.received ?? [];
  const sets = received.flatMap((candidate, index) => (candidate.address === SET_TIME ? [index] : []));
  return sets.length >= count && message.address === JUMP && received.indexOf(message) > sets[count - 1]!;
};
export const observationsOf = (record: RunRecord, step: string) => record.steps.find((candidate) => candidate.name === step)?.observations;

// Closes the fake Live the last test started, if any.
export async function closeLive(): Promise<void> {
  await live?.close();
  live = undefined;
}
