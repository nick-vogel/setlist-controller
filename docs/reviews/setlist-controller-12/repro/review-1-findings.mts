import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildSet } from '../../../../src/set-builder/build-set.ts';
import { editSet } from '../../../../src/set-builder/edit-set.ts';
import { readStemMapParts } from '../../../../src/set-builder/recipe.ts';
import {
  addPad,
  addPadTrack,
  arrangementClips,
  copySongAs,
  createWorkspace,
  DATE,
  element,
  elements,
  GOODNESS,
  GRACE,
  projectFolder,
  readSet,
  readStemMap,
  removeWorkspaces,
  setPath,
  STEM_MAP_PATH,
  stemOf,
  value,
} from '../../../../test/set-builder-harness.ts';

const only = process.argv.includes('--finding') ? Number(process.argv[process.argv.indexOf('--finding') + 1]) : undefined;
let failed = 0;

async function check(id: number, label: string, fn: () => Promise<string | undefined>) {
  if (only !== undefined && only !== id) return;
  try {
    const failure = await fn();
    if (failure) {
      failed++;
      console.log(`FAIL [finding ${id}] ${label}: ${failure}`);
    } else {
      console.log(`PASS [finding ${id}] ${label}`);
    }
  } finally {
    await removeWorkspaces();
  }
}

await check(1, 'empty _unpitched: [] must be refused on a pitch shift', async () => {
  const ws = await createWorkspace();
  const groups = await readStemMap();
  const emptyMapPath = join(ws.dir, 'empty-unpitched-map.json');
  await writeFile(emptyMapPath, JSON.stringify({ ...groups, _unpitched: [] }));
  const built = await buildSet({
    library: ws.library,
    template: ws.template,
    stemMap: groups,
    songs: [GRACE, GOODNESS],
    date: DATE,
    outputRoot: ws.outputRoot,
    recipe: { stemMapPath: emptyMapPath },
  });
  if (!built.ok) return `setup failed: ${built.problems.join('; ')}`;
  const res = await editSet({ folder: projectFolder(ws), action: { kind: 'key', song: 'goodness', key: 'B' } });
  if (!res.ok) return undefined;
  const root = await readSet(setPath(ws));
  const shifted = elements(element(root, 'LiveSet', 'Tracks'), 'AudioTrack')
    .flatMap(arrangementClips)
    .filter((c) => value(c, 'SampleRef', 'FileRef', 'RelativePath').startsWith('Songs/Goodness of God/') && (stemOf(c) === 'Click Track' || stemOf(c) === 'Guide'))
    .map((c) => `${stemOf(c)}(warped=${value(c, 'IsWarped')},pitch=${value(c, 'PitchCoarse')})`);
  return `editSet succeeded with _unpitched: [] and shifted ${shifted.join(', ')}`;
});

await check(2, 'nativeFolder must match a library folder with spaces around its key token', async () => {
  const ws = await createWorkspace();
  const spaced = 'Goodness of God-Victory- Bb -63.00bpm';
  await copySongAs(ws, GOODNESS, spaced);
  const { groups, unpitched } = await readStemMapParts(STEM_MAP_PATH);
  const built = await buildSet({
    library: ws.library,
    template: ws.template,
    stemMap: groups,
    unpitched,
    songs: [GRACE, GOODNESS],
    date: DATE,
    outputRoot: ws.outputRoot,
  });
  if (!built.ok) return `setup failed: ${built.problems.join('; ')}`;
  const res = await editSet({ folder: projectFolder(ws), action: { kind: 'key', song: 'goodness', key: 'Bb' } });
  if (!res.ok) return `unexpected failure: ${res.problems.join('; ')}`;
  if (res.songs[1]?.folder === spaced && res.songs[1]?.shift === undefined) return undefined;
  return `expected native folder ${spaced} with no shift, got folder=${res.songs[1]?.folder} shift=${JSON.stringify(res.songs[1]?.shift)}`;
});

await check(3, 'planKey must report a non-note-name key token instead of saying the folder has no key', async () => {
  const ws = await createWorkspace();
  const badKey = 'Goodness of God-Victory-Gmaj-63.00bpm';
  await copySongAs(ws, GOODNESS, badKey);
  const { groups, unpitched } = await readStemMapParts(STEM_MAP_PATH);
  const built = await buildSet({
    library: ws.library,
    template: ws.template,
    stemMap: groups,
    unpitched,
    songs: [GRACE, badKey],
    date: DATE,
    outputRoot: ws.outputRoot,
  });
  if (!built.ok) return `setup failed: ${built.problems.join('; ')}`;
  const res = await editSet({ folder: projectFolder(ws), action: { kind: 'key', song: 'goodness', key: 'B' } });
  if (res.ok) return 'expected failure on non-note-name folder key';
  const msg = res.problems[0] ?? '';
  if (msg.includes('"Gmaj"') && msg.includes('not a note name')) return undefined;
  return `got misleading message: ${msg}`;
});

await check(4, 'enharmonic twin key with typed pad must not contradict the key the song stays in', async () => {
  const ws = await createWorkspace();
  await addPadTrack(ws);
  await addPad(ws, 'D', 120);
  const fSharp = 'Goodness of God-Victory-F#-63.00bpm';
  await copySongAs(ws, GOODNESS, fSharp);
  const { groups, unpitched } = await readStemMapParts(STEM_MAP_PATH);
  const built = await buildSet({
    library: ws.library,
    template: ws.template,
    stemMap: groups,
    unpitched,
    songs: [GRACE, fSharp],
    transitions: { 1: { type: 'pad', key: 'D' } },
    date: DATE,
    outputRoot: ws.outputRoot,
    recipe: { setManifest: ws.setManifest },
  });
  if (!built.ok) return `setup failed: ${built.problems.join('; ')}`;
  const res = await editSet({ folder: projectFolder(ws), action: { kind: 'key', song: 'goodness', key: 'Gb' } });
  if (!res.ok) return `unexpected failure: ${res.problems.join('; ')}`;
  const manifest = JSON.parse(await readFile(ws.setManifest, 'utf8')) as { songs: { stemsKey: string | null }[] };
  const stemsKey = manifest.songs[1]?.stemsKey;
  const padWarning = res.warnings.find((w) => w.startsWith('The pad after song 1 keeps its own key'));
  if (padWarning?.includes(`is now in ${stemsKey}.`)) return undefined;
  return `manifest stemsKey=${stemsKey}, warnings=${JSON.stringify(res.warnings)}`;
});

process.exit(failed > 0 ? 1 : 0);
