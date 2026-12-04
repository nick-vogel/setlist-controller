import { join } from 'node:path';
import { child, childElements, replaceListItems, setValue, type Element } from './als.ts';
import { cuesTrack } from './template.ts';
import type { SetPlace } from './write-set.ts';

// The spoken cues in the built set: one Session clip per cue on the template's CUES track, in the slot the shared rule
// gives it (cueSlots in src/shared/spoken-cues.ts), which the controller fires with /live/clip_slot/fire. The
// arrangement is left as it is.

// One rendered spoken cue, as its clip and its file in the project need it.
export type CueFile = {
  // Its slot on the CUES track, from 0.
  slot: number;
  // The clip's name, `<song number> - <section name>`, which names its file too.
  name: string;
  // The WAV, 16-bit mono, one bar long.
  bytes: Buffer;
  frames: number;
  sampleRate: number;
  // The bar it lasts, in quarter-note beats, and the time signature it is written in.
  beats: number;
  numerator: number;
  denominator: number;
  // The modification time, in Unix seconds, the build gives its file, as Live records it for a clip's file.
  modified: number;
};

// Where a cue's file goes, as the path from the project folder: its own folder beside the songs' and the pads'. A
// slash or a colon in a section name, which a file name cannot hold, becomes a hyphen.
export function cueProjectFile(cue: Pick<CueFile, 'name'>): string {
  return `Songs/_cues/${cue.name.replaceAll(/[/:]/g, '-')}.wav`;
}

// Writes each cue's clip into its slot of the CUES track's Session clips, the main sequencer's, never the freeze
// sequencer's. When the clips need more slots than the template has scenes, scenes are added (addScenes) first. `shape`
// is a song clip, which each cue clip copies so it takes the shape Live writes for an unwarped clip, as a pad clip does.
// buildSet writes cues only for a template with a CUES track, so the throw is a guard.
export function placeCues(liveSet: Element, cues: CueFile[], shape: Element, place: SetPlace): void {
  if (cues.length === 0) return;
  const track = cuesTrack(liveSet);
  if (!track) throw new Error('The template has no CUES track for the spoken cues.');
  addScenes(liveSet, Math.max(...cues.map((cue) => cue.slot)) + 1);
  const slots = childElements(child(track, 'DeviceChain', 'MainSequencer', 'ClipSlotList'), 'ClipSlot');
  for (const cue of cues) {
    const slot = slots[cue.slot];
    if (!slot) throw new Error(`The CUES track has no slot ${cue.slot}.`);
    replaceListItems(child(slot, 'ClipSlot'), 'Value', [cueClip(cue, shape, place)]);
  }
}

// The template's scenes grown to `count`, when it has fewer: each added scene a copy of its last, its Id numbered on, and
// an empty slot added to every clip slot list that holds one slot per scene (every track's main and freeze sequencer's,
// and the main track's), a copy of its last slot emptied, so every track keeps one slot per scene. A return track's
// list, which holds none, stays as it is.
function addScenes(liveSet: Element, count: number): void {
  const scenes = childElements(child(liveSet, 'Scenes'), 'Scene');
  const last = scenes.at(-1);
  if (scenes.length >= count || !last) return;
  const added = count - scenes.length;
  for (const { parent, list } of clipSlotLists(liveSet)) {
    const slots = childElements(list, 'ClipSlot');
    const lastSlot = slots.at(-1);
    if (slots.length !== scenes.length || !lastSlot) continue;
    const empty = structuredClone(lastSlot);
    replaceListItems(child(empty, 'ClipSlot'), 'Value', []);
    replaceItems(parent, list, numbered([...slots, ...Array.from({ length: added }, () => structuredClone(empty))]));
  }
  replaceListItems(liveSet, 'Scenes', numbered([...scenes, ...Array.from({ length: added }, () => structuredClone(last))]));
}

// Every ClipSlotList in the set, at any depth, with the element that holds it.
function clipSlotLists(parent: Element): { parent: Element; list: Element }[] {
  return childElements(parent).flatMap((node) => (node.name === 'ClipSlotList' ? [{ parent, list: node }] : clipSlotLists(node)));
}

