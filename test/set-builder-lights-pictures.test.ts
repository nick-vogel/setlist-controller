import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHURCH_SHOW, startFakeEos, type FakeEos } from './fake-eos.ts';
import { startFakeProPresenter, type FakeProPresenter } from './fake-propresenter.ts';
import { addTemplateShow, addWeeklyShow, lightsPaths, snapshotFolder } from './set-builder-harness.ts';
import {
  BACK,
  colourOf,
  each,
  expectColour,
  fakes,
  FRONT,
  lightsConfigFile,
  ordinary,
  problemLine,
  run,
  showBytes,
  SIX,
  songLines,
  stage,
  stages,
  TEMPLATE_LEVELS,
  templateLines,
  THREE_PICTURES,
  threePictures,
  titlesInSet,
  TWO_SONGS,
  twoPictures,
  useLightsWorkspace,
  withShowOpen,
  writes,
} from './set-builder-lights-harness.ts';
import type { ScriptResult } from './package-script.ts';

// The lights mode of the set builder, `pnpm build-set --lights` (test/set-builder-lights-harness.ts): the colour
// channels and saturation, a ProPresenter that does not answer, the songs' pictures and playlists, a show that is not
// saved or a command Eos rejects, and the Mac the producer picked.

useLightsWorkspace();

describe('pnpm build-set --lights, the colour channels and the saturation of the lights config', { timeout: 60_000 }, () => {
  const NAMES = { templateShowName: 'Church Sunday template', weeklyShowNamePrefix: 'Church Sunday', songCueLabel: 'Song {n}' };
  // The mode from a copy of src/ with that lights config, on the set of three songs with pictures.
  async function runWith(lights: object, levels = TEMPLATE_LEVELS) {
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(levels);
    const before = eos.levels();
    const lightsConfigPath = await lightsConfigFile(workspace, { ...NAMES, ...lights });
    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { HOME: workspace.dir }, { cwd: workspace.dir, lightsConfigPath });
    return { result, eos, before };
  }

  it('writes the channels and the saturation the lights config gives: channels 4 and 5 at saturation 50, and the six of the repository are left as they were', async () => {
    const { result, eos, before } = await runWith({ colourChannels: [5, 4], saturation: 50 });

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const songs = songLines(result.stdout);
    const levels = eos.levels();
    for (const [at, cue] of ['1', '11', '22'].entries()) {
      const colour = colourOf(songs[at]!.hue, 50);
      expect(Math.min(...colour)).toBeCloseTo(50, 6);
      expect(songs[at]!.rgb).toEqual(colour.map(Math.round));
      for (const channel of [4, 5]) expectColour(levels[cue]![channel], colour, `cue ${cue} channel ${channel}`);
    }
    // The cue after the last song cue gets each channel's own template colour back: channel 4's is the one cue 11 held.
    expect(levels['35']![4]!.colour).toEqual([40, 50, 60]);
    expect(levels['35']![5]!.colour).toEqual([15, 25, 35]);
    for (const cue of Object.keys(levels)) for (const channel of [...SIX, 24]) expect(levels[cue]![channel], `cue ${cue} channel ${channel}`).toEqual(before[cue]![channel]);
    const commands = writes(eos).filter(([address]) => address === '/eos/newcmd').map(([, text]) => String(text));
    expect(commands.filter((text) => text.startsWith('Chan '))).toEqual(['1', '11', '22', '35'].map((cue) => `Chan 4 Thru 5 Record_Only Cue 1 / ${cue}#`));
    expect(writes(eos).filter(([address]) => String(address).startsWith('/eos/chan/')).every(([address]) => /^\/eos\/chan\/(4|5)\/param\/red\/green\/blue$/.test(String(address)))).toBe(true);
  });

  it('names the channels of a Record Only as runs joined by " + ", a channel alone as its number', async () => {
    const { result, eos } = await runWith({ colourChannels: [18, 1, 2, 3, 5, 16], saturation: 80 });

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const commands = writes(eos).filter(([address]) => address === '/eos/newcmd').map(([, text]) => String(text));
    expect(commands.filter((text) => text.startsWith('Chan '))[0]).toBe('Chan 1 Thru 3 + 5 + 16 + 18 Record_Only Cue 1 / 1#');
  });

  it('writes nothing and says in one line which channel is no colour light, exit 1, when a colour channel has no red, green and blue in Eos', async () => {
    const { result, eos, before } = await runWith({ colourChannels: [1, 24], saturation: 80 });

    expect(problemLine(result)).toBe('The lights step is not done: channel 24 has no red, green and blue in Eos, so it is no colour light. Check colourChannels in config/lights.json.');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.levels()).toEqual(before);
    expect(eos.saves()).toBe(0);
  });
});

describe('pnpm build-set --lights, a ProPresenter that does not answer', { timeout: 30_000 }, () => {
  it.each([
    { name: 'refuses the connection, as a Mac with ProPresenter closed does', down: (pro: FakeProPresenter) => pro.stop(), env: {} },
    // The time limit is 15 seconds a request; PROPRESENTER_TIMEOUT_MS makes it short for the test.
    { name: 'takes the request and never answers', down: async (pro: FakeProPresenter) => pro.hang(), env: { PROPRESENTER_TIMEOUT_MS: '300' } },
  ])('says in one line that the lights step is not done and that ProPresenter at its address did not answer, exit 1, and sends Eos nothing but reads, when ProPresenter $name', async ({ down, env }) => {
    const { workspace, eos, pro, config, weekly } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const levels = eos.levels();
    const before = await snapshotFolder(workspace.showFolder);
    await down(pro);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], env);

    expect(problemLine(result)).toBe(`The lights step is not done: ProPresenter at 127.0.0.1:${pro.port} did not answer.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    // Not a label, not a Go To Cue, not a key: the show is as it was.
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.levels()).toEqual(levels);
    expect(eos.showPath()).toBe(weekly);
    expect(eos.saves()).toBe(0);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });

  it('says in one line what ProPresenter answered, exit 1, and writes nothing, when the read of the playlist for the date is no 200', async () => {
    const { workspace, eos, pro, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    // The one playlist that carries the date is one the fake has no read of, which it answers with a 404.
    pro.renamePlaylist('5B02A251-921A-440A-A0C6-9FA5FF8C1A1A', 'Next Sunday');
    pro.renamePlaylist('448C8C2F-9561-40BB-98C4-BF60258609CE', 'November 15, 2026');

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(problemLine(result)).toBe(`The lights step is not done: ProPresenter at 127.0.0.1:${pro.port} answered 404 to GET /v1/playlist/448C8C2F-9561-40BB-98C4-BF60258609CE.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(writes(eos)).toEqual([]);
  });
});

