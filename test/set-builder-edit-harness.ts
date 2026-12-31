import { readFile } from 'node:fs/promises';
import { afterEach, expect } from 'vitest';
import { recipePath, type SetRecipe } from '../src/set-builder/recipe.ts';
import type { SetManifest } from '../src/shared/set-manifest.ts';
import { CHURCH_SHOW, startFakeEos } from './fake-eos.ts';
import { startFakeProPresenter } from './fake-propresenter.ts';
import type { Rig } from './harness.ts';
import { addWeeklyShow, buildPaths, copySongAs, createWorkspace, GOODNESS, GREAT_ARE, projectFolder, removeWorkspaces, runBuildSet, writeConnectionsConfig } from './set-builder-harness.ts';
import type { ScriptResult } from './package-script.ts';

// What the test files of `pnpm build-set edit` share: the run of the command, the reads of the recipe and the manifest,
// and the edits a person makes in Live, written into the Live set. The tests sit in several files so that the shards
// and the workers run them side by side. Each test file calls closeAfterEach.

export { buildPaths, editSet as mutateAlsXml } from './set-builder-harness.ts';

export const fakes: { close(): Promise<void> }[] = [];
export let rig: Rig | undefined;

export const closeAfterEach = () => afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
  await removeWorkspaces();
});

export function run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<ScriptResult> {
  return runBuildSet(args, { env });
}

export async function readRecipeJson(folder: string): Promise<SetRecipe> {
  return JSON.parse(await readFile(recipePath(folder), 'utf8')) as SetRecipe;
}

// The manifest a build or an edit wrote, each song checked for the durations they give it and then shown without them,
// which test/set-builder-durations.test.ts checks.
export async function readManifestJson(path: string): Promise<SetManifest> {
  const manifest = JSON.parse(await readFile(path, 'utf8')) as SetManifest;
  for (const song of manifest.songs) expect(song.durations?.sections.length, song.title).toBeGreaterThan(0);
  return {
    songs: manifest.songs.map((song) => {
      const copy = { ...song };
      delete copy.durations;
      return copy;
    }),
  };
}

// Replaces the first (or `occurrence`th, 0-based) locator whose Name equals `from` with `to`.
export function renameLocator(xml: string, from: string, to: string, occurrence = 0): string {
  let seen = 0;
  return xml.replaceAll(`<Name Value="${from}" />`, (match) => {
    const replace = seen === occurrence;
    seen += 1;
    return replace ? `<Name Value="${to}" />` : match;
  });
}

// An import is read-only, so the test that starts a rig hands it over here, to be closed after the test.
export const setRig = (next: Rig | undefined) => void (rig = next);

// The lights step with no waits for the devices to settle.
export const fastEnv = { EOS_TIMEOUT_MS: '10000', EOS_SETTLE_MS: '0', EOS_KEY_GAP_MS: '0', PROPRESENTER_TIMEOUT_MS: '2000', PROPRESENTER_AGAIN_MS: '0' };
// The date whose playlist the fake ProPresenter serves, and whose songs litWorkspace builds.
export const THREE_PICTURES = '2026-11-15';

// Three songs built for that date, with their weekly show open in a fake Eos and their playlist in a fake ProPresenter.
// No lights step has run on it.
export async function litWorkspace() {
  const workspace = await createWorkspace();
  await copySongAs(workspace, GREAT_ARE, 'Yes and Amen-Housefires-D-72.00bpm');
  await copySongAs(workspace, GOODNESS, 'I Speak Jesus-Here Be Lions-A-63.00bpm');
  const built = await run(['grace', 'yes and', 'trust', '--date', THREE_PICTURES, ...buildPaths(workspace)]);
  expect(built.code).toBe(0);
  const weekly = await addWeeklyShow(workspace, THREE_PICTURES, '2026-11-10 10-00-00', 'weekly-show');
  const eos = await startFakeEos();
  fakes.push(eos);
  const pro = await startFakeProPresenter();
  fakes.push(pro);
  pro.serveNovember12();
  eos.setShow(CHURCH_SHOW);
  eos.setShowPath(weekly);
  const connectionsConfig = await writeConnectionsConfig(workspace, eos.port, pro.port);
  return { workspace, eos, pro, connectionsConfig, folder: projectFolder(workspace, THREE_PICTURES) };
}
