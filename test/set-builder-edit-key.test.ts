import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { child, childElements, parseAls, valueOf } from '../src/set-builder/als.ts';
import { buildSet } from '../src/set-builder/build-set.ts';
import { warpForPitch } from '../src/set-builder/write-set.ts';
import { editSet } from '../src/set-builder/edit-set.ts';
import { readStemMapParts, recipePath, stemMapParts, stemMapShape, type SetRecipe } from '../src/set-builder/recipe.ts';
import { CHARTS_API } from '../src/shared/routes.ts';
import type { SetCharts, SetManifest } from '../src/shared/set-manifest.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { CHURCH_SHOW, startFakeEos } from './fake-eos.ts';
import { startFakeProPresenter } from './fake-propresenter.ts';
import { loaded, readSetup, startRig, type Rig } from './harness.ts';
import {
  addPad,
  addPadTrack,
  addWeeklyShow,
  arrangementClips,
  copySongAs,
  createWorkspace,
  DATE,
  element,
  elements,
  GOODNESS,
  GOODNESS_STEMS,
  GRACE,
  GREAT_ARE,
  lightsPaths,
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
  trackName,
  value,
  writeConnectionsConfig,
  type Workspace,
} from './set-builder-harness.ts';

// `build-set edit --key` (setlist-controller#14): a native library folder in the new key when the library has one,
// otherwise a Complex Pro pitch shift on the song's pitched stems only. These tests read the .als the edit writes. None
// of them plays it: whether Live plays a warped clip as the XML says (the warp mode number, the warp markers, the loop
// in set beats, the fades) is proven only by Nick's check in Live on #14.

let rig: Rig | undefined;
const fakes: { close(): Promise<void> }[] = [];

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
  await removeWorkspaces();
});

function run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return output(spawn(process.execPath, ['src/set-builder/main.ts', ...args], { cwd: REPO_ROOT, env: { ...process.env, ...env } }));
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

// The stems of Goodness of God a pitch shift never touches, in the song's track order.
const UNPITCHED_STEMS = ['Click Track', 'Guide', 'Drums', 'Tambourine 1'];
const GOODNESS_IN_B_FLAT = 'Goodness of God-Victory-Bb-63.00bpm';