// A song the mode can get no colour for keeps the template's colour (setlist-controller#502): its song cue gets, on each
// colour channel, the colour read from that channel in it at the start, recorded into it, and its line says why. The
// pictures that are no picture are the files of the 2026-11-12 session, served on Yes and Amen's thumbnail by the fake.
describe('pnpm build-set --lights, a song with no picture', { timeout: 60_000 }, () => {
  const YES_AND_AMEN = '939B9443-1F81-4A44-9BB3-ED5CB53A895F';

  it.each([
    { name: "ProPresenter's grey placeholder with the two marks of a song's first slide", file: 'placeholder-with-marks-14-13.png' },
    { name: "ProPresenter's grey placeholder", file: 'v1_presentation_1A0F6B8F-9434-4462-854F-62D3CF499B68_thumbnail_0.png' },
    { name: 'the dark checkerboard ProPresenter draws for a slide with no background', file: 'v1_presentation_5A606BC5-9279-4509-983E-88092AE567F0_thumbnail_36.png' },
    { name: 'a picture with every pixel transparent', file: 'made-transparent.png' },
    { name: 'a frame that is black but for noise of 0 to 3 a channel', file: 'made-black-noise.png' },
    { name: 'a black frame with one level of red on every other pixel', file: 'made-black-red-speckle.png' },
  ])(
    "keeps the template's colour in the cue of a second song whose thumbnail is $name, recorded as the cue's own so the first song's does not track into it, says so on its line with the background file, and gives the other songs their colours, exit 0",
    async ({ file }) => {
      const usual = await ordinary();
      expect(usual.result.code).toBe(0);

      const { result, songs, levels, before, eos } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, [], file));

      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(templateLines(result.stdout)).toEqual([{ position: 2, title: 'Yes and Amen', cue: '1/11', why: 'no picture, Blossom_01_4K.mp4' }]);
      // Songs 1 and 3 keep the lines of an ordinary run, and song 2's line stands between them.
      expect(songs).toEqual([usual.songs[0], usual.songs[2]]);
      const lines = result.stdout.split('\n');
      expect(lines).toHaveLength(5);
      expect(lines[1]).toBe('2. Yes and Amen  cue 1/11  template colour  no picture, Blossom_01_4K.mp4');
      // Cue 1 holds song 1's colour, which is not the template's. Cue 11 held no colour of its own on the six, so it
      // would now track cue 1's: it holds the template's, the colours it tracked before the run, one on channels 1 to 3
      // and another on 16 to 18.
      for (const channel of SIX) {
        expectColour(levels['1']![channel], colourOf(songs[0]!.hue), `cue 1 channel ${channel}`);
        expect(levels['1']![channel]!.colour).not.toEqual(before['1']![channel]!.colour);
        expect(levels['11']![channel]!.colour, `cue 11 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
        expectColour(levels['22']![channel], colourOf(songs[1]!.hue), `cue 22 channel ${channel}`);
        expect(levels['35']![channel]!.colour, `cue 35 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
      }
      // Every intensity and every other channel of cue 11 is as before, and every other cue ends as an ordinary run's.
      expect(levels['11']).toEqual(before['11']);
      expect(levels).toEqual({ ...usual.levels, '11': before['11'] });
      // The cue is still labelled with its song's title, and the show is saved.
      expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
      expect(eos.saves()).toBe(1);
      expect(lines.slice(3)).toEqual([eos.showPath(), '']);
    },
  );

  it("gives a second song whose thumbnail is pale teal water with a dark warm shadow over an eighth of it the water's hue, not the shadow's orange, and leaves the other songs their lines, exit 0", async () => {
    const usual = await ordinary();

    const { result, songs, levels } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, [], 'made-teal-dark-shadow.png'));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout)).toEqual([]);
    expect([songs[1]!.position, songs[1]!.title, songs[1]!.cue, songs[1]!.file]).toEqual([2, 'Yes and Amen', '1/11', 'Blossom_01_4K.mp4']);
    expect(songs[1]!.hue).toBeGreaterThanOrEqual(180);
    expect(songs[1]!.hue).toBeLessThanOrEqual(195);
    for (const channel of SIX) expectColour(levels['11']![channel], colourOf(songs[1]!.hue), `cue 11 channel ${channel}`);
    expect([songs[0], songs[2]]).toEqual([usual.songs[0], usual.songs[2]]);
  });

  // One grey placeholder does not prove the background file is missing: it is also what a first request gets for a
  // picture ProPresenter has not drawn yet (thumbnail-first-request-then-again.json). So the mode asks again.
  const PLACEHOLDER = 'v1_presentation_1A0F6B8F-9434-4462-854F-62D3CF499B68_thumbnail_0.png';

  it.each([
    { name: 'on the first request only', placeholders: 1 },
    { name: 'on the first request and on the five after it', placeholders: 5 },
  ])("asks again and takes the picture's colour when ProPresenter gives the grey placeholder $name, then the picture: the run ends as an ordinary one", async ({ placeholders }) => {
    const usual = await ordinary();

    const { result, songs, levels, eos } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, Array.from({ length: placeholders }, () => PLACEHOLDER)));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout)).toEqual([]);
    // Pink flowers: the hue is pink to red, from the song's own background file.
    expect([songs[1]!.position, songs[1]!.title, songs[1]!.cue, songs[1]!.file]).toEqual([2, 'Yes and Amen', '1/11', 'Blossom_01_4K.mp4']);
    expect(songs[1]!.hue >= 350 || songs[1]!.hue <= 20, String(songs[1]!.hue)).toBe(true);
    expect(songs).toEqual(usual.songs);
    expect(levels).toEqual(usual.levels);
    expect(eos.saves()).toBe(1);
  });

  it('stops asking after the sixth answer with no picture: a picture ProPresenter would give on a seventh request is not waited for, and the song keeps the template colour', async () => {
    const { result, songs, levels, before } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, Array.from({ length: 6 }, () => PLACEHOLDER)));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout)).toEqual([{ position: 2, title: 'Yes and Amen', cue: '1/11', why: 'no picture, Blossom_01_4K.mp4' }]);
    expect(songs.map(({ position }) => position)).toEqual([1, 3]);
    expect(levels['11']).toEqual(before['11']);
  });

  // The wait is read from when the fake ProPresenter got each request for the song's picture, not from how long the run
  // took: a run takes 2 to 3 seconds with no wait at all, so its length says little of the waits. The mode starts each
  // wait after the answer came, so a slow machine makes a gap longer, never shorter, and cannot fail the test. The 10 ms
  // under the second are for a timer, which can end a millisecond early.
  it('waits a second before each time it asks again, when no test setting replaces the second: with three placeholders before the picture, each of the four requests for the picture comes a second after the one before, or later', async () => {
    const { workspace, eos, pro, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    pro.answerThumbnails(YES_AND_AMEN, [PLACEHOLDER, PLACEHOLDER, PLACEHOLDER]);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { PROPRESENTER_AGAIN_MS: '' });

    const asked = pro.arrivals.filter((_, at) => pro.requests[at]!.path.startsWith(`/v1/presentation/${YES_AND_AMEN}/thumbnail/`));
    expect(asked).toHaveLength(4);
    const gaps = asked.slice(1).map((time, at) => time - asked[at]!);
    for (const gap of gaps) expect(gap, `the gaps in ms: ${gaps.map(Math.round).join(', ')}`).toBeGreaterThanOrEqual(990);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(songLines(result.stdout).map(({ position, file }) => [position, file])).toEqual([[1, 'OceanWaves_01_4K.mp4'], [2, 'Blossom_01_4K.mp4'], [3, 'CityRain_09_4K.mp4']]);
  });

  // A thumbnail of a presentation this Mac is not authorized for is a 403 with no body, every time. The session's
  // folder holds no picture the decoder cannot read, so the fake serves one of its JSON files as the PNG.
  it.each([
    { name: 'ProPresenter refuses with a 403 every time', answer: 403, why: 'ProPresenter refused the picture (403), Blossom_01_4K.mp4' },
    { name: 'is no PNG the mode can read', answer: 'v1_playlists.json', why: 'the picture cannot be read, Blossom_01_4K.mp4' },
  ])("keeps the template's colour in the cue of a song whose picture $name, and says so on its line, exit 0, with the other songs coloured and the show saved", async ({ answer, why }) => {
    const usual = await ordinary();

    const { result, songs, levels, before, eos } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, [], answer));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout.split('\n')[1]).toBe(`2. Yes and Amen  cue 1/11  template colour  ${why}`);
    expect(songs).toEqual([usual.songs[0], usual.songs[2]]);
    for (const channel of SIX) expect(levels['11']![channel]!.colour, `cue 11 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
    expect(levels).toEqual({ ...usual.levels, '11': before['11'] });
    expect(eos.cues().find((cue) => cue.number === '11')?.label).toBe('Yes and Amen');
    expect(eos.saves()).toBe(1);
  });

  // The first thumbnail request to seven presentations answered 500 on 2026-10-24, before they answered 403.
  it('asks again after a status that is no 200 too: a 500 and then the picture gives the song its colour', async () => {
    const usual = await ordinary();

    const { result, songs, levels } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, [500]));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(songs).toEqual(usual.songs);
    expect(levels).toEqual(usual.levels);
  });

  it('gives the reason of the last answer when the answers with no picture differ: a placeholder five times and then a 403 is a picture ProPresenter refused', async () => {
    const { result } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, Array.from({ length: 5 }, () => PLACEHOLDER), 403));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout)).toEqual([{ position: 2, title: 'Yes and Amen', cue: '1/11', why: 'ProPresenter refused the picture (403), Blossom_01_4K.mp4' }]);
  });

  it("gives the cue the colour read from each channel in that cue at the start, not the first cue's: a colour the template holds in the song cue itself on one channel stays on that channel", async () => {
    // Cue 11 holds a colour of its own on channel 2, and tracks the others.
    const OWN: [number, number, number] = [10, 90, 30];
    const template = { ...TEMPLATE_LEVELS, '11': { ...TEMPLATE_LEVELS['11'], 2: { intensity: 70, colour: OWN } } };

    const { result, levels, before } = await threePictures(({ pro }) => pro.answerThumbnails(YES_AND_AMEN, [], 'placeholder-with-marks-14-13.png'), template);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout).map(({ position, cue }) => [position, cue])).toEqual([[2, '1/11']]);
    expect(before['11']![2]!.colour).toEqual(OWN);
    for (const channel of SIX) expect(levels['11']![channel]!.colour, `channel ${channel}`).toEqual(channel === 2 ? OWN : channel < 4 ? FRONT : BACK);
    expect(levels['11']).toEqual(before['11']);
  });
});

// A colour light that is off in a song cue shows no colour there, so the summary says so (setlist-controller#502). The
// first test of "with the newest weekly show file open in Eos" pins the other side: with every intensity above 0 in the
// song cues, and two colour lights at 0 in the cue after the last, the summary has no warning.
describe('pnpm build-set --lights, a colour channel at intensity 0 in a song cue', { timeout: 60_000 }, () => {
  // The template's levels with those channels at intensity 0 in that cue.
  const dark = (levels: typeof TEMPLATE_LEVELS, cue: string, ...channels: number[]) => ({ ...levels, [cue]: { ...levels[cue], ...each(channels, { intensity: 0 }) } });

  it("prints one warning line that names the channel and the cue, after the songs' lines and before the saved show file, still gives the cue its song's colour on every colour channel, changes no intensity, and exits 0", async () => {
    const usual = await ordinary();

    const { result, songs, levels, before, eos } = await threePictures(() => {}, dark(TEMPLATE_LEVELS, '11', 2));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(before['11']![2]!.intensity).toBe(0);
    expect(songs).toEqual(usual.songs);
    const lines = result.stdout.split('\n');
    expect(lines).toHaveLength(6);
    expect(lines.slice(0, 3).map((line) => line.slice(0, 2))).toEqual(['1.', '2.', '3.']);
    expect(lines.slice(3)).toEqual(["Warning: channel 2 is at intensity 0 in cue 1/11 (song 2, Yes and Amen), so the song's colour will not show on it.", eos.showPath(), '']);
    for (const channel of SIX) {
      expectColour(levels['11']![channel], colourOf(songs[1]!.hue), `cue 11 channel ${channel}`);
      expect(levels['11']![channel]!.intensity).toBe(before['11']![channel]!.intensity);
    }
    expect(eos.saves()).toBe(1);
  });

  it('prints one warning for each such channel of each song cue, in the order of the songs and then of the colour channels, for a song that keeps the template colour too', async () => {
    const { result } = await threePictures(({ pro }) => pro.answerThumbnails('939B9443-1F81-4A44-9BB3-ED5CB53A895F', [], 403), dark(dark(TEMPLATE_LEVELS, '22', 1), '11', 17, 2));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout.split('\n').filter((line) => line.startsWith('Warning:'))).toEqual([
      "Warning: channel 2 is at intensity 0 in cue 1/11 (song 2, Yes and Amen), so the song's colour will not show on it.",
      "Warning: channel 17 is at intensity 0 in cue 1/11 (song 2, Yes and Amen), so the song's colour will not show on it.",
      "Warning: channel 1 is at intensity 0 in cue 1/22 (song 3, I Speak Jesus), so the song's colour will not show on it.",
    ]);
    expect(result.stdout.split('\n').slice(0, 3).map((line) => line.slice(0, 2))).toEqual(['1.', '2.', '3.']);
  });

  it('prints the warning with the songs when Eos does not say it saved, exit 1 for the save alone', async () => {
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(dark(TEMPLATE_LEVELS, '1', 18));
    eos.holdSaves();

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { EOS_TIMEOUT_MS: '400' });

    expect(problemLine(result)).toBe('The lights step is not done: the song cues are labelled and coloured in the open show, but Eos did not say it saved the show. Save the show by hand in ETCnomad.');
    expect(result.code).toBe(1);
    expect(songLines(result.stdout)).toHaveLength(3);
    expect(result.stdout.split('\n').slice(3)).toEqual(["Warning: channel 18 is at intensity 0 in cue 1/1 (song 1, This Is Amazing Grace), so the song's colour will not show on it.", '']);
  });
});

// The set of 2026-10-25 holds Trust In God and This Is Amazing Grace. The recorded playlist of that date links neither,
// and the recorded "November 15, 2026" links the second.
describe('pnpm build-set --lights, a song with no presentation in the playlist', { timeout: 60_000 }, () => {
  // The Record Only commands the fake Eos received, each by the cue it records into.
  const recorded = (eos: FakeEos) =>
    writes(eos).flatMap(([address, text]) => (address === '/eos/newcmd' ? (/^Chan 1 Thru 3 \+ 16 Thru 18 Record_Only Cue 1 \/ (\S+)#$/.exec(String(text))?.[1] ?? []) : []));

  it("keeps the template's colour in the cue of every song the playlist links no presentation for, recorded as each cue's own, says why on each line with the playlist's name, labels the cues and saves, exit 0", async () => {
    const { workspace, eos, config } = await withShowOpen(TWO_SONGS, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    expect(await titlesInSet(TWO_SONGS)).toEqual(['Trust In God', 'This Is Amazing Grace']);

    const result = await run(['--lights', '--date', TWO_SONGS, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout.split('\n')).toEqual([
      '1. Trust In God  cue 1/1  template colour  no presentation or playlist item of its name in the playlist "Series One - October 25, 2026"',
      '2. This Is Amazing Grace  cue 1/11  template colour  no presentation or playlist item of its name in the playlist "Series One - October 25, 2026"',
      eos.showPath(),
      '',
    ]);
    expect(eos.cues().map(({ label }) => label)).toEqual(['Walk-in', 'Trust In God', 'This Is Amazing Grace', 'Song 3', 'Closing', 'Meet and greet', 'Speaker', 'Walk-out']);
    // Each song cue holds the colours it had, and they were recorded into it, with the cue after the last song cue.
    expect(eos.levels()).toEqual(before);
    for (const cue of ['1', '11']) for (const channel of SIX) expect(eos.levels()[cue]![channel]!.colour, `cue ${cue} channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
    expect(recorded(eos)).toEqual(['1', '11', '22']);
    expect(eos.saves()).toBe(1);
  });

  const GRACE = '3CE373C7-68E1-49F7-AADF-670D1712E759';
  const YES_AND_AMEN = '939B9443-1F81-4A44-9BB3-ED5CB53A895F';
  const I_SPEAK_JESUS = '145FCEE7-0A1A-4CC8-B300-F901B56E278B';

  // A cold read of a presentation has answered 500 (test/fixtures/propresenter/README.md), and the server asks again
  // up to twice, a second apart (src/server/propresenter.ts).
  it.each([
    { name: 'once with 500', statuses: [500] },
    { name: 'twice with 500 then 503', statuses: [500, 503] },
  ])('asks again and gives the song its colour on the first run when a presentation read answers $name before 200', async ({ statuses }) => {
    const usual = await ordinary();
    const { workspace, eos, pro, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    pro.answerReads(GRACE, ...statuses);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(songLines(result.stdout)).toEqual(usual.songs);
    expect(eos.levels()).toEqual(usual.levels);
    expect(pro.requests.filter(({ path }) => path === `/v1/presentation/${GRACE}`)).toHaveLength(statuses.length + 1);
  });

  it('names each linked presentation ProPresenter still did not give after two retries, with its status, in the reason of a song with no presentation, and gives the other songs their colours', async () => {
    const usual = await ordinary();
    const { workspace, eos, pro, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    pro.answerReads(GRACE, 500, 500, 500);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout.split('\n')[0]).toBe(
      '1. This Is Amazing Grace  cue 1/1  template colour  no presentation or playlist item of its name in the playlist "November 15, 2026", and ProPresenter did not give the presentation of "This Is Amazing Grace - [ Full ]" (500)',
    );
    expect(songLines(result.stdout)).toEqual(usual.songs.slice(1));
    expect(eos.levels()).toEqual({ ...usual.levels, '1': before['1'] });
    expect(pro.requests.filter(({ path }) => path === `/v1/presentation/${GRACE}`)).toHaveLength(3);
  });

  it('does not ask again when a presentation read answers 404', async () => {
    const usual = await ordinary();
    const { workspace, eos, pro, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    pro.answerReads(GRACE, 404);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout.split('\n')[0]).toBe(
      '1. This Is Amazing Grace  cue 1/1  template colour  no presentation or playlist item of its name in the playlist "November 15, 2026", and ProPresenter did not give the presentation of "This Is Amazing Grace - [ Full ]" (404)',
    );
    expect(songLines(result.stdout)).toEqual(usual.songs.slice(1));
    expect(eos.levels()).toEqual({ ...usual.levels, '1': before['1'] });
    expect(pro.requests.filter(({ path }) => path === `/v1/presentation/${GRACE}`)).toHaveLength(1);
  });

  it('waits a second between presentation retries and reads linked presentations in parallel so several failing ones retry together', async () => {
    const { workspace, eos, pro, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    for (const uuid of [GRACE, YES_AND_AMEN, I_SPEAK_JESUS]) pro.answerReads(uuid, 500, 500);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { PROPRESENTER_AGAIN_MS: '' });

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(songLines(result.stdout)).toHaveLength(3);
    const arrivalsOf = (uuid: string) => pro.arrivals.filter((_, at) => pro.requests[at]!.path === `/v1/presentation/${uuid}`);
    const grace = arrivalsOf(GRACE);
    const amen = arrivalsOf(YES_AND_AMEN);
    const jesus = arrivalsOf(I_SPEAK_JESUS);
    for (const asked of [grace, amen, jesus]) {
      expect(asked).toHaveLength(3);
      for (const gap of asked.slice(1).map((time, at) => time - asked[at]!)) expect(gap, `gap ${Math.round(gap)} ms`).toBeGreaterThanOrEqual(990);
    }
    // Every presentation's first read started before the first retry wait ended, proving they ran in parallel.
    expect(Math.max(grace[0]!, amen[0]!, jesus[0]!)).toBeLessThan(Math.min(grace[1]!, amen[1]!, jesus[1]!));
  });
});

