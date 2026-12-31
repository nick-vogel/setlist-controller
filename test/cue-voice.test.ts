import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { composeCue, cueRenderer, sayVoice, type Voice } from '../src/set-builder/cue-voice.ts';
import { pcmWav, readPcm, type Pcm } from '../src/set-builder/wav.ts';

// A spoken cue is one bar: the section name on beat 1, then the count of the bar's other main beats.
// The words come from a Voice; these cases give it fake words, each a run of one sample value, so
// where each word landed in the bar can be read back from the samples.

const RATE = 48000;

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// Each fake word is loud enough not to read as silence: value 1 is the sample 1000, and runs reads it
// back as 1.
const LOUD = 1000;

// A word `frames` long of the one value, after `silence` frames of silence.
function word(value: number, frames: number, silence = 0): Pcm {
  const samples = new Int16Array(silence + frames);
  samples.fill(value * LOUD, silence);
  return { sampleRate: RATE, samples };
}

// The value at each frame, as runs: [value, from, to).
function runs(pcm: Pcm): [number, number, number][] {
  const found: [number, number, number][] = [];
  pcm.samples.forEach((sample, frame) => {
    const value = sample / LOUD;
    const last = found.at(-1);
    if (last && last[0] === value) last[2] = frame + 1;
    else found.push([value, frame, frame + 1]);
  });
  return found;
}

// 4/4 is code 201, 3/4 is 200, 6/8 is 302, 9/8 is 305, 12/8 is 308, 7/8 is 303.
describe('composeCue', () => {
  it('speaks the name on beat 1 and counts 2, 3, 4 on the other beats of a 4/4 bar, one bar long', () => {
    // At 120 BPM a quarter lasts 0.5 s, 24000 frames, and a 4/4 bar 96000.
    const cue = readPcm(composeCue(word(1, 1000), [word(2, 1000), word(3, 1000), word(4, 1000)], 120, 201));
    expect(cue.sampleRate).toBe(RATE);
    expect(cue.samples.length).toBe(96000);
    expect(runs(cue)).toEqual([
      [1, 0, 1000],
      [0, 1000, 24000],
      [2, 24000, 25000],
      [0, 25000, 48000],
      [3, 48000, 49000],
      [0, 49000, 72000],
      [4, 72000, 73000],
      [0, 73000, 96000],
    ]);
  });

  it('counts 2, 3 in 3/4', () => {
    // At 90 BPM a quarter is 32000 frames.
    const cue = readPcm(composeCue(word(1, 10), [word(2, 10), word(3, 10), word(4, 10)], 90, 200));
    expect(cue.samples.length).toBe(96000);
    expect(runs(cue).filter(([value]) => value !== 0)).toEqual([
      [1, 0, 10],
      [2, 32000, 32010],
      [3, 64000, 64010],
    ]);
  });

  it('counts the dotted-quarter beats of a compound meter: 2 in 6/8, 3 in 9/8, 4 in 12/8', () => {
    // At 120 BPM a dotted quarter is 36000 frames.
    const counts = [word(2, 10), word(3, 10), word(4, 10)];
    const six = readPcm(composeCue(word(1, 10), counts, 120, 302));
    expect(six.samples.length).toBe(72000);
    expect(runs(six).filter(([value]) => value !== 0).map(([value, from]) => [value, from])).toEqual([
      [1, 0],
      [2, 36000],
    ]);
    const nine = readPcm(composeCue(word(1, 10), counts, 120, 305));
    expect(runs(nine).filter(([value]) => value !== 0).map(([value, from]) => [value, from])).toEqual([
      [1, 0],
      [2, 36000],
      [3, 72000],
    ]);
    const twelve = readPcm(composeCue(word(1, 10), counts, 120, 308));
    expect(twelve.samples.length).toBe(144000);
    expect(runs(twelve).filter(([value]) => value !== 0).map(([value, from]) => [value, from])).toEqual([
      [1, 0],
      [2, 36000],
      [3, 72000],
      [4, 108000],
    ]);
  });

  it('counts every eighth of a meter in 8 that is not compound, as 7/8', () => {
    // At 120 BPM an eighth is 12000 frames.
    const counts = [2, 3, 4, 5, 6, 7].map((value) => word(value, 10));
    const cue = readPcm(composeCue(word(1, 10), counts, 120, 303));
    expect(cue.samples.length).toBe(84000);
    expect(runs(cue).filter(([value]) => value !== 0).map(([value, from]) => [value, from])).toEqual([
      [1, 0],
      [2, 12000],
      [3, 24000],
      [4, 36000],
      [5, 48000],
      [6, 60000],
      [7, 72000],
    ]);
  });

  it('trims each word of its leading silence, so it starts on its beat', () => {
    const cue = readPcm(composeCue(word(1, 100, 5000), [word(2, 100, 3000), word(3, 100), word(4, 100, 1)], 120, 201));
    expect(runs(cue).filter(([value]) => value !== 0)).toEqual([
      [1, 0, 100],
      [2, 24000, 24100],
      [3, 48000, 48100],
      [4, 72000, 72100],
    ]);
  });

  it('cuts a word that runs past the next beat at that beat, and the last word at the bar end', () => {
    const cue = readPcm(composeCue(word(1, 30000), [word(2, 100), word(3, 100), word(4, 50000)], 120, 201));
    expect(cue.samples.length).toBe(96000);
    expect(runs(cue).filter(([value]) => value !== 0)).toEqual([
      [1, 0, 24000],
      [2, 24000, 24100],
      [3, 48000, 48100],
      [4, 72000, 96000],
    ]);
  });
});

