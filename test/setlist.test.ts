import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { EVERY_START_LISTEN, loaded, startRig, type Rig } from './harness.ts';

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// Cue points one bar of 4/4 apart, in the order given.
const cuePoints = (...names: string[]): CuePoint[] => names.map((name, index) => ({ name, time: index * 4 }));

async function setFrom(...names: string[]) {
  rig = await startRig(cuePoints(...names));
  const viewer = await rig.connectViewer();
  const { set } = await viewer.snapshot(loaded);
  if (!set) throw new Error('The set did not load');
  return set;
}

describe('the setlist', () => {
  it('reads the songs and sections from the locators in Live', async () => {
    const set = await setFrom(
      '1 - Intro (Goodness of God)',
      '1 \u2013 Verse',
      '1\u2014Chorus',
      '1 - Chorus',
      '1 - End',
      '2 - Intro',
      '2 - End',
    );

    expect(set.songs.map((song) => ({ title: song.title, sections: song.sections.map((section) => section.name) }))).toEqual([
      { title: 'Goodness of God', sections: ['Intro', 'Verse', 'Chorus', 'Chorus'] },
      { title: null, sections: ['Intro'] },
    ]);
    expect(set.warnings).toEqual([]);
  });

  it('asks Live for the cue points once at startup', async () => {
    await setFrom('1 - Intro', '1 - End');

    expect(rig?.received('/live/song/get/cue_points')).toHaveLength(1);
  });

  it('registers the playhead, transport, tempo, time signature, loop and metronome listeners at startup', async () => {
    await setFrom('1 - Intro', '1 - End');

    await vi.waitFor(() =>
      expect(
        (rig?.live.received ?? []).filter((message) => message.address.startsWith('/live/song/start_listen')).map((message) => message.address),
      ).toEqual(EVERY_START_LISTEN),
    );
  });

  it('runs a section to the next locator in its song, and the last one to End', async () => {
    const set = await setFrom('1 - Intro', '1 - Verse', '1 - End');

    expect(set.songs[0]?.sections).toEqual([
      { name: 'Intro', time: 0, end: 4, cue: 0 },
      { name: 'Verse', time: 4, end: 8, cue: 1 },
    ]);
    expect(set.songs[0]?.end).toBe(8);
    expect(set.songs[0]?.endCue).toBe(2);
  });

  it('warns about a locator that does not parse, and keeps the rest of the set', async () => {
    const set = await setFrom('1 - Intro', 'Bridge', '1 - End');

    expect(set.songs[0]?.sections.map((section) => section.name)).toEqual(['Intro']);
    expect(set.warnings).toEqual([expect.objectContaining({ kind: 'unparseable-locator', locator: 'Bridge' })]);
  });

  it('warns about a song with no End', async () => {
    const set = await setFrom('1 - Intro', '1 - Verse', '2 - Intro', '2 - End');

    expect(set.songs.map((song) => song.number)).toEqual([1, 2]);
    expect(set.songs[0]?.end).toBeNull();
    expect(set.songs[0]?.endCue).toBeNull();
    expect(set.songs[0]?.sections.at(-1)?.end).toBeNull();
    expect(set.warnings).toEqual([expect.objectContaining({ kind: 'missing-end', song: 1 })]);
  });

  it('warns about a gap in the song numbers', async () => {
    const set = await setFrom('1 - Intro', '1 - End', '3 - Intro', '3 - End');

    expect(set.songs.map((song) => song.number)).toEqual([1, 3]);
    expect(set.warnings).toEqual([expect.objectContaining({ kind: 'song-number-gap', song: 2 })]);
  });

  it('does not count the songs before the lowest song number as a gap', async () => {
    const set = await setFrom('2 - Intro', '2 - End', '3 - Intro', '3 - End');

    expect(set.warnings).toEqual([]);
  });

  it('counts a gap from the lowest song number', async () => {
    const set = await setFrom('2 - Intro', '2 - End', '4 - Intro', '4 - End');

    expect(set.warnings).toEqual([expect.objectContaining({ kind: 'song-number-gap', song: 3 })]);
  });

  it('warns about a song with more than one End, and keeps the first', async () => {
    const set = await setFrom('1 - Intro', '1 - End', '1 - End');

    expect(set.songs[0]?.end).toBe(4);
    expect(set.warnings).toEqual([expect.objectContaining({ kind: 'repeated-end', song: 1 })]);
  });

  it("warns about a section that starts at or after its song's End", async () => {
    const set = await setFrom('1 - Intro', '1 - End', '1 - Tag');

    expect(set.warnings).toEqual([expect.objectContaining({ kind: 'section-after-end', song: 1, section: 'Tag' })]);
  });

  it('warns about two songs whose locators overlap', async () => {
    const set = await setFrom('1 - Intro', '2 - Intro', '1 - End', '2 - End');

    expect(set.warnings).toEqual([expect.objectContaining({ kind: 'overlapping-songs', song: 1, other: 2 })]);
  });

  it("does not warn about a song that starts on the last one's End", async () => {
    rig = await startRig([
      { name: '1 - Intro', time: 0 },
      { name: '1 - End', time: 16 },
      { name: '2 - Intro', time: 16 },
      { name: '2 - End', time: 32 },
    ]);
    const viewer = await rig.connectViewer();
    const { set } = await viewer.snapshot(loaded);

    expect(set?.warnings).toEqual([]);
  });

  it('warns about every bad input at once, and keeps serving viewers', async () => {
    const set = await setFrom('1 - Intro', 'Bridge', '1 - Verse', '3 - Intro', '3 - End');

    expect(set.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'unparseable-locator', locator: 'Bridge' }),
        expect.objectContaining({ kind: 'missing-end', song: 1 }),
        expect.objectContaining({ kind: 'song-number-gap', song: 2 }),
      ]),
    );
    expect(set.warnings).toHaveLength(3);

    const second = await rig?.connectViewer();
    expect((await second?.snapshot(loaded))?.set).toEqual(set);
  });

  it('strips a planned-loop flag from a section name, and keeps the loop on the section', async () => {
    const set = await setFrom('1 - Intro', '1 - Bridge +LOOP', '1 - Chorus +LOOP:2', '1 - Outro', '1 - End');

    expect(set.songs[0]?.sections).toEqual([
      { name: 'Intro', time: 0, end: 4, cue: 0 },
      { name: 'Bridge', time: 4, end: 8, cue: 1, plannedLoop: { passes: null } },
      { name: 'Chorus', time: 8, end: 12, cue: 2, plannedLoop: { passes: 2 } },
      { name: 'Outro', time: 12, end: 16, cue: 3 },
    ]);
    expect(set.warnings).toEqual([]);
  });

  it('strips a flag from the first locator before it reads the title', async () => {
    const set = await setFrom('1 - Vamp (Goodness of God) +LOOP', '1 - End');

    expect(set.songs[0]?.title).toBe('Goodness of God');
    expect(set.songs[0]?.sections[0]).toMatchObject({ name: 'Vamp', plannedLoop: { passes: null } });
  });

  it('reads a set again as changed when only a planned-loop flag is added', async () => {
    rig = await startRig(cuePoints('1 - Intro', '1 - Chorus', '1 - End'));
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await viewer.snapshot(loaded);

    rig.live.setCuePoints(cuePoints('1 - Intro', '1 - Chorus +LOOP:2', '1 - End'));
    leader.send({ kind: 'refresh' });

    const refreshed = await viewer.snapshot((snapshot) => snapshot.set?.songs[0]?.sections[1]?.plannedLoop !== undefined);
    expect(refreshed.set?.songs[0]?.sections[1]).toMatchObject({ name: 'Chorus', plannedLoop: { passes: 2 } });
  });

  it('strips a skip flag, and keeps the skip on the section', async () => {
    const set = await setFrom('1 - Verse 1', '1 - Verse 2 +SKIP', '1 - Chorus', '1 - End');

    expect(set.songs[0]?.sections).toEqual([
      { name: 'Verse 1', time: 0, end: 4, cue: 0 },
      { name: 'Verse 2', time: 4, end: 8, cue: 1, skip: true },
      { name: 'Chorus', time: 8, end: 12, cue: 2 },
    ]);
    expect(set.warnings).toEqual([]);
  });

  it('strips a planned jump, and keeps its target as the index of the section it names', async () => {
    const set = await setFrom('1 - Chorus', '1 - Verse 2', '1 - Chorus', '1 - Bridge >>> Chorus@2', '1 - Outro', '1 - End');

    expect(set.songs[0]?.sections.map(({ name, jump }) => ({ name, jump }))).toEqual([
      { name: 'Chorus', jump: undefined },
      { name: 'Verse 2', jump: undefined },
      { name: 'Chorus', jump: undefined },
      { name: 'Bridge', jump: 2 },
      { name: 'Outro', jump: undefined },
    ]);
    expect(set.songs[0]?.sections[0]).not.toHaveProperty('jump');
    expect(set.warnings).toEqual([]);
  });

  it('takes a bare jump target as the first section of that name, by the name rule', async () => {
    const set = await setFrom('1 - Verse', '1 - Chorus', '1 - Verse', '1 - Chorus', '1 - Bridge >>>  chorus ', '1 - End');

    expect(set.songs[0]?.sections[4]).toEqual({ name: 'Bridge', time: 16, end: 20, cue: 4, jump: 1 });
  });

  it('keeps a planned loop and a planned jump on one section', async () => {
    const set = await setFrom('1 - Bridge', '1 - Chorus +LOOP:2 >>> Bridge', '1 - Outro', '1 - End');

    expect(set.songs[0]?.sections[1]).toEqual({ name: 'Chorus', time: 4, end: 8, cue: 1, plannedLoop: { passes: 2 }, jump: 0 });
  });

  it('strips a jump to a section the song does not have, warns, and makes no jump', async () => {
    const set = await setFrom('1 - Verse', '1 - Bridge >>> Chorus@2', '1 - Chorus', '1 - Outro >>> End', '1 - End');

    expect(set.songs[0]?.sections).toEqual([
      { name: 'Verse', time: 0, end: 4, cue: 0 },
      { name: 'Bridge', time: 4, end: 8, cue: 1 },
      { name: 'Chorus', time: 8, end: 12, cue: 2 },
      { name: 'Outro', time: 12, end: 16, cue: 3 },
    ]);
    expect(set.warnings).toEqual([
      {
        kind: 'unknown-jump-target',
        song: 1,
        section: 'Bridge',
        message: 'The locator "1 - Bridge" jumps to "Chorus@2", which song 1 has no section named.',
      },
      {
        kind: 'unknown-jump-target',
        song: 1,
        section: 'Outro',
        message: 'The locator "1 - Outro" jumps to "End", which song 1 has no section named.',
      },
    ]);
  });

  it('reads a set again as changed when only a skip or a jump flag is added', async () => {
    rig = await startRig(cuePoints('1 - Intro', '1 - Verse', '1 - Chorus', '1 - End'));
    const viewer = await rig.connectViewer();
    const leader = await rig.connectLeader();
    await viewer.snapshot(loaded);

    rig.live.setCuePoints(cuePoints('1 - Intro', '1 - Verse +SKIP', '1 - Chorus', '1 - End'));
    leader.send({ kind: 'refresh' });
    const skipped = await viewer.snapshot((snapshot) => snapshot.set?.songs[0]?.sections[1]?.skip === true);
    expect(skipped.set?.songs[0]?.sections[1]).toMatchObject({ name: 'Verse', skip: true });

    rig.live.setCuePoints(cuePoints('1 - Intro', '1 - Verse +SKIP', '1 - Chorus >>> Intro', '1 - End'));
    leader.send({ kind: 'refresh' });
    const jumped = await viewer.snapshot((snapshot) => snapshot.set?.songs[0]?.sections[2]?.jump !== undefined);
    expect(jumped.set?.songs[0]?.sections[2]).toMatchObject({ name: 'Chorus', jump: 0 });
  });

  it('puts the songs in number order and the sections in time order', async () => {
    rig = await startRig([
      { name: '2 - End', time: 40 },
      { name: '2 - Intro', time: 32 },
      { name: '1 - Verse', time: 8 },
      { name: '1 - Intro', time: 0 },
      { name: '1 - End', time: 16 },
    ]);
    const viewer = await rig.connectViewer();
    const { set } = await viewer.snapshot(loaded);

    expect(set?.songs.map((song) => [song.number, song.sections.map((section) => section.name)])).toEqual([
      [1, ['Intro', 'Verse']],
      [2, ['Intro']],
    ]);
  });
});
