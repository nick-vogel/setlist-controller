import { existsSync } from 'node:fs';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { XmlElement } from '@rgrove/parse-xml';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSet } from '../src/server/set-parser.ts';
import { buildSet } from '../src/set-builder/build-set.ts';
import type { Voice } from '../src/set-builder/cue-voice.ts';
import { editSet } from '../src/set-builder/edit-set.ts';
import { readStemMapParts } from '../src/set-builder/recipe.ts';
import type { SetManifest } from '../src/shared/set-manifest.ts';
import { checkCueClips } from '../src/shared/spoken-cues.ts';
import {
  addCuesTrack,
  addMainTrackEvents,
  addPad,
  addPadTrack,
  createWorkspace,
  DATE,
  element,
  elements,
  GOODNESS,
  GRACE,
  locatorList,
  projectFolder,
  readSet,
  readSetXml,
  readStemMap,
  removeWorkspaces,
  runBuildSet,
  setPath,
  singleTrack,
  snapshotFolder,
  TRUST,
  value,
  type Workspace,
} from './set-builder-harness.ts';

afterEach(removeWorkspaces);

// `build-set edit --cues` (setlist-controller#323): the spoken cues of a built set made again from the locators saved in
// Live, with nothing else of the set changed. The cues speak through a fake voice, each word 100 frames at 48 kHz.
const voice: Voice = { word: () => Promise.resolve({ sampleRate: 48000, samples: new Int16Array(100).fill(5000) }) };

type BuildExtras = Partial<Parameters<typeof buildSet>[0]>;

async function build(workspace: Workspace, songs: string[], extras: BuildExtras = {}) {
  const result = await buildSet({ library: workspace.library, template: workspace.template, stemMap: await readStemMap(), songs, date: DATE, outputRoot: workspace.outputRoot, voice, ...extras });
  if (!result.ok) throw new Error(result.problems.join('\n'));
}

// A change made in Live and saved: `edit` on the set's XML.
async function saveInLive(workspace: Workspace, edit: (xml: string) => string): Promise<void> {
  const xml = await readSetXml(setPath(workspace));
  const next = edit(xml);
  if (next === xml) throw new Error('The change left the set as it was');
  await writeFile(setPath(workspace), gzipSync(next));
}

const LOCATOR = /\n\t*<Locator Id="\d+">[\s\S]*?<\/Locator>/g;
const nameOf = (block: string) => /<Name Value="([^"]*)" \/>/.exec(block)?.[1];

const changeLocator = (xml: string, name: string, change: (block: string) => string) => {
  let found = false;
  const next = xml.replaceAll(LOCATOR, (block) => {
    if (found || nameOf(block) !== name) return block;
    found = true;
    return change(block);
  });
  if (!found) throw new Error(`No locator ${name}`);
  return next;
};
const rename = (xml: string, from: string, to: string) => changeLocator(xml, from, (block) => block.replace(`<Name Value="${from}" />`, `<Name Value="${to}" />`));
const remove = (xml: string, name: string) => changeLocator(xml, name, () => '');
const add = (xml: string, after: string, name: string, time: number) =>
  changeLocator(xml, after, (block) => `${block}${block.replace(/Id="\d+"/, 'Id="900"').replace(/<Time Value="[^"]*"/, `<Time Value="${time}"`).replace(`<Name Value="${after}" />`, `<Name Value="${name}" />`)}`);

const cueSlots = (root: XmlElement) =>
  elements(element(singleTrack(root, 'CUES'), 'DeviceChain', 'MainSequencer', 'ClipSlotList'), 'ClipSlot').map((slot) => elements(element(slot, 'ClipSlot', 'Value'))[0]);
const cueNames = (root: XmlElement) => cueSlots(root).flatMap((clip) => (clip ? [value(clip, 'Name')] : []));

// What the setup screen warns of: how the clips on the CUES track match the locators.
const mismatch = (root: XmlElement) => checkCueClips(parseSet(locatorList(root)).songs, cueNames(root));
const MATCH = { missing: [], unused: [] };

// The set's XML with the CUES track cut out.
const lessCues = (xml: string) =>
  xml.replaceAll(/\n\t\t\t<AudioTrack Id="\d+"[\s\S]*?\n\t\t\t<\/AudioTrack>/g, (track) => (track.includes('<EffectiveName Value="CUES" />') ? '' : track));

const remake = (workspace: Workspace) => editSet({ folder: projectFolder(workspace), action: { kind: 'cues' }, voice });