// A fake voice: each word is a run of a value it numbers by first request, and it counts the requests.
function fakeVoice(): Voice & { asked: string[] } {
  const asked: string[] = [];
  const values = new Map<string, number>();
  return {
    asked,
    word: async (text) => {
      asked.push(text);
      if (!values.has(text)) values.set(text, 10 + values.size);
      return word(values.get(text) ?? 0, 10);
    },
  };
}

async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'cue-voice-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

// The event loop's next turn, once every promise that can settle now has settled.
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

describe('cueRenderer', () => {
  it('asks the voice for the name and the count words, each distinct word once per build', async () => {
    const voice = fakeVoice();
    const render = cueRenderer(voice, join(await tempFolder(), '_cues'));
    await render('Chorus', 120, 201);
    await render('Verse', 120, 201);
    await render('Chorus', 100, 200);
    expect(voice.asked.toSorted()).toEqual(['2', '3', '4', 'Chorus', 'Verse']);
  });

  it('asks for the count words while the name is still rendering', async () => {
    const asked: string[] = [];
    const nameAsked = Promise.withResolvers<void>();
    const name = Promise.withResolvers<Pcm>();
    const voice: Voice = {
      word: (text) => {
        asked.push(text);
        if (text !== 'Chorus') return Promise.resolve(word(Number(text), 10));
        nameAsked.resolve();
        return name.promise;
      },
    };
    const cue = cueRenderer(voice, join(await tempFolder(), '_cues'))('Chorus', 120, 201);
    await nameAsked.promise;
    await nextTurn();
    expect(new Set(asked)).toEqual(new Set(['Chorus', '2', '3', '4']));
    // The name comes back last and still leads the bar, with each count on its own beat.
    name.resolve(word(1, 10));
    expect(runs(readPcm(await cue)).filter(([value]) => value !== 0)).toEqual([
      [1, 0, 10],
      [2, 24000, 24010],
      [3, 48000, 48010],
      [4, 72000, 72010],
    ]);
  });

  it('names the section when every word fails', async () => {
    const asked: string[] = [];
    const voice: Voice = {
      word: (text) => {
        asked.push(text);
        return Promise.reject(new Error('no voice'));
      },
    };
    const render = cueRenderer(voice, join(await tempFolder(), '_cues'));
    await expect(render('Chorus', 120, 201)).rejects.toThrow('the word "Chorus" could not be spoken: no voice');
    expect(asked.toSorted()).toEqual(['2', '3', '4', 'Chorus']);
  });

  it('leaves no render running when a cue fails', async () => {
    const asked: string[] = [];
    let running = 0;
    const nameFailed = Promise.withResolvers<void>();
    const voice: Voice = {
      word: async (text) => {
        asked.push(text);
        running += 1;
        try {
          if (text === 'Chorus') {
            nameFailed.resolve();
            throw new Error('no voice');
          }
          // Each count word is still rendering when the name fails.
          await nameFailed.promise;
          await nextTurn();
          return word(Number(text), 10);
        } finally {
          running -= 1;
        }
      },
    };
    const render = cueRenderer(voice, join(await tempFolder(), '_cues'));
    await expect(render('Chorus', 120, 201)).rejects.toThrow('the word "Chorus"');
    expect(running).toBe(0);
    expect(asked.toSorted()).toEqual(['2', '3', '4', 'Chorus']);
  });

  // Reads the override WAV with macOS afconvert, which the playback Mac has and the Linux CI runner does not.
  it.skipIf(process.platform !== 'darwin')('takes the name from an override WAV of the section name, in any letter case, and the count from the voice', async () => {
    const voice = fakeVoice();
    const library = await tempFolder();
    const overrides = join(library, '_cues');
    await mkdir(overrides);
    // A recording of "Tag": 200 frames of 7000 after 300 of silence, 16-bit mono at 48 kHz.
    const recording = new Int16Array(500);
    recording.fill(7000, 300);
    await writeFile(join(overrides, 'tag.WAV'), pcmWav({ sampleRate: RATE, samples: recording }));
    const render = cueRenderer(voice, overrides);
    const cue = readPcm(await render('Tag', 120, 201));
    expect(voice.asked).toEqual(['2', '3', '4']);
    const nonSilent = runs(cue).filter(([value]) => value !== 0);
    expect(nonSilent[0]).toEqual([7, 0, 200]);
    expect(nonSilent.slice(1).map(([, from]) => from)).toEqual([24000, 48000, 72000]);
  });

  it('renders a name with no override from the voice when the override folder is missing', async () => {
    const voice = fakeVoice();
    const render = cueRenderer(voice, join(await tempFolder(), 'no-such-folder'));
    await render('Bridge', 120, 302);
    expect(voice.asked.toSorted()).toEqual(['2', 'Bridge']);
  });
});

// macOS say renders the words, which the playback Mac has and the Linux CI runner does not.
describe.skipIf(process.platform !== 'darwin')('sayVoice', () => {
  it('renders one word with macOS say as 16-bit mono PCM at 48 kHz', async () => {
    const pcm = await sayVoice().word('Chorus');
    expect(pcm.sampleRate).toBe(RATE);
    // The word lasts some tenths of a second, and is not silence.
    expect(pcm.samples.length).toBeGreaterThan(RATE / 10);
    expect(pcm.samples.some((sample) => Math.abs(sample) > 1000)).toBe(true);
  });
});
