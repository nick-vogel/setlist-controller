import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { child, childElements, parseAls, valueOf } from '../src/set-builder/als.ts';
import { buildSet } from '../src/set-builder/build-set.ts';
import { warpForPitch } from '../src/set-builder/write-set.ts';
import { editSet } from '../src/set-builder/edit-set.ts';
import { readStemMapParts, recipePath, stemMapParts, stemMapShape, type SetRecipe } from '../src/set-builder/recipe.ts';
import { CHARTS_API } from '../src/shared/routes.ts';
import type { SetCharts, SetManifest } from '../src/shared/set-manifest.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, readSetup, startRig, type Rig } from './harness.ts';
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
  locatorList,
  projectFolder,
  readSet,
  readSetXml,
  readStemMap,
  removeWorkspaces,
  REPO_ROOT,
  setPath,
  snapshotFolder,
  STEM_MAP_PATH,
  stemOf,
  value,
  type Workspace,
} from './set-builder-harness.ts';

// `build-set edit --key` (setlist-controller#14): a native library folder in the new key when the library has one,
// otherwise a Complex Pro pitch shift on the song's pitched stems only.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await removeWorkspaces();
});

function run(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return output(spawn(process.execPath, ['src/set-builder/main.ts', ...args], { cwd: REPO_ROOT, env: process.env }));
}

function output(child: ChildProcessWithoutNullStreams): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

const buildPaths = (workspace: Workspace) => [
  '--library',
  workspace.library,
  '--template',
  workspace.template,
  '--output-root',
  workspace.outputRoot,
  '--set-manifest',
  workspace.setManifest,
  '--show-folder',
  workspace.showFolder,
];

async function readRecipeJson(folder: string): Promise<SetRecipe> {
  return JSON.parse(await readFile(recipePath(folder), 'utf8')) as SetRecipe;
}

async function stemsKeys(path: string): Promise<(string | null)[]> {
  return (JSON.parse(await readFile(path, 'utf8')) as SetManifest).songs.map((song) => song.stemsKey);
}

type Clip = ReturnType<typeof arrangementClips>[number];

// Every song clip of the built set (the pad clips left out) whose file is in the song's project folder `Songs/<title>/`.
async function songClips(workspace: Workspace, title: string): Promise<Clip[]> {
  const root = await readSet(setPath(workspace));
  return elements(element(root, 'LiveSet', 'Tracks'), 'AudioTrack')
    .flatMap(arrangementClips)
    .filter((clip) => value(clip, 'SampleRef', 'FileRef', 'RelativePath').startsWith(`Songs/${title}/`));
}

// A clip as the tests compare it: its stem, where it sits, and how it plays its audio.
function played(clip: Clip) {
  const markers = elements(element(clip, 'WarpMarkers'), 'WarpMarker').map((marker) => ({
    sec: Number(marker.attributes.SecTime),
    beat: Number(marker.attributes.BeatTime),
  }));
  return {
    stem: stemOf(clip),
    start: Number(value(clip, 'CurrentStart')),
    end: Number(value(clip, 'CurrentEnd')),
    loopStart: Number(value(clip, 'Loop', 'LoopStart')),
    loopEnd: Number(value(clip, 'Loop', 'LoopEnd')),
    warped: value(clip, 'IsWarped'),
    warpMode: value(clip, 'WarpMode'),
    pitch: Number(value(clip, 'PitchCoarse')),
    markers,
  };
}

const UNPITCHED_STEMS = ['Click Track', 'Guide', 'Drums', 'Tambourine 1'];
const GOODNESS_IN_B_FLAT = 'Goodness of God-Victory-Bb-63.00bpm';

