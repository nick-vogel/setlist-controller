import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, readdir, readFile, readlink, rename, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { carryOver, copyAudio } from '../src/set-builder/audio.ts';
import { buildSet, replaceFolder } from '../src/set-builder/build-set.ts';
import type { Voice } from '../src/set-builder/cue-voice.ts';
import { editSet } from '../src/set-builder/edit-set.ts';
import {
  addCuesTrack,
  addPad,
  addPadTrack,
  buildOptions,
  buildPaths,
  createWorkspace,
  DATE,
  GOODNESS,
  GOODNESS_STEMS,
  GRACE,
  libraryFile,
  projectFolder,
  removeWorkspaces,
  runBuildSet,
  snapshotFolder,
  type Workspace,
} from './set-builder-harness.ts';

afterEach(removeWorkspaces);

// What a test runs right after the set builder looks at a place with lstat, before it acts on the answer.
const afterLook = vi.hoisted(() => ({ run: undefined as ((path: string) => Promise<void>) | undefined }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, lstat: (path: string) => fs.lstat(path).finally(() => afterLook.run?.(path)) };
});
afterEach(() => {
  afterLook.run = undefined;
});

// How the set builder copies audio: on a Mac as APFS clones, which share the disk space of the file they came from, and
// everywhere with what a plain copy promises.
const onMac = process.platform === 'darwin';
const asRoot = process.getuid?.() === 0;
const run = promisify(execFile);

// The clone ID of each file, which APFS gives to a file and every clone of it, and to no other file. Node has no call for
// it, so Perl, which macOS ships, makes the system call: getattrlist (220), for ATTR_CMNEXT_CLONEID (0x100), with
// FSOPT_ATTR_CMN_EXTENDED (0x20).
const CLONE_IDS = `for my $path (@ARGV) {
  my $wanted = pack('SSLLLLL', 5, 0, 0, 0, 0, 0, 0x100);
  my $found = "\\0" x 12;
  syscall(220, $path, $wanted, $found, 12, 0x20) == 0 or die "$path: $!\\n";
  print unpack('x4Q', $found), "\\n";
}`;
async function cloneIds(paths: string[]): Promise<string[]> {
  const { stdout } = await run('/usr/bin/perl', ['-e', CLONE_IDS, ...paths]);
  return stdout.trim().split('\n');
}

const goodnessCopy = (workspace: Workspace, file: string) => join(projectFolder(workspace), 'Songs/Goodness of God', file);
const goodnessFiles = GOODNESS_STEMS.flatMap((stem) => [`${stem}.wav`, `${stem}.wav.asd`]);

describe('the audio of a built set on a Mac', { timeout: 30_000 }, () => {
  it.runIf(onMac)('shares the disk space of the library and the pads folder', async () => {
    const workspace = await createWorkspace();
    await addPadTrack(workspace);
    const pad = await addPad(workspace, 'A', 120);

    await buildSet(await buildOptions(workspace, [GRACE, GOODNESS], { transitions: { 1: { type: 'pad' } } }));

    expect(await cloneIds([...goodnessFiles.map((file) => goodnessCopy(workspace, file)), join(projectFolder(workspace), 'Songs/_pads/A.wav')])).toEqual(
      await cloneIds([...goodnessFiles.map((file) => libraryFile(workspace, GOODNESS, file)), pad]),
    );
  });

  it.runIf(onMac)('still shares it after an edit of the spoken cues, which carries every song across from the old set', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const voice: Voice = { word: () => Promise.resolve({ sampleRate: 48000, samples: new Int16Array(100).fill(5000) }) };
    await buildSet(await buildOptions(workspace, [GOODNESS], { voice }));

    expect(await editSet({ folder: projectFolder(workspace), action: { kind: 'cues' }, voice })).toMatchObject({ ok: true });

    expect(await cloneIds(goodnessFiles.map((file) => goodnessCopy(workspace, file)))).toEqual(await cloneIds(goodnessFiles.map((file) => libraryFile(workspace, GOODNESS, file))));
  });

  // Finder's Locked box sets the flag, and a locked file cannot be deleted.
  it.runIf(onMac && !asRoot)('is not locked when a library stem is, so a replaced set and a failed build leave no folder behind', async () => {
    const workspace = await createWorkspace();
    const locked = libraryFile(workspace, GOODNESS, 'Bass.wav');
    const unreadable = libraryFile(workspace, GOODNESS, 'Strings.wav');
    await run('/usr/bin/chflags', ['uchg', locked]);
    try {
      const options = { ...(await buildOptions(workspace, [GOODNESS])), replace: true };
      await buildSet(options);
      await buildSet(options);
      expect(await readdir(workspace.outputRoot)).toEqual([`${DATE} Sunday`]);

      await chmod(unreadable, 0o000);
      await expect(buildSet(options)).rejects.toThrow('Strings.wav');
      expect(await readdir(workspace.outputRoot)).toEqual([`${DATE} Sunday`]);
    } finally {
      await run('/usr/bin/chflags', ['-R', 'nouchg', workspace.dir]);
    }
  });
});