describe('the stem map marks the stems a pitch shift never touches', () => {
  it('config/stem-map.json marks the click, the guide and the drums unpitched, and nothing that plays a pitch', async () => {
    const { groups, unpitched = [] } = await readStemMapParts(STEM_MAP_PATH);
    const isUnpitched = (stem: string) => unpitched.includes(stem) || Object.entries(groups).some(([group, stems]) => unpitched.includes(group) && stems.includes(stem));
    expect(GOODNESS_STEMS.filter(isUnpitched)).toEqual(UNPITCHED_STEMS);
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
      // The warp markers map the clip's start and end to the seconds of the file it started and ended on unwarped.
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


  it('takes the shortest shift, from 6 down to 5 up', async () => {
    const { folder } = await builtSet();
    for (const [key, semitones] of [['F', -4], ['Eb', -6], ['D', 5], ['G', -2]] as const) {
      const edited = await run(['edit', folder, '--key', 'goodness', key]);
      expect(edited.code, key).toBe(0);
      expect((await readRecipeJson(folder)).songs[1]!.shift, key).toEqual({ key, semitones });
    }
  });

  it('shifts up with --up and down with --down', async () => {
    const { folder } = await builtSet();
    for (const [args, semitones] of [[['F', '--up'], 8], [['B', '--down'], -10]] as const) {
      const edited = await run(['edit', folder, '--key', 'goodness', ...args]);
      expect(edited.code, args.join(' ')).toBe(0);
      expect((await readRecipeJson(folder)).songs[1]!.shift?.semitones, args.join(' ')).toBe(semitones);
    }
  });

  it('warns above 3 semitones only', async () => {
    const { folder } = await builtSet();
    const four = await run(['edit', folder, '--key', 'goodness', 'F']);
    expect(four.stdout.split('\n')).toContain('Song 2 is shifted 4 semitones, which can sound unnatural. Check it in Live before the service.');
    const three = await run(['edit', folder, '--key', 'goodness', 'C']);
    expect(three.stdout).not.toContain('can sound unnatural');
  });

  it("a --key back to the folder's own key removes the shift and plays the song unwarped", async () => {
    const { workspace, folder } = await builtSet();
    expect((await run(['edit', folder, '--key', 'goodness', 'B'])).code).toBe(0);

    const back = await run(['edit', folder, '--key', 'goodness', 'A']);

    expect(back.stderr).toBe('');
    expect(back.stdout.split('\n')).toContain("Song 2 is back in A, its folder's own key.");
    expect((await readRecipeJson(folder)).songs[1]!.shift).toBeUndefined();
    expect(await stemsKeys(workspace.setManifest)).toEqual(['D', 'A']);
    for (const clip of (await songClips(workspace, 'Goodness of God')).map(played)) {
      expect({ stem: clip.stem, warped: clip.warped, pitch: clip.pitch }).toEqual({ stem: clip.stem, warped: 'false', pitch: 0 });
    }
  });

  it("does not take a folder of the song at another BPM as the song in the new key", async () => {
    const workspace = await createWorkspace();
    await copySongAs(workspace, GOODNESS, 'Goodness of God-Victory-Bb-68.00bpm');
    const built = await run(['grace', GOODNESS, '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);

    const edited = await run(['edit', folder, '--key', 'goodness', 'Bb']);

    expect(edited.stderr).toBe('');
    expect(edited.stdout.split('\n')).toContain('Song 2 is shifted up 1 semitone, from A to Bb, on its pitched stems: the library has no Goodness of God in Bb.');
    expect((await readRecipeJson(folder)).songs[1]).toMatchObject({ folder: GOODNESS, shift: { key: 'Bb', semitones: 1 } });
  });

  it('stops on two library folders of the song in the new key, and leaves the set as it was', async () => {
    const workspace = await createWorkspace();
    await copySongAs(workspace, GOODNESS, GOODNESS_IN_B_FLAT);
    await copySongAs(workspace, GOODNESS, 'Goodness of God-Victory-A#-63.00bpm');
    const built = await run(['grace', GOODNESS, '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);
    const before = await snapshotFolder(folder);

    const edited = await run(['edit', folder, '--key', 'goodness', 'Bb']);

    expect(edited.code).toBe(1);
    expect(edited.stderr.trim()).toBe(
      `The library holds 2 folders of Goodness of God in Bb; keep one:\n  Goodness of God-Victory-A#-63.00bpm\n  ${GOODNESS_IN_B_FLAT}`,
    );
    expect(await snapshotFolder(folder)).toEqual(before);
  });

  it('stops when the library cannot be read, and leaves the set as it was', async () => {
    const { workspace, folder } = await builtSet();
    const before = await snapshotFolder(folder);
    await rename(workspace.library, `${workspace.library} moved`);

    const edited = await run(['edit', folder, '--key', 'goodness', 'B']);

    expect(edited.code).toBe(1);
    expect(edited.stderr.trim()).toBe(`Cannot read the song library ${workspace.library}.`);
    expect(await snapshotFolder(folder)).toEqual(before);
  });

  it('a pad with a key of its own keeps it when the song after it changes key, and the summary says so', async () => {
    const workspace = await createWorkspace();
    await addPadTrack(workspace);
    await addPad(workspace, 'D', 120);
    const built = await run(['grace', 'goodness', '--pad', '1=D', '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    const folder = projectFolder(workspace);

    const keyed = await run(['edit', folder, '--key', 'goodness', 'C']);

    expect(keyed.stderr).toBe('');
    expect(keyed.stdout.split('\n')).toContain('The pad after song 1 keeps its own key, D, and Goodness of God is now in C.');
    expect(keyed.stdout).toContain('pad in D');
    expect((await readRecipeJson(folder)).transitions).toEqual({ 1: { type: 'pad', key: 'D' } });
  });

  it('a pitch-shifted song keeps its own locators as Live has them, and every track keeps its mixer volume', async () => {
    const { workspace, folder } = await builtSet();
    const xml = await readSetXml(setPath(workspace));
    await writeFile(setPath(workspace), gzipSync(setTrackMixerVolume(xml.replace('<Name Value="2 - Chorus" />', '<Name Value="2 - Chorus +LOOP" />'), 'BASS', '0.5')));

    const keyed = await run(['edit', folder, '--key', 'goodness', 'C']);

    expect(keyed.stderr).toBe('');
    const root = await readSet(setPath(workspace));
    expect(locatorList(root).map((locator) => locator.name)).toContain('2 - Chorus +LOOP');
    expect(mixerVolume(root, 'BASS')).toBe('0.5');
  });

  it("keeps a song's shift through a later edit of another song", async () => {
    const { workspace, folder } = await builtSet();
    expect((await run(['edit', folder, '--key', 'goodness', 'C'])).code).toBe(0);

    const added = await run(['edit', folder, '--add', 'trust']);

    expect(added.stderr).toBe('');
    expect((await readRecipeJson(folder)).songs.map((song) => song.shift)).toEqual([undefined, { key: 'C', semitones: 3 }, undefined]);
    expect(await stemsKeys(workspace.setManifest)).toEqual(['D', 'C', 'A']);
    const warped = (await songClips(workspace, 'Goodness of God')).map(played).filter((clip) => clip.warped === 'true');
    expect(warped.length).toBeGreaterThan(0);
    expect(warped.every((clip) => clip.pitch === 3)).toBe(true);
  });

  it('refuses a change between major and minor, and leaves the set as it was', async () => {
    const { folder } = await builtSet();
    const before = await snapshotFolder(folder);

    const minor = await run(['edit', folder, '--key', 'goodness', 'Bm']);

    expect(minor.code).toBe(1);
    expect(minor.stderr.trim()).toBe('Goodness of God is in A, a major key, and Bm is minor. --key moves a song to a key of the same kind.');
    expect(await snapshotFolder(folder)).toEqual(before);
  });

  it('refuses a song the set does not hold', async () => {
    const { folder } = await builtSet();

    const missing = await run(['edit', folder, '--key', 'great are', 'E']);

    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('"great are" matches no song in this set.');
  });

  it('gives a usage error, with exit 2, for a key that is no key and for --key, --up and --down used wrongly', async () => {
    const { folder } = await builtSet();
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
  }, 30_000);

  it.each([
    ['has no _unpitched list', {}],
    ['has an empty _unpitched list', { unpitched: [] }],
  ])('refuses a pitch shift when the stem map %s, since the click and guide would shift too', async (_label, unpitched) => {
    const workspace = await createWorkspace();
    const groups = await readStemMap();
    const built = await buildSet({ library: workspace.library, template: workspace.template, stemMap: groups, ...unpitched, songs: ['grace', 'goodness'], date: DATE, outputRoot: workspace.outputRoot });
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

  it('relabels the Eos song cues and saves the show when the set was lit', async () => {
    // The fake ProPresenter serves the playlist for 2026-11-15, whose songs these are.
    const THREE_PICTURES = '2026-11-15';
    const workspace = await createWorkspace();
    await copySongAs(workspace, GREAT_ARE, 'Yes and Amen-Housefires-D-72.00bpm');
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
    const fastEnv = { EOS_TIMEOUT_MS: '2000', EOS_SETTLE_MS: '0', EOS_KEY_GAP_MS: '0', PROPRESENTER_TIMEOUT_MS: '2000', PROPRESENTER_AGAIN_MS: '0' };
    const lit = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, connectionsConfig)], fastEnv);
    expect(lit.stderr).toBe('');
    expect(lit.code).toBe(0);
    const saved = eos.showPath()!;
    await writeFile(saved, 'saved-show-1');

    const keyed = await run(['edit', projectFolder(workspace, THREE_PICTURES), '--key', 'trust', 'B'], fastEnv);

    expect(keyed.stderr).toBe('');
    expect(keyed.code).toBe(0);
    expect(keyed.stdout).toContain('3. Trust In God  cue 1/22');
    expect(eos.showPath()).not.toBe(saved);
    expect(eos.cues().filter((cue) => ['1', '11', '22'].includes(cue.number)).map((cue) => cue.label)).toEqual([
      'This Is Amazing Grace',
      'Yes and Amen',
      'Trust In God',
    ]);
  });
});

describe('build-set edit --key and the band pages', { timeout: 30_000 }, () => {
  const revision = (wanted: number) =>
    Object.defineProperty((snapshot: Snapshot) => snapshot.chartRevision === wanted, 'name', { value: `chart revision ${wanted}` });

  // Builds Grace and Goodness of God, starts the rig on the set manifest, changes Goodness of God to `key`, and gives the
  // stems keys the server then serves.
  async function servedAfterKey(workspace: Workspace, key: string): Promise<{ title: string; stemsKey: string | null }[]> {
    const built = await run(['grace', GOODNESS, '--date', DATE, ...buildPaths(workspace)]);
    expect(built.code).toBe(0);
    rig = await startRig(locatorList(await readSet(setPath(workspace))), {}, { setManifest: workspace.setManifest });
    const viewer = await rig.connectViewer();
    expect((await viewer.snapshot(loaded)).chartRevision).toBe(1);
    const edited = await run(['edit', projectFolder(workspace), '--key', 'goodness', key]);
    expect(edited.stderr).toBe('');
    expect(edited.code).toBe(0);
    await viewer.snapshot(revision(2));
    const charts = await readSetup<SetCharts>(rig.server.httpPort, CHARTS_API, 'the charts');
    return charts.songs.map(({ title, stemsKey }) => ({ title, stemsKey }));
  }

  it('a pitch shift bumps chartRevision and serves the new stemsKey, so the charts, Nashville numbers and capo follow it', async () => {
    const workspace = await createWorkspace();
    expect(await servedAfterKey(workspace, 'B')).toEqual([
      { title: 'This Is Amazing Grace', stemsKey: 'D' },
      { title: 'Goodness of God', stemsKey: 'B' },
    ]);
  });

  it('a native key folder bumps chartRevision and serves the new stemsKey', async () => {
    const workspace = await createWorkspace();
    await copySongAs(workspace, GOODNESS, GOODNESS_IN_B_FLAT);
    expect(await servedAfterKey(workspace, 'Bb')).toEqual([
      { title: 'This Is Amazing Grace', stemsKey: 'D' },
      { title: 'Goodness of God', stemsKey: 'Bb' },
    ]);
  });
});

// Builds Grace then Goodness of God with nothing between them, the set every --key test changes Goodness of God in.
async function builtSet(): Promise<{ workspace: Workspace; folder: string }> {
  const workspace = await createWorkspace();
  const built = await run(['grace', 'goodness', '--date', DATE, ...buildPaths(workspace)]);
  expect(built.stderr).toBe('');
  expect(built.code).toBe(0);
  return { workspace, folder: projectFolder(workspace) };
}

// Sets the mixer Volume Manual value on the first group or audio track named `name`.
function setTrackMixerVolume(xml: string, name: string, volume: string): string {
  const pattern = new RegExp(`(<(?:GroupTrack|AudioTrack) [^>]*>[\\s\\S]*?<EffectiveName Value="${name}" />[\\s\\S]*?<Mixer>[\\s\\S]*?<Volume>[\\s\\S]*?<Manual Value=")[^"]*(")`);
  const next = xml.replace(pattern, `$1${volume}$2`);
  if (next === xml) throw new Error(`No track named ${name}`);
  return next;
}

function mixerVolume(root: Awaited<ReturnType<typeof readSet>>, name: string): string {
  const track = elements(element(root, 'LiveSet', 'Tracks')).find((candidate) => trackName(candidate) === name);
  if (!track) throw new Error(`No track named ${name}`);
  return value(track, 'DeviceChain', 'Mixer', 'Volume', 'Manual');
}