describe('the stem map marks the stems a pitch shift never touches', () => {
  it('config/stem-map.json lists the unpitched groups and stems, and every name it lists is a group or a stem of the map', async () => {
    const parts = await readStemMapParts(STEM_MAP_PATH);
    expect(parts.unpitched).toEqual(['DRUMS', 'GUIDE', 'MT CLICK', 'Shaker', 'Aux Drums']);
    expect(Object.keys(parts.groups)).not.toContain('_unpitched');
    expect(Object.keys(await readStemMap())).not.toContain('_unpitched');
  });

  it('keeps _unpitched out of the groups, and stops on a name that is no group and no stem', () => {
    expect(stemMapShape({ DRUMS: ['Drums'], BASS: ['Bass'], _unpitched: ['DRUMS'] })).toEqual({ DRUMS: ['Drums'], BASS: ['Bass'] });
    expect(stemMapParts({ DRUMS: ['Drums'], OTHER: ['Shaker', 'FX'], _unpitched: ['DRUMS', 'Shaker'] }).unpitched).toEqual(['DRUMS', 'Shaker']);
    expect(stemMapParts({ DRUMS: ['Drums'] }).unpitched).toBeUndefined();
    expect(() => stemMapParts({ DRUMS: ['Drums'], _unpitched: ['DRUMZ'] }, 'my-map.json')).toThrow(
      'my-map.json lists "DRUMZ" under _unpitched, which is no group and no stem of the map.',
    );
    expect(() => stemMapParts({ DRUMS: ['Drums'], _unpitched: 'DRUMS' }, 'my-map.json')).toThrow(
      'my-map.json lists _unpitched as something other than a list of names. Put the groups and stems in brackets: "_unpitched": ["DRUMS"].',
    );
  });
});

describe('warping a clip for a pitch shift', () => {
  // An unwarped clip from set beat 0 to 8 that starts on second 10 of its file.
  const clip = () =>
    child(
      parseAls(
        '<?xml version="1.0" encoding="UTF-8"?><AudioClip Time="0"><CurrentStart Value="0" /><CurrentEnd Value="8" /><Loop><LoopStart Value="10" /><LoopEnd Value="16" /><StartRelative Value="0" /><OutMarker Value="16" /><HiddenLoopStart Value="10" /><HiddenLoopEnd Value="16" /></Loop><IsWarped Value="false" /><WarpMode Value="0" /><PitchCoarse Value="0" /><WarpMarkers><WarpMarker Id="0" SecTime="0" BeatTime="0" /></WarpMarkers></AudioClip>',
      ).root,
    );
  const markers = (warped: ReturnType<typeof clip>) =>
    childElements(child(warped, 'WarpMarkers'), 'WarpMarker').map((marker) => [Number(marker.attributes.BeatTime), Number(marker.attributes.SecTime)]);

  it('puts a marker on each tempo step, so each stretch plays at the tempo the set holds there', () => {
    const warped = warpForPitch(clip(), [{ time: -63072000, bpm: 60 }, { time: 4, bpm: 60 }, { time: 4, bpm: 120 }], -3);
    expect(markers(warped)).toEqual([
      [0, 10],
      [4, 14],
      [8, 16],
    ]);
    expect(['IsWarped', 'WarpMode', 'PitchCoarse'].map((name) => valueOf(warped, name))).toEqual(['true', '6', '-3']);
    expect(['LoopStart', 'LoopEnd', 'OutMarker', 'HiddenLoopStart', 'HiddenLoopEnd'].map((name) => Number(valueOf(warped, 'Loop', name)))).toEqual([0, 8, 8, 0, 8]);
  });

  it('puts a marker on each beat of a tempo ramp, and none on a held tempo', () => {
    const warped = warpForPitch(clip(), [{ time: 0, bpm: 60 }, { time: 2, bpm: 120 }], 1);
    const found = markers(warped);
    expect(found.map(([beat]) => beat)).toEqual([0, 1, 2, 8]);
    // From the ramp's end the tempo holds at 120: 6 beats in 3 seconds.
    expect(found[3]![1]! - found[2]![1]!).toBeCloseTo(3, 9);
  });
});