// A Planning Center import can name a presentation for its recording, "God I'm Just Grateful (Live)", and ProPresenter
// gives no way to change that own name. Its playlist item carries the song's title, as the producer renames it, so a
// song with no presentation of its own name takes the first presentation whose item has it (setlist-controller#578).
describe("pnpm build-set --lights, a song matched by its playlist item's name", { timeout: 60_000 }, () => {
  const NOVEMBER_15 = '5B02A251-921A-440A-A0C6-9FA5FF8C1A1A';
  const GRACE = '3CE373C7-68E1-49F7-AADF-670D1712E759';
  const LOOP = '15C678B7-4F41-4CD7-8280-E240623ECBA8';

  it('takes the colour of a presentation whose own name differs when its item, "This Is Amazing Grace - [ Full ]" less its arrangement, is the song\'s title, as a run with its own name gives', async () => {
    const usual = await ordinary();

    const { result, songs, levels } = await threePictures(({ pro }) => pro.renamePresentation(GRACE, 'This Is Amazing Grace (Live)'));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout)).toEqual([]);
    expect(songs).toEqual(usual.songs);
    expect(levels).toEqual(usual.levels);
  });

  it("takes the presentation of the song's own name over an earlier item that carries the song's title", async () => {
    const usual = await ordinary();

    const { result, songs, levels } = await threePictures(({ pro }) => pro.renameItem(NOVEMBER_15, LOOP, 'Yes and Amen'));

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(songs).toEqual(usual.songs);
    expect(levels).toEqual(usual.levels);
  });

  it("keeps the template's colour for a song that matches neither name, and says no presentation or playlist item has its name", async () => {
    const usual = await ordinary();

    const { result, songs, levels, before } = await threePictures(({ pro }) => {
      pro.renamePresentation(GRACE, 'This Is Amazing Grace (Live)');
      pro.renameItem(NOVEMBER_15, GRACE, 'Amazing Grace - [ Full ]');
    });

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout.split('\n')[0]).toBe('1. This Is Amazing Grace  cue 1/1  template colour  no presentation or playlist item of its name in the playlist "November 15, 2026"');
    expect(songs).toEqual(usual.songs.slice(1));
    expect(levels).toEqual({ ...usual.levels, '1': before['1'] });
  });
});

