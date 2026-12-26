import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHURCH_SHOW } from './fake-eos.ts';
import { addShowFile, addTemplateShow, addWeeklyShow, lightsPaths, snapshotFolder, type Workspace } from './set-builder-harness.ts';
import {
  BACK,
  churchShowWith,
  colourOf,
  copyCommands,
  expectColour,
  fakeEos,
  fiveSongs,
  fourLastUnlinked,
  fourSongs,
  FRONT,
  ONE_PICTURE,
  oneTitleTwice,
  onShow,
  problemLine,
  run,
  secondRun,
  shared,
  showBytes,
  SIX,
  songLines,
  stage,
  stateOf,
  TEMPLATE_LEVELS,
  templateLines,
  THREE_PICTURES,
  threePictures,
  titlesInSet,
  twoPictures,
  useLightsWorkspace,
  withShowOpen,
  writes,
} from './set-builder-lights-harness.ts';

// The lights mode of the set builder, `pnpm build-set --lights` (test/set-builder-lights-harness.ts): a run on the
// newest weekly show file, a second run on the show it saved, and a set with more songs than song cues.

useLightsWorkspace();

describe('pnpm build-set --lights, with the newest weekly show file open in Eos', { timeout: 60_000 }, () => {
  it("labels the cue of each song with its title and gives the six colour lights in it the hue of the song's picture at saturation 80, records the template's colour back into the first cue after the last song cue, changes no intensity, no other channel and no other cue, saves, and prints each song with its cue, its colour and its background file, then the saved show file", async () => {
    expect(await titlesInSet(THREE_PICTURES)).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);

    const { result, songs, levels, before, eos, workspace, weekly } = await threePictures();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues()).toEqual([
      { number: '0.5', label: 'Walk-in' },
      { number: '1', label: 'This Is Amazing Grace' },
      { number: '11', label: 'Yes and Amen' },
      { number: '22', label: 'I Speak Jesus' },
      { number: '35', label: 'Closing' },
      { number: '36', label: 'Meet and greet' },
      { number: '37', label: 'Speaker' },
      { number: '38', label: 'Walk-out' },
    ]);
    // Each song's line: its number, its title, its cue, its colour and the label of its presentation's first slide.
    expect(songs.map(({ position, title, cue, file }) => [position, title, cue, file])).toEqual([
      [1, 'This Is Amazing Grace', '1/1', 'OceanWaves_01_4K.mp4'],
      [2, 'Yes and Amen', '1/11', 'Blossom_01_4K.mp4'],
      [3, 'I Speak Jesus', '1/22', 'CityRain_09_4K.mp4'],
    ]);
    // Each hue is the colour its picture shows: tan rock, pink flowers, and the little colour of a grey city in rain.
    const [grace, amen, jesus] = songs.map(({ hue }) => hue);
    expect(grace).toBeGreaterThanOrEqual(20);
    expect(grace).toBeLessThanOrEqual(50);
    expect(amen! >= 350 || amen! <= 20, String(amen)).toBe(true);
    expect(jesus).toBeGreaterThanOrEqual(15);
    expect(jesus).toBeLessThanOrEqual(45);
    // Each song cue holds, on the six, the hue its line prints at saturation 80 and full value, and the line's red,
    // green and blue are that colour in whole percentages. Its intensities and its other channels are the template's.
    for (const [at, cue] of ['1', '11', '22'].entries()) {
      const colour = colourOf(songs[at]!.hue);
      expect(songs[at]!.rgb).toEqual(colour.map(Math.round));
      expect(Math.max(...colour)).toBe(100);
      expect(Math.min(...colour)).toBeCloseTo(20, 6);
      for (const channel of SIX) {
        expectColour(levels[cue]![channel], colour, `cue ${cue} channel ${channel}`);
        expect(levels[cue]![channel]!.intensity).toBe(before[cue]![channel]!.intensity);
        expect(before[cue]![channel]!.intensity).toBeGreaterThan(0);
      }
      for (const channel of [4, 5, 24]) expect(levels[cue]![channel]).toEqual(before[cue]![channel]);
    }
    // The first cue after the last song cue holds the template's colours, one on channels 1 to 3 and another on 16 to
    // 18, though the cue before it now holds song 3's: they are its own. Every other cue is as it was.
    for (const channel of SIX) expect(levels['35']![channel]!.colour).toEqual(channel < 4 ? FRONT : BACK);
    for (const cue of ['0.5', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    // Of what Eos received, nothing sets an intensity or names a channel that is not one of the six, and the only
    // command line commands go to a cue or record the six into one.
    const sent = writes(eos);
    for (const [address, ...args] of sent) {
      if (String(address).startsWith('/eos/chan/')) expect(address).toMatch(/^\/eos\/chan\/(1|2|3|16|17|18)\/param\/red\/green\/blue$/);
      else if (address === '/eos/newcmd') expect(args[0]).toMatch(/^(Go_To_Cue 1 \/ (1|11|22|35) Time 0|Chan 1 Thru 3 \+ 16 Thru 18 Record_Only Cue 1 \/ (1|11|22|35))#$/);
      else if (address === '/eos/cmd') expect(args).toEqual(['Enter']);
      else expect(String(address)).toMatch(/^\/eos\/(set\/cue\/1\/(1|11|22)\/label|key\/(shift|update))$/);
    }
    expect(sent.filter(([address]) => String(address).startsWith('/eos/set/')).toSorted()).toEqual([
      ['/eos/set/cue/1/1/label', 'This Is Amazing Grace'],
      ['/eos/set/cue/1/11/label', 'Yes and Amen'],
      ['/eos/set/cue/1/22/label', 'I Speak Jesus'],
    ]);
    expect(eos.saves()).toBe(1);
    const saved = eos.showPath() ?? '';
    // The save made a new file of the weekly show: not the file that was open, and not the path the saved event carries.
    expect(saved).toMatch(new RegExp(`^${workspace.showFolder}/Church Sunday 2026-11-15 \\d{4}-\\d{2}-\\d{2} \\d{2}-\\d{2}-\\d{2}\\.esf3d$`));
    expect(saved).not.toBe(weekly);
    expect(result.stdout.split('\n')).toHaveLength(5);
    expect(result.stdout.split('\n').slice(3)).toEqual([saved, '']);
    expect(result.stdout).not.toContain(join(workspace.showFolder, 'Church Sunday 2026-11-15.esf3d'));
  });

  // The tests give the mode a save with no key gap (EOS_KEY_GAP_MS), so this one runs it with the gap of a real Eos.
  it("waits half a second between a save's key messages when no test setting replaces the gap: Shift down, Update down, Update up and Shift up, each 500 ms after the one before, or later", async () => {
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], { EOS_KEY_GAP_MS: '' });

    const keys = eos.received.flatMap((message, at) => (/^\/eos\/key\/(shift|update)$/.test(message.address) ? [{ message, time: eos.arrivals[at]! }] : []));
    expect(keys.map(({ message }) => [message.address, message.args[0]])).toEqual([
      ['/eos/key/shift', 1],
      ['/eos/key/update', 1],
      ['/eos/key/update', 0],
      ['/eos/key/shift', 0],
    ]);
    const gaps = keys.slice(1).map(({ time }, at) => time - keys[at]!.time);
    for (const gap of gaps) expect(gap, `the gaps in ms: ${gaps.map(Math.round).join(', ')}`).toBeGreaterThanOrEqual(490);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.saves()).toBe(1);
  });

  it('records and saves on an Eos that keeps a level to a thousandth, where a colour does not read back as the float sent: each song cue holds its colour to that thousandth', async () => {
    const { result, songs, levels, eos } = await threePictures(({ eos }) => eos.roundColours());

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    // The run set a level a thousandth does not hold: without one, this Eos would read every float back as sent.
    const thousandth = (level: number) => Math.fround(Math.round(level * 1000) / 1000);
    const set = writes(eos).flatMap(([address, ...parts]) => (String(address).startsWith('/eos/chan/') ? (parts as number[]) : []));
    expect(set.some((level) => thousandth(level) !== level)).toBe(true);
    expect(songs).toHaveLength(3);
    for (const [at, cue] of ['1', '11', '22'].entries()) {
      const colour = colourOf(songs[at]!.hue).map(thousandth);
      for (const channel of SIX) expect(levels[cue]![channel]!.colour, `cue ${cue} channel ${channel}`).toEqual(colour);
    }
    for (const channel of SIX) expect(levels['35']![channel]!.colour).toEqual(channel < 4 ? FRONT : BACK);
    expect(eos.saves()).toBe(1);
  });

  it('writes no file: with an older weekly show file and the template beside the open one, the show folder is as it was', async () => {
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
    await addWeeklyShow(workspace, THREE_PICTURES, '2026-10-14 09-00-00', showBytes('an older weekly show file'));
    await addTemplateShow(workspace, '2026-11-10 09-00-00', showBytes('the template show file'));
    const before = await snapshotFolder(workspace.showFolder);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.saves()).toBe(1);
    expect(await snapshotFolder(workspace.showFolder)).toEqual(before);
  });

  it('matches the newest weekly show file when its name on disk differs only in capitals, keeps its on-disk name, and writes to it when open in Eos', async () => {
    const workspace = stage();
    await addWeeklyShow(workspace, THREE_PICTURES, '2026-10-15 20-00-00', showBytes('an older weekly show file'));
    const newest = await addShowFile(workspace, `church sunday ${THREE_PICTURES}`, '2026-10-16 08-30-00', showBytes('the newer weekly show file in lower case'));
    const { eos, config } = await fakeEos(workspace);
    eos.setShow(CHURCH_SHOW);
    eos.setShowPath(newest);
    eos.setLevels(TEMPLATE_LEVELS);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
    expect(eos.saves()).toBe(1);
    expect(eos.showPath()).toMatch(new RegExp(`^${workspace.showFolder}/church sunday ${THREE_PICTURES} \\d{4}-\\d{2}-\\d{2} \\d{2}-\\d{2}-\\d{2}\\.esf3d$`));
  });

  it('gives the same end state with Record Confirm on, as the template has it, and with it off', async () => {
    const on = await threePictures();
    const off = await threePictures(({ eos }) => eos.setRecordConfirm(false));

    for (const { result } of [on, off]) {
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
    }
    // With it on, each of the four Record Only commands got its Enter; with it off, none was sent.
    expect(writes(on.eos).filter(([address]) => address === '/eos/cmd')).toHaveLength(4);
    expect(writes(off.eos).filter(([address]) => address === '/eos/cmd')).toEqual([]);
    expect(off.levels).toEqual(on.levels);
    expect(off.levels).not.toEqual(off.before);
    expect(off.songs).toEqual(on.songs);
    expect(off.eos.cues()).toEqual(on.eos.cues());
    expect(off.eos.saves()).toBe(1);
  });

  it('finds the playlist when the date is its whole name, and when the date is part of a longer name', async () => {
    const whole = await threePictures();
    const part = await threePictures(({ pro }) => pro.renamePlaylist('5B02A251-921A-440A-A0C6-9FA5FF8C1A1A', 'Series Two - November 15, 2026'));

    for (const { result, songs } of [whole, part]) {
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(songs.map(({ file }) => file)).toEqual(['OceanWaves_01_4K.mp4', 'Blossom_01_4K.mp4', 'CityRain_09_4K.mp4']);
    }
    expect(part.songs).toEqual(whole.songs);
    expect(part.levels).toEqual(whole.levels);
  });

  it("gives a picture whose mean is close to white its water's hue: Ancient Gates is teal, and the next cue keeps the template's colour", async () => {
    const { workspace, eos, config } = await withShowOpen(ONE_PICTURE, CHURCH_SHOW);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    expect(await titlesInSet(ONE_PICTURE)).toEqual(['Ancient Gates']);

    const result = await run(['--lights', '--date', ONE_PICTURE, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const [song, ...others] = songLines(result.stdout);
    expect(others).toEqual([]);
    expect([song!.position, song!.title, song!.cue, song!.file]).toEqual([1, 'Ancient Gates', '1/1', 'TheCove_10_4K.mp4']);
    // Dark teal water under white surf: the mean of the picture is hue 358 at 3% saturation, close to white.
    expect(song!.hue).toBeGreaterThanOrEqual(170);
    expect(song!.hue).toBeLessThanOrEqual(200);
    const levels = eos.levels();
    for (const channel of SIX) expectColour(levels['1']![channel], colourOf(song!.hue), `channel ${channel}`);
    // Cue 11, the Song 2 cue this set has no song for, is the first cue after the last song cue: it holds the template's
    // colour as its own, and keeps its label.
    for (const cue of ['0.5', '11', '22', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    expect(eos.cues().map(({ label }) => label)).toEqual(['Walk-in', 'Ancient Gates', 'Song 2', 'Song 3', 'Closing', 'Meet and greet', 'Speaker', 'Walk-out']);
  });

  it('leaves the cue of a song the set does not have alone: a set of two songs keeps the label Song 3, and its colours', async () => {
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW, twoPictures);
    eos.setLevels(TEMPLATE_LEVELS);
    const before = eos.levels();
    expect(await titlesInSet(THREE_PICTURES, twoPictures(shared))).toEqual(['This Is Amazing Grace', 'Yes and Amen']);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().map(({ number, label }) => [number, label])).toEqual([
      ['0.5', 'Walk-in'],
      ['1', 'This Is Amazing Grace'],
      ['11', 'Yes and Amen'],
      ['22', 'Song 3'],
      ['35', 'Closing'],
      ['36', 'Meet and greet'],
      ['37', 'Speaker'],
      ['38', 'Walk-out'],
    ]);
    expect(songLines(result.stdout).map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [1, 'This Is Amazing Grace', '1/1'],
      [2, 'Yes and Amen', '1/11'],
    ]);
    expect(result.stdout.split('\n').slice(2)).toEqual([eos.showPath(), '']);
    const levels = eos.levels();
    for (const cue of ['22', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    expect(levels['11']).not.toEqual(before['11']);
    // Nothing set the label of cue 22, and no cue was copied: the show holds the eight cues it had.
    expect(writes(eos).filter(([address]) => String(address).startsWith('/eos/set/')).map(([address]) => address)).toEqual(['/eos/set/cue/1/1/label', '/eos/set/cue/1/11/label']);
    expect(copyCommands(eos)).toEqual([]);
    expect(eos.cues()).toHaveLength(8);
  });

  it('finds a song cue by the shared name rule, in any letter case and spacing, and takes the first when two cues carry the label', async () => {
    const show = [
      { number: '1', label: ' song  1 ' },
      { number: '2', label: 'Song 1' },
      { number: '3', label: 'Song 2 reprise' },
      { number: '4.5', label: 'SONG 2' },
    ];
    const { workspace, eos, config } = await withShowOpen(THREE_PICTURES, show, twoPictures);

    const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().map(({ number, label }) => [number, label])).toEqual([
      ['1', 'This Is Amazing Grace'],
      ['2', 'Song 1'],
      ['3', 'Song 2 reprise'],
      ['4.5', 'Yes and Amen'],
    ]);
    expect(songLines(result.stdout).map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [1, 'This Is Amazing Grace', '1/1'],
      [2, 'Yes and Amen', '1/4.5'],
    ]);
  });
});
// A second run finds each song's cue by its title, since no cue reads "Song 1" any more, and ends in the state the first
// run left (setlist-controller#503).
describe('pnpm build-set --lights, a second run on the weekly show file the first run saved', { timeout: 60_000 }, () => {
  it.each([
    { name: 'the set of three', sets: (workspace: Workspace) => workspace, cues: ['1/1', '1/11', '1/22'], song3: 'I Speak Jesus' },
    { name: 'the set of two, whose third song cue keeps its label Song 3 and its levels through both runs', sets: twoPictures, cues: ['1/1', '1/11'], song3: 'Song 3' },
  ])('copies no cue and ends with the cues, the labels and the levels of the first run, prints the same song lines, and saves again, exit 0, with $name', async ({ sets, cues, song3 }) => {
    const { eos, before, lights } = await onShow(sets);

    const first = await lights();
    const afterFirst = stateOf(eos);
    const saved = eos.showPath();
    const second = await secondRun(eos, lights);

    for (const result of [first, second]) {
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
    }
    expect(eos.cues()).toEqual(afterFirst.cues);
    expect(eos.cues().map(({ number, label }) => [number, label]).slice(1, 4)).toEqual([['1', 'This Is Amazing Grace'], ['11', 'Yes and Amen'], ['22', song3]]);
    expect(eos.levels()).toEqual(afterFirst.levels);
    expect(eos.levels()).not.toEqual(before);
    if (song3 === 'Song 3') expect(eos.levels()['22']).toEqual(before['22']);
    expect(songLines(second.stdout)).toEqual(songLines(first.stdout));
    expect(songLines(second.stdout).map(({ cue }) => cue)).toEqual(cues);
    expect(copyCommands(eos)).toEqual([]);
    // The second run saved the show it had open, the file the first save made, as a newer file.
    expect(eos.saves()).toBe(2);
    expect(eos.showPath()).not.toBe(saved);
    expect(second.stdout.split('\n').at(-2)).toBe(eos.showPath());
  });

  it('gives two songs of one title a cue each on a second run too: song 1 keeps cue 1/1 and song 2 cue 1/11, since a cue is one song\'s', async () => {
    expect(await titlesInSet(THREE_PICTURES, oneTitleTwice(shared))).toEqual(['This Is Amazing Grace', 'This Is Amazing Grace']);
    const { eos, lights } = await onShow(oneTitleTwice);

    const first = await lights();
    const afterFirst = stateOf(eos);
    const second = await secondRun(eos, lights);

    for (const result of [first, second]) {
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
      expect(songLines(result.stdout).map(({ position, title, cue }) => [position, title, cue])).toEqual([
        [1, 'This Is Amazing Grace', '1/1'],
        [2, 'This Is Amazing Grace', '1/11'],
      ]);
    }
    expect(eos.cues().map(({ label }) => label)).toEqual(['Walk-in', 'This Is Amazing Grace', 'This Is Amazing Grace', 'Song 3', 'Closing', 'Meet and greet', 'Speaker', 'Walk-out']);
    expect(eos.cues()).toEqual(afterFirst.cues);
    expect(eos.levels()).toEqual(afterFirst.levels);
  });

  it("takes the cue labelled Song 1 for song 1 before a cue that carries the song's title, wherever the two stand in the list", async () => {
    const show = [
      { number: '1', label: 'This Is Amazing Grace' },
      { number: '2', label: 'Song 1' },
      { number: '3', label: 'Song 2' },
      { number: '4', label: 'Yes and Amen' },
    ];
    const { eos, lights } = await onShow(twoPictures, show, {});

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(songLines(result.stdout).map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [1, 'This Is Amazing Grace', '1/2'],
      [2, 'Yes and Amen', '1/3'],
    ]);
    expect(eos.cues().map(({ number, label }) => [number, label])).toEqual([
      ['1', 'This Is Amazing Grace'],
      ['2', 'This Is Amazing Grace'],
      ['3', 'Yes and Amen'],
      ['4', 'Yes and Amen'],
    ]);
  });
});

