import { existsSync } from 'node:fs';
import { chmod, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recipePath } from '../src/set-builder/recipe.ts';
import { startFakeEos } from './fake-eos.ts';
import { startFakeProPresenter } from './fake-propresenter.ts';
import { churchShowWith, colourOf, each, expectColour, SIX, songLines, TEMPLATE_LEVELS, templateLines } from './set-builder-lights-harness.ts';
import { addWeeklyShow, copySongAs, createWorkspace, GREAT_ARE, lightsPaths, projectFolder, writeConnectionsConfig } from './set-builder-harness.ts';
import { buildPaths, closeAfterEach, fakes, fastEnv, litWorkspace, mutateAlsXml, readRecipeJson, renameLocator, run, THREE_PICTURES } from './set-builder-edit-harness.ts';

// `pnpm build-set edit` (test/set-builder-edit-harness.ts): the song cues in Eos after an edit, and the lights in the
// recipe.

closeAfterEach();

describe('Eos lighting cue regeneration on build-set edit', { timeout: 30_000 }, () => {
  it('records --lights settings in set-recipe.json and regenerates Eos cues automatically on --swap, --add, and --drop', async () => {
    const { workspace, eos, connectionsConfig, folder } = await litWorkspace();


    // Run --lights once: labels Song 1..3 (cues 1, 11, 22) and records lights settings in set-recipe.json.
    const lit = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);
    expect(lit.stderr).toBe('');
    expect(lit.code).toBe(0);

    const recipe = await readRecipeJson(folder);
    expect(recipe.lights).toEqual({
      showFolder: workspace.showFolder,
      connectionsConfig,
      labelled: ['This Is Amazing Grace', 'Yes and Amen', 'Trust In God'],
      // The church show with no levels set: every colour light is white in each cue.
      templateColours: Object.fromEntries(['1', '11', '22'].map((cue) => [cue, Object.fromEntries(SIX.map((channel) => [channel, [100, 100, 100]]))])),
      finished: true,
    });
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual([
      'This Is Amazing Grace',
      'Yes and Amen',
      'Trust In God',
    ]);

    // Mirror Eos's saved show file on disk so newestWeeklyShow matches the open show path.
    await writeFile(eos.showPath()!, 'saved-show-1');

    // Now swap song 3 (Trust In God -> I Speak Jesus) via build-set edit: Eos cue 22 must automatically update!
    const swapped = await run(['edit', folder, '--swap', '3', 'i speak'], fastEnv);
    expect(swapped.stderr).toBe('');
    expect(swapped.code).toBe(0);
    expect(swapped.stdout).toContain('3. I Speak Jesus  cue 1/22');
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual([
      'This Is Amazing Grace',
      'Yes and Amen',
      'I Speak Jesus',
    ]);

    await writeFile(eos.showPath()!, 'saved-show-2');

    // Drop song 2 (Yes and Amen): cues become Grace (1), I Speak Jesus (11), and cue 22 resets to "Song 3"!
    const dropped = await run(['edit', folder, '--drop', '2'], fastEnv);
    expect(dropped.stderr).toBe('');
    expect(dropped.code).toBe(0);
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual([
      'This Is Amazing Grace',
      'I Speak Jesus',
      'Song 3',
    ]);

    await writeFile(eos.showPath()!, 'saved-show-3');

    // Add Yes and Amen back at the end: reuses reset cue 22 ("Song 3") cleanly!
    const added = await run(['edit', folder, '--add', 'yes and'], fastEnv);
    expect(added.stderr).toBe('');
    expect(added.code).toBe(0);
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual([
      'This Is Amazing Grace',
      'I Speak Jesus',
      'Yes and Amen',
    ]);
  }, 45_000);

  it('a --lights retry after an edit whose lights step failed relabels the swapped song\'s cue', async () => {
    const { workspace, eos, connectionsConfig, folder } = await litWorkspace();
    const lit = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);
    expect(lit.code).toBe(0);
    await writeFile(eos.showPath()!, 'saved-show-1');
    await eos.refuse();
    const swapped = await run(['edit', folder, '--swap', '3', 'i speak'], fastEnv);
    expect(swapped.code).toBe(1);
    expect(swapped.stderr).toMatch(/The lights step is not done/);
    let recipe = await readRecipeJson(folder);
    expect(recipe.songs.map((song) => song.title)).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
    expect(recipe.lights?.labelled).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'Trust In God']);

    await eos.accept();
    const retry = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);

    expect(retry.stderr).toBe('');
    expect(retry.code).toBe(0);
    expect(retry.stdout).toContain('3. I Speak Jesus  cue 1/22');
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual([
      'This Is Amazing Grace',
      'Yes and Amen',
      'I Speak Jesus',
    ]);
    recipe = await readRecipeJson(folder);
    expect(recipe.lights?.labelled).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
  }, 45_000);
});

