import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recipePath, SET_RECIPE_FILE } from '../src/set-builder/recipe.ts';
import { copySongAs, lightsPaths, TRUST } from './set-builder-harness.ts';
import { closeAfterEach, fastEnv, litWorkspace, mutateAlsXml, readRecipeJson, renameLocator, run, THREE_PICTURES } from './set-builder-edit-harness.ts';

// When `pnpm build-set edit` leaves the lights alone: only when the titles, in order, are the ones the last finished
// lights step labelled, and nothing says a lights step has started since and not finished.

closeAfterEach();

const LEFT_ALONE = /^The lights were left alone: .*--lights runs the step again/m;
const LABELS = ['This Is Amazing Grace', 'Yes and Amen', 'Trust In God'];

// A set lit once, and what an edit or a lights step after it does: whether it ran the step, as the messages Eos got and
// the requests ProPresenter got say, and what it printed. Each save is put on disk, as Eos leaves it.
async function lit() {
  const { workspace, eos, pro, connectionsConfig, folder } = await litWorkspace();
  const command = async (args: string[]) => {
    const [messages, requests] = [eos.received.length, pro.requests.length];
    const result = await run(args, fastEnv);
    await writeFile(eos.showPath()!, 'saved-show');
    const sent = { eos: eos.received.length - messages, proPresenter: pro.requests.length - requests };
    return { ...result, sent, leftAlone: LEFT_ALONE.test(result.stdout) };
  };
  const edit = (...args: string[]) => command(['edit', folder, ...args]);
  const lights = () => command(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)]);
  const changeRecipe = async (change: (lights: Record<string, unknown>) => void) => {
    const recipe = await readRecipeJson(folder);
    change(recipe.lights as unknown as Record<string, unknown>);
    await writeFile(recipePath(folder), JSON.stringify(recipe));
  };
  const first = await lights();
  expect(first.stderr).toBe('');
  expect(first.code).toBe(0);
  return { workspace, eos, folder, edit, lights, changeRecipe };
}

type Outcome = Awaited<ReturnType<Awaited<ReturnType<typeof lit>>['edit']>>;

function expectSkipped(result: Outcome, what: string) {
  expect(result.stderr, what).toBe('');
  expect(result.code, what).toBe(0);
  expect(result.sent, what).toEqual({ eos: 0, proPresenter: 0 });
  expect(result.leftAlone, what).toBe(true);
}

function expectRan(result: Outcome, what: string) {
  expect(result.stderr, what).toBe('');
  expect(result.code, what).toBe(0);
  expect(result.sent.eos, what).toBeGreaterThan(0);
  expect(result.stdout, what).toMatch(/^1\. .* cue 1\/\d+ /m);
  expect(result.leftAlone, what).toBe(false);
}

