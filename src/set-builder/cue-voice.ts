import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { mainBeats } from './meter.ts';
import { pcmWav, readPcm, type Pcm } from './wav.ts';

// The voice of the spoken cues. A spoken cue is one bar on the CUES track: the section name on beat 1, then the count of
// the bar's other main beats, "Chorus, 2, 3, 4" in 4/4. The build renders each word with macOS `say`; a recording in the
// override folder replaces the `say` render of a section name, so a name that sounds wrong can be recorded once.

const run = promisify(execFile);

// The one format every word is mixed in: 16-bit mono at 48 kHz.
const SAMPLE_RATE = 48000;
const FORMAT = `LEI16@${SAMPLE_RATE}`;

// What renders a word as audio.
export type Voice = { word: (text: string) => Promise<Pcm> };

// The macOS `say` voice, the system default, rendering each word to a WAV in a temporary folder of its own.
export function sayVoice(): Voice {
  return { word: (text) => inTempFolder(async (folder) => {
    const file = join(folder, 'word.wav');
    await run('say', ['-o', file, `--data-format=${FORMAT}`, text]);
    return readPcm(await readFile(file));
  }) };
}

// A recording, in whatever format, converted with `afconvert` to the format the cues are mixed in.
async function readRecording(path: string): Promise<Pcm> {
  return inTempFolder(async (folder) => {
    const file = join(folder, 'recording.wav');
    await run('afconvert', ['-f', 'WAVE', '-d', FORMAT, '-c', '1', path, file]);
    return readPcm(await readFile(file));
  });
}

async function inTempFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), 'spoken-cue-'));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// A sample at or below this level, about -54 dBFS, is silence before a word.
const SILENCE = 64;

// The word from its first sample above silence.
function trimmed(pcm: Pcm): Int16Array {
  const start = pcm.samples.findIndex((sample) => Math.abs(sample) > SILENCE);
  return start === -1 ? new Int16Array(0) : pcm.samples.subarray(start);
}

// The words each bar in the meter `code` counts after the name: "2" to the count of its main beats (mainBeats).
export function countWords(code: number): string[] {
  return Array.from({ length: mainBeats(code).count - 1 }, (_, index) => String(index + 2));
}

// One spoken cue as a WAV, one bar long at `tempo` BPM in the meter `code`: `name` on beat 1, and `counts[0]` on the
// second main beat, `counts[1]` on the third, and so on, as many as the bar has main beats (mainBeats). Each word starts
// on its beat, its leading silence trimmed, and is cut at the next beat, the last one at the bar's end. The words share
// the name's sample rate.
export function composeCue(name: Pcm, counts: Pcm[], tempo: number, code: number): Buffer {
  const { count, length } = mainBeats(code);
  const framesPerQuarter = (name.sampleRate * 60) / tempo;
  const beatAt = (beat: number) => Math.round(beat * length * framesPerQuarter);
  const bar = beatAt(count);
  const samples = new Int16Array(bar);
  const words = [name, ...counts.slice(0, count - 1)];
  if (words.length < count) throw new Error(`A cue in ${count} beats needs ${count - 1} count words.`);
  words.forEach((word, beat) => {
    const from = beatAt(beat);
    const to = beatAt(beat + 1);
    samples.set(trimmed(word).subarray(0, to - from), from);
  });
  return pcmWav({ sampleRate: name.sampleRate, samples });
}

// An error's message, without the full stop the problem that quotes it adds.
function reason(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
}

// Renders spoken cues for one build: `render(name, tempo, code)` is the cue for the section name at that tempo and
// meter, or a rejection whose message names the word or the recording that failed. The name comes from the override
// folder's WAV of that whole name, matched in any letter case, when it has one, and otherwise from the voice; the count
// words always come from the voice. Each distinct word, and each override, is rendered once.
export function cueRenderer(voice: Voice, overrides: string): (name: string, tempo: number, code: number) => Promise<Buffer> {
  const words = new Map<string, Promise<Pcm>>();
  const spoken = (text: string) => {
    if (!words.has(text)) words.set(text, voice.word(text).catch((error: unknown) => {
      throw new Error(`the word "${text}" could not be spoken: ${reason(error)}`);
    }));
    return words.get(text) as Promise<Pcm>;
  };
  let listing: Promise<string[]> | undefined;
  const recordings = new Map<string, Promise<Pcm>>();
  const nameWord = async (name: string) => {
    listing ??= readdir(overrides, { withFileTypes: true }).then(
      (entries) => entries.filter((entry) => !entry.isDirectory()).map((entry) => entry.name),
      () => [],
    );
    const file = (await listing).find((entry) => entry.toLowerCase() === `${name}.wav`.toLowerCase());
    if (file === undefined) return spoken(name);
    const path = join(overrides, file);
    if (!recordings.has(file)) recordings.set(file, readRecording(path).catch((error: unknown) => {
      throw new Error(`the recording ${path} could not be read: ${reason(error)}`);
    }));
    return recordings.get(file) as Promise<Pcm>;
  };
  return async (name, tempo, code) => {
    // Asked for together, since each word takes `say` a moment. Every one settles before a failure is thrown, so none is
    // left running, and the first in word order is thrown, so the error names the section and not a count.
    const settled = await Promise.allSettled([nameWord(name), ...countWords(code).map(spoken)]);
    const [word, ...counts] = settled.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    return composeCue(word!, counts, tempo, code);
  };
}
