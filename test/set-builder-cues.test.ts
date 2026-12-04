import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { XmlElement } from '@rgrove/parse-xml';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSet, type BuildOptions, type Transition } from '../src/set-builder/build-set.ts';
import type { Voice } from '../src/set-builder/cue-voice.ts';
import { parseSet } from '../src/server/set-parser.ts';
import {
  addCuesTrack,
  addMainTrackEvents,
  addPad,
  addPadTrack,
  arrangementClips,
  createWorkspace,
  DATE,
  element,
  elements,
  GOODNESS,
  GRACE,
  GREAT_ARE,
  locatorList,
  projectFolder,
  readSet,
  readStemMap,
  removeWorkspaces,
  singleTrack,
  snapshotFolder,
  trackName,
  TRUST,
  value,
  type Workspace,
} from './set-builder-harness.ts';

afterEach(removeWorkspaces);

// A spoken cue is one bar on the CUES track, the section name then the count. The build writes one Session clip per
// distinct spoken section name per song into the CUES track, in the slots the shared rule numbers (cueSlots), and its
// WAV into Songs/_cues/. These builds speak through a fake voice, each word 100 frames of one loud value at 48 kHz.

const RATE = 48000;

function fakeVoice(fail?: string): Voice & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    word: async (text) => {
      asked.push(text);
      if (text === fail) throw new Error('say exited with code 1');
      return { sampleRate: RATE, samples: new Int16Array(100).fill(5000) };
    },
  };
}

async function build(workspace: Workspace, songs: string[], voice: Voice, transitions: Partial<Record<number, Transition>> = {}, options: Partial<BuildOptions> = {}) {
  const result = await buildSet({
    library: workspace.library,
    template: workspace.template,
    stemMap: await readStemMap(),
    songs,
    transitions,
    date: DATE,
    outputRoot: workspace.outputRoot,
    voice,
    ...options,
  });
  if (!result.ok) throw new Error(`The build stopped: ${result.problems.join('\n')}`);
  const root: XmlElement = await readSet(result.setPath);
  expect(parseSet(locatorList(root)).warnings).toEqual([]);
  return root;
}

// The Session clip slots of a track's main sequencer, each with the clip it holds, or undefined for an empty one.
function sessionSlots(track: XmlElement): (XmlElement | undefined)[] {
  return elements(element(track, 'DeviceChain', 'MainSequencer', 'ClipSlotList'), 'ClipSlot').map(
    (slot) => elements(element(slot, 'ClipSlot', 'Value'), 'AudioClip')[0],
  );
}

function cueClips(root: XmlElement): XmlElement[] {
  return sessionSlots(singleTrack(root, 'CUES')).filter((clip) => clip !== undefined);
}

const clipName = (clip: XmlElement) => value(clip, 'Name');

// Every clip slot list inside the element, at any depth.
function clipSlotLists(parent: XmlElement): XmlElement[] {
  return elements(parent).flatMap((node) => (node.name === 'ClipSlotList' ? [node] : clipSlotLists(node)));
}

// Goodness of God's sections after its Count Off, each name once, in order.
const GOODNESS_CUES = ['Intro', 'Verse 1', 'Chorus', 'Verse 2', 'Bridge', 'Interlude', 'Vamp', 'Tag', 'Ending'];
const TRUST_CUES = ['Intro', 'Verse 1', 'Chorus', 'Verse 2', 'Vamp', 'Bridge', 'Instrumental', 'Verse 3', 'Ending'];