// A song past the last song that has a cue gets a copy of that song's cue, made with Copy To, which then takes the
// song's title and colour like any song cue (setlist-controller#503).
describe('pnpm build-set --lights, a set with more songs than the cue list has song cues', { timeout: 60_000 }, () => {
  const UNLINKED = 'no presentation or playlist item of its name in the playlist "November 15, 2026"';
  // The lines of a run's summary that name a copied cue.
  const copyLines = (stdout: string) => stdout.split('\n').filter((line) => line.includes(' is a copy of cue '));

  it("gives a fourth song a copy of the third song's cue, numbered between it and the next cue, with that cue's intensities and other channels, the fourth song's title and colour, leaves the first cue after it the template's colour, and names the copy and its source after the songs' lines", async () => {
    expect(await titlesInSet(THREE_PICTURES, fourSongs(shared))).toEqual(['Trust In God', 'This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
    const { eos, before, lights } = await onShow(fourSongs);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues()).toEqual([
      { number: '0.5', label: 'Walk-in' },
      { number: '1', label: 'Trust In God' },
      { number: '11', label: 'This Is Amazing Grace' },
      { number: '22', label: 'Yes and Amen' },
      { number: '23', label: 'I Speak Jesus' },
      { number: '35', label: 'Closing' },
      { number: '36', label: 'Meet and greet' },
      { number: '37', label: 'Speaker' },
      { number: '38', label: 'Walk-out' },
    ]);
    // Song 1 has no presentation in the playlist, and keeps the template's colour. The other three have a picture each.
    expect(templateLines(result.stdout)).toEqual([{ position: 1, title: 'Trust In God', cue: '1/1', why: UNLINKED }]);
    const songs = songLines(result.stdout);
    expect(songs.map(({ position, title, cue, file }) => [position, title, cue, file])).toEqual([
      [2, 'This Is Amazing Grace', '1/11', 'OceanWaves_01_4K.mp4'],
      [3, 'Yes and Amen', '1/22', 'Blossom_01_4K.mp4'],
      [4, 'I Speak Jesus', '1/23', 'CityRain_09_4K.mp4'],
    ]);
    // The copy holds, on the six, the hue its own song's line prints at saturation 80, and cue 22 holds song 3's, another
    // colour. Its intensity on every channel, and its colour on the channels that are no colour channel, are cue 22's
    // from before the run.
    const levels = eos.levels();
    const [, amen, jesus] = songs;
    expect(colourOf(jesus!.hue)).not.toEqual(colourOf(amen!.hue));
    for (const channel of SIX) {
      expectColour(levels['23']![channel], colourOf(jesus!.hue), `cue 23 channel ${channel}`);
      expectColour(levels['22']![channel], colourOf(amen!.hue), `cue 22 channel ${channel}`);
      expect(levels['23']![channel]!.intensity, `cue 23 channel ${channel}`).toBe(before['22']![channel]!.intensity);
      expect(before['22']![channel]!.intensity).toBeGreaterThan(0);
    }
    for (const channel of [4, 5, 24]) expect(levels['23']![channel], `cue 23 channel ${channel}`).toEqual(before['22']![channel]);
    expect(before['22']![24]).toEqual({ intensity: 20 });
    // The first cue after the last song cue is now the cue after the copy. It holds the template's colours as its own,
    // and it and every cue after it read as before the run.
    for (const channel of SIX) expect(levels['35']![channel]!.colour, `cue 35 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
    for (const cue of ['0.5', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    // The summary: the four songs, the copy and the cue it copies, then the saved show file.
    const lines = result.stdout.split('\n');
    expect(lines).toHaveLength(7);
    expect(lines.slice(0, 4).map((line) => line.slice(0, 2))).toEqual(['1.', '2.', '3.', '4.']);
    expect(lines.slice(4)).toEqual(['Cue 1/23 (song 4, I Speak Jesus) is a copy of cue 1/22 (song 3, Yes and Amen).', eos.showPath(), '']);
    expect(eos.saves()).toBe(1);
    // One Copy To went out, and it got no Enter: every Enter confirms the Record Only sent straight before it.
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 23#']);
    const sent = writes(eos);
    const enters = sent.flatMap(([address], at) => (address === '/eos/cmd' ? [at] : []));
    expect(enters).toHaveLength(5);
    for (const at of enters) expect(String(sent[at - 1]![1]), `the message before Enter ${at}`).toMatch(/^Chan 1 Thru 3 \+ 16 Thru 18 Record_Only Cue 1 \/ (1|11|22|23|35)#$/);
    // The copy is the first write: nothing but reads and the Go To Cue of the reads went out before it.
    const copyAt = sent.findIndex(([, text]) => String(text).includes('Copy_To'));
    for (const [address, text] of sent.slice(0, copyAt)) expect([address, String(text).slice(0, 10)]).toEqual(['/eos/newcmd', 'Go_To_Cue ']);
  });

  it("gives a fourth and a fifth song a copy each of the third song's cue, in set order between it and the next cue, each with its own title and colour, and names both copies", async () => {
    expect(await titlesInSet(THREE_PICTURES, fiveSongs(shared))).toEqual(['Trust In God', 'Goodness of God', 'This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
    const { eos, before, lights } = await onShow(fiveSongs);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().map(({ number, label }) => [number, label])).toEqual([
      ['0.5', 'Walk-in'],
      ['1', 'Trust In God'],
      ['11', 'Goodness of God'],
      ['22', 'This Is Amazing Grace'],
      ['23', 'Yes and Amen'],
      ['24', 'I Speak Jesus'],
      ['35', 'Closing'],
      ['36', 'Meet and greet'],
      ['37', 'Speaker'],
      ['38', 'Walk-out'],
    ]);
    expect(templateLines(result.stdout).map(({ position, cue, why }) => [position, cue, why])).toEqual([[1, '1/1', UNLINKED], [2, '1/11', UNLINKED]]);
    const songs = songLines(result.stdout);
    expect(songs.map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [3, 'This Is Amazing Grace', '1/22'],
      [4, 'Yes and Amen', '1/23'],
      [5, 'I Speak Jesus', '1/24'],
    ]);
    // Three colours, each in its own song's cue, and each copy with cue 22's intensities and other channels.
    const levels = eos.levels();
    expect(new Set(songs.map(({ hue }) => hue)).size).toBe(3);
    for (const [at, cue] of ['22', '23', '24'].entries()) {
      for (const channel of SIX) {
        expectColour(levels[cue]![channel], colourOf(songs[at]!.hue), `cue ${cue} channel ${channel}`);
        expect(levels[cue]![channel]!.intensity, `cue ${cue} channel ${channel}`).toBe(before['22']![channel]!.intensity);
      }
      for (const channel of [4, 5, 24]) expect(levels[cue]![channel], `cue ${cue} channel ${channel}`).toEqual(before['22']![channel]);
    }
    for (const channel of SIX) expect(levels['35']![channel]!.colour, `cue 35 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
    for (const cue of ['0.5', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    expect(copyLines(result.stdout)).toEqual([
      'Cue 1/23 (song 4, Yes and Amen) is a copy of cue 1/22 (song 3, This Is Amazing Grace).',
      'Cue 1/24 (song 5, I Speak Jesus) is a copy of cue 1/22 (song 3, This Is Amazing Grace).',
    ]);
    expect(result.stdout.split('\n').slice(5)).toEqual([...copyLines(result.stdout), eos.showPath(), '']);
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 23#', 'Cue 1 / 22 Copy_To Cue 1 / 24#']);
  });

  it('numbers the copies with decimals when the next whole number is a cue: with a cue 23 after cue 22, two copies are 22.5 and 22.7, in set order, and cue 23, the first cue after them, keeps its label and holds the colours it had as its own', async () => {
    const { eos, before, lights } = await onShow(fiveSongs, churchShowWith({}, [{ number: '23', label: 'Offering' }]));

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().map(({ number, label }) => [number, label]).slice(3, 8)).toEqual([
      ['22', 'This Is Amazing Grace'],
      ['22.5', 'Yes and Amen'],
      ['22.7', 'I Speak Jesus'],
      ['23', 'Offering'],
      ['35', 'Closing'],
    ]);
    const songs = songLines(result.stdout);
    expect(songs.map(({ position, cue }) => [position, cue])).toEqual([[3, '1/22'], [4, '1/22.5'], [5, '1/22.7']]);
    const levels = eos.levels();
    for (const [at, cue] of ['22', '22.5', '22.7'].entries()) for (const channel of SIX) expectColour(levels[cue]![channel], colourOf(songs[at]!.hue), `cue ${cue} channel ${channel}`);
    for (const channel of SIX) expect(levels['23']![channel]!.colour, `cue 23 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
    for (const cue of ['23', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 22.5#', 'Cue 1 / 22 Copy_To Cue 1 / 22.7#']);
    expect(copyLines(result.stdout)).toEqual([
      'Cue 1/22.5 (song 4, Yes and Amen) is a copy of cue 1/22 (song 3, This Is Amazing Grace).',
      'Cue 1/22.7 (song 5, I Speak Jesus) is a copy of cue 1/22 (song 3, This Is Amazing Grace).',
    ]);
    // The first cue after the last song cue is cue 23: it got its own colours recorded into it, and cue 35 did not.
    expect(writes(eos).flatMap(([address, text]) => (address === '/eos/newcmd' ? (/Record_Only Cue 1 \/ (\S+)#$/.exec(String(text))?.[1] ?? []) : []))).toEqual(['1', '11', '22', '22.5', '22.7', '23']);
  });

  it.each([
    { name: 'two decimal places when one holds no number: between 22.9 and 23 the copy is 22.95', show: churchShowWith({ '22': 'Offering' }, [{ number: '22.9', label: 'Song 3' }, { number: '23', label: 'Prayer' }]), source: '22.9', copy: '22.95' },
    { name: 'three decimal places when two hold no number: between 22.99 and 23 the copy is 22.995', show: churchShowWith({ '22': 'Offering' }, [{ number: '22.99', label: 'Song 3' }, { number: '23', label: 'Prayer' }]), source: '22.99', copy: '22.995' },
    { name: 'the next whole number after a decimal cue: after 22.5 and before 35 the copy is 23', show: churchShowWith({ '22': 'Offering' }, [{ number: '22.5', label: 'Song 3' }]), source: '22.5', copy: '23' },
    { name: 'the next whole number when the song cue is the last cue of the list: after 38 the copy is 39, and no cue comes after it', show: churchShowWith({ '22': 'Offering', '38': 'Song 3' }), source: '38', copy: '39' },
  ])('numbers a copy with $name', async ({ show, source, copy }) => {
    const { eos, lights } = await onShow(fourSongs, show);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(copyCommands(eos)).toEqual([`Cue 1 / ${source} Copy_To Cue 1 / ${copy}#`]);
    expect(copyLines(result.stdout)).toEqual([`Cue 1/${copy} (song 4, I Speak Jesus) is a copy of cue 1/${source} (song 3, Yes and Amen).`]);
    const numbers = eos.cues().map(({ number }) => number);
    expect(numbers.slice(numbers.indexOf(source), numbers.indexOf(source) + 2)).toEqual([source, copy]);
    expect(eos.cues().find(({ number }) => number === copy)?.label).toBe('I Speak Jesus');
    expect(eos.saves()).toBe(1);
  });

  it('writes nothing and says in one line which song has no cue number free, and between which two cues, exit 1, when the cue after the last song cue is a thousandth after it', async () => {
    const show = churchShowWith({}, [{ number: '22.001', label: 'Offering' }]);
    const { eos, pro, before, lights } = await onShow(fourSongs, show);

    const result = await lights();

    expect(problemLine(result)).toBe('The lights step is not done: cue list 1 has no cue number free between cue 1/22 and cue 1/22.001 for the copy song 4, I Speak Jesus, needs.');
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(show);
    expect(eos.levels()).toEqual(before);
    expect(eos.saves()).toBe(0);
    expect(pro.requests).toEqual([]);
  });

  it("copies the last song cue the list has when the template has fewer song cues than the set has songs: with no Song 3 cue, song 3 gets a copy of song 2's cue, and the cue after it keeps its label and its colours", async () => {
    const show = churchShowWith({ '22': 'Offering' });
    const { eos, before, lights } = await onShow((workspace) => workspace, show);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().map(({ number, label }) => [number, label]).slice(1, 6)).toEqual([
      ['1', 'This Is Amazing Grace'],
      ['11', 'Yes and Amen'],
      ['12', 'I Speak Jesus'],
      ['22', 'Offering'],
      ['35', 'Closing'],
    ]);
    const songs = songLines(result.stdout);
    expect(songs.map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [1, 'This Is Amazing Grace', '1/1'],
      [2, 'Yes and Amen', '1/11'],
      [3, 'I Speak Jesus', '1/12'],
    ]);
    expect(copyLines(result.stdout)).toEqual(['Cue 1/12 (song 3, I Speak Jesus) is a copy of cue 1/11 (song 2, Yes and Amen).']);
    const levels = eos.levels();
    for (const channel of SIX) {
      expectColour(levels['12']![channel], colourOf(songs[2]!.hue), `cue 12 channel ${channel}`);
      expect(levels['12']![channel]!.intensity).toBe(before['11']![channel]!.intensity);
      expect(levels['22']![channel]!.colour, `cue 22 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
    }
    for (const cue of ['22', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    expect(eos.saves()).toBe(1);
  });

  it("keeps the template's colour in the copy of a song with no presentation: the colour its source read before the run, recorded as the copy's own, and not the colour its source now holds", async () => {
    expect(await titlesInSet(THREE_PICTURES, fourLastUnlinked(shared))).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus', 'Trust In God']);
    const { eos, before, lights } = await onShow(fourLastUnlinked);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().find(({ number }) => number === '23')).toEqual({ number: '23', label: 'Trust In God' });
    expect(templateLines(result.stdout)).toEqual([{ position: 4, title: 'Trust In God', cue: '1/23', why: UNLINKED }]);
    expect(copyLines(result.stdout)).toEqual(['Cue 1/23 (song 4, Trust In God) is a copy of cue 1/22 (song 3, I Speak Jesus).']);
    const levels = eos.levels();
    const jesus = songLines(result.stdout)[2]!;
    expect(jesus.cue).toBe('1/22');
    for (const channel of SIX) {
      expect(before['22']![channel]!.colour).toEqual(channel < 4 ? FRONT : BACK);
      expect(levels['23']![channel]!.colour, `cue 23 channel ${channel}`).toEqual(channel < 4 ? FRONT : BACK);
      expectColour(levels['22']![channel], colourOf(jesus.hue), `cue 22 channel ${channel}`);
      expect(levels['22']![channel]!.colour).not.toEqual(levels['23']![channel]!.colour);
    }
    expect(levels['23']).toEqual(before['22']);
  });

  it('warns of a colour channel at intensity 0 in a copy too, since the copy takes the intensities of its source: one warning for the source and one for the copy, after the copy line and before the saved show file', async () => {
    const dark = { ...TEMPLATE_LEVELS, '22': { ...TEMPLATE_LEVELS['22'], 2: { intensity: 0 } } };
    const { eos, lights } = await onShow(fourSongs, CHURCH_SHOW, dark);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout.split('\n').slice(4)).toEqual([
      'Cue 1/23 (song 4, I Speak Jesus) is a copy of cue 1/22 (song 3, Yes and Amen).',
      "Warning: channel 2 is at intensity 0 in cue 1/22 (song 3, Yes and Amen), so the song's colour will not show on it.",
      "Warning: channel 2 is at intensity 0 in cue 1/23 (song 4, I Speak Jesus), so the song's colour will not show on it.",
      eos.showPath(),
      '',
    ]);
    expect(eos.levels()['23']![2]!.intensity).toBe(0);
  });

  it('copies nothing on a second run: the copy the first run made is found by its title, the show ends with the nine cues, the labels and the levels of the first run, and the song lines are the same, with no line for a copy', async () => {
    const { eos, lights } = await onShow(fourSongs);

    const first = await lights();
    const afterFirst = stateOf(eos);
    const second = await secondRun(eos, lights);

    for (const result of [first, second]) {
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
    }
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 23#']);
    expect(copyCommands(eos, afterFirst.received)).toEqual([]);
    expect(eos.cues()).toHaveLength(9);
    expect(eos.cues()).toEqual(afterFirst.cues);
    expect(eos.levels()).toEqual(afterFirst.levels);
    expect(songLines(second.stdout)).toEqual(songLines(first.stdout));
    expect(templateLines(second.stdout)).toEqual(templateLines(first.stdout));
    expect(songLines(second.stdout).at(-1)).toMatchObject({ position: 4, title: 'I Speak Jesus', cue: '1/23' });
    expect(copyLines(first.stdout)).toHaveLength(1);
    expect(copyLines(second.stdout)).toEqual([]);
    expect(second.stdout.split('\n')).toEqual([...first.stdout.split('\n').slice(0, 4), eos.showPath(), '']);
    expect(eos.saves()).toBe(2);
  });
});