describe('build-set edit --cues', { timeout: 30_000 }, () => {
  it('makes one cue clip per section name per song from the locators saved in Live, and changes nothing else in the set', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    await addPadTrack(workspace);
    await addPad(workspace, 'A', 120);
    await build(workspace, [GOODNESS, TRUST], { transitions: { 1: { type: 'pad' } } });
    // A locator added, one renamed and one deleted, one with no song number, and the volumes and gains of a rehearsal.
    await saveInLive(workspace, (xml) => {
      let next = add(xml, '1 - Intro', '1 - Band Hold', 100);
      next = rename(next, '1 - Tag', '1 - Outro +LOOP');
      next = remove(next, '2 - Verse 3');
      next = add(next, '2 - Intro', 'Talk here', 20);
      next = next.replaceAll(/<SampleVolume Value="1" \/>/g, '<SampleVolume Value="0.77" />');
      return next.replaceAll(/(<Volume>\s*<LomId Value="0" \/>\s*<Manual Value=")[^"]*/g, '$10.61');
    });
    const before = await readSetXml(setPath(workspace));
    expect(mismatch(await readSet(setPath(workspace)))).toEqual({ missing: ['1 - Band Hold', '1 - Outro'], unused: ['1 - Tag', '2 - Verse 3'] });

    const edited = await remake(workspace);

    expect(edited).toMatchObject({ ok: true, setPath: setPath(workspace), lightsLines: [] });
    const root = await readSet(setPath(workspace));
    expect(mismatch(root)).toEqual(MATCH);
    expect(cueSlots(root).map((clip) => clip && value(clip, 'Name'))).toEqual([
      ...['Intro', 'Verse 1', 'Chorus', 'Band Hold', 'Verse 2', 'Bridge', 'Interlude', 'Vamp', 'Outro', 'Ending'].map((name) => `1 - ${name}`),
      ...['Intro', 'Verse 1', 'Chorus', 'Verse 2', 'Vamp', 'Bridge', 'Instrumental', 'Ending'].map((name) => `2 - ${name}`),
    ]);
    expect(lessCues(await readSetXml(setPath(workspace)))).toBe(lessCues(before));
    // The set it replaced, kept as another edit keeps it.
    const [kept] = await readdir(join(projectFolder(workspace), 'Backup'));
    expect(await readSetXml(join(projectFolder(workspace), 'Backup', kept!))).toBe(before);
  });

  it('gives each clip a bar at the tempo and in the meter the set holds where its section starts', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    // This Is Amazing Grace, 98 BPM in 4/4, steps to 120 BPM on its Bridge, at its beat 168.
    await addMainTrackEvents(workspace, GRACE, 'FloatEvent', [
      [168, 98],
      [168, 120],
    ]);
    await build(workspace, [TRUST, GRACE]);
    const start = locatorList(await readSet(setPath(workspace))).find(({ name }) => name.startsWith('2 - Count Off'))!.time;
    await saveInLive(workspace, (xml) => add(add(add(xml, '1 - Intro', '1 - Hold', 60), '2 - Intro', '2 - Early', start + 100), '2 - Intro', '2 - Late', start + 180));

    expect(await remake(workspace)).toMatchObject({ ok: true });

    const frames = async (name: string) => ((await stat(join(projectFolder(workspace), 'Songs/_cues', `${name}.wav`))).size - 44) / 2;
    // Trust In God is at 74 BPM in 6/8, 3 quarters a bar: 116757 frames at 48 kHz. A 4/4 bar is 117551 frames at 98 BPM and
    // 96000 at 120.
    expect(await Promise.all(['1 - Hold', '2 - Early', '2 - Late', '2 - Bridge'].map(frames))).toEqual([116757, 117551, 96000, 96000]);
    const clip = cueSlots(await readSet(setPath(workspace))).find((candidate) => candidate && value(candidate, 'Name') === '1 - Hold')!;
    expect(value(clip, 'SampleRef', 'FileRef', 'Path')).toBe(join(projectFolder(workspace), 'Songs/_cues/1 - Hold.wav'));
    expect([Number(value(clip, 'CurrentEnd')), value(clip, 'SampleRef', 'DefaultDuration')]).toEqual([3, '116757']);
  });

  it('adds scenes when the new cues need more slots, one slot per scene on every track, and leaves a clip of another name in its slot', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    await build(workspace, [GOODNESS]);
    await saveInLive(workspace, (xml) => {
      const next = xml.replaceAll('<Name Value="1 - Verse 1" />', (match, at: number) => (xml.lastIndexOf('<AudioClip ', at) > xml.lastIndexOf('<Locator ', at) ? '<Name Value="Walk-in" />' : match));
      return add(add(next, '1 - Intro', '1 - One', 40), '1 - Intro', '1 - Two', 44);
    });
    expect(cueNames(await readSet(setPath(workspace)))).toContain('Walk-in');

    expect(await remake(workspace)).toMatchObject({ ok: true });

    const root = await readSet(setPath(workspace));
    expect(mismatch(root)).toEqual(MATCH);
    // The song's nine section names, the two added ones, and the clip of another name still second.
    expect(cueNames(root)[1]).toBe('Walk-in');
    expect(cueNames(root)).toHaveLength(12);
    const scenes = elements(element(root, 'LiveSet', 'Scenes'), 'Scene').length;
    expect(scenes).toBe(12);
    for (const track of elements(element(root, 'LiveSet', 'Tracks'), 'AudioTrack')) {
      expect(elements(element(track, 'DeviceChain', 'MainSequencer', 'ClipSlotList'), 'ClipSlot')).toHaveLength(scenes);
    }
  });

  it('writes the set manifest with how long the sections play now, and the songs, keys and charts as they were', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const chart = { chartKey: 'D', chartText: 'VERSE 1\n[D]Words' };
    const { unpitched = [] } = await readStemMapParts();
    await build(workspace, [TRUST, GRACE], { unpitched, recipe: { setManifest: workspace.setManifest, charts: [undefined, chart] }, transpositions: [{ key: 'B', semitones: 2 }, undefined] });
    await saveInLive(workspace, (xml) => add(xml, '1 - Intro', '1 - Hold', 60));

    expect(await remake(workspace)).toMatchObject({ ok: true });

    const { songs } = JSON.parse(await readFile(workspace.setManifest, 'utf8')) as SetManifest;
    expect(songs.map(({ title, stemsKey, meter, chartKey, chartText }) => ({ title, stemsKey, meter, chartKey, chartText }))).toEqual([
      { title: 'Trust In God', stemsKey: 'B', meter: '6/8' },
      { title: 'This Is Amazing Grace', stemsKey: 'D', meter: '4/4', ...chart },
    ]);
    const sections = parseSet(locatorList(await readSet(setPath(workspace)))).songs.map((song) => song.sections.length);
    expect(songs.map((song) => song.durations?.sections.length)).toEqual(sections);
  });

  it('writes the set manifest with the meter each song starts in where Live holds it now, after bars were inserted before it', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    // Trust In God is in 6/8, Goodness of God in 4/4.
    await build(workspace, [TRUST, GOODNESS], { recipe: { setManifest: workspace.setManifest } });
    // Eight bars of 6/8 inserted from beat 117 of song 1: every later locator, tempo event and meter event moves by 24.
    const moved = (time: string) => (Number(time) >= 117 ? String(Number(time) + 24) : time);
    await saveInLive(workspace, (xml) =>
      xml
        .replaceAll(LOCATOR, (block) => block.replace(/<Time Value="([^"]*)"/, (_, time: string) => `<Time Value="${moved(time)}"`))
        .replaceAll(/<(FloatEvent|EnumEvent) Id="(\d+)" Time="([^"]*)"/g, (_, kind: string, id: string, time: string) => `<${kind} Id="${id}" Time="${moved(time)}"`),
    );

    expect(await remake(workspace)).toMatchObject({ ok: true });

    const { songs } = JSON.parse(await readFile(workspace.setManifest, 'utf8')) as SetManifest;
    expect(songs.map(({ title, meter }) => [title, meter])).toEqual([
      ['Trust In God', '6/8'],
      ['Goodness of God', '4/4'],
    ]);
  });

  it('changes nothing, and says to build the set again in the new order, when the song numbers no longer run in order', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    await build(workspace, [GOODNESS, GRACE]);
    await saveInLive(workspace, (xml) => xml.replaceAll(LOCATOR, (block) => block.replace(/<Name Value="([12]) - /, (_, number: string) => `<Name Value="${number === '1' ? 2 : 1} - `)));
    const before = await snapshotFolder(projectFolder(workspace));

    expect(await remake(workspace)).toEqual({
      ok: false,
      problems: ['Song 2 starts before song 1 in Live, and an edit reads each song by its number. Nothing was changed. Build the set again in the new order.'],
    });
    expect(await snapshotFolder(projectFolder(workspace))).toEqual(before);
  });

  it('changes nothing, and says so, on a set with no CUES track, exit 1, and takes no other action beside it', async () => {
    const workspace = await createWorkspace();
    await build(workspace, [GRACE]);
    const before = await snapshotFolder(projectFolder(workspace));

    const result = await runBuildSet(['edit', projectFolder(workspace), '--cues'], { env: {} });

    expect(result.stderr).toBe('This set has no CUES track, so it has no spoken cues to make again. Nothing was changed. Build the set again from a template with a CUES track.\n');
    expect([result.stdout, result.code]).toEqual(['', 1]);
    expect(await snapshotFolder(projectFolder(workspace))).toEqual(before);
    expect(existsSync(join(projectFolder(workspace), 'Backup'))).toBe(false);

    const both = await runBuildSet(['edit', projectFolder(workspace), '--cues', '--drop', '1'], { env: {} });
    expect([both.code, both.stderr.split('\n')[0]]).toEqual([2, 'Give one edit action per command: --swap, --add, --drop, --key, or --cues.']);
  });
});