describe('a template with a CUES track', () => {
  it('gets one Session clip per section name per song, numbered by song, in slot order from the first slot', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const root = await build(workspace, [GOODNESS, TRUST], fakeVoice());

    const slots = sessionSlots(singleTrack(root, 'CUES'));
    expect(slots.map((clip) => clip && clipName(clip))).toEqual([...GOODNESS_CUES.map((name) => `1 - ${name}`), ...TRUST_CUES.map((name) => `2 - ${name}`)]);
  });

  it('leaves out the Count Off, the Pad, the Pad Out and the End', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    await addPadTrack(workspace);
    await addPad(workspace, 'A', 120);
    const root = await build(workspace, [GOODNESS], fakeVoice(), { 1: { type: 'pad' } });

    expect(locatorList(root).map(({ name }) => name)).toEqual(expect.arrayContaining(['1 - Pad', '1 - Pad Out', '1 - End']));
    expect(cueClips(root).map(clipName)).toEqual(GOODNESS_CUES.map((name) => `1 - ${name}`));
  });

  it('speaks the sections the built set has: before an overlap, the song has no Ending', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const root = await build(workspace, [GRACE, GREAT_ARE], fakeVoice(), { 1: { type: 'overlap' } });

    expect(cueClips(root).map(clipName)).toEqual([
      ...['Intro', 'Verse 1', 'Chorus', 'Verse 2', 'Bridge', 'Outro'].map((name) => `1 - ${name}`),
      ...['Intro', 'Verse 1', 'Pre Chorus', 'Chorus', 'Interlude', 'Verse 2', 'Breakdown', 'Bridge', 'Outro', 'Ending'].map((name) => `2 - ${name}`),
    ]);
  });

  it('writes each cue WAV into Songs/_cues/, one bar long at the tempo and in the meter where the section starts', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    // This Is Amazing Grace steps from 98 to 120 BPM on its Bridge, at beat 168.
    await addMainTrackEvents(workspace, GRACE, 'FloatEvent', [
      [168, 98],
      [168, 120],
    ]);
    const root = await build(workspace, [GOODNESS, TRUST, GRACE], fakeVoice());
    const folder = projectFolder(workspace);

    const frames = async (file: string) => {
      const bytes = await readFile(join(folder, 'Songs/_cues', file));
      // 16-bit mono: the data chunk is all that follows the 44-byte header.
      return (bytes.length - 44) / 2;
    };
    // A 4/4 bar at 63 BPM is 4 x 60/63 s, 182857 frames at 48 kHz.
    expect(await frames('1 - Chorus.wav')).toBe(182857);
    // A 6/8 bar at 74 BPM is 3 quarters, 3 x 60/74 s, 116757 frames.
    expect(await frames('2 - Bridge.wav')).toBe(116757);
    // This Is Amazing Grace's Chorus is at 98 BPM, 117551 frames, and its Bridge at 120, 96000 frames.
    expect(await frames('3 - Chorus.wav')).toBe(117551);
    expect(await frames('3 - Bridge.wav')).toBe(96000);

    const bridge = cueClips(root).find((clip) => clipName(clip) === '3 - Bridge');
    if (!bridge) throw new Error('No clip for 3 - Bridge');
    const file = join(folder, 'Songs/_cues/3 - Bridge.wav');
    expect(value(bridge, 'SampleRef', 'FileRef', 'RelativePathType')).toBe('3');
    expect(value(bridge, 'SampleRef', 'FileRef', 'RelativePath')).toBe('Songs/_cues/3 - Bridge.wav');
    expect(value(bridge, 'SampleRef', 'FileRef', 'Path')).toBe(file);
    expect(value(bridge, 'SampleRef', 'FileRef', 'OriginalFileSize')).toBe(String((await stat(file)).size));
    expect(value(bridge, 'SampleRef', 'LastModDate')).toBe(String(Math.floor((await stat(file)).mtimeMs / 1000)));
    expect(value(bridge, 'SampleRef', 'DefaultDuration')).toBe('96000');
    expect(value(bridge, 'SampleRef', 'DefaultSampleRate')).toBe('48000');
    // Its 2 seconds of audio, a 4/4 bar at 120 BPM.
    expect(Number(value(bridge, 'Loop', 'LoopEnd'))).toBeCloseTo(2, 9);
    expect(Number(value(bridge, 'Loop', 'OutMarker'))).toBeCloseTo(2, 9);
    expect(value(bridge, 'Loop', 'LoopStart')).toBe('0');
  });

  it('plays each clip unwarped, unlooped, at gain 1 and untransposed, launched at the global quantization', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const root = await build(workspace, [GOODNESS], fakeVoice());

    for (const clip of cueClips(root)) {
      expect(value(clip, 'IsWarped')).toBe('false');
      expect(value(clip, 'Loop', 'LoopOn')).toBe('false');
      expect(value(clip, 'SampleVolume')).toBe('1');
      expect(value(clip, 'PitchCoarse')).toBe('0');
      expect(value(clip, 'PitchFine')).toBe('0');
      expect(value(clip, 'Disabled')).toBe('false');
      // 0 is Global, which the Sunday set holds at 1 Bar.
      expect(value(clip, 'LaunchQuantisation')).toBe('0');
      expect(value(clip, 'LaunchMode')).toBe('0');
    }
  });

  // Reads the override WAV with macOS afconvert, which the playback Mac has and the Linux CI runner does not.
  it.skipIf(process.platform !== 'darwin')('speaks a section name from an override WAV in the library, and the count from the voice', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const overrides = join(workspace.library, '_cues');
    await mkdir(overrides);
    // A recording of "Tag", 16-bit mono at 48 kHz: 200 frames of 7000.
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + 400, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(RATE, 24);
    header.writeUInt32LE(RATE * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(400, 40);
    const samples = Buffer.alloc(400);
    for (let index = 0; index < 200; index++) samples.writeInt16LE(7000, index * 2);
    await writeFile(join(overrides, 'TAG.wav'), Buffer.concat([header, samples]));
    const voice = fakeVoice();
    await build(workspace, [GOODNESS], voice);

    expect(voice.asked).not.toContain('Tag');
    expect(voice.asked).toContain('Chorus');
    const tag = await readFile(join(projectFolder(workspace), 'Songs/_cues/1 - Tag.wav'));
    expect(tag.readInt16LE(44)).toBe(7000);
    expect(tag.readInt16LE(44 + 199 * 2)).toBe(7000);
    expect(tag.readInt16LE(44 + 200 * 2)).toBe(0);
  });

  it('adds scenes past the template 8, with an empty slot on every track for each, so each track keeps one slot per scene', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const root = await build(workspace, [GOODNESS, TRUST], fakeVoice());
    // One cue per section name per song, past the template's 8 scenes.
    const cueCount = GOODNESS_CUES.length + TRUST_CUES.length;

    const scenes = elements(element(root, 'LiveSet', 'Scenes'), 'Scene');
    expect(scenes.map((scene) => scene.attributes.Id)).toEqual(Array.from({ length: cueCount }, (_, id) => String(id)));
    // Each group track has one clip slot list, each audio track two, its main and its freeze sequencer's, and the main
    // track one; a return track's holds no slot.
    const tracks = [...elements(element(root, 'LiveSet', 'Tracks')).filter((track) => track.name !== 'ReturnTrack'), element(root, 'LiveSet', 'MainTrack')];
    for (const track of tracks) {
      const name = track.name === 'MainTrack' ? 'Main' : trackName(track);
      const lists = clipSlotLists(track);
      expect(lists.length, name).toBe(track.name === 'AudioTrack' ? 2 : 1);
      for (const list of lists) {
        const slots = elements(list, 'ClipSlot');
        expect(slots.map((slot) => slot.attributes.Id), name).toEqual(Array.from({ length: cueCount }, (_, id) => String(id)));
        const filled = slots.filter((slot) => elements(element(slot, 'ClipSlot', 'Value')).length > 0);
        expect(filled.length, name).toBe(name === 'CUES' && list === element(track, 'DeviceChain', 'MainSequencer', 'ClipSlotList') ? cueCount : 0);
      }
    }
    for (const track of elements(element(root, 'LiveSet', 'Tracks'), 'ReturnTrack')) {
      for (const list of clipSlotLists(track)) expect(elements(list, 'ClipSlot')).toEqual([]);
    }
  });

  it('leaves the arrangement clips as they are', async () => {
    const plain = await createWorkspace();
    const cued = await createWorkspace();
    await addCuesTrack(cued);
    const without = await build(plain, [GOODNESS], fakeVoice());
    const withCues = await build(cued, [GOODNESS], fakeVoice());
    expect(arrangementClips(singleTrack(withCues, 'CUES'))).toEqual([]);
    expect(arrangementClips(singleTrack(withCues, 'GUIDE')).length).toBe(arrangementClips(singleTrack(without, 'GUIDE')).length);
  });

  it('stops on a word the voice cannot speak, naming it, and writes nothing', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const result = await buildSet({
      library: workspace.library,
      template: workspace.template,
      stemMap: await readStemMap(),
      songs: [GOODNESS],
      date: DATE,
      outputRoot: workspace.outputRoot,
      voice: fakeVoice('Bridge'),
    });
    expect(result).toEqual({ ok: false, problems: ['The spoken cue "1 - Bridge" could not be made: the word "Bridge" could not be spoken: say exited with code 1.'] });
    expect(existsSync(projectFolder(workspace))).toBe(false);
  });
});

describe('a template with no CUES track', () => {
  it('builds as before: no word is spoken, no cue clip or Songs/_cues folder is written, and the template keeps its 8 scenes', async () => {
    const workspace = await createWorkspace();
    const voice = fakeVoice();
    const root = await build(workspace, [GOODNESS, TRUST], voice);

    expect(voice.asked).toEqual([]);
    expect(existsSync(join(projectFolder(workspace), 'Songs/_cues'))).toBe(false);
    expect(elements(element(root, 'LiveSet', 'Scenes'), 'Scene')).toHaveLength(8);
    const folder = await snapshotFolder(join(projectFolder(workspace), 'Songs'));
    expect(Object.keys(folder ?? {}).some((path) => path.includes('_cues'))).toBe(false);
  });
});