// Replaces the items of `list`, a child of `parent`, with `items`, in Live's layout, as replaceListItems does for the
// first child of a name.
function replaceItems(parent: Element, list: Element, items: Element[]): void {
  const before = parent.children[parent.children.indexOf(list) - 1];
  const indent = before && 'text' in before ? before.text.slice(before.text.lastIndexOf('\n') + 1) : '';
  list.children = [...items.flatMap((item) => [{ text: `\n${indent}\t` }, item]), { text: `\n${indent}` }];
}

// The elements with their Ids set to 0 to n in list order.
function numbered(elements: Element[]): Element[] {
  elements.forEach((element, id) => (element.attributes.Id = String(id)));
  return elements;
}

// The Session clip that plays one cue: a copy of the song clip `shape`, starting at its start and lasting the cue's bar,
// unwarped, unlooped, at gain 1, untransposed and enabled, launched at the global quantization (the Sunday set holds it
// at 1 Bar), named as its cue, and playing the whole of its file, which it refers to the way Live writes a file inside
// the project with what Live records for a file it has never seen, as a pad clip does. Its fades are Live's defaults,
// and its warp markers are the cue's own, beat 0 on second 0 and its bar's end on its file's end.
function cueClip(cue: CueFile, shape: Element, place: SetPlace): Element {
  const clip = structuredClone(shape);
  const seconds = cue.frames / cue.sampleRate;
  clip.attributes.Time = '0';
  setValue(clip, ['CurrentStart'], '0');
  setValue(clip, ['CurrentEnd'], String(cue.beats));
  for (const name of ['LoopStart', 'HiddenLoopStart', 'StartRelative']) setValue(clip, ['Loop', name], '0');
  for (const name of ['LoopEnd', 'OutMarker', 'HiddenLoopEnd']) setValue(clip, ['Loop', name], String(seconds));
  setValue(clip, ['Loop', 'LoopOn'], 'false');
  setValue(clip, ['Name'], cue.name);
  setValue(clip, ['LaunchMode'], '0');
  setValue(clip, ['LaunchQuantisation'], '0');
  setValue(clip, ['IsWarped'], 'false');
  setValue(clip, ['SampleVolume'], '1');
  setValue(clip, ['PitchCoarse'], '0');
  setValue(clip, ['PitchFine'], '0');
  setValue(clip, ['Disabled'], 'false');
  const signatures = childElements(child(clip, 'TimeSignature', 'TimeSignatures'), 'RemoteableTimeSignature');
  const [signature] = signatures;
  if (signature) {
    setValue(signature, ['Numerator'], String(cue.numerator));
    setValue(signature, ['Denominator'], String(cue.denominator));
    setValue(signature, ['Time'], '0');
    replaceListItems(child(clip, 'TimeSignature'), 'TimeSignatures', [signature]);
  }
  const marker = childElements(child(clip, 'WarpMarkers'), 'WarpMarker')[0];
  if (marker) {
    const start = { ...structuredClone(marker), attributes: { ...marker.attributes, Id: '0', SecTime: '0', BeatTime: '0' } };
    const end = { ...structuredClone(marker), attributes: { ...marker.attributes, Id: '1', SecTime: String(seconds), BeatTime: String(cue.beats) } };
    replaceListItems(clip, 'WarpMarkers', [start, end]);
  }
  for (const side of ['In', 'Out']) {
    setValue(clip, ['Fades', `Fade${side}Length`], '0');
    setValue(clip, ['Fades', `IsDefaultFade${side}`], 'true');
  }
  const sampleRef = child(clip, 'SampleRef');
  const fileRef = child(sampleRef, 'FileRef');
  const relative = cueProjectFile(cue);
  setValue(fileRef, ['RelativePathType'], '3');
  setValue(fileRef, ['RelativePath'], relative);
  setValue(fileRef, ['Path'], join(place.projectFolder, relative));
  setValue(fileRef, ['OriginalFileSize'], String(cue.bytes.length));
  setValue(fileRef, ['OriginalCrc'], '0');
  setValue(sampleRef, ['LastModDate'], String(cue.modified));
  setValue(sampleRef, ['DefaultDuration'], String(cue.frames));
  setValue(sampleRef, ['DefaultSampleRate'], String(cue.sampleRate));
  return clip;
}
