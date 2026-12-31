import { execFile } from 'node:child_process';
import { constants, existsSync, type Dirent } from 'node:fs';
import { chmod, cp, lstat, mkdir, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Element } from './als.ts';
import { cueProjectFile, type CueFile } from './cue-clips.ts';
import { padProjectFile, type PadFile } from './pads.ts';
import { fileInSong, type Song } from './song.ts';
import { saveTime } from './weekly-show.ts';

// The built set is a self-contained Live project: each song's audio is copied into Songs/<title>/ in the
// project folder, so that songs whose files share a name ("Bass.wav", "Click Track.wav") never collide, each pad
// file into Songs/_pads/, and each spoken cue the build renders into Songs/_cues/.

// Where a clip's WAV is copied, as the path from the project folder, written the way Live writes it. readSong has
// already stopped the build on a clip whose file is outside its song's folder, so the throw is a guard the build never
// reaches.
export function projectFile(song: Song, clip: Element): string {
  const file = fileInSong(clip);
  if (file === undefined) throw new Error(`A clip in ${song.folder} does not refer to a file inside the song's folder.`);
  return audioCopy(song, file).to;
}

// One file to copy, under its own name: `from` is the path from the library folder, `to` the path from the project folder.
export type AudioCopy = { from: string; to: string };

function audioCopy(song: Song, file: string): AudioCopy {
  return { from: join(song.folder, file), to: `Songs/${song.title}/${basename(file)}` };
}

// One copy for each of the songs' clips, in service order. A clip whose file is outside its song's folder has none:
// readSong stops the build on it first.
function clipCopies(songs: Song[]): AudioCopy[] {
  return songs.flatMap((song) =>
    song.tracks
      .flatMap((track) => track.clips)
      .flatMap((clip) => {
        const file = fileInSong(clip);
        return file === undefined ? [] : [audioCopy(song, file)];
      }),
  );
}

// Every WAV the songs' clips refer to, once each, with the place its copy goes in the project. A song named twice
// in the service is copied once, and both point at that copy. buildSet has already stopped on two different files
// bound for one place (audioProblems).
export function audioCopies(songs: Song[]): AudioCopy[] {
  return [...new Map(clipCopies(songs).map(({ from, to }) => [to, from]))].map(([to, from]) => ({ from, to }));
}

// Each place in the project two different files are bound for, named as the first file bound there has it: two song
// folders with one title, or two files with one name in a song, would play each other's audio.
export function audioProblems(songs: Song[]): string[] {
  const firsts = new Map<string, AudioCopy>();
  const problems = new Set<string>();
  for (const copy of clipCopies(songs)) {
    const first = firsts.get(onDisk(copy.to));
    if (first === undefined) firsts.set(onDisk(copy.to), copy);
    else if (first.from !== copy.from) {
      problems.add(
        `${first.to} would hold two different files, ${first.from} and ${copy.from}. Each song's audio is copied to Songs/<title>/ by file name, so one set cannot hold two song folders with one title.`,
      );
    }
  }
  return [...problems];
}

// A place in the project as the disk tells places apart. APFS, as macOS formats it, ignores letter case and Unicode
// normalization in a name, so "Goodness of God" and "goodness of God" are one folder there.
function onDisk(place: string): string {
  return place.normalize('NFC').toLowerCase();
}

// A copy never replaces a file, and keeps the library file's timestamps, so its modification time still matches the
// clip's LastModDate. COPYFILE_FICLONE clones on Linux, on a disk that can. On a Mac libuv 1.52.1 writes every byte with
// it, so copyFiles clones there.
const COPY = { force: false, errorOnExist: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE };

// Copies each file into `folder` under its own name, as fs.cp with COPY does. On a Mac the copy of a plain file is an APFS
// clone, which shares the file's disk space until one of the two changes; from another disk it is a full copy.
async function copyFiles(files: string[], folder: string): Promise<void> {
  const plain: string[] = [];
  for (const file of files) {
    const to = join(folder, basename(file));
    // Everything but a plain file for a free place stays with fs.cp, which keeps a link a link and fails on a file already
    // there: cp would copy what the link points at, and replace the file.
    if (process.platform === 'darwin' && (await isPlainFile(file)) && !(await isThere(to))) plain.push(file);
    else await cp(file, to, COPY);
  }
  if (plain.length > 0) await cloneFiles(plain, folder);
}

const linkStat = (path: string) => lstat(path).catch(() => undefined);
const isPlainFile = async (path: string) => (await linkStat(path))?.isFile() === true;
const isThere = async (path: string) => (await linkStat(path)) !== undefined;

const run = promisify(execFile);

// How many files one cp takes. A path is at most 1,024 bytes on macOS, and the arguments of a command 1 MiB.
const CP_FILES = 100;