// A playlist the mode cannot choose is a question, not a guess (setlist-controller#502): nothing is written, the
// playlists it could mean are printed as the flag to type, and --playlist answers it.
describe('pnpm build-set --lights, a playlist the mode cannot choose', { timeout: 60_000 }, () => {
  const NOVEMBER_15 = '5B02A251-921A-440A-A0C6-9FA5FF8C1A1A';
  const NOVEMBER_8 = '306E3B2A-D71A-40B2-ACBD-DE96FC9FA5F5';
  // The 7 playlists of the 2026-11-12 session, in ProPresenter's order.
  const SESSION_PLAYLISTS = [
    'November 8, 2026',
    'November 15, 2026',
    'Series Two - November 1, 2026',
    'Series One - October 25, 2026',
    'Series One - October 11, 2026',
    'Series One - October 18, 2026',
    'Series One - October 4, 2026',
  ];
  const AGAIN = 'Run the lights step again with --playlist and the name of the one to use.';
  const asFlags = (names: string[]) => [...names.map((name) => `--playlist "${name}"`), ''].join('\n');

  // The set of three on the church show with the template's levels, with the playlists as `playlists` leaves them. Each
  // run is the mode with those flags after the paths, and `untouched` is whether the show and the show folder are as
  // they were before the first run.
  async function staged(playlists: (pro: FakeProPresenter) => void) {
    const { workspace, eos, pro, config, weekly } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const levels = eos.levels();
    const folder = await snapshotFolder(workspace.showFolder);
    playlists(pro);
    return {
      eos,
      pro,
      runWith: (...flags: string[]) => run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config), ...flags]),
      async expectUntouched() {
        expect(writes(eos)).toEqual([]);
        expect(eos.cues()).toEqual(CHURCH_SHOW);
        expect(eos.levels()).toEqual(levels);
        expect(eos.showPath()).toBe(weekly);
        expect(eos.saves()).toBe(0);
        expect(await snapshotFolder(workspace.showFolder)).toEqual(folder);
      },
    };
  }
  // The run ended as an ordinary run of the set of three does.
  async function expectOrdinary(result: ScriptResult, eos: FakeEos) {
    const usual = await ordinary();
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(songLines(result.stdout)).toEqual(usual.songs);
    expect(songLines(result.stdout)).toHaveLength(3);
    expect(eos.levels()).toEqual(usual.levels);
    expect(eos.saves()).toBe(1);
  }

  it('writes nothing, says in one line that no playlist carries the date and to run again with --playlist, exit 1, and lists every playlist of ProPresenter as the flag to type; --playlist then names the one to use, by the shared name rule', async () => {
    const { eos, pro, runWith, expectUntouched } = await staged((pro) => pro.renamePlaylist(NOVEMBER_15, 'Next Sunday'));

    const asked = await runWith();

    expect(problemLine(asked)).toBe(`The lights step is not done: ProPresenter has no playlist with "November 15, 2026" in its name. ${AGAIN}`);
    expect(asked.code).toBe(1);
    expect(asked.stdout).toBe(asFlags(SESSION_PLAYLISTS.map((name) => (name === 'November 15, 2026' ? 'Next Sunday' : name))));
    await expectUntouched();
    // No playlist's items were read, and no picture asked for.
    expect(pro.requests.map(({ path }) => path)).toEqual(['/v1/playlists']);

    const answered = await runWith('--playlist', ' next  sunday');

    await expectOrdinary(answered, eos);
  });

  it('writes nothing, says in one line that more than one playlist carries the date, exit 1, and lists those playlists and no other; --playlist then picks one of the two by its whole name', async () => {
    const { eos, pro, runWith, expectUntouched } = await staged((pro) => pro.renamePlaylist(NOVEMBER_8, 'Evening - november 15,  2026'));

    const asked = await runWith();

    expect(problemLine(asked)).toBe(`The lights step is not done: ProPresenter has more than one playlist with "November 15, 2026" in its name. ${AGAIN}`);
    expect(asked.code).toBe(1);
    expect(asked.stdout).toBe(asFlags(['Evening - november 15,  2026', 'November 15, 2026']));
    await expectUntouched();
    expect(pro.requests.map(({ path }) => path)).toEqual(['/v1/playlists']);

    const answered = await runWith('--playlist', 'November 15, 2026');

    await expectOrdinary(answered, eos);
  });

  it('writes nothing, names the playlist in one line, exit 1, and lists every playlist, when --playlist names one ProPresenter does not have: a part of a name is no name', async () => {
    const { runWith, expectUntouched } = await staged(() => {});

    const result = await runWith('--playlist', 'November 15');

    expect(problemLine(result)).toBe(`The lights step is not done: ProPresenter has no playlist named "November 15". ${AGAIN}`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe(asFlags(SESSION_PLAYLISTS));
    await expectUntouched();
  });

  it('writes nothing and says in one line to rename one, exit 1, when two playlists have the name --playlist gives, which the flag cannot tell apart', async () => {
    const { runWith, expectUntouched } = await staged((pro) => pro.renamePlaylist(NOVEMBER_8, 'NOVEMBER 15,  2026'));

    const result = await runWith('--playlist', 'November 15, 2026');

    expect(problemLine(result)).toBe('The lights step is not done: ProPresenter has more than one playlist named "November 15, 2026". Rename one in ProPresenter, then run the lights step again.');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe(asFlags(['NOVEMBER 15,  2026', 'November 15, 2026']));
    await expectUntouched();
  });

  it('does not look for the date with --playlist: the set of another Sunday takes its colours from the playlist named, and its song the playlist does not link keeps the template colour without stopping the other', async () => {
    const { workspace, eos, config } = await withShowOpen(TWO_SONGS, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();

    const result = await run(['--lights', '--date', TWO_SONGS, ...lightsPaths(workspace, config), '--playlist', 'November 15, 2026']);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout)).toEqual([{ position: 1, title: 'Trust In God', cue: '1/1', why: 'no presentation or playlist item of its name in the playlist "November 15, 2026"' }]);
    // This Is Amazing Grace, song 2 of this set, takes the tan of its rock.
    const [grace, ...others] = songLines(result.stdout);
    expect(others).toEqual([]);
    expect([grace!.position, grace!.title, grace!.cue, grace!.file]).toEqual([2, 'This Is Amazing Grace', '1/11', 'OceanWaves_01_4K.mp4']);
    expect(grace!.hue).toBeGreaterThanOrEqual(20);
    expect(grace!.hue).toBeLessThanOrEqual(50);
    const levels = eos.levels();
    for (const channel of SIX) expectColour(levels['11']![channel], colourOf(grace!.hue), `cue 11 channel ${channel}`);
    expect(levels['1']).toEqual(before['1']);
    expect(eos.saves()).toBe(1);
  });
});

