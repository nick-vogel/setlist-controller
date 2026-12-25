import { describe, expect, it } from 'vitest';
import { CHURCH_SHOW, type FakeEos, type FakeEosCue } from './fake-eos.ts';
import {
  BACK,
  churchShowWith,
  colourOf,
  copyCommands,
  each,
  expectColour,
  fiveSongs,
  fourSongs,
  FRONT,
  onShow,
  problemLine,
  recordOnlyCues,
  secondRun,
  SIX,
  songLines,
  stateOf,
  TEMPLATE_LEVELS,
  templateLines,
  twoPictures,
  useLightsWorkspace,
  writes,
} from './set-builder-lights-harness.ts';

// The lights mode of the set builder, `pnpm build-set --lights` (test/set-builder-lights-harness.ts): a song cue that
// runs on into a chain, and a Copy To that Eos does not take.

useLightsWorkspace();

// A song owns its chain: its song cue and every cue that cue runs on into by a follow or a hang, cue after cue. The
// chain's cues take the song's colour, and each cue no chain holds that stands straight after one of a song's cues gets
// the template's colour back (setlist-controller#508). What Eos does with a follow, a hang and a link is as recorded
// (test/fixtures/eos/README.md, "Follows and links, 2026-10-24" and "A song cue with a follow or a hang, 2026-11-13").
describe('pnpm build-set --lights, a song cue that runs on into a chain', { timeout: 60_000 }, () => {
  // That show with the link, the follow and the hang given for each cue named, by its number.
  type Chains = Record<string, Pick<FakeEosCue, 'link' | 'follow' | 'hang'>>;
  const chained = (show: FakeEosCue[], chains: Chains) => show.map((cue) => ({ ...cue, ...chains[cue.number] }));
  // The colour the template gives each of the six colour lights, from the first cue on.
  const templateColour = (channel: number) => (channel < 4 ? FRONT : BACK);
  // A build with no label, with an intensity of its own on the six colour lights and no colour of its own.
  const build = (number: string): FakeEosCue => ({ number, label: '' });
  const BUILD_LEVELS = each(SIX, { intensity: 90 });

  it.each([
    { name: 'a follow', cue22: { follow: 3000 } },
    { name: 'a hang', cue22: { hang: 2000 } },
    { name: 'a follow and a hang', cue22: { follow: 3000, hang: 2000 } },
  ])("gives the build the last song cue runs on into by $name the last song's colour, and records the template's colour back into the first cue after the chain, Closing, with every other level as before", async ({ cue22 }) => {
    const show = chained(churchShowWith({}, [build('23')]), { '22': cue22 });
    const { eos, before, lights } = await onShow((workspace) => workspace, show, { ...TEMPLATE_LEVELS, '23': BUILD_LEVELS });

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const songs = songLines(result.stdout);
    expect(songs.map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [1, 'This Is Amazing Grace', '1/1'],
      [2, 'Yes and Amen', '1/11'],
      [3, 'I Speak Jesus', '1/22'],
    ]);
    const levels = eos.levels();
    for (const channel of SIX) {
      expectColour(levels['22']![channel], colourOf(songs[2]!.hue), `cue 22 channel ${channel}`);
      expectColour(levels['23']![channel], colourOf(songs[2]!.hue), `cue 23 channel ${channel}`);
      expect(levels['23']![channel]!.intensity, `cue 23 channel ${channel}`).toBe(90);
      expect(colourOf(songs[2]!.hue)).not.toEqual(templateColour(channel));
    }
    // Closing holds the template's colours, and it and every cue after it read as before the run.
    for (const cue of ['0.5', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    for (const channel of SIX) expect(before['35']![channel]!.colour).toEqual(templateColour(channel));
    // The colours are recorded song by song, the song cue and then its chain, and the cue after the chain last: Closing
    // gets the template's colour as its own, and the build does not.
    expect(recordOnlyCues(eos)).toEqual(['1', '11', '22', '23', '35']);
    // The build keeps its label, none, and the song cue its follow and its hang.
    expect(eos.cues().slice(3, 6)).toEqual([{ number: '22', label: 'I Speak Jesus', ...cue22 }, { number: '23', label: '' }, { number: '35', label: 'Closing' }]);
    expect(eos.saves()).toBe(1);
  });

  it("follows a link: a last song cue with a follow and a link to cue 30 owns cue 30 and not cue 23, the next in the list, so cue 30 takes the song's colour, and cue 23 and Closing, each straight after one of the song's cues, get the template's colour back", async () => {
    const show = chained(churchShowWith({}, [{ number: '23', label: 'Announcements' }, build('30')]), { '22': { follow: 3000, link: 30 } });
    const { eos, before, lights } = await onShow((workspace) => workspace, show, { ...TEMPLATE_LEVELS, '30': BUILD_LEVELS });

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const [, , jesus] = songLines(result.stdout);
    const levels = eos.levels();
    for (const channel of SIX) {
      expectColour(levels['30']![channel], colourOf(jesus!.hue), `cue 30 channel ${channel}`);
      expect(levels['30']![channel]!.intensity, `cue 30 channel ${channel}`).toBe(90);
    }
    for (const cue of ['0.5', '23', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    for (const channel of SIX) expect(before['23']![channel]!.colour).toEqual(templateColour(channel));
    expect(recordOnlyCues(eos)).toEqual(['1', '11', '22', '30', '23', '35']);
  });

  it("gives a cue that is no song cue and stands between two song cues, holding no colour of its own, the template's colour back: it reads as before the run, and not as the song before it", async () => {
    const show = churchShowWith({}, [{ number: '5', label: 'Offering' }]);
    const { eos, before, lights } = await onShow((workspace) => workspace, show);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const [grace, amen] = songLines(result.stdout);
    const levels = eos.levels();
    for (const channel of SIX) {
      expectColour(levels['1']![channel], colourOf(grace!.hue), `cue 1 channel ${channel}`);
      expectColour(levels['11']![channel], colourOf(amen!.hue), `cue 11 channel ${channel}`);
      expect(before['5']![channel]!.colour).toEqual(templateColour(channel));
    }
    for (const cue of ['0.5', '5', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    // Each cue no chain holds that stands straight after a song cue is recorded, in list order, after the songs.
    expect(recordOnlyCues(eos)).toEqual(['1', '11', '22', '5', '35']);
  });

  it("gives the chain of an earlier song that song's colour, and the next song's cue its own: song 1's cue hangs into a build, which holds song 1's colour, and cue 11 holds song 2's", async () => {
    const show = chained(churchShowWith({}, [build('5'), build('6')]), { '1': { hang: 0 }, '5': { follow: 1000 } });
    const { eos, before, lights } = await onShow((workspace) => workspace, show, { ...TEMPLATE_LEVELS, '5': BUILD_LEVELS });

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const [grace, amen] = songLines(result.stdout);
    expect(colourOf(grace!.hue)).not.toEqual(colourOf(amen!.hue));
    const levels = eos.levels();
    for (const channel of SIX) {
      for (const cue of ['1', '5', '6']) expectColour(levels[cue]![channel], colourOf(grace!.hue), `cue ${cue} channel ${channel}`);
      expectColour(levels['11']![channel], colourOf(amen!.hue), `cue 11 channel ${channel}`);
      expect(levels['5']![channel]!.intensity).toBe(90);
    }
    for (const cue of ['0.5', '35', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    // A hang of 0 ms runs on as any hang does, and the chain goes on through cue 5's follow to cue 6, which runs on into
    // nothing.
    expect(recordOnlyCues(eos)).toEqual(['1', '5', '6', '11', '22', '35']);
  });

  it("keeps the template's colour in every cue of the chain of a song with no presentation: each cue takes the colour it had before the run, recorded as its own", async () => {
    const show = chained(churchShowWith({}, [build('5')]), { '1': { follow: 3000 } });
    const own: [number, number, number] = [9, 8, 7];
    const { eos, before, lights } = await onShow(fourSongs, show, { ...TEMPLATE_LEVELS, '5': { ...BUILD_LEVELS, 1: { intensity: 90, colour: own } } });

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(templateLines(result.stdout).map(({ position, title, cue }) => [position, title, cue])).toEqual([[1, 'Trust In God', '1/1']]);
    const levels = eos.levels();
    expect(levels['1']).toEqual(before['1']);
    expect(levels['5']).toEqual(before['5']);
    expect(levels['5']![1]!.colour).toEqual(own);
    for (const channel of SIX.slice(1)) expect(levels['5']![channel]!.colour).toEqual(templateColour(channel));
    expect(recordOnlyCues(eos).slice(0, 3)).toEqual(['1', '5', '11']);
  });

  it('takes a link with no follow and no hang for no chain: the song cue runs on into nothing, and the run is the run of a show with no chain', async () => {
    const show = chained(churchShowWith({}, [build('23')]), { '22': { link: 1 } });
    const { eos, before, lights } = await onShow((workspace) => workspace, show);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(recordOnlyCues(eos)).toEqual(['1', '11', '22', '23']);
    for (const cue of ['0.5', '23', '35', '36', '37', '38']) expect(eos.levels()[cue], `cue ${cue}`).toEqual(before[cue]);
    expect(result.stdout.split('\n')).toHaveLength(5);
  });

  it("ends a chain that links back to its own song cue there, with no problem: the build takes the song's colour, exit 0", async () => {
    const show = chained(churchShowWith({}, [build('23')]), { '22': { follow: 3000 }, '23': { hang: 1000, link: 22 } });
    const { eos, before, lights } = await onShow((workspace) => workspace, show);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const [, , jesus] = songLines(result.stdout);
    for (const channel of SIX) expectColour(eos.levels()['23']![channel], colourOf(jesus!.hue), `cue 23 channel ${channel}`);
    expect(eos.levels()['35']).toEqual(before['35']);
    expect(recordOnlyCues(eos)).toEqual(['1', '11', '22', '23', '35']);
    expect(eos.saves()).toBe(1);
  });

  it.each<{ name: string; chains: Chains; line: string }>([
    {
      name: "runs on into the next song's cue",
      chains: { '11': { follow: 3000 } },
      line: "the chain of cue 1/11 (song 2, Yes and Amen) runs on into cue 1/22, the cue of song 3, I Speak Jesus. A song's chain has to end before another song's cue.",
    },
    {
      name: "runs on by a link into an earlier song's cue",
      chains: { '22': { follow: 3000 }, '23': { hang: 0, link: 1 } },
      line: "the chain of cue 1/22 (song 3, I Speak Jesus) runs on into cue 1/1, the cue of song 1, This Is Amazing Grace. A song's chain has to end before another song's cue.",
    },
    {
      name: "runs on into a cue of another song's chain",
      chains: { '11': { follow: 3000, link: 23 }, '22': { hang: 2000 } },
      line: 'the chain of cue 1/22 (song 3, I Speak Jesus) runs on into cue 1/23, which is in the chain of cue 1/11 (song 2, Yes and Amen). A cue can be in the chain of one song only.',
    },
    {
      name: 'runs on by a link to a cue in another cue list',
      chains: { '22': { follow: 3000, link: '99/1' } },
      line: 'cue 1/22 (song 3, I Speak Jesus) runs on by a link to "99/1", which is no cue of cue list 1.',
    },
    {
      name: 'runs on by a link the lights step cannot read',
      chains: { '22': { follow: 3000 }, '23': { hang: 1000, link: 'Closing' } },
      line: 'cue 1/23, in the chain of cue 1/22 (song 3, I Speak Jesus), runs on by a link to "Closing", which is no cue of cue list 1.',
    },
    {
      name: 'runs on by a link to a cue the cue list does not hold',
      chains: { '22': { hang: 2000, link: 40 } },
      line: 'cue 1/22 (song 3, I Speak Jesus) runs on by a link to cue 40, which is no cue of cue list 1.',
    },
  ])('writes nothing and says so in one line, exit 1, before it reads ProPresenter, when a chain $name', async ({ chains, line }) => {
    const show = chained(churchShowWith({}, [build('23')]), chains);
    const { eos, pro, before, lights } = await onShow((workspace) => workspace, show);

    const result = await lights();

    expect(problemLine(result)).toBe(`The lights step is not done: ${line}`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(show);
    expect(eos.levels()).toEqual(before);
    expect(eos.saves()).toBe(0);
    expect(pro.requests).toEqual([]);
  });

  it('writes nothing and says so in one line, exit 1, when a set of two songs has a chain that runs on into the third song cue, which no song of the set uses', async () => {
    const show = chained(CHURCH_SHOW, { '11': { follow: 3000 } });
    const { eos, before, lights } = await onShow(twoPictures, show);

    const result = await lights();

    expect(problemLine(result)).toBe(
      "The lights step is not done: the chain of cue 1/11 (song 2, Yes and Amen) runs on into cue 1/22, the cue for song 3, which this set does not have. A song's chain has to end before another song's cue.",
    );
    expect(result.code).toBe(1);
    expect(writes(eos)).toEqual([]);
    expect(eos.cues()).toEqual(show);
    expect(eos.levels()).toEqual(before);
    expect(eos.saves()).toBe(0);
  });

  // An extra song's copy stands past the chain of the song it copies, so no follow of that song fires it, and Eos gives
  // a copy its source's follow (chain-copy-to-follow.json), which the lights step takes off it.
  const CHANGED = 'The open show is changed and not saved: open the weekly show file again without saving, then run the lights step again.';
  // The text of every follow and every hang taken off a cue on the command line, in order.
  const takenOff = (eos: FakeEos, from = 0) => writes(eos, from).flatMap(([address, text]) => (address === '/eos/newcmd' && /(Follow|Hang)#$/.test(String(text)) ? [String(text)] : []));
  const labelsSet = (eos: FakeEos) => writes(eos).filter(([address]) => String(address).startsWith('/eos/set/'));
  // The church show with a build after the last song cue, which runs on into it as given.
  const lastSongChained = (cue22: Chains[string]) => chained(churchShowWith({}, [build('23')]), { '22': cue22 });

  it.each([
    { name: 'a follow', cue22: { follow: 3000 }, off: ['Cue 1 / 24 Follow#'] },
    { name: 'a hang', cue22: { hang: 2000 }, off: ['Cue 1 / 24 Hang#'] },
    { name: 'a follow and a hang', cue22: { follow: 3000, hang: 2000 }, off: ['Cue 1 / 24 Follow#', 'Cue 1 / 24 Hang#'] },
  ])("numbers a fourth song's copy past the build the third song's cue runs on into by $name, so the cue after cue 22 is still the build, and takes $name off the copy before any label; the copy holds the fourth song's colour, the build the third's, and Closing the template's", async ({ cue22, off }) => {
    const { eos, before, lights } = await onShow(fourSongs, lastSongChained(cue22), { ...TEMPLATE_LEVELS, '23': BUILD_LEVELS });

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    // The list reads 22, 23, 24, 35. Cue 22 keeps what it runs on by, and no link, so the cue it fires by itself is the
    // next in the list, the build, as before the run. The copy holds no follow and no hang.
    expect(eos.cues().slice(3, 7)).toEqual([
      { number: '22', label: 'Yes and Amen', ...cue22 },
      { number: '23', label: '' },
      { number: '24', label: 'I Speak Jesus' },
      { number: '35', label: 'Closing' },
    ]);
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 24#']);
    expect(takenOff(eos)).toEqual(off);
    const sent = writes(eos).map(([address, text]) => (address === '/eos/newcmd' ? String(text) : String(address)));
    expect(sent.indexOf('Cue 1 / 22 Copy_To Cue 1 / 24#')).toBeLessThan(sent.indexOf(off[0]!));
    expect(sent.indexOf(off.at(-1)!)).toBeLessThan(sent.indexOf('/eos/set/cue/1/1/label'));
    const songs = songLines(result.stdout);
    expect(songs.map(({ position, title, cue }) => [position, title, cue])).toEqual([
      [2, 'This Is Amazing Grace', '1/11'],
      [3, 'Yes and Amen', '1/22'],
      [4, 'I Speak Jesus', '1/24'],
    ]);
    const [, amen, jesus] = songs;
    expect(colourOf(jesus!.hue)).not.toEqual(colourOf(amen!.hue));
    const levels = eos.levels();
    for (const channel of SIX) {
      expectColour(levels['22']![channel], colourOf(amen!.hue), `cue 22 channel ${channel}`);
      expectColour(levels['23']![channel], colourOf(amen!.hue), `cue 23 channel ${channel}`);
      expectColour(levels['24']![channel], colourOf(jesus!.hue), `cue 24 channel ${channel}`);
      expect(levels['24']![channel]!.intensity, `cue 24 channel ${channel}`).toBe(before['22']![channel]!.intensity);
      expect(levels['23']![channel]!.intensity, `cue 23 channel ${channel}`).toBe(90);
      // Closing holds the template's colours as its own.
      expect(levels['35']![channel]!.colour, `cue 35 channel ${channel}`).toEqual(templateColour(channel));
    }
    for (const cue of ['0.5', '36', '37', '38']) expect(levels[cue], `cue ${cue}`).toEqual(before[cue]);
    // Closing now stands after the copy, not after the build. Every level it holds as its own reads as before. Channels
    // 2 and 3, whose intensity it does not hold, tracked the build's 90 and now track the copy's 80, cue 22's: the
    // lights step sets no intensity, and a cue tracks what stands before it.
    for (const channel of [1, 16, 17, 18, 4, 5, 24]) expect(levels['35']![channel], `cue 35 channel ${channel}`).toEqual(before['35']![channel]);
    for (const channel of [2, 3]) {
      expect(before['35']![channel]!.intensity, `cue 35 channel ${channel} before`).toBe(90);
      expect(levels['35']![channel]!.intensity, `cue 35 channel ${channel}`).toBe(80);
    }
    expect(recordOnlyCues(eos)).toEqual(['1', '11', '22', '23', '24', '35']);
    expect(eos.saves()).toBe(1);
  });

  it('numbers two extra songs past the chain, 24 and 25, in set order, and takes the follow off each copy', async () => {
    const { eos, lights } = await onShow(fiveSongs, lastSongChained({ follow: 3000 }));

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(eos.cues().slice(3, 8)).toEqual([
      { number: '22', label: 'This Is Amazing Grace', follow: 3000 },
      { number: '23', label: '' },
      { number: '24', label: 'Yes and Amen' },
      { number: '25', label: 'I Speak Jesus' },
      { number: '35', label: 'Closing' },
    ]);
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 24#', 'Cue 1 / 22 Copy_To Cue 1 / 25#']);
    expect(takenOff(eos)).toEqual(['Cue 1 / 24 Follow#', 'Cue 1 / 25 Follow#']);
    const songs = songLines(result.stdout);
    expect(songs.map(({ position, cue }) => [position, cue])).toEqual([[3, '1/22'], [4, '1/24'], [5, '1/25']]);
    const levels = eos.levels();
    for (const [at, cue] of ['22', '24', '25'].entries()) for (const channel of SIX) expectColour(levels[cue]![channel], colourOf(songs[at]!.hue), `cue ${cue} channel ${channel}`);
    for (const channel of SIX) expectColour(levels['23']![channel], colourOf(songs[0]!.hue), `cue 23 channel ${channel}`);
  });

  it('sends a copy of a song cue that does not run on no Follow and no Hang', async () => {
    const { eos, lights } = await onShow(fourSongs);

    const result = await lights();

    expect(result.code).toBe(0);
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 23#']);
    expect(takenOff(eos)).toEqual([]);
  });

  it('copies nothing and takes no follow off on a second run on the show the first run saved: the same cues, labels and levels, and the same song lines', async () => {
    const { eos, lights } = await onShow(fourSongs, lastSongChained({ follow: 3000 }));

    const first = await lights();
    const afterFirst = stateOf(eos);
    const second = await secondRun(eos, lights);

    for (const result of [first, second]) {
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
    }
    expect(copyCommands(eos, afterFirst.received)).toEqual([]);
    expect(takenOff(eos, afterFirst.received)).toEqual([]);
    expect(takenOff(eos)).toEqual(['Cue 1 / 24 Follow#']);
    expect(eos.cues()).toEqual(afterFirst.cues);
    expect(eos.levels()).toEqual(afterFirst.levels);
    expect(songLines(second.stdout)).toEqual(songLines(first.stdout));
    expect(templateLines(second.stdout)).toEqual(templateLines(first.stdout));
    expect(recordOnlyCues(eos, afterFirst.received)).toEqual(['1', '11', '22', '23', '24', '35']);
    expect(eos.saves()).toBe(2);
  });

  it('sets no label, saves nothing and quotes the command and the command line in one line that says the open show is changed, exit 1, when Eos rejects the Follow that takes the follow off a copy', async () => {
    const { eos, lights } = await onShow(fourSongs, lastSongChained({ follow: 3000 }));
    eos.rejectCommands(/Follow#/);

    const result = await lights();

    expect(problemLine(result)).toBe(
      `The lights step is not done: Eos rejected the command "Cue 1 / 24 Follow#", and its command line reads "LIVE: Cue  35 : Cue 1 / 24 Follow - Error: Syntax Error". ${CHANGED}`,
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.cues().find(({ number }) => number === '24')).toEqual({ number: '24', label: 'Song 3', follow: 3000 });
    expect(labelsSet(eos)).toEqual([]);
    expect(recordOnlyCues(eos)).toEqual([]);
    expect(eos.saves()).toBe(0);
  });

  it.each([
    { name: 'the follow', cue22: { follow: 3000 }, kept: 'the follow of cue 1/24, the copy of cue 1/22' },
    { name: 'the follow and the hang', cue22: { follow: 3000, hang: 2000 }, kept: 'the follow of cue 1/24, the copy of cue 1/22 and the hang of cue 1/24, the copy of cue 1/22' },
  ])('sets no label, saves nothing and says in one line what Eos did not take off and that the open show is changed, exit 1, when Eos answers and the copy keeps $name', async ({ cue22, kept }) => {
    const { eos, lights } = await onShow(fourSongs, lastSongChained(cue22));
    eos.holdFollows();

    const result = await lights({ EOS_TIMEOUT_MS: '400' });

    expect(problemLine(result)).toBe(`The lights step is not done: Eos did not take off ${kept}. ${CHANGED}`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.cues().find(({ number }) => number === '24')).toEqual({ number: '24', label: 'Song 3', ...cue22 });
    expect(labelsSet(eos)).toEqual([]);
    expect(recordOnlyCues(eos)).toEqual([]);
    expect(eos.saves()).toBe(0);
  });

  // The summary says the rule: which cues a chain gave to which song, and which copy lost a follow or a hang.
  it('prints one line for each cue of a chain, with the song cue and the song it belongs to, after the song lines and before the saved show file, in set order and then in the order Eos fires them', async () => {
    const show = chained(churchShowWith({}, [build('5'), build('6'), build('23')]), { '1': { hang: 0 }, '5': { follow: 1000 }, '22': { follow: 3000 } });
    const { eos, lights } = await onShow((workspace) => workspace, show);

    const result = await lights();

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const lines = result.stdout.split('\n');
    expect(lines.slice(0, 3).map((line) => line.slice(0, 2))).toEqual(['1.', '2.', '3.']);
    expect(lines.slice(3)).toEqual([
      'Cue 1/5 is in the chain of cue 1/1 (song 1, This Is Amazing Grace), and is coloured as that song is.',
      'Cue 1/6 is in the chain of cue 1/1 (song 1, This Is Amazing Grace), and is coloured as that song is.',
      'Cue 1/23 is in the chain of cue 1/22 (song 3, I Speak Jesus), and is coloured as that song is.',
      eos.showPath(),
      '',
    ]);
  });

  it.each([
    { name: 'the follow', cue22: { follow: 3000 }, line: 'Cue 1/24 does not keep the follow of cue 1/22: the lights step took it off.' },
    { name: 'the hang', cue22: { hang: 2000 }, line: 'Cue 1/24 does not keep the hang of cue 1/22: the lights step took it off.' },
    { name: 'the follow and the hang', cue22: { follow: 3000, hang: 2000 }, line: 'Cue 1/24 does not keep the follow and the hang of cue 1/22: the lights step took them off.' },
  ])("prints, after the line of a copy, one line that says the copy does not keep $name of the cue it copies, and on a second run the chain's line and no line for a copy", async ({ cue22, line }) => {
    const dark = { ...TEMPLATE_LEVELS, '22': { ...TEMPLATE_LEVELS['22'], 2: { intensity: 0 } } };
    const { eos, lights } = await onShow(fourSongs, lastSongChained(cue22), dark);

    const first = await lights();
    const saved = eos.showPath();
    const second = await secondRun(eos, lights);

    for (const result of [first, second]) {
      expect(result.stderr).toBe('');
      expect(result.code).toBe(0);
    }
    const chain = 'Cue 1/23 is in the chain of cue 1/22 (song 3, Yes and Amen), and is coloured as that song is.';
    const warnings = [
      "Warning: channel 2 is at intensity 0 in cue 1/22 (song 3, Yes and Amen), so the song's colour will not show on it.",
      "Warning: channel 2 is at intensity 0 in cue 1/24 (song 4, I Speak Jesus), so the song's colour will not show on it.",
    ];
    expect(first.stdout.split('\n').slice(4)).toEqual([chain, 'Cue 1/24 (song 4, I Speak Jesus) is a copy of cue 1/22 (song 3, Yes and Amen).', line, ...warnings, saved, '']);
    expect(second.stdout.split('\n')).toEqual([...first.stdout.split('\n').slice(0, 4), chain, ...warnings, eos.showPath(), '']);
  });
});

describe('pnpm build-set --lights, a Copy To that Eos does not take', { timeout: 60_000 }, () => {
  const CHANGED = 'The open show is changed and not saved: open the weekly show file again without saving, then run the lights step again.';
  const labelsSet = (eos: FakeEos) => writes(eos).filter(([address]) => String(address).startsWith('/eos/set/'));
  const recordOnlys = (eos: FakeEos) => writes(eos).filter(([address, text]) => address === '/eos/newcmd' && String(text).includes('Record_Only'));

  it('writes nothing and quotes the command and the command line in one line, exit 1, with no word of a changed show, when Eos rejects the first Copy To', async () => {
    const { eos, before, lights } = await onShow(fourSongs);
    eos.rejectCommands(/Copy_To/);

    const result = await lights();

    expect(problemLine(result)).toBe(
      'The lights step is not done: Eos rejected the command "Cue 1 / 22 Copy_To Cue 1 / 23#", and its command line reads "LIVE: Cue  35 : Cue 1 / 22 Copy To Cue 1 / 23 - Error: Syntax Error".',
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(labelsSet(eos)).toEqual([]);
    expect(recordOnlys(eos)).toEqual([]);
    expect(eos.cues()).toEqual(CHURCH_SHOW);
    expect(eos.levels()).toEqual(before);
    expect(eos.saves()).toBe(0);
  });

  it('sets no label, saves nothing and says in one line that the open show is changed, exit 1, when Eos rejects the second Copy To, after it made the first copy', async () => {
    const { eos, lights } = await onShow(fiveSongs);
    eos.rejectCommands(/Copy_To Cue 1 \/ 24/);

    const result = await lights();

    const line = problemLine(result);
    expect(line.startsWith('The lights step is not done: Eos rejected the command "Cue 1 / 22 Copy_To Cue 1 / 24#", and its command line reads "LIVE: Cue '), line).toBe(true);
    expect(line.endsWith(`: Cue 1 / 22 Copy To Cue 1 / 24 - Error: Syntax Error". ${CHANGED}`), line).toBe(true);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(eos.cues().map(({ number, label }) => [number, label]).slice(3, 6)).toEqual([['22', 'Song 3'], ['23', 'Song 3'], ['35', 'Closing']]);
    expect(labelsSet(eos)).toEqual([]);
    expect(recordOnlys(eos)).toEqual([]);
    expect(eos.saves()).toBe(0);
  });

  it('sets no label and says in one line which copy Eos did not make and that the open show is changed, exit 1, when Eos answers the Copy To and the cue list never holds the new cue', async () => {
    const { eos, lights } = await onShow(fourSongs);
    eos.holdCopies();

    const result = await lights({ EOS_TIMEOUT_MS: '400' });

    expect(problemLine(result)).toBe(`The lights step is not done: Eos did not make cue 1/23, the copy of cue 1/22. ${CHANGED}`);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(copyCommands(eos)).toEqual(['Cue 1 / 22 Copy_To Cue 1 / 23#']);
    expect(labelsSet(eos)).toEqual([]);
    expect(recordOnlys(eos)).toEqual([]);
    expect(eos.saves()).toBe(0);
  });

  it('says that the open show is changed when a label does not read back after a copy was made, since the copy is in the open show', async () => {
    const { eos, lights } = await onShow(fourSongs);
    eos.holdLabels();

    const result = await lights({ EOS_TIMEOUT_MS: '400' });

    expect(problemLine(result)).toBe(
      `The lights step is not done: Eos did not take the label of cue 1/1 (Trust In God), cue 1/11 (This Is Amazing Grace), cue 1/22 (Yes and Amen) and cue 1/23 (I Speak Jesus), so the show is not saved. ${CHANGED}`,
    );
    expect(result.code).toBe(1);
    expect(eos.cues()).toHaveLength(9);
    expect(recordOnlys(eos)).toEqual([]);
    expect(eos.saves()).toBe(0);
  });
});