describe('copying audio into a set', { timeout: 30_000 }, () => {
  it('fails on a file that is already there, and keeps it', async () => {
    const workspace = await createWorkspace({ sharedLibrary: true });
    const project = join(workspace.dir, 'project');
    await mkdir(join(project, 'Songs/A'), { recursive: true });
    await writeFile(join(project, 'Songs/A/Bass.wav'), 'already there');

    await expect(copyAudio(workspace.library, project, [{ from: `${GOODNESS}/MultiTracks/Bass.wav`, to: 'Songs/A/Bass.wav' }])).rejects.toMatchObject({ code: 'ERR_FS_CP_EEXIST' });

    expect(await readFile(join(project, 'Songs/A/Bass.wav'), 'utf8')).toBe('already there');
  });

  it.each([
    { name: 'a link', target: 'first.wav' },
    { name: 'a link to nothing', target: 'gone.wav' },
  ])('fails on $name that is already there when it copies a link, and keeps it', async ({ target }) => {
    const { dir } = await createWorkspace({ sharedLibrary: true });
    const there = join(dir, 'project/Songs/A/Bass.wav');
    await mkdir(join(dir, 'project/Songs/A'), { recursive: true });
    await writeFile(join(dir, 'first.wav'), 'first');
    await symlink(join(dir, target), there);
    await writeFile(join(dir, 'second.wav'), 'second');
    await symlink('second.wav', join(dir, 'Bass.wav'));

    await expect(copyAudio(dir, join(dir, 'project'), [{ from: 'Bass.wav', to: 'Songs/A/Bass.wav' }])).rejects.toMatchObject({ code: 'ERR_FS_CP_EEXIST' });

    expect(await readlink(there)).toBe(join(dir, target));
  });

  it.runIf(onMac)('fails on a link another build makes once the place was found free, and keeps it', async () => {
    const { dir } = await createWorkspace({ sharedLibrary: true });
    const there = join(dir, 'project/Songs/A/Bass.wav');
    await mkdir(join(dir, 'project/Songs/A'), { recursive: true });
    await writeFile(join(dir, 'second.wav'), 'second');
    await symlink('second.wav', join(dir, 'Bass.wav'));
    // The first look routes the file, and the second comes right before the copy.
    let looks = 0;
    afterLook.run = async (path) => {
      if (path === there && ++looks === 2) await symlink(join(dir, 'first.wav'), there);
    };

    await expect(copyAudio(dir, join(dir, 'project'), [{ from: 'Bass.wav', to: 'Songs/A/Bass.wav' }])).rejects.toMatchObject({ code: 'EEXIST' });

    expect(await readlink(there)).toBe(join(dir, 'first.wav'));
  });

  // `between` other files stand between the two, so that they go to one cp or to two. The names that differ are one name only
  // on a disk that takes them as one, as a Mac's does. `links` names the folders whose file is a link.
  it.each([
    { name: 'the same name', first: 'Bass.wav', second: 'Bass.wav', between: 0 },
    { name: 'the same name, far apart', first: 'Bass.wav', second: 'Bass.wav', between: 150 },
    { name: 'a plain file, then a link', first: 'Bass.wav', second: 'Bass.wav', between: 0, links: ['b'] },
    { name: 'a link, then a plain file', first: 'Bass.wav', second: 'Bass.wav', between: 0, links: ['a'] },
    { name: 'two links', first: 'Bass.wav', second: 'Bass.wav', between: 0, links: ['a', 'b'] },
    ...(onMac
      ? [
          { name: 'names in another letter case', first: 'Bass.wav', second: 'bass.wav', between: 0 },
          { name: 'names in another letter case, far apart', first: 'Bass.wav', second: 'bass.wav', between: 150 },
          { name: 'names in another Unicode normalization', first: 'Caf\u00e9.wav', second: 'Cafe\u0301.wav', between: 0 },
          { name: 'names only the disk takes as one', first: 'Stra\u00dfe.wav', second: 'STRASSE.wav', between: 0 },
          { name: 'two links with names only the disk takes as one', first: 'Stra\u00dfe.wav', second: 'STRASSE.wav', between: 0, links: ['a', 'b'] },
        ]
      : []),
  ])('fails on two files bound for one place, keeps the first and leaves no set behind: $name', async ({ first, second, between, links = [] }) => {
    const { dir } = await createWorkspace({ sharedLibrary: true });
    for (const folder of ['a', 'b', 'c']) await mkdir(join(dir, folder));
    for (const [folder, file] of [['a', first], ['b', second]] as const) {
      const path = join(dir, folder, file);
      const linked = links.includes(folder);
      await writeFile(linked ? join(dir, `${folder}.wav`) : path, `from ${folder}`);
      if (linked) await symlink(join(dir, `${folder}.wav`), path);
    }
    const others = Array.from({ length: between }, (_, index) => `Stem ${index}.wav`);
    for (const file of others) await writeFile(join(dir, 'c', file), file);
    const copies = [`a/${first}`, ...others.map((file) => `c/${file}`), `b/${second}`].map((from) => ({ from, to: `Songs/X/${from.slice(2)}` }));

    await expect(copyAudio(dir, join(dir, 'project'), copies)).rejects.toMatchObject({ code: 'ERR_FS_CP_EEXIST' });

    expect(await readFile(join(dir, 'project/Songs/X', first), 'utf8')).toBe('from a');
    await mkdir(join(dir, 'Sets'));
    await expect(replaceFolder(join(dir, 'Sets/set'), (into) => copyAudio(dir, into, copies))).rejects.toThrow();
    expect(await readdir(join(dir, 'Sets'))).toEqual([]);
  });

  it('gives a copy the name it is bound for', async () => {
    const { dir } = await createWorkspace({ sharedLibrary: true });
    await mkdir(join(dir, 'a'));
    await writeFile(join(dir, 'a/Bass.wav'), 'a stem');

    await copyAudio(dir, join(dir, 'project'), [{ from: 'a/Bass.wav', to: 'Songs/X/Renamed.wav' }]);

    expect(await readdir(join(dir, 'project/Songs/X'))).toEqual(['Renamed.wav']);
    expect(await readFile(join(dir, 'project/Songs/X/Renamed.wav'), 'utf8')).toBe('a stem');
  });

  it.skipIf(asRoot)('stops the build with one short line that names a stem it cannot read', async () => {
    const workspace = await createWorkspace();
    const unreadable = libraryFile(workspace, GOODNESS, 'AG 3.wav');
    await chmod(unreadable, 0o000);

    const built = await runBuildSet(['goodness', '--date', DATE, ...buildPaths(workspace)]);

    expect(built.code).toBe(1);
    const [line, ...rest] = built.stderr.trimEnd().split('\n');
    expect(rest).toEqual([]);
    expect(line).toContain(unreadable);
    expect(line).toMatch(/permission denied/i);
    expect(line).not.toContain('Bass.wav');
  });

  it('links a stem that is a relative link in the library to the same file', async () => {
    const workspace = await createWorkspace();
    const stem = libraryFile(workspace, GOODNESS, 'Bass.wav');
    const real = libraryFile(workspace, GOODNESS, 'Real Bass.wav');
    await rename(stem, real);
    await symlink('Real Bass.wav', stem);

    await buildSet(await buildOptions(workspace, [GOODNESS]));

    expect(await readlink(goodnessCopy(workspace, 'Bass.wav'))).toBe(real);
  });

  it('copies every file of a folder with more files than one cp takes', async () => {
    const { dir } = await createWorkspace({ sharedLibrary: true });
    const names = Array.from({ length: 201 }, (_, index) => `Stem ${index}.wav`);
    await mkdir(join(dir, 'stems'));
    for (const name of names) await writeFile(join(dir, 'stems', name), name);

    await copyAudio(dir, join(dir, 'project'), names.map((name) => ({ from: `stems/${name}`, to: `Songs/A/${name}` })));

    expect(await snapshotFolder(join(dir, 'project/Songs/A'))).toEqual(await snapshotFolder(join(dir, 'stems')));
  });

  it("carries a folder of the old set across with its files' times, its folders' modes, its empty folders and its links", async () => {
    const { dir } = await createWorkspace({ sharedLibrary: true });
    const [old, project] = [join(dir, 'old'), join(dir, 'project')];
    const recorded = join(old, 'Samples/Recorded');
    const modified = 1_700_000_000;
    await mkdir(join(old, 'Samples/Empty'), { recursive: true });
    await mkdir(recorded);
    await mkdir(join(project, 'Held'), { recursive: true });
    await mkdir(join(old, 'Held'));
    await writeFile(join(old, 'Held/old.txt'), 'the new project holds this folder');
    await writeFile(join(recorded, 'take 1.wav'), 'a take');
    await utimes(join(recorded, 'take 1.wav'), modified, modified);
    await symlink('Recorded', join(old, 'Samples/Takes'));
    await chmod(recorded, 0o555);
    try {
      await carryOver(old, project);

      const copied = join(project, 'Samples');
      expect(await readdir(join(project, 'Held'))).toEqual([]);
      expect((await readdir(copied)).toSorted()).toEqual(['Empty', 'Recorded', 'Takes']);
      expect(await readdir(join(copied, 'Empty'))).toEqual([]);
      expect(await readdir(join(copied, 'Recorded'))).toEqual(['take 1.wav']);
      expect(await readFile(join(copied, 'Recorded/take 1.wav'), 'utf8')).toBe('a take');
      expect(Math.floor((await stat(join(copied, 'Recorded/take 1.wav'))).mtimeMs / 1000)).toBe(modified);
      expect((await lstat(join(copied, 'Recorded'))).mode & 0o777).toBe(0o555);
      expect(await readlink(join(copied, 'Takes'))).toBe(recorded);
    } finally {
      for (const folder of [recorded, join(project, 'Samples/Recorded')]) await chmod(folder, 0o755).catch(() => undefined);
    }
  });
});
