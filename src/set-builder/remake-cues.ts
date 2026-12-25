import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseSet } from '../server/set-parser.ts';
import type { SongDurations } from '../shared/set-manifest.ts';
import type { Song as SetSong } from '../shared/snapshot.ts';
import { child, childElements, replaceListItems, valueOf, writeAls, type AlsDocument, type Element } from './als.ts';
import { carryOver, copyCues, keepReplacedSet } from './audio.ts';
import { replaceFolder, speakCues } from './build-set.ts';
import { cueProjectFile, placeCues } from './cue-clips.ts';
import type { Voice } from './cue-voice.ts';
import { meterCodeAt, timeSignature, type Meter } from './meter.ts';
import { setDurations } from './set-durations.ts';
import { arrangerAutomation, mainEnvelope } from './song.ts';
import { cuesTrack, padTrack } from './template.ts';
import { bpmAt, tempoPoints } from './tempo.ts';

// `build-set edit --cues`: the spoken cues of a built set made again from the locators saved in Live, and nothing else of
// the set changed. The set is not built again: the saved .als is written back with new clips on its CUES track, so every
// song, transition, locator, volume and clip gain stays as Live saved it.

export type RemadeCues = {
  ok: true;
  // How many spoken cues it made.
  count: number;
  // For the set manifest: the time signature the set holds on a beat, and, by song number, the beat of each song's first
  // locator as Live holds it and how long the song plays now.
  meterAt: (beat: number) => string;
  starts: Map<number, number>;
  durations: Map<number, SongDurations>;
};

// `set` is the set at `setPath` as read, in the project folder `folder`, and is changed here. Every check runs, and every
// cue is rendered, before anything is written, and the new project takes the old one's place whole (replaceFolder), with
// the replaced .als kept in its Backup folder as another edit keeps it.
export async function remakeCues(
  set: AlsDocument,
  { folder, setPath, name, library, voice }: { folder: string; setPath: string; name: string; library: string; voice?: Voice | undefined },
): Promise<RemadeCues | { ok: false; problem: string }> {
  const liveSet = child(set.root, 'LiveSet');
  const track = cuesTrack(liveSet);
  if (!track) return { ok: false, problem: NO_CUES_TRACK };
  const locators = childElements(child(liveSet, 'Locators', 'Locators'), 'Locator');
  const { songs } = parseSet(locators.map((locator) => ({ name: valueOf(locator, 'Name'), time: Number(valueOf(locator, 'Time')) })));
  const early = songs.findIndex((song, index) => index > 0 && startOf(song) < startOf(songs[index - 1]!));
  if (early !== -1) return { ok: false, problem: outOfOrder(songs[early]!.number, songs[early - 1]!.number) };

  const mainTrack = child(liveSet, 'MainTrack');
  const tempo = tempoPoints(childElements(child(mainEnvelope(mainTrack, 'Tempo'), 'Automation', 'Events'), 'FloatEvent'));
  const meter = setMeter(mainTrack);
  const spoken = await speakCues(songs, { library, voice }, (_, beat) => {
    const bpm = bpmAt(tempo, beat);
    if (bpm === undefined) throw new Error(`${setPath} has no tempo.`);
    return { tempo: bpm, code: meterCodeAt(meter, beat) };
  });
  if (!spoken.ok) return spoken;

  const shape = clipShape(liveSet, track);
  const free = clearedSlots(track);
  // Each cue in the next slot that holds no clip of another kind, so slot by slot as the build fills them.
  const slots = childElements(slotList(track), 'ClipSlot').length;
  const cues = spoken.cues.map((cue, index) => ({ ...cue, slot: free[index] ?? slots + index - free.length }));
  placeCues(liveSet, cues, shape, { projectFolder: folder });

  await replaceFolder(folder, async (into) => {
    await writeAls(join(into, `${name}.als`), set);
    await carryOver(folder, into);
    // The old render of a cue, and Live's analysis of it, make way for the new one.
    for (const cue of cues) {
      const path = join(into, cueProjectFile(cue));
      await rm(path, { force: true });
      await rm(`${path}.asd`, { force: true });
    }
    await copyCues(into, cues);
    await keepReplacedSet(setPath, into, name);
  });

  // One per song, in the order parseSet gives them.
  const durations = setDurations(set);
  return {
    ok: true,
    count: cues.length,
    meterAt: (beat) => timeSignature(meterCodeAt(meter, beat)),
    starts: new Map(songs.map((song) => [song.number, startOf(song)])),
    durations: new Map(songs.flatMap((song, index) => (durations[index] === undefined ? [] : [[song.number, durations[index]] as const]))),
  };
}

const NO_CUES_TRACK = 'This set has no CUES track, so it has no spoken cues to make again. Nothing was changed. Build the set again from a template with a CUES track.';

const outOfOrder = (song: number, before: number) =>
  `Song ${song} starts before song ${before} in Live, and an edit reads each song by its number. Nothing was changed. Build the set again in the new order.`;

// The beat of a song's first locator.
const startOf = (song: SetSong) => Math.min(...song.sections.map((section) => section.time), song.end ?? Infinity);

function setMeter(mainTrack: Element): Meter {
  const events = childElements(child(mainEnvelope(mainTrack, 'TimeSignature'), 'Automation', 'Events'), 'EnumEvent');
  const changes = events.map((event) => ({ time: Number(event.attributes.Time), code: Number(event.attributes.Value) }));
  if (!changes[0]) throw new Error('The set has no time signature.');
  return { start: changes[0].code, changes };
}

const slotList = (track: Element) => child(track, 'DeviceChain', 'MainSequencer', 'ClipSlotList');
const clipsIn = (slot: Element) => childElements(child(slot, 'ClipSlot', 'Value'));

// Whether a clip is named as a cue clip is, `<number> - <section>`, as the setup screen tells one (checkCueClips).
const isCueClip = (clip: Element) => /^\d+ - /.test(valueOf(clip, 'Name'));

// The track's slots with every cue clip taken out: the slots, from 0, that then hold no clip. A clip of another name is
// Nick's own and stays where it is.
function clearedSlots(track: Element): number[] {
  return childElements(slotList(track), 'ClipSlot').flatMap((slot, index) => {
    const clips = clipsIn(slot);
    if (clips.some((clip) => !isCueClip(clip))) return [];
    if (clips.length > 0) replaceListItems(child(slot, 'ClipSlot'), 'Value', []);
    return [index];
  });
}

// The clip a cue clip copies its shape from: a cue clip the set holds, or, with none left, a song's clip.
function clipShape(liveSet: Element, track: Element): Element {
  const cue = childElements(slotList(track), 'ClipSlot').flatMap(clipsIn).find(isCueClip);
  if (cue) return structuredClone(cue);
  const pads = padTrack(liveSet);
  const stems = childElements(child(liveSet, 'Tracks'), 'AudioTrack').filter((candidate) => candidate !== track && candidate !== pads);
  const clip = stems.flatMap((stem) => childElements(child(arrangerAutomation(stem), 'Events'), 'AudioClip'))[0];
  if (!clip) throw new Error('The set has no clip for the cue clips to copy.');
  return clip;
}
