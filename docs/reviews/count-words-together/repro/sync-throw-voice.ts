import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cueRenderer, type Voice } from '../../../../src/set-builder/cue-voice.ts';
import type { Pcm } from '../../../../src/set-builder/wav.ts';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sampleWord: Pcm = { sampleRate: 48000, samples: new Int16Array(20).fill(1000) };

const workDir = await mkdtemp(join(tmpdir(), 'repro-sync-throw-'));
const unhandled: unknown[] = [];
const onUnhandled = (error: unknown) => unhandled.push(error);
process.on('unhandledRejection', onUnhandled);

try {
  let running = 0;
  let rejected = false;
  let nameStartedAfterReject = false;

  const voice: Voice = {
    word: (text) => {
      if (text === '3') throw new Error('sync boom');
      if (text === 'Chorus' && rejected) nameStartedAfterReject = true;
      running += 1;
      return delay(30).then(() => {
        running -= 1;
        if (text === '2') throw new Error('late reject 2');
        return sampleWord;
      });
    },
  };

  const render = cueRenderer(voice, join(workDir, 'no-overrides'));
  let caught: unknown;
  try {
    await render('Chorus', 120, 201);
  } catch (error) {
    rejected = true;
    caught = error;
  }

  const runningAtReject = running;
  await delay(80);

  assert.ok(caught instanceof Error, 'expected render() to reject with an Error');
  assert.equal(runningAtReject, 0, `expected 0 renders running on reject, got ${runningAtReject}`);
  assert.equal(nameStartedAfterReject, false, 'expected nameWord not to start voice.word("Chorus") after render() rejected');
  assert.equal(unhandled.length, 0, `expected 0 unhandled rejections, got ${unhandled.length}`);
  assert.match(caught.message, /^the word "2" could not be spoken: late reject 2$/);
} finally {
  process.off('unhandledRejection', onUnhandled);
  await rm(workDir, { recursive: true, force: true });
}
