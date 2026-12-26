import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { CuePoint, Track } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { Setup } from '../web/src/Setup.tsx';
import { loaded, startRig, type Client, type Rig } from './harness.ts';

// The setup screen's warning for songs whose numbers were swapped in Live after the build. A section name both songs
// have then finds the cue clip made for the other song, at that song's tempo, and every clip still has its locator.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// A song of these sections, 16 beats each, from `start`, as the build writes its locators.
const song = (number: number, title: string, start: number, sections = ['Verse', 'Chorus']): CuePoint[] => [
  { name: `${number} - Count Off (${title})`, time: start },
  ...sections.map((name, index) => ({ name: `${number} - ${name}`, time: start + 8 + index * 16 })),
  { name: `${number} - End`, time: start + 8 + sections.length * 16 },
];
const clipsFor = (...numbers: number[]) => numbers.flatMap((number) => [`${number} - Verse`, `${number} - Chorus`]);

const BUILT = [...song(1, 'Song One', 0), ...song(2, 'Song Two', 100), ...song(3, 'Song Three', 200)];
const SWAPPED = [...song(2, 'Song One', 0), ...song(1, 'Song Two', 100), ...song(3, 'Song Three', 200)];
const WARNING = "Song One and Song Two are numbered out of order in Live, so a spoken cue can play at another song's tempo. Build the set again in the new order.";

const tracks = (clips?: (string | null)[]): Track[] => [
  { name: 'GUIDE', grouped: false, volume: 1 },
  ...(clips ? [{ name: 'CUES', grouped: false, volume: 1, clips }] : []),
];

// The lines of the setup screen's Warnings list.
const warnings = (snapshot: Snapshot) => {
  const list = /<ul class="warnings">(.*?)<\/ul>/.exec(renderToStaticMarkup(createElement(Setup, { snapshot, connected: true })))?.[1] ?? '';
  return [...list.matchAll(/<li>(.*?)<\/li>/g)].map(([, line]) => line?.replaceAll('&#x27;', "'").replaceAll('&quot;', '"'));
};

// A leader on a rig with these locators in Live, stopped, and what the setup screen warns of once the clips are read.
async function read(cuePoints: CuePoint[], clips?: (string | null)[]): Promise<{ leader: Client; lines: (string | undefined)[] }> {
  rig = await startRig(cuePoints, { playing: false, position: 0, tracks: tracks(clips) });
  const leader = await rig.connectLeader();
  const snapshot = await leader.snapshot((last) => loaded(last) && last.cuesTrack === (clips ? 'found' : 'missing'));
  return { leader, lines: warnings(snapshot) };
}

describe("two songs' numbers swapped in Live after the build", () => {
  it('warns with both names and says to build the set again, and not to run an edit', async () => {
    const { lines } = await read(SWAPPED, clipsFor(1, 2, 3));
    expect(lines).toEqual([WARNING]);
  });

  it('clears the warning once the numbers are put back and the set is read again', async () => {
    const { leader, lines } = await read(SWAPPED, clipsFor(1, 2, 3));
    expect(lines).toEqual([WARNING]);
    rig?.live.setCuePoints(BUILT);
    leader.send({ kind: 'refresh' });
    const back = await leader.snapshot((snapshot) => snapshot.set?.songs[0]?.title === 'Song One');
    expect(warnings(back)).toEqual([]);
  });

  it.each([
    { set: 'a set as built', cuePoints: BUILT, clips: clipsFor(1, 2, 3), lines: [] },
    { set: 'a set that starts past song 1', cuePoints: [...song(4, 'Song Four', 0), ...song(5, 'Song Five', 100)], clips: clipsFor(4, 5), lines: [] },
    { set: 'a set with a gap in its numbers', cuePoints: [...song(1, 'Song One', 0), ...song(3, 'Song Three', 100)], clips: clipsFor(1, 3), lines: ['There is no song 2.'] },
  ])('gives no such warning for $set', async ({ cuePoints, clips, lines }) => {
    expect((await read(cuePoints, clips)).lines).toEqual(lines);
  });

  it.each([
    { set: 'no CUES track', clips: undefined },
    { set: 'an empty CUES track', clips: [null, null] },
  ])('gives no such warning for a set with $set', async ({ clips }) => {
    const { lines } = await read(SWAPPED, clips);
    expect(lines).toHaveLength(1);
    expect(lines.join()).not.toContain('out of order');
  });

  it('names only the two that were swapped when a song sits between them', async () => {
    const { lines } = await read([...song(3, 'Song One', 0), ...song(2, 'Song Two', 100), ...song(1, 'Song Three', 200)], clipsFor(1, 2, 3));
    expect(lines).toEqual([WARNING.replace('Song Two', 'Song Three')]);
  });

  it('says what else does not match, and still not to run an edit, when only one of the songs has a section', async () => {
    const swapped = [...song(2, 'Song One', 0, ['Verse', 'Bridge']), ...song(1, 'Song Two', 100)];
    const { lines } = await read(swapped, ['1 - Verse', '1 - Bridge', ...clipsFor(2)]);
    expect(lines).toEqual([
      'The cue clips on the CUES track do not match the locators. No cue clip for 1 - Chorus and 2 - Bridge, so they play no spoken cue. No locator for the cue clips 1 - Bridge and 2 - Chorus.',
      WARNING,
    ]);
  });

  it.each([
    { from: '1 - Chorus', to: '3 - Chorus' },
    { from: '1 - End', to: '11 - End' },
    { from: '2 - End', to: '3 - End' },
    { from: '1 - End', to: '3 - End' },
    { from: '2 - Count Off (Song Two)', to: '22 - Count Off (Song Two)' },
    { from: '3 - Count Off (Song Three)', to: '4 - Count Off (Song Three)' },
  ])('gives no such warning for one mistyped number, $from typed as $to', async ({ from, to }) => {
    const mistyped = BUILT.map((cuePoint) => (cuePoint.name === from ? { ...cuePoint, name: to } : cuePoint));
    const { lines } = await read(mistyped, clipsFor(1, 2, 3));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join()).not.toContain('out of order');
  });

  it('names both songs when they have no section name in common', async () => {
    const swapped = [...song(2, 'Song One', 0, ['Verse']), ...song(1, 'Song Two', 100, ['Chorus'])];
    const { lines } = await read(swapped, ['1 - Verse', '2 - Chorus']);
    expect(lines.at(-1)).toBe(WARNING);
    expect(lines.join()).not.toContain('build-set edit');
  });
});