describe('recording the lights in the recipe', { timeout: 30_000 }, () => {
  it('lights.labelled records the title written from the Live set so a later edit relabels a renamed Count Off cue', async () => {
    const { workspace, eos, connectionsConfig, folder } = await litWorkspace();
    const alsPath = join(folder, `${THREE_PICTURES} Sunday.als`);
    await mutateAlsXml(alsPath, (xml) =>
      renameLocator(renameLocator(xml, '1 - Count Off (This Is Amazing Grace)', '1 - Count Off (Amazing Grace)'), '3 - Count Off (Trust In God)', '3 - Count Off (Trust)'),
    );
    const songCues = () => eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label);

    const lit = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);
    expect(lit.stderr).toBe('');
    expect(lit.code).toBe(0);
    expect(songCues()).toEqual(['Amazing Grace', 'Yes and Amen', 'Trust']);
    expect((await readRecipeJson(folder)).lights?.labelled).toEqual(['Amazing Grace', 'Yes and Amen', 'Trust']);
    const cueNumbers = eos.cues().map((cue) => cue.number);
    await writeFile(eos.showPath()!, 'saved-show-1');

    const first = await run(['edit', folder, '--swap', '1', 'i speak'], fastEnv);
    expect(first.stderr).toBe('');
    expect(first.code).toBe(0);
    expect(songCues()).toEqual(['I Speak Jesus', 'Yes and Amen', 'Trust']);
    expect((await readRecipeJson(folder)).lights?.labelled).toEqual(['I Speak Jesus', 'Yes and Amen', 'Trust']);
    await writeFile(eos.showPath()!, 'saved-show-2');

    const last = await run(['edit', folder, '--swap', '3', 'goodness'], fastEnv);
    expect(last.stderr).toBe('');
    expect(last.code).toBe(0);
    expect(songCues()).toEqual(['I Speak Jesus', 'Yes and Amen', 'Goodness of God']);
    expect(eos.cues().map((cue) => cue.number)).toEqual(cueNumbers);
    expect((await readRecipeJson(folder)).lights?.labelled).toEqual(['I Speak Jesus', 'Yes and Amen', 'Goodness of God']);
  }, 45_000);

  it('--lights on a set whose recipe does not parse says the cues will not follow an edit, and exits 1', async () => {
    const { workspace, eos, connectionsConfig, folder } = await litWorkspace();
    await writeFile(recipePath(folder), '{ invalid');

    const lit = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);

    expect(lit.code).toBe(1);
    expect(lit.stderr.trim().split('\n')).toHaveLength(1);
    expect(lit.stderr).toMatch(/The lights are done, but the set's recipe cannot record them, so build-set edit will not relabel the cues: .*not valid JSON/);
    expect(lit.stdout).toContain('3. Trust In God  cue 1/22');
    expect(eos.cues().find((cue) => cue.number === '22')?.label).toBe('Trust In God');
    expect(await readFile(recipePath(folder), 'utf8')).toBe('{ invalid');
  }, 45_000);

  it('--lights on a set with no recipe labels the cues and exits 0 with nothing on stderr', async () => {
    const { workspace, eos, connectionsConfig, folder } = await litWorkspace();
    await rm(recipePath(folder));

    const lit = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);

    expect(lit.stderr).toBe('');
    expect(lit.code).toBe(0);
    expect(eos.cues().find((cue) => cue.number === '22')?.label).toBe('Trust In God');
    expect(existsSync(recipePath(folder))).toBe(false);
  }, 45_000);

  it('an edit whose lights step succeeds but whose recipe cannot record it says so, and exits 1', async () => {
    const { workspace, eos, connectionsConfig, folder } = await litWorkspace();
    const lit = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);
    expect(lit.code).toBe(0);
    await writeFile(eos.showPath()!, 'saved-show-1');
    const recordedBefore = (await readRecipeJson(folder)).lights?.labelled;

    eos.holdReads();
    const reads = eos.received.length;
    const editing = run(['edit', folder, '--swap', '3', 'i speak'], fastEnv);
    const deadline = Date.now() + 15_000;
    while (!eos.received.slice(reads).some((message) => message.address.startsWith('/eos/get/cue/'))) {
      if (Date.now() > deadline) throw new Error('The edit never read the cue list.');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await chmod(folder, 0o555);
    eos.releaseReads();
    const edited = await editing.finally(() => chmod(folder, 0o755));

    expect(edited.code).toBe(1);
    expect(edited.stderr).toMatch(/The lights are done, but the set's recipe cannot record them, so build-set edit will not relabel the cues: .*EACCES/);
    expect(edited.stdout).toContain('3. I Speak Jesus  cue 1/22');
    expect(eos.cues().find((cue) => cue.number === '22')?.label).toBe('I Speak Jesus');
    expect((await readRecipeJson(folder)).songs.map((song) => song.title)).toEqual(['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']);
    expect((await readRecipeJson(folder)).lights?.labelled).toEqual(recordedBefore);
  }, 45_000);
});

