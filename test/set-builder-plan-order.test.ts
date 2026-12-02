import type { XmlElement } from '@rgrove/parse-xml';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSet, type BuildOptions, type SongOrder } from '../src/set-builder/build-set.ts';
import type { Voice } from '../src/set-builder/cue-voice.ts';
import {
  addCuesTrack,
  createWorkspace,
  DATE,
  element,
  elements,
  GOODNESS,
  GRACE,
  GREAT_ARE,
  locatorList,
  readSet,
  readSetXml,
  readStemMap,
  removeWorkspaces,
  singleTrack,
  value,
  type Workspace,
} from './set-builder-harness.ts';

afterEach(removeWorkspaces);

// A plan build passes each song's arrangement order and item notes in, and the build writes the planned loops they give
// into the Sunday set's locators as flags: `+LOOP:<n>` for a section the order plays again right after itself, and
// `+LOOP` for a section a `loop <name>` note names. The library's songs are never written.

async function build(workspace: Workspace, songs: string[], options: Partial<BuildOptions> = {}) {
  const result = await buildSet({
    library: workspace.library,
    template: workspace.template,
    stemMap: await readStemMap(),
    songs,
    date: DATE,
    outputRoot: workspace.outputRoot,
    replace: true,
    ...options,
  });
  if (!result.ok) throw new Error(`The build stopped: ${result.problems.join('\n')}`);
  return { result, root: await readSet(result.setPath), xml: await readSetXml(result.setPath) };
}

const names = (root: XmlElement) => locatorList(root).map((locator) => locator.name);
const flagged = (root: XmlElement) => names(root).filter((name) => name.includes('+LOOP'));
const order = (entries: string[], notes: string[] = []): SongOrder => ({ order: entries, notes });

describe('the planned loops in the Sunday set', () => {
  it('writes a counted loop and an open loop into the locator names', async () => {
    const workspace = await createWorkspace();
    const { root, result } = await build(workspace, [GOODNESS, GRACE], {
      orders: { 1: order(['Intro', 'Verse 1', 'Chorus', 'Chorus', 'Verse 2']), 2: order([], ['loop Bridge']) },
    });

    expect(flagged(root)).toEqual(['1 - Chorus +LOOP:2', '2 - Bridge +LOOP', '2 - Bridge +LOOP']);
    // The first Chorus, which the walk loops, not the later ones.
    expect(names(root).filter((name) => name.startsWith('1 - Chorus'))).toEqual(['1 - Chorus +LOOP:2', '1 - Chorus', '1 - Chorus', '1 - Chorus']);
    expect(result.ok && result.songs.map(({ order, loops, orderWarnings }) => ({ order, loops, orderWarnings }))).toEqual([
      { order: ['Intro', 'Verse 1', 'Chorus', 'Chorus', 'Verse 2'], loops: ['Chorus@1 +LOOP:2'], orderWarnings: [] },
      { order: [], loops: ['Bridge@1 +LOOP', 'Bridge@2 +LOOP'], orderWarnings: [] },
    ]);
  });

  it('writes the set it writes with no order when the orders give no flag, and puts no order on a song with none', async () => {
    const workspace = await createWorkspace();
    const plain = await build(workspace, [GRACE, GREAT_ARE]);
    const grace = ['Intro', 'Verse 1', 'Chorus', 'Intro', 'Verse 2', 'Chorus', 'Bridge', 'Bridge', 'Chorus', 'Outro', 'Ending'];
    const ordered = await build(workspace, [GRACE, GREAT_ARE], { orders: { 1: order(grace) } });

    expect(names(ordered.root)).toEqual(names(plain.root));
    expect(ordered.xml).toBe(plain.xml);
    expect(plain.result.ok && plain.result.songs.map((song) => 'order' in song)).toEqual([false, false]);
    expect(ordered.result.ok && ordered.result.songs.map((song) => song.loops)).toEqual([[], undefined]);
  });

  it('writes no flag for an order with a name no section has, and gives the warning', async () => {
    const { root, result } = await build(await createWorkspace(), [GOODNESS], {
      orders: { 1: order(['Intro', 'Verse 1', 'Pre Chorus', 'Chorus', 'Chorus'], ['loop Refrain']) },
    });

    expect(flagged(root)).toEqual([]);
    expect(result.ok && result.songs[0]?.orderWarnings).toEqual([
      { kind: 'unmatched', entry: 'Pre Chorus' },
      { kind: 'note', name: 'Refrain' },
    ]);
  });

  it('writes no flag on a section an overlap drops, and names no loop for it', async () => {
    const { root, result } = await build(await createWorkspace(), [GRACE, GREAT_ARE], {
      transitions: { 1: { type: 'overlap' } },
      orders: { 1: order([], ['loop Ending', 'loop Outro']) },
    });

    expect(flagged(root)).toEqual(['1 - Outro +LOOP']);
    expect(names(root)).not.toContain('1 - Ending');
    expect(result.ok && result.songs[0]?.loops).toEqual(['Outro +LOOP']);
  });

  it('never flags the Count Off, the End, a Pad or a Pad Out, which the walk does not see', async () => {
    const { root } = await build(await createWorkspace(), [GRACE], { orders: { 1: order([], ['loop Count Off', 'loop End']) } });

    expect(flagged(root)).toEqual([]);
  });
});

describe('a spoken cue of a planned loop', () => {
  it('names and speaks the section without its flag', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const asked: string[] = [];
    const voice: Voice = {
      word: async (text) => {
        asked.push(text);
        return { sampleRate: 48000, samples: new Int16Array(100).fill(5000) };
      },
    };

    const { root } = await build(workspace, [GOODNESS], {
      voice,
      orders: { 1: order(['Intro', 'Verse 1', 'Chorus', 'Chorus', 'Verse 2', 'Chorus', 'Bridge', 'Bridge', 'Interlude', 'Chorus', 'Vamp'], ['loop Vamp']) },
    });

    expect(flagged(root)).toEqual(['1 - Chorus +LOOP:2', '1 - Vamp +LOOP']);
    const clips = elements(element(singleTrack(root, 'CUES'), 'DeviceChain', 'MainSequencer', 'ClipSlotList'), 'ClipSlot')
      .flatMap((slot) => elements(element(slot, 'ClipSlot', 'Value'), 'AudioClip'))
      .map((clip) => value(clip, 'Name'));
    expect(clips).toContain('1 - Chorus');
    expect(clips).toContain('1 - Vamp');
    expect(clips.filter((name) => name.includes('+LOOP'))).toEqual([]);
    expect(asked).toContain('Chorus');
    expect(asked).toContain('Vamp');
    expect(asked.filter((word) => /loop/i.test(word))).toEqual([]);
  });
});