// Both commands are named by their paths, since another cp first on the PATH may have no -c. -p keeps the times where cp
// makes a full copy.
async function cloneFiles(files: string[], folder: string): Promise<void> {
  await mkdir(folder, { recursive: true });
  for (let start = 0; start < files.length; start += CP_FILES) {
    const batch = files.slice(start, start + CP_FILES);
    const failure = await run('/bin/cp', ['-cp', '--', ...batch, folder]).then(
      () => undefined,
      (error: ExecError) => error,
    );
    // A clone of a locked file is locked, whatever cp's options, and a locked file stops the removal of its set folder. A
    // failed cp leaves the files it did copy, so they are unlocked too, and chflags then fails on those it did not. A file
    // still locked only leaves a folder behind, so no failure here stops the build.
    await run('/usr/bin/chflags', ['--', 'nouchg,nouappnd', ...batch.map((file) => join(folder, basename(file)))]).catch(() => undefined);
    if (failure) throw new Error(cpProblem(failure, folder));
  }
}

type ExecError = Error & { code?: number | string; signal?: string; stderr?: string };

// The first line cp wrote, which names the file. The error's own message holds the whole command, with every file.
function cpProblem({ code, signal, stderr }: ExecError, folder: string): string {
  return stderr?.split('\n')[0] || `cp could not copy the files for ${folder}: ${signal ?? code}`;
}

// Copies each WAV from the library into the project folder, with its .asd analysis file when the library has
// one. Not every WAV has one (Fall Like Rain refers to ten without), and Live writes a new one for a WAV that
// has none.
export async function copyAudio(library: string, projectFolder: string, copies: AudioCopy[]): Promise<void> {
  for (const [folder, inFolder] of Map.groupBy(copies, ({ to }) => dirname(to))) {
    const files = inFolder.flatMap(({ from }) => {
      const wav = join(library, from);
      return existsSync(`${wav}.asd`) ? [wav, `${wav}.asd`] : [wav];
    });
    await copyFiles(files, join(projectFolder, folder));
  }
}

// Copies each pad file the set plays from the pads folder into the project, once each, at its place there
// (padProjectFile). Its .asd analysis file is not copied, even when the pads folder has one: Live writes one for a WAV it
// has never seen.
export async function copyPads(projectFolder: string, pads: PadFile[]): Promise<void> {
  for (const pad of new Map(pads.map((pad) => [pad.path, pad])).values()) {
    await copyFiles([pad.path], dirname(join(projectFolder, padProjectFile(pad))));
  }
}

// Writes each spoken cue's WAV into the project at its place there (cueProjectFile), last modified at the time its clip
// records. A cue file never replaces a file.
export async function copyCues(projectFolder: string, cues: CueFile[]): Promise<void> {
  for (const cue of cues) {
    const path = join(projectFolder, cueProjectFile(cue));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, cue.bytes, { flag: 'wx' });
    await utimes(path, cue.modified, cue.modified);
  }
}

const PROJECT_INFO = 'Ableton Project Info';

// Live sees a folder as a project by its Ableton Project Info folder. The project takes the first song's, whole;
// when the first song has none, it gets an empty one, as Live 12 makes for a new project.
export async function copyProjectInfo(library: string, songs: Song[], projectFolder: string): Promise<void> {
  const [first] = songs;
  const source = first && join(library, first.folder, PROJECT_INFO);
  const target = join(projectFolder, PROJECT_INFO);
  if (source && existsSync(source)) await cp(source, target, { ...COPY, recursive: true });
  else await mkdir(target);
}

// Copies what the old set folder holds that the new project does not. An edit of the spoken cues carries every song's audio
// this way, and any edit the takes Live recorded.
export async function carryOver(fromFolder: string, projectFolder: string): Promise<void> {
  const entries = await readdir(fromFolder, { withFileTypes: true });
  await copyEntries(fromFolder, entries.filter(({ name }) => !existsSync(join(projectFolder, name))), projectFolder);
}

// A folder takes its mode last, since nothing can be copied into a read-only one.
async function copyEntries(from: string, entries: Dirent[], to: string): Promise<void> {
  const files = entries.filter((entry) => !entry.isDirectory());
  await copyFiles(files.map(({ name }) => join(from, name)), to);
  for (const { name } of entries.filter((entry) => entry.isDirectory())) {
    const [source, target] = [join(from, name), join(to, name)];
    await mkdir(target);
    await copyEntries(source, await readdir(source, { withFileTypes: true }), target);
    await chmod(target, (await stat(source)).mode);
  }
}

export async function keepReplacedSet(alsPath: string, projectFolder: string, name: string, now: () => Date = () => new Date()): Promise<void> {
  await mkdir(join(projectFolder, 'Backup'), { recursive: true });
  for (;;) {
    const at = now();
    const kept = await cp(alsPath, join(projectFolder, 'Backup', `${name} (before edit ${saveTime(at)}).als`), COPY).then(
      () => true,
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ERR_FS_CP_EEXIST') return false;
        throw error;
      },
    );
    if (kept) return;
    await wait(1000 - at.getMilliseconds());
  }
}