// Songs 1 and 2 have a picture, and song 3, Trust In God, has none. Goodness of God has none either.
describe("the template's colour on a show an earlier lights run coloured", { timeout: 60_000 }, () => {
  const fastEnv = { EOS_TIMEOUT_MS: '10000', EOS_SETTLE_MS: '0', EOS_KEY_GAP_MS: '0', PROPRESENTER_TIMEOUT_MS: '2000', PROPRESENTER_AGAIN_MS: '0' };
  const DATE_LIT = '2026-11-15';

  // The church show with a build, cue 12, that song 2's cue runs on into.
  const SHOW = churchShowWith({}, [{ number: '12', label: 'Build' }]).map((cue) => (cue.number === '11' ? { ...cue, follow: 3000 } : cue));
  const LEVELS = { ...TEMPLATE_LEVELS, '12': each(SIX, { intensity: 90 }) };

  // A set built and lit once on that show with the template's levels, and the show saved. `colours` gives what
  // each colour light holds in a cue, and `lights` and `edit` run a command on it and save the show again. `inLive`
  // edits the Live set before the first run, and `forget` takes the template's colours out of the recipe, as a set lit
  // before they were recorded has none.
  async function litShow(songs = ['grace', 'yes and', 'trust'], inLive?: (xml: string) => string) {
    const workspace = await createWorkspace();
    await copySongAs(workspace, GREAT_ARE, 'Yes and Amen-Housefires-D-72.00bpm');
    expect((await run([...songs, '--date', DATE_LIT, ...buildPaths(workspace)])).code).toBe(0);
    if (inLive !== undefined) await mutateAlsXml(join(projectFolder(workspace, DATE_LIT), `${DATE_LIT} Sunday.als`), inLive);
    const eos = await startFakeEos();
    fakes.push(eos);
    const pro = await startFakeProPresenter();
    fakes.push(pro);
    pro.serveNovember12();
    eos.setShow(SHOW);
    eos.setLevels(LEVELS);
    eos.setShowPath(await addWeeklyShow(workspace, DATE_LIT, '2026-11-10 10-00-00', 'weekly-show'));
    const connectionsConfig = await writeConnectionsConfig(workspace, eos.port, pro.port);
    const folder = projectFolder(workspace, DATE_LIT);
    const colours = (cue: string) => SIX.map((channel) => eos.levels()[cue]![channel]!.colour);
    const template = colours('11');
    const lights = async () => {
      const result = await run(['--lights', '--date', DATE_LIT, ...lightsPaths(workspace, connectionsConfig)], fastEnv);
      expect(result.stderr).toBe('');
      await writeFile(eos.showPath()!, 'saved-show');
      return result;
    };
    const edit = async (...args: string[]) => {
      const result = await run(['edit', folder, ...args], fastEnv);
      expect(result.stderr).toBe('');
      await writeFile(eos.showPath()!, 'saved-show');
      return result;
    };
    const forget = async () => {
      const recipe = await readRecipeJson(folder);
      delete recipe.lights!.templateColours;
      await writeFile(recipePath(folder), JSON.stringify(recipe));
    };
    const lit = await lights();
    return { workspace, eos, colours, template, lights, edit, forget, lit };
  }

  it('gives a swapped-in song with no picture the colour of the template, on a later run too, and not the colour of the song it replaced', async () => {
    const { workspace, eos, colours, template, lights, edit, lit } = await litShow();
    const [, second] = songLines(lit.stdout);
    expectColour(eos.levels()['11']![1], colourOf(second!.hue), 'cue 11 before the swap');
    for (const cue of ['11', '12']) expect(colours(cue)).not.toEqual(template);

    const swapped = await edit('--swap', '2', 'goodness');

    expect(templateLines(swapped.stdout).map(({ title, cue }) => [title, cue])).toEqual([['Goodness of God', '1/11'], ['Trust In God', '1/22']]);
    for (const cue of ['11', '12']) expect(colours(cue)).toEqual(template);
    const again = await lights();
    expect(templateLines(again.stdout)).toEqual(templateLines(swapped.stdout));
    for (const cue of ['11', '12']) expect(colours(cue)).toEqual(template);

    // A weekly show made anew, from a template changed since, gives its own colour and not the one recorded before.
    eos.setShow(SHOW);
    eos.setLevels({ ...LEVELS, '0.5': { ...TEMPLATE_LEVELS['0.5'], ...each(SIX, { intensity: 30, colour: [25, 50, 75] }) } });
    eos.setShowPath(await addWeeklyShow(workspace, DATE_LIT, '2099-11-11 10-00-00', 'a new weekly show'));
    await lights();
    for (const cue of ['11', '12']) expect(colours(cue)).toEqual(SIX.map(() => [25, 50, 75]));
  });

  it('gives the template its colour back after a drop and an add, and in the copy made for a fourth song', async () => {
    const { colours, template, edit } = await litShow(['trust', 'grace', 'yes and']);
    expect(colours('22')).not.toEqual(template);

    await edit('--drop', '3');
    expect(colours('22')).toEqual(template);

    const added = await edit('--add', 'goodness');
    expect(templateLines(added.stdout).map(({ cue }) => cue)).toEqual(['1/1', '1/22']);
    expect(colours('22')).toEqual(template);

    await edit('--swap', '3', 'yes and');
    expect(colours('22')).not.toEqual(template);
    const fourth = await edit('--add', 'goodness');
    const copy = templateLines(fourth.stdout).at(-1)!;
    expect(copy.title).toBe('Goodness of God');
    expect(colours(copy.cue.slice(2))).toEqual(template);
  });

  it("says the template's colour is not known, and keeps the cue's colour, when no run recorded it", async () => {
    const { colours, edit, forget } = await litShow();
    await forget();
    const before = colours('11');

    // The drop leaves cue 22 labelled "Song 3", and the add takes it again: its colour is still not known.
    for (const [args, cue] of [[['--swap', '2', 'goodness'], '1/11'], [['--drop', '3'], '1/11'], [['--add', 'trust'], '1/22']] as const) {
      const { stdout } = await edit(...args);
      expect(templateLines(stdout)).toEqual([]);
      expect(stdout).toMatch(new RegExp(`cue ${cue}  colour kept, the template's is not known  no presentation`));
    }
    expect(colours('11')).toEqual(before);
  });

  it("gives a swapped-in song the template's colour when song 1 has no title, so that its cue reads \"Song 1\" after a run too", async () => {
    const { colours, template, edit } = await litShow(['grace', 'yes and', 'trust'], (xml) => renameLocator(xml, '1 - Count Off (This Is Amazing Grace)', '1 - Count Off'));
    expect(colours('11')).not.toEqual(template);

    await edit('--swap', '2', 'goodness');

    expect(colours('11')).toEqual(template);
  });

  it("says so too for a song in a cue dropped before the colours were recorded, after a run in between", async () => {
    const { eos, colours, template, lights, edit, forget } = await litShow(['trust', 'grace', 'yes and']);
    await edit('--drop', '3');
    // As an older version left the show: cue 22 reads "Song 3" and holds the dropped song's colour.
    const levels = eos.levels();
    eos.setLevels({ ...levels, '22': { ...levels['22'], ...each(SIX, { intensity: 80, colour: [100, 28, 20] }) } });
    await forget();
    await lights();

    const { stdout } = await edit('--add', 'goodness');

    expect(templateLines(stdout)).toEqual([]);
    expect(stdout).toContain("3. Goodness of God  cue 1/22  colour kept, the template's is not known  no presentation");
    expect(colours('22')).not.toEqual(template);
  });
});