describe('build-set edit --key', { timeout: 30_000 }, () => {
  it('uses the native library folder in the new key: unwarped clips, its audio, the pad and stemsKey in the new key', async () => {
    const workspace = await createWorkspace();
    await addPadTrack(workspace);
    await addPad(workspace, 'A', 120);
    await addPad(workspace, 'Bb', 120);
    await copySongAs(workspace, GOODNESS, GOODNESS_IN_B_FLAT);
    const built = await run(['grace', GOODNESS, '--pad', '1', '--date', DATE, ...buildPaths(workspace)]);
    expect(built.stderr).toBe('');
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);

    const edited = await run(['edit', folder, '--key', 'goodness', 'Bb']);

    expect(edited.stderr).toBe('');
    expect(edited.code).toBe(0);
    expect(edited.stdout.split('\n')).toContain(`Song 2 is now ${GOODNESS_IN_B_FLAT}, the library's own Bb.`);
    expect(edited.stdout).toContain('pad in Bb');
    const recipe = await readRecipeJson(folder);
    expect(recipe.songs.map(({ folder: songFolder, shift }) => ({ songFolder, shift }))).toEqual([
      { songFolder: GRACE, shift: undefined },
      { songFolder: GOODNESS_IN_B_FLAT, shift: undefined },
    ]);
    expect(await stemsKeys(workspace.setManifest)).toEqual(['D', 'Bb']);
    expect(existsSync(join(folder, 'Songs/_pads/Bb.wav'))).toBe(true);
    expect(existsSync(join(folder, 'Songs/_pads/A.wav'))).toBe(false);
    const clips = (await songClips(workspace, 'Goodness of God')).map(played);
    expect(clips.length).toBeGreaterThan(0);
    for (const clip of clips) expect({ stem: clip.stem, warped: clip.warped, pitch: clip.pitch }).toEqual({ stem: clip.stem, warped: 'false', pitch: 0 });
  });

  it('with no native folder, shifts the pitched stems with Complex Pro and leaves the unpitched stems unwarped at 0', async () => {
    const workspace = await createWorkspace();
    await addPadTrack(workspace);
    await addPad(workspace, 'A', 120);
    await addPad(workspace, 'B', 120);
    const built = await run(['grace', 'goodness', '--pad', '1', '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);
    const before = new Map((await songClips(workspace, 'Goodness of God')).map(played).map((clip) => [`${clip.stem}@${clip.start}`, clip]));
    const graceBefore = (await songClips(workspace, 'This Is Amazing Grace')).map(played);

    const edited = await run(['edit', folder, '--key', '2', 'B']);

    expect(edited.stderr).toBe('');
    expect(edited.code).toBe(0);
    expect(edited.stdout.split('\n')).toContain('Song 2 is shifted up 2 semitones, from A to B, on its pitched stems: the library has no Goodness of God in B.');
    expect(edited.stdout).toMatch(/^2\. Goodness of God {2}.* {2}in B \(up 2\)$/m);
    expect(edited.stdout).toContain('pad in B');
    const recipe = await readRecipeJson(folder);
    expect(recipe.songs[1]).toMatchObject({ folder: GOODNESS, shift: { key: 'B', semitones: 2 } });
    expect(await stemsKeys(workspace.setManifest)).toEqual(['D', 'B']);
    expect(existsSync(join(folder, 'Songs/_pads/B.wav'))).toBe(true);

    const after = (await songClips(workspace, 'Goodness of God')).map(played);
    expect(after.length).toBe(before.size);
    const stems = new Set(after.map((clip) => clip.stem));
    for (const stem of UNPITCHED_STEMS) expect(stems).toContain(stem);
    for (const clip of after) {
      const old = before.get(`${clip.stem}@${clip.start}`);
      expect(old, clip.stem).toBeDefined();
      if (UNPITCHED_STEMS.includes(clip.stem)) {
        expect(clip, clip.stem).toEqual(old);
        continue;
      }
      expect({ stem: clip.stem, warped: clip.warped, warpMode: clip.warpMode, pitch: clip.pitch }).toEqual({ stem: clip.stem, warped: 'true', warpMode: '6', pitch: 2 });
      expect({ start: clip.start, end: clip.end }).toEqual({ start: old!.start, end: old!.end });
      // Warped, the clip plays the audio it played unwarped, from the same second to the same second, beat for beat.
      expect(clip.loopStart).toBe(clip.start);
      expect(clip.loopEnd).toBe(clip.end);
      const first = clip.markers[0]!;
      const last = clip.markers.at(-1)!;
      expect(first).toEqual({ sec: old!.loopStart, beat: clip.start });
      expect(last.beat).toBe(clip.end);
      expect(last.sec).toBeCloseTo(old!.loopEnd, 3);
    }
    expect((await songClips(workspace, 'This Is Amazing Grace')).map(played)).toEqual(graceBefore);
  });

  it('takes the shortest shift, --up or --down when given, warns above 3 semitones, and a return to the folder key clears it', async () => {
    const workspace = await createWorkspace();
    const built = await run(['grace', 'goodness', '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);
    const steps: { args: string[]; shift: { key: string; semitones: number } | undefined; warns: boolean }[] = [
      { args: ['--key', 'goodness', 'F'], shift: { key: 'F', semitones: -4 }, warns: true },
      { args: ['--key', 'goodness', 'F', '--up'], shift: { key: 'F', semitones: 8 }, warns: true },
      { args: ['--key', 'goodness', 'B', '--down'], shift: { key: 'B', semitones: -10 }, warns: true },
      { args: ['--key', 'goodness', 'Eb'], shift: { key: 'Eb', semitones: -6 }, warns: true },
      { args: ['--key', 'goodness', 'G'], shift: { key: 'G', semitones: -2 }, warns: false },
      { args: ['--key', 'goodness', 'A'], shift: undefined, warns: false },
    ];

    for (const { args, shift, warns } of steps) {
      const edited = await run(['edit', folder, ...args]);
      expect(edited.stderr, args.join(' ')).toBe('');
      expect(edited.code, args.join(' ')).toBe(0);
      expect((await readRecipeJson(folder)).songs[1]!.shift, args.join(' ')).toEqual(shift);
      const warning = `Song 2 is shifted ${Math.abs(shift?.semitones ?? 0)} semitones, which can sound unnatural. Check it in Live before the service.`;
      if (warns) expect(edited.stdout.split('\n'), args.join(' ')).toContain(warning);
      else expect(edited.stdout, args.join(' ')).not.toContain('can sound unnatural');
    }
    expect(edited(await readRecipeJson(folder))).toBe(GOODNESS);
    expect(await stemsKeys(workspace.setManifest)).toEqual(['D', 'A']);
    for (const clip of (await songClips(workspace, 'Goodness of God')).map(played)) {
      expect({ stem: clip.stem, warped: clip.warped, pitch: clip.pitch }).toEqual({ stem: clip.stem, warped: 'false', pitch: 0 });
    }

    function edited(recipe: SetRecipe): string {
      return recipe.songs[1]!.folder;
    }
  }, 60_000);

  it('a pad with a key of its own keeps it and says so; a shifted song keeps its Live edits, and its shift through a later edit', async () => {
    const workspace = await createWorkspace();
    await addPadTrack(workspace);
    await addPad(workspace, 'D', 120);
    const built = await run(['grace', 'goodness', '--pad', '1=D', '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);
    const xml = await readSetXml(setPath(workspace));
    await writeFile(setPath(workspace), gzipSync(xml.replace('<Name Value="2 - Chorus" />', '<Name Value="2 - Chorus +LOOP" />')));

    const keyed = await run(['edit', folder, '--key', 'goodness', 'C']);

    expect(keyed.stderr).toBe('');
    expect(keyed.code).toBe(0);
    expect(keyed.stdout.split('\n')).toContain('The pad after song 1 keeps its own key, D, and Goodness of God is now in C.');
    expect(keyed.stdout).toContain('pad in D');
    expect((await readRecipeJson(folder)).transitions).toEqual({ 1: { type: 'pad', key: 'D' } });
    expect(locatorList(await readSet(setPath(workspace))).map((locator) => locator.name)).toContain('2 - Chorus +LOOP');

    const added = await run(['edit', folder, '--add', 'trust']);

    expect(added.stderr).toBe('');
    expect(added.code).toBe(0);
    expect((await readRecipeJson(folder)).songs.map((song) => song.shift)).toEqual([undefined, { key: 'C', semitones: 3 }, undefined]);
    expect(await stemsKeys(workspace.setManifest)).toEqual(['D', 'C', 'A']);
    expect((await songClips(workspace, 'Goodness of God')).map(played).filter((clip) => clip.warped === 'true').every((clip) => clip.pitch === 3)).toBe(true);
    expect(locatorList(await readSet(setPath(workspace))).map((locator) => locator.name)).toContain('2 - Chorus +LOOP');
  });

  it('refuses a change between major and minor, a key that is no key, and a bad flag, and leaves the set as it was', async () => {
    const workspace = await createWorkspace();
    const built = await run(['grace', 'goodness', '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);
    const before = await snapshotFolder(folder);

    const minor = await run(['edit', folder, '--key', 'goodness', 'Bm']);
    expect(minor.code).toBe(1);
    expect(minor.stderr.trim()).toBe('Goodness of God is in A, a major key, and Bm is minor. --key moves a song to a key of the same kind.');

    const missing = await run(['edit', folder, '--key', 'great are', 'E']);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('"great are" matches no song in this set.');

    const usage: [string[], string][] = [
      [['--key', 'goodness', 'H'], '--key goodness H: "H" is not a key. A key is a note name, A to G, then # or b, then m for minor: G, F#, Bb, Em.'],
      [['--key', 'goodness'], '--key requires two arguments: --key <song> <new key>.'],
      [['--key', 'goodness', 'B', '--up', '--down'], 'Give --up or --down, not both.'],
      [['--drop', 'goodness', '--up'], '--up and --down can only be used with --key.'],
      [['--key', 'goodness', 'B', '--drop', '1'], 'Give one edit action per command: --swap, --add, --drop, or --key.'],
    ];
    for (const [args, problem] of usage) {
      const refused = await run(['edit', folder, ...args]);
      expect(refused.code, args.join(' ')).toBe(2);
      expect(refused.stderr.split('\n')[0], args.join(' ')).toBe(problem);
    }
    expect(await snapshotFolder(folder)).toEqual(before);
  }, 60_000);

  it('refuses a pitch shift when the stem map marks no unpitched stems, since the click and guide would shift too', async () => {
    const workspace = await createWorkspace();
    const groups = await readStemMap();
    const built = await buildSet({ library: workspace.library, template: workspace.template, stemMap: groups, songs: ['grace', 'goodness'], date: DATE, outputRoot: workspace.outputRoot });
    expect(built.ok).toBe(true);
    const folder = projectFolder(workspace);
    const before = await snapshotFolder(folder);

    const result = await editSet({ folder, action: { kind: 'key', song: 'goodness', key: 'B' } });

    expect(result).toEqual({
      ok: false,
      problems: ['The stem map marks no unpitched stems with "_unpitched", so a pitch shift of Goodness of God would shift its click and guide too.'],
    });
    expect(await snapshotFolder(folder)).toEqual(before);
  });
});

describe('build-set edit --key and the band pages', { timeout: 30_000 }, () => {
  const revision = (wanted: number) =>
    Object.defineProperty((snapshot: Snapshot) => snapshot.chartRevision === wanted, 'name', { value: `chart revision ${wanted}` });

  it('bumps chartRevision and serves the new stemsKey, so the charts, Nashville numbers and capo follow the key', async () => {
    const workspace = await createWorkspace();
    const built = await run(['grace', 'goodness', '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    rig = await startRig(locatorList(await readSet(setPath(workspace))), {}, { setManifest: workspace.setManifest });
    const viewer = await rig.connectViewer();
    expect((await viewer.snapshot(loaded)).chartRevision).toBe(1);

    const edited = await run(['edit', projectFolder(workspace), '--key', 'goodness', 'B']);
    expect(edited.stderr).toBe('');
    expect(edited.code).toBe(0);

    await viewer.snapshot(revision(2));
    const charts = await readSetup<SetCharts>(rig.server.httpPort, CHARTS_API, 'the charts');
    expect(charts.songs.map(({ title, stemsKey }) => ({ title, stemsKey }))).toEqual([
      { title: 'This Is Amazing Grace', stemsKey: 'D' },
      { title: 'Goodness of God', stemsKey: 'B' },
    ]);
  });
});