describe('an edit that leaves the lights alone', { timeout: 60_000 }, () => {
  it('sends Eos and ProPresenter nothing for a key change, by a pitch shift or to a native folder, and --lights by hand still runs', async () => {
    const { workspace, eos, folder, edit, lights } = await lit();
    const [cues, saved, recorded] = [structuredClone(eos.cues()), eos.showPath(), (await readRecipeJson(folder)).lights];
    expect(recorded?.labelled).toEqual(LABELS);

    expectSkipped(await edit('--key', 'trust', 'B'), 'the pitch shift');
    await copySongAs(workspace, TRUST, TRUST.replace(/-[A-G][b#]?m?-(?=[\d.]+bpm$)/, '-C-'));
    expectSkipped(await edit('--key', 'trust', 'C'), 'the native folder');

    expect((await readRecipeJson(folder)).songs[2]?.folder).toContain('-C-');
    expect(eos.cues()).toEqual(cues);
    expect(eos.showPath()).toBe(saved);
    expect((await readRecipeJson(folder)).lights).toEqual(recorded);

    expectRan(await lights(), '--lights by hand');
    expectSkipped(await edit('--key', 'trust', 'B'), 'the edit after it');
  });

  it('runs the step for a song added, dropped, swapped or in another place, and leaves the lights alone for the key change after each', async () => {
    const { eos, edit, changeRecipe } = await lit();
    const labels = () => eos.cues().filter(({ number }) => ['1', '11', '22'].includes(number)).map(({ label }) => label);

    for (const [args, expected] of [
      [['--swap', '3', 'i speak'], ['This Is Amazing Grace', 'Yes and Amen', 'I Speak Jesus']],
      [['--drop', '1'], ['Yes and Amen', 'I Speak Jesus', 'Song 3']],
      [['--add', 'grace'], ['Yes and Amen', 'I Speak Jesus', 'This Is Amazing Grace']],
    ] as const) {
      expectRan(await edit(...args), args.join(' '));
      expect(labels()).toEqual(expected);
      expectSkipped(await edit('--key', 'speak', 'B'), `the key change after ${args.join(' ')}`);
    }

    // The same titles in another order, as the last lights step would have labelled them.
    await changeRecipe((recorded) => void (recorded.labelled as string[]).reverse());
    expectRan(await edit('--key', 'speak', 'C'), 'another order');
    expectSkipped(await edit('--key', 'speak', 'B'), 'the key change after another order');
  });

  it('runs the step once on a recipe that does not say it finished: one with no labels, or one written before edits could skip it', async () => {
    const { edit, changeRecipe } = await lit();

    for (const field of ['labelled', 'finished']) {
      await changeRecipe((recorded) => void delete recorded[field]);
      expectRan(await edit('--key', 'trust', 'B'), `no ${field}`);
      expectSkipped(await edit('--key', 'trust', 'C'), `the edit after the one with no ${field}`);
    }
  });

  it('runs the step until one has finished after an edit whose lights step failed partway, also once the old titles are back', async () => {
    const { eos, folder, edit } = await lit();
    eos.rejectCommands(/Record_Only/);
    const swapped = await edit('--swap', '3', 'i speak');
    expect(swapped.code).toBe(1);
    expect(swapped.stderr).toContain('The open show is changed and not saved');
    expect(eos.cues().find(({ number }) => number === '22')?.label).toBe('I Speak Jesus');

    // The titles are the labelled ones again, and this step fails too.
    const back = await edit('--swap', '3', 'trust');
    expect(back.code).toBe(1);
    expect(back.sent.eos).toBeGreaterThan(0);
    const recipe = await readRecipeJson(folder);
    expect(recipe.songs.map(({ title }) => title)).toEqual(LABELS);
    expect(recipe.lights?.labelled).toEqual(LABELS);

    eos.rejectCommands(/(?!)/);
    expectRan(await edit('--key', 'trust', 'B'), 'the edit after the failures');
    expectSkipped(await edit('--key', 'trust', 'C'), 'the edit after a finished step');
  });

  it('runs the step after a --lights by hand that failed on the same titles', async () => {
    const { eos, edit, lights } = await lit();
    eos.rejectCommands(/Record_Only/);
    expect((await lights()).code).toBe(1);
    eos.rejectCommands(/(?!)/);

    expectRan(await edit('--key', 'trust', 'B'), 'the edit after the failure');
    expectSkipped(await edit('--key', 'trust', 'C'), 'the edit after a finished step');
  });

  it('runs the step after a finished one the recipe could not record, also once the old titles are back', async () => {
    const { eos, folder, edit } = await lit();
    eos.holdReads();
    const reads = eos.received.length;
    const editing = edit('--swap', '3', 'i speak');
    await expect.poll(() => eos.received.slice(reads).some(({ address }) => address.startsWith('/eos/get/cue/')), { timeout: 15_000 }).toBe(true);
    await chmod(folder, 0o555);
    eos.releaseReads();
    const unrecorded = await editing.finally(() => chmod(folder, 0o755));
    expect(unrecorded.stderr).toContain('The lights are done, but the set\'s recipe cannot record them');
    expect((await readRecipeJson(folder)).lights?.labelled).toEqual(LABELS);

    const back = await edit('--swap', '3', 'trust');
    expectRan(back, 'the edit that puts the old titles back');
    expect(eos.cues().map(({ label }) => label)).toContain('Trust In God');
    expectSkipped(await edit('--key', 'trust', 'B'), 'the edit after a recorded step');
  });

  it('runs the step when a --lights by hand labelled a title renamed in Live, could not touch the recipe, and an edit brings the old title back', async () => {
    const { eos, folder, edit, lights } = await lit();
    await mutateAlsXml(join(folder, `${THREE_PICTURES} Sunday.als`), (xml) => renameLocator(xml, '3 - Count Off (Trust In God)', '3 - Count Off (Trust)'));
    await chmod(folder, 0o555);
    const unrecorded = await lights().finally(() => chmod(folder, 0o755));
    expect(unrecorded.code).toBe(1);
    expect(unrecorded.stderr).toMatch(/^The lights are done, but the set's recipe cannot record them.*EACCES.*\n.*recipe still says the lights are done.*Run --lights again before an edit.*EACCES/);
    expect(eos.cues().find(({ number }) => number === '22')?.label).toBe('Trust');
    expect((await readRecipeJson(folder)).lights?.labelled).toEqual(LABELS);

    expectRan(await edit('--swap', '3', 'trust'), 'the edit that brings the old title back');
    expectSkipped(await edit('--key', 'trust', 'B'), 'the edit after a recorded step');
  });

  it('still ends well when the recipe cannot take its finished mark back, and the next edit runs the step', async () => {
    const { folder, edit } = await lit();
    // A folder in the place of the file the recipe is written through (writeJsonAtomic). The edit writes the recipe with
    // the new set first and carries this folder over after it, so only the write that puts the mark back fails.
    const partial = join(folder, `.${SET_RECIPE_FILE}.${process.pid}.partial`);
    await mkdir(partial);

    expectSkipped(await edit('--key', 'trust', 'B'), 'the edit whose recipe write fails');
    const { songs, lights } = await readRecipeJson(folder);
    expect(songs[2]?.shift?.key).toBe('B');
    expect(lights?.labelled).toEqual(LABELS);
    expect(lights).not.toHaveProperty('finished');

    await rm(partial, { recursive: true });
    expectRan(await edit('--key', 'trust', 'C'), 'the edit after it');
    expectSkipped(await edit('--key', 'trust', 'B'), 'the edit after a finished step');
  });

  it('says to run --lights again when a step by hand fails and the recipe cannot be told', async () => {
    const { eos, folder, lights } = await lit();
    eos.rejectCommands(/Record_Only/);
    await chmod(folder, 0o555);
    const failed = await lights().finally(() => chmod(folder, 0o755));

    expect(failed.code).toBe(1);
    expect(failed.stderr).toMatch(/^The lights step is not done: .*\n.*recipe still says the lights are done.*EACCES/);
  });
});