describe('pnpm build-set --lights, a command line command Eos rejects', { timeout: 30_000 }, () => {
  it('writes nothing and quotes the command line in one line, exit 1, when Eos rejects the first, a Go To Cue of the reads', async () => {
    const { eos, result, before } = await threePictures(({ eos }) => eos.rejectCommands());

    expect(problemLine(result)).toBe(
      'The lights step is not done: Eos rejected the command "Go_To_Cue 1 / 1 Time 0#", and its command line reads "LIVE: Cue   : Go To Cue 1 / 1 Time 0 - Error: Syntax Error".',
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(writes(eos)).toEqual([['/eos/newcmd', 'Go_To_Cue 1 / 1 Time 0#']]);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.levels()).toEqual(before);
    expect(eos.saves()).toBe(0);
  });

  it('does not save and says in one line that the open show is changed, exit 1, when Eos rejects a Record Only, after the labels', async () => {
    const { eos, result, before } = await threePictures(({ eos }) => eos.rejectCommands(/Record_Only/));

    expect(problemLine(result)).toBe(
      'The lights step is not done: Eos rejected the command "Chan 1 Thru 3 + 16 Thru 18 Record_Only Cue 1 / 1#", and its command line reads "LIVE: Cue  1 : Chan 1 Thru 3 + 16 Thru 18 Record Only Cue 1 / 1 - Error: Syntax Error". The open show is changed and not saved: open the weekly show file again without saving, then run the lights step again.',
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
    expect(eos.levels()).toEqual(before);
    expect(eos.received.filter((message) => message.address.startsWith('/eos/key/'))).toEqual([]);
    expect(eos.saves()).toBe(0);
  });
});

describe('pnpm build-set --lights, a show that is not saved', { timeout: 60_000 }, () => {
  it('says in one line that the song cues are labelled and coloured and Eos did not say it saved, exit 1, and leaves no key held, when no saved event comes within the time limit', async () => {
    // The time limit for the saved event is 10 seconds; EOS_TIMEOUT_MS makes it short for the test.
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    eos.holdSaves();

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { EOS_TIMEOUT_MS: '400' });

    expect(problemLine(result)).toBe(
      'The lights step is not done: the song cues are labelled and coloured in the open show, but Eos did not say it saved the show. Save the show by hand in ETCnomad.',
    );
    expect(result.code).toBe(1);
    expect(songLines(result.stdout).map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [1, 'This Is Amazing Grace', '1/1'],
      [2, 'Yes and Amen', '1/11'],
      [3, 'I Speak Jesus', '1/22'],
    ]);
    expect(result.stdout.split('\n')).toHaveLength(4);
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
    expect(eos.levels()['22']).not.toEqual(before['22']);
    const keys = eos.received.filter((message) => message.address.startsWith('/eos/key/')).map((message) => [message.address, ...message.args]);
    expect(keys.at(-1)).toEqual(['/eos/key/shift', 0]);
    expect(keys.filter(([address]) => address === '/eos/key/update').at(-1)).toEqual(['/eos/key/update', 0]);
  });

  it('sends no save and no colour and says in one line which cue did not take its label, exit 1, when a label does not read back within the time limit', async () => {
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW, twoPictures);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    eos.holdLabels();

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { EOS_TIMEOUT_MS: '400' });

    expect(problemLine(result)).toBe(
      'The lights step is not done: Eos did not take the label of cue 1/1 (This Is Amazing Grace) and cue 1/11 (Yes and Amen), so the show is not saved.',
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.received.filter((message) => message.address.startsWith('/eos/key/') || message.address.startsWith('/eos/chan/'))).toEqual([]);
    expect(eos.saves()).toBe(0);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.levels()).toEqual(before);
  });

  it('records no colour, sends no save and says in one line which channels did not take their colour and that the open show is changed, exit 1, when a colour does not read back within the time limit', async () => {
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    eos.holdColours();

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { EOS_TIMEOUT_MS: '400' });

    expect(problemLine(result)).toBe(
      'The lights step is not done: Eos did not take the colour of channels 1, 2, 3, 16, 17 and 18 for cue 1/1. The open show is changed and not saved: open the weekly show file again without saving, then run the lights step again.',
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(writes(eos).filter(([address, text]) => address === '/eos/newcmd' && String(text).includes('Record_Only'))).toEqual([]);
    expect(eos.received.filter((message) => message.address.startsWith('/eos/key/'))).toEqual([]);
    expect(eos.levels()).toEqual(before);
    expect(eos.saves()).toBe(0);
  });
});

// The Mac the producer picked for the lights (setlist-controller#105). With two or more Macs in the eos section's
// "hosts", the lights step talks to the Mac kept for its connections config in lights-picks.json in the settings
// folder, by the name rule, or to the first Mac with no pick kept or a stale one, as the server does
// (setlist-controller#104). With one Mac it talks to it and reads no pick. It never writes the store. The summary names
// the Mac in the line before the saved show file, and each problem line that speaks of Eos names it, only for a Mac
// that has a name.
describe('pnpm build-set --lights, the Mac the producer picked', { timeout: 60_000 }, () => {
  const pickOf = (mac: string) => (config: string) => `${JSON.stringify({ picks: { [config]: mac } }, null, 2)}\n`;

  // A stage for the set of three songs with pictures: its weekly show open on one fake Eos per Mac, each holding the
  // template's levels, a fake ProPresenter, and a connections config in the workspace. "two" lists two Macs in "hosts",
  // the iMac first and the Production Mac second; "host" gives the one Mac in the "host" form. `refusing` is the Mac
  // whose fake refuses the connection. `prepare` changes each fake once its weekly show is open, given the fake and its
  // place in "hosts". With `weekly` false the show folder holds the template show file and no weekly show file, so the
  // run makes one. HOME is a folder of the stage's own,
  // whose settings folder holds lights-picks.json as `picks` writes it for the config, when given. After the run, the
  // settings folder is byte for byte as it was: the lights step never writes the store.
  async function pickedRun({
    macs = 'two',
    picks,
    refusing,
    prepare = () => {},
    weekly: hasWeekly = true,
  }: {
    macs?: 'two' | 'host';
    picks?: (config: string) => string;
    refusing?: number;
    prepare?: (eos: FakeEos, at: number) => void;
    weekly?: boolean;
  } = {}) {
    const workspace = stage();
    const weekly = hasWeekly
      ? await addWeeklyShow(workspace, THREE_PICTURES, '2026-10-15 20-00-00', showBytes('the weekly show file'))
      : await addTemplateShow(workspace, '2026-11-10 09-00-00', showBytes('the template show file'));
    const eoses: FakeEos[] = [];
    for (let at = 0; at < (macs === 'two' ? 2 : 1); at += 1) {
      const eos = await startFakeEos({ refusing: refusing === at });
      fakes.push(eos);
      eos.setShow(CHURCH_SHOW);
      eos.setShowPath(weekly);
      eos.setLevels(TEMPLATE_LEVELS);
      prepare(eos, at);
      eoses.push(eos);
    }
    const pro = await startFakeProPresenter();
    fakes.push(pro);
    pro.serveNovember12();
    const [first, second] = eoses as [FakeEos, FakeEos | undefined];
    const eos =
      second === undefined
        ? { host: '127.0.0.1', port: first.port, cueList: 1 }
        : { hosts: [{ name: 'iMac', host: '127.0.0.1', port: first.port }, { name: 'Production Mac', host: '127.0.0.1', port: second.port }], cueList: 1 };
    const config = join(workspace.dir, `connections two Macs ${stages}.json`);
    await writeFile(config, `${JSON.stringify({ targets: { eos, propresenter: { host: '127.0.0.1', port: pro.port } } }, null, 2)}\n`);
    const home = join(workspace.dir, `home ${stages}`);
    const settings = join(home, 'Library', 'Application Support', 'setlist-controller');
    await mkdir(settings, { recursive: true });
    if (picks !== undefined) await writeFile(join(settings, 'lights-picks.json'), picks(config));
    const before = await snapshotFolder(settings);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { HOME: home });

    expect(await snapshotFolder(settings)).toEqual(before);
    return { result, first, second: second!, config, store: join(settings, 'lights-picks.json') };
  }

  // The run wrote to `eos` as the ordinary run wrote to its one fake: the three titles on the song cues, each song cue
  // and the cue after the last with the ordinary run's colours, one save, and the songs' lines; and sent `other`
  // nothing, with no connection taken.
  async function expectWrittenTo(eos: FakeEos, other: FakeEos | undefined, result: ScriptResult): Promise<void> {
    const ordinaryEnd = await ordinary();
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues()).toEqual(ordinaryEnd.eos.cues());
    expect(eos.cues().map(({ label }) => label)).toEqual(['Walk-in', 'This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus', 'Closing', 'Meet and greet', 'Speaker', 'Walk-out']);
    expect(eos.levels()).toEqual(ordinaryEnd.levels);
    expect(eos.saves()).toBe(1);
    expect(songLines(result.stdout)).toEqual(ordinaryEnd.songs);
    if (other !== undefined) {
      expect(other.accepted()).toBe(0);
      expect(other.received).toEqual([]);
      expect(other.saves()).toBe(0);
    }
  }

  it.each([
    { name: 'as kept', kept: 'Production Mac' },
    { name: 'by the name rule, in another letter case and spacing', kept: ' production  MAC ' },
  ])('labels, colours and saves on the second Mac only, with its pick kept for the config $name', async ({ kept }) => {
    const { result, first, second } = await pickedRun({ picks: pickOf(kept) });

    await expectWrittenTo(second, first, result);
  });

  it.each([
    { name: 'no store file', picks: undefined },
    { name: 'a store that keeps a pick for another connections config only', picks: () => `${JSON.stringify({ picks: { '/Users/nick/elsewhere/connections-dev.json': 'Production Mac' } })}\n` },
    { name: 'a stale pick, a name no Mac in "hosts" has', picks: pickOf('Old Mac') },
  ])('labels, colours and saves on the first Mac only, and prints nothing more, with $name', async ({ picks }) => {
    const { result, first, second } = await pickedRun({ picks });

    await expectWrittenTo(first, second, result);
  });

  it.each([
    { name: 'is not JSON', picks: () => '{ "picks": ' },
    { name: 'has no "picks" object', picks: () => '[]\n' },
  ])('labels, colours and saves on the first Mac only, and says so in one line before the songs, with a store that $name', async ({ picks }) => {
    const { result, first, second, store } = await pickedRun({ picks });

    await expectWrittenTo(first, second, result);
    const [line, ...rest] = result.stdout.split('\n');
    expect(line).toBe(`Warning: the Mac picked for the lights cannot be read from ${store}, so the lights step uses the first Mac, iMac.`);
    expect(rest).toHaveLength(6);
    expect(rest.join('\n')).not.toContain('Warning: ');
  });

  it('says that the kept pick cannot be read when the first Mac it then uses does not answer', async () => {
    const { result, first, store } = await pickedRun({ picks: () => '{ "picks": ', refusing: 0 });

    expect(problemLine(result)).toBe(`The lights step is not done: Eos on iMac at 127.0.0.1:${first.port} did not answer.`);
    expect(result.stdout).toBe(`Warning: the Mac picked for the lights cannot be read from ${store}, so the lights step uses the first Mac, iMac.\n`);
  });

  it('names the Mac it wrote to and its address in the line before the saved show file, the picked one and with no pick the first', async () => {
    const picked = await pickedRun({ picks: pickOf('Production Mac') });
    expect(picked.result.code).toBe(0);
    expect(picked.result.stdout.split('\n')).toHaveLength(6);
    expect(picked.result.stdout.split('\n').slice(3)).toEqual([`Eos on Production Mac at 127.0.0.1:${picked.second.port} saved the show:`, picked.second.showPath(), '']);

    const first = await pickedRun();
    expect(first.result.code).toBe(0);
    expect(first.result.stdout.split('\n').slice(3)).toEqual([`Eos on iMac at 127.0.0.1:${first.first.port} saved the show:`, first.first.showPath(), '']);
  });

  it('names the picked Mac in the one problem line when it does not answer, exit 1, and does not try the first', async () => {
    const { result, first, second } = await pickedRun({ picks: pickOf('Production Mac'), refusing: 1 });

    expect(problemLine(result)).toBe(`The lights step is not done: Eos on Production Mac at 127.0.0.1:${second.port} did not answer.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(first.accepted()).toBe(0);
    expect(first.received).toEqual([]);
  });

  // Every problem line that speaks of Eos names the picked Mac and its address in place of the bare word, as the epic's
  // Implementation Decisions ask of the lights step's problem lines (setlist-controller#98).
  const ANOTHER_SHOW = '/Users/nick/Documents/ETC/Another show.esf3d';
  it.each([
    {
      name: 'another show is open on it',
      prepare: (eos: FakeEos) => eos.setShowPath(ANOTHER_SHOW),
      line: (mac: string) => `the show open in ${mac} is ${ANOTHER_SHOW}, not the weekly show file for 2026-11-15. Open the weekly show file, then run the lights step again.`,
    },
    {
      name: 'its command line does not read LIVE',
      prepare: (eos: FakeEos) => eos.setCommandLine('BLIND: Cue  1 / : Cue 1 / Back From First Wrap #'),
      line: (mac: string) => `the command line in ${mac} does not read LIVE, it reads "BLIND: Cue  1 / : Cue 1 / Back From First Wrap #". Put Eos in Live, then run the lights step again.`,
    },
    {
      name: 'it rejects the first command',
      prepare: (eos: FakeEos) => eos.rejectCommands(),
      line: (mac: string) => `${mac} rejected the command "Go_To_Cue 1 / 1 Time 0#", and its command line reads "LIVE: Cue   : Go To Cue 1 / 1 Time 0 - Error: Syntax Error".`,
    },
  ])('names the picked Mac and its address in the one problem line when $name, exit 1, and does not try the first', async ({ prepare, line }) => {
    const { result, first, second } = await pickedRun({ picks: pickOf('Production Mac'), prepare: (eos, at) => (at === 1 ? prepare(eos) : undefined) });

    expect(problemLine(result)).toBe(`The lights step is not done: ${line(`Eos on Production Mac at 127.0.0.1:${second.port}`)}`);
    expect(result.code).toBe(1);
    expect(second.saves()).toBe(0);
    expect(first.accepted()).toBe(0);
    expect(first.received).toEqual([]);
  });

  it('names the picked Mac and its address in the one problem line when the weekly show file was made just now, exit 1', async () => {
    const { result, first, second } = await pickedRun({ picks: pickOf('Production Mac'), weekly: false });

    expect(problemLine(result)).toBe(
      `The lights step is not done: the weekly show file for 2026-11-15 was made just now, so it is not the show open in Eos on Production Mac at 127.0.0.1:${second.port}. Open it, then run the lights step again.`,
    );
    expect(result.code).toBe(1);
    expect(first.accepted()).toBe(0);
    expect(second.accepted()).toBe(0);
  });

  // A line about the cue list or a song's chain says whose open show it read, since the fix is in that Mac's show.
  it.each([
    {
      name: 'its cue list has no cue labelled "Song 1"',
      show: CHURCH_SHOW.map((cue) => (cue.number === '1' ? { ...cue, label: 'Opener' } : cue)),
      line: 'cue list 1 has no cue labelled "Song 1" (song 1, This Is Amazing Grace).',
    },
    {
      name: "a song's chain runs on into the next song's cue",
      show: CHURCH_SHOW.map((cue) => (cue.number === '11' ? { ...cue, follow: 3000 } : cue)),
      line: "the chain of cue 1/11 (song 2, Yes and Amen) runs on into cue 1/22, the cue of song 3, I Speak Jesus. A song's chain has to end before another song's cue.",
    },
    {
      name: 'a song cue runs on by a link to a cue in another cue list',
      show: CHURCH_SHOW.map((cue) => (cue.number === '22' ? { ...cue, follow: 3000, link: '99/1' } : cue)),
      line: 'cue 1/22 (song 3, I Speak Jesus) runs on by a link to "99/1", which is no cue of cue list 1.',
    },
  ])('names the picked Mac and its address at the head of the one problem line when $name, exit 1, and writes nothing', async ({ show, line }) => {
    const { result, first, second } = await pickedRun({ picks: pickOf('Production Mac'), prepare: (eos, at) => (at === 1 ? eos.setShow(show) : undefined) });

    expect(problemLine(result)).toBe(`The lights step is not done: in the show open in Eos on Production Mac at 127.0.0.1:${second.port}, ${line}`);
    expect(result.code).toBe(1);
    expect(writes(second)).toEqual([]);
    expect(second.saves()).toBe(0);
    expect(first.accepted()).toBe(0);
  });

  it('behaves as before with a "host" config and a pick kept for it: writes to its Eos and names no Mac', async () => {
    const { result, first } = await pickedRun({ macs: 'host', picks: pickOf('Production Mac') });

    await expectWrittenTo(first, undefined, result);
    expect(result.stdout.split('\n')).toHaveLength(5);
    expect(result.stdout).not.toContain('Eos on');
  });

  it('says Eos at its address did not answer, word for word as before, with a "host" config and a pick kept for it', async () => {
    const { result, first } = await pickedRun({ macs: 'host', picks: pickOf('Production Mac'), refusing: 0 });

    expect(problemLine(result)).toBe(`The lights step is not done: Eos at 127.0.0.1:${first.port} did not answer.`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
  });
});
