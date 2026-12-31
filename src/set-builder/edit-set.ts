import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { SetManifest } from '../shared/set-manifest.ts';
import { readAls, type AlsDocument } from './als.ts';
import { buildSet, setFolder, setName, type SongOrders, type SongSummary, type Transition, type Transposition } from './build-set.ts';
import { readBuiltSet } from './built-set.ts';
import type { Voice } from './cue-voice.ts';
import { EOS_LIMITS, type EosLimits } from './eos.ts';
import { listed, matchSongs, songFolders, unreadableLibrary, type LibraryFolders } from './library.ts';
import { lightsStep } from './lights.ts';
import { orderWarnings } from './order-lines.ts';
import { extractLiveEdits } from './live-edits.ts';
import { PROPRESENTER_AGAIN_MS, PROPRESENTER_TIMEOUT_MS } from './propresenter.ts';
import { isKey, KEY_GRAMMAR, sameKey, songFolderParts, songNoteKey } from './pads.ts';
import { sameName } from './name-rule.ts';
import { oneLine, readRecipe, readStemMapParts, unfinished, updateRecipe, type RecipeSong, type SetRecipe, type StemMapParts } from './recipe.ts';
import { remakeCues } from './remake-cues.ts';
import { readKey } from '../shared/transpose.ts';
import { buildManifest, writeJsonAtomic } from './set-manifest.ts';
import { songTitle } from './song.ts';
import { padAfterLast } from './timeline.ts';

// `build-set edit`: changes one song of an already-built set (swaps, adds or drops it) using
// its saved `set-recipe.json`, carrying every untouched song's locators, track mixer volumes and
// clip gains from the existing `.als` into the new one, and regenerating every target
// recorded in the recipe (`.als` + APFS-cloned audio/pads, `set-manifest.json`, and Eos lighting
// cues when `--lights` was used, unless the edit left the song titles and their order as the last finished lights step
// labelled them). It also moves one song to another key (--key): to the library's own folder of the song
// in that key when it has one, and otherwise by a pitch shift of the song's pitched stems. Any validation error leaves
// all existing files untouched.

export const LIGHTS_UNRECORDED = "The lights are done, but the set's recipe cannot record them, so build-set edit will not relabel the cues:";

export const LIGHTS_LEFT_ALONE =
  'The lights were left alone: the song titles, in order, are the ones the last lights step labelled. --lights runs the step again, for example after a background changed in ProPresenter.';

export const EDIT_USAGE = `Usage:
  pnpm build-set edit [<set folder>] [--date YYYY-MM-DD] [--output-root <folder>] --swap <song> <replacement>
  pnpm build-set edit [<set folder>] [--date YYYY-MM-DD] [--output-root <folder>] --add <song> [--at <pos>]
  pnpm build-set edit [<set folder>] [--date YYYY-MM-DD] [--output-root <folder>] --drop <song>
  pnpm build-set edit [<set folder>] [--date YYYY-MM-DD] [--output-root <folder>] --key <song> <new key> [--up | --down]
  pnpm build-set edit [<set folder>] [--date YYYY-MM-DD] [--output-root <folder>] --cues`;

export type EditAction =
  | { kind: 'swap'; song: string; replacement: string }
  | { kind: 'add'; song: string; at?: number }
  | { kind: 'drop'; song: string }
  // `direction` forces a pitch shift up or down; the shortest shift, from 6 down to 5 up, by default.
  | { kind: 'key'; song: string; key: string; direction?: ShiftDirection }
  // Changes no song: makes the spoken cues again from the saved locators (remake-cues.ts).
  | { kind: 'cues' };

// The way --up or --down forces a --key pitch shift.
export type ShiftDirection = 'up' | 'down';

export type EditOptions = {
  folder: string;
  action: EditAction;
  limits?: EosLimits;
  proPresenterTimeoutMs?: number;
  proPresenterAgainMs?: number;
  lightsPicks?: string | undefined;
  lightsConfigPath?: string | undefined;
  // What speaks the spoken cues: macOS `say` by default.
  voice?: Voice;
};

export type EditResult =
  | {
      ok: true;
      date: string;
      setPath: string;
      songs: SongSummary[];
      warnings: string[];
      lightsLines: string[];
      lightsProblem?: string;
      manifestProblem?: string;
    }
  | { ok: false; problems: string[] };

// Resolves a song selector against the built set's current songs: either a 1-based position number
// or a case-insensitive title / folder name match (exact match wins over substring).
export function resolveRecipeSong(songs: RecipeSong[], query: string): { ok: true; position: number } | { ok: false; problem: string } {
  const trimmed = query.trim();
  if (trimmed === '') return { ok: false, problem: `Song selector cannot be empty. The set's songs are:${listedSongs(songs)}` };
  if (/^\d+$/.test(trimmed)) {
    const position = Number(trimmed);
    if (position < 1 || position > songs.length) {
      return { ok: false, problem: `Song position ${trimmed} is out of range; the set has ${songs.length} ${songs.length === 1 ? 'song' : 'songs'}:${listedSongs(songs)}` };
    }
    return { ok: true, position };
  }
  const key = trimmed.toLowerCase();
  const exact = songs.flatMap((song, index) => (song.title.toLowerCase() === key || song.folder.toLowerCase() === key ? [index + 1] : []));
  if (exact.length === 1) return { ok: true, position: exact[0]! };
  const matches = exact.length > 1 ? exact : songs.flatMap((song, index) => (song.title.toLowerCase().includes(key) || song.folder.toLowerCase().includes(key) ? [index + 1] : []));
  if (matches.length === 0) {
    return { ok: false, problem: `"${query}" matches no song in this set. The set's songs are:${listedSongs(songs)}` };
  }
  if (matches.length > 1) {
    const named = matches.map((position) => `\n  ${position}. ${songs[position - 1]!.title} (${songs[position - 1]!.folder})`).join('');
    return { ok: false, problem: `"${query}" matches ${matches.length} songs in this set; name it by position (1-${songs.length}) or more fully:${named}` };
  }
  return { ok: true, position: matches[0]! };
}

export async function editSet(options: EditOptions): Promise<EditResult> {
  const folder = resolve(options.folder);
  const reading = await readRecipe(folder);
  if (!reading.ok) return { ok: false, problems: [reading.problem] };
  const recipe = reading.recipe;
  const expectedFolder = setFolder(dirname(folder), recipe.date);
  if (folder !== expectedFolder) {
    return { ok: false, problems: [`${folder} is not the set folder for ${recipe.date}, which is ${expectedFolder}. Run build-set edit on that folder.`] };
  }

  const name = setName(recipe.date);
  const existingAlsPath = join(folder, `${name}.als`);
  if (!existsSync(existingAlsPath)) {
    return { ok: false, problems: [`Existing set file ${existingAlsPath} was not found.`] };
  }

  let set: AlsDocument;
  let liveEdits;
  try {
    set = await readAls(existingAlsPath);
    liveEdits = extractLiveEdits(set);
  } catch (error) {
    return { ok: false, problems: [`Existing set file ${existingAlsPath} cannot be read: ${oneLine(error)}`] };
  }

  if (options.action.kind === 'cues') return editCues(set, recipe, { folder, setPath: existingAlsPath, name, voice: options.voice });

  const planned = await planEdit(recipe, options.action);
  if (!planned.ok) return { ok: false, problems: planned.problems };

  let stemMap: StemMapParts;
  try {
    stemMap =
      recipe.stemMapPath !== undefined
        ? await readStemMapParts(recipe.stemMapPath)
        : { groups: recipe.stemMap!, ...(recipe.unpitched === undefined ? {} : { unpitched: recipe.unpitched }) };
  } catch (error) {
    return { ok: false, problems: [oneLine(error)] };
  }

  const outputRoot = dirname(folder);
  // The titles the last lights step labelled, when it finished, and whether the set still holds them before this edit.
  // It does not when a title was renamed in Live since, or when a step labelled titles that no recipe could record.
  const lastLabelled = recipe.lights?.finished === true ? recipe.lights.labelled : undefined;
  const holdsLabelled = async () => lastLabelled !== undefined && isDeepStrictEqual(await titlesAsBuilt(outputRoot, recipe.date), lastLabelled);
  const labelledBefore = await holdsLabelled();

  // Each song's order as the plan build read it. The new recipe records every one, but an untouched song keeps the flags
  // Live saved: its order flags only a section the old set never held, one an overlap this edit takes away had cut.
  const orders: SongOrders = Object.fromEntries(planned.songs.flatMap(({ order }, index) => (order === undefined ? [] : [[index + 1, order]])));

  const built = await buildSet({
    library: recipe.library,
    template: recipe.template,
    stemMap: stemMap.groups,
    ...(stemMap.unpitched === undefined ? {} : { unpitched: stemMap.unpitched }),
    songs: planned.songs.map((song) => song.folder),
    transpositions: planned.songs.map((song) => song.shift),
    date: recipe.date,
    outputRoot,
    replace: true,
    carryOver: true,
    transitions: planned.transitions,
    orders,
    pads: recipe.pads,
    ...(options.voice === undefined ? {} : { voice: options.voice }),
    // The new recipe says no lights step has finished until this edit's one has, or is left out, so an edit that stops
    // in between never leaves a record that lets the next one skip the step.
    recipe: { ...recipe, charts: planned.songs, ...(recipe.lights === undefined ? {} : { lights: unfinished(recipe.lights) }) },
    liveEdits: {
      edits: liveEdits,
      untouched: planned.untouched,
      boundary: planned.boundary,
      uncut: new Map(
        [...planned.untouched].flatMap(([next, old]) => {
          const cut = overlapAfter(recipe, old);
          return cut !== undefined && overlapAfter(planned, next) === undefined ? [[next, cut] as const] : [];
        }),
      ),
      oldStarts: new Map(recipe.songs.map((song, index) => [index + 1, song.start])),
    },
  });

  if (!built.ok) return { ok: false, problems: built.problems };
  // The lines and warnings of an order go with a song built from the library alone: an untouched song holds what Live
  // saved, which its order may no longer say.
  const songs = built.songs.map((song, index) => (planned.untouched.has(index + 1) ? withoutOrder(song) : song));

  const manifestProblem = await writeManifest(recipe, buildManifest(built.songs, planned.songs, built.durations));

  let lightsLines: string[] = [];
  let lightsProblem: string | undefined;
  // The lights are left alone only when the last lights step finished, and the set held the titles it labelled, in
  // order, both before the edit and after it.
  if (labelledBefore && (await holdsLabelled())) {
    lightsLines = [LIGHTS_LEFT_ALONE];
    // A recipe that cannot take this back only makes the next edit run the step.
    await updateRecipe(folder, (next) => ({ ...next, lights: recipe.lights! })).catch(() => undefined);
  } else if (recipe.lights !== undefined) {
    const run = await lightsStep({
      date: recipe.date,
      outputRoot,
      showFolder: recipe.lights.showFolder,
      connectionsConfig: recipe.lights.connectionsConfig,
      limits: options.limits ?? EOS_LIMITS,
      proPresenterTimeoutMs: options.proPresenterTimeoutMs ?? PROPRESENTER_TIMEOUT_MS,
      proPresenterAgainMs: options.proPresenterAgainMs ?? PROPRESENTER_AGAIN_MS,
      playlist: recipe.lights.playlist,
      previousTitles: recipe.lights.labelled ?? recipe.songs.map((song) => song.title),
      templateColours: recipe.lights.templateColours,
      lightsPicks: options.lightsPicks,
      lightsConfigPath: options.lightsConfigPath,
    });
    lightsLines = run.lines;
    lightsProblem = run.problem;
    if (run.problem === undefined) {
      const { labelled, templateColours } = run;
      lightsProblem = await updateRecipe(folder, (next) => (next.lights === undefined ? next : { ...next, lights: { ...next.lights, labelled, templateColours, finished: true } })).then(
        () => undefined,
        (error: unknown) => `${LIGHTS_UNRECORDED} ${oneLine(error)}`,
      );
    }
  }

  return {
    ok: true,
    date: recipe.date,
    setPath: built.setPath,
    songs,
    warnings: [...planned.warnings, ...orderWarnings(planned.songs, songs, songs.map((_, index) => index + 1))],
    lightsLines,
    ...(lightsProblem === undefined ? {} : { lightsProblem }),
    ...(manifestProblem === undefined ? {} : { manifestProblem }),
  };
}

// The song titles, in set order, that a lights step labels the song cues with, read from the Live set as it reads them;
// undefined for a set it cannot read.
async function titlesAsBuilt(outputRoot: string, date: string): Promise<string[] | undefined> {
  const set = await readBuiltSet(outputRoot, date);
  return set.ok ? set.songs.map(({ title }) => title) : undefined;
}

// The set manifest the recipe names, written; the problem when it cannot be.
async function writeManifest(recipe: SetRecipe, manifest: SetManifest): Promise<string | undefined> {
  if (recipe.setManifest === undefined) return undefined;
  const err = await writeJsonAtomic(recipe.setManifest, manifest).then(() => undefined, oneLine);
  if (err === undefined) return undefined;
  return `The set is updated, but the set manifest ${recipe.setManifest} cannot be written: ${err}. The chart view still shows the last manifest's charts.`;
}

// --cues: the spoken cues made again (remakeCues), and the set manifest written with how long each song's sections play
// now. No song changes, so the recipe and the Eos cues stay as they are.
async function editCues(set: AlsDocument, recipe: SetRecipe, place: { folder: string; setPath: string; name: string; voice: Voice | undefined }): Promise<EditResult> {
  const made = await remakeCues(set, { ...place, library: recipe.library });
  if (!made.ok) return { ok: false, problems: [made.problem] };
  // A song starts where Live holds it now; where the build put it, only for a song with no locator left.
  const songs = recipe.songs.map((song, index) => ({ ...song, meter: made.meterAt(made.starts.get(index + 1) ?? song.start) }));
  const manifestProblem = await writeManifest(recipe, buildManifest(songs, recipe.songs, songs.map((_, index) => made.durations.get(index + 1))));
  return {
    ok: true,
    date: recipe.date,
    setPath: place.setPath,
    songs: [],
    warnings: [`Made ${made.count} spoken ${made.count === 1 ? 'cue' : 'cues'} again from the locators saved in Live. No song changed.`],
    lightsLines: [],
    ...(manifestProblem === undefined ? {} : { manifestProblem }),
  };
}

function withoutOrder(song: SongSummary): SongSummary {
  const rest = { ...song };
  for (const key of ['order', 'loops', 'skips', 'jumps', 'orderWarnings'] as const) delete rest[key];
  return rest;
}

type PlannedEdit = {
  songs: Omit<RecipeSong, 'start'>[];
  transitions: Partial<Record<number, Transition>>;
  // Maps each untouched song's NEW 1-based song number to its OLD 1-based song number.
  untouched: Map<number, number>;
  boundary: Set<number>;
  warnings: string[];
};

// The untouched map of an edit whose `next` songs hold the old entry of every song it leaves alone.
function untouchedSongs(old: Omit<RecipeSong, 'start'>[], next: Omit<RecipeSong, 'start'>[]): Map<number, number> {
  return new Map(next.flatMap((song, index) => (old.includes(song) ? [[index + 1, old.indexOf(song) + 1] as const] : [])));
}

async function planEdit(recipe: SetRecipe, action: Exclude<EditAction, { kind: 'cues' }>): Promise<{ ok: true } & PlannedEdit | { ok: false; problems: string[] }> {
  const { songs, transitions } = recipe;

  if (action.kind === 'swap') {
    const target = resolveRecipeSong(songs, action.song);
    if (!target.ok) return { ok: false, problems: [target.problem] };
    const matched = await matchSongs({ library: recipe.library, pads: recipe.pads }, [action.replacement]);
    if (!matched.ok) return { ok: false, problems: matched.problems };
    const [replacement] = matched.matches;
    if (!replacement || !replacement.ok) return { ok: false, problems: [replacement?.problem ?? `"${action.replacement}" matched no song.`] };
    const nextSongs = songs.map((song, index) => (index + 1 === target.position ? { folder: replacement.folder, title: songTitle(replacement.folder) } : song));
    const nextTransitions = { ...transitions };
    const old = songs[target.position - 1]!;
    // The section an overlap names is the old song's: another song overlaps from its Ending.
    const overlap = nextTransitions[target.position];
    const named = overlap?.type === 'overlap' && !sameName(old.title, songTitle(replacement.folder)) ? overlap.from : undefined;
    if (named !== undefined) nextTransitions[target.position] = { type: 'overlap' };
    const warnings =
      replacement.folder === old.folder
        ? [`Song ${target.position} is rebuilt from ${replacement.folder} in the library, so its locators and clip gains start as the library has them.`]
        : [
            ...(named === undefined ? [] : [`The overlap after song ${target.position} started on ${named} of ${old.title}, and now starts on the Ending of ${songTitle(replacement.folder)}.`]),
            ...padKeyWarnings(nextTransitions, nextSongs, target.position, true),
          ];
    return { ok: true, songs: nextSongs, transitions: nextTransitions, untouched: untouchedSongs(songs, nextSongs), boundary: boundaryBefore(target.position, { transitions, count: songs.length }, { transitions: nextTransitions, count: nextSongs.length }), warnings };
  }

  if (action.kind === 'add') {
    const at = action.at ?? songs.length + 1;
    if (!Number.isInteger(at) || at < 1 || at > songs.length + 1) {
      return { ok: false, problems: [`--at must be a whole number from 1 to ${songs.length + 1}, not "${at}".`] };
    }
    const matched = await matchSongs({ library: recipe.library, pads: recipe.pads }, [action.song]);
    if (!matched.ok) return { ok: false, problems: matched.problems };
    const [added] = matched.matches;
    if (!added || !added.ok) return { ok: false, problems: [added?.problem ?? `"${action.song}" matched no song.`] };
    const nextSongs = [...songs.slice(0, at - 1), { folder: added.folder, title: songTitle(added.folder) }, ...songs.slice(at - 1)];
    const nextTransitions: Partial<Record<number, Transition>> = {};
    for (const [key, transition] of Object.entries(transitions)) {
      if (transition === undefined) continue;
      const position = Number(key);
      nextTransitions[position >= at ? position + 1 : position] = transition;
    }
    return { ok: true, songs: nextSongs, transitions: nextTransitions, untouched: untouchedSongs(songs, nextSongs), boundary: boundaryBefore(at, { transitions, count: songs.length }, { transitions: nextTransitions, count: nextSongs.length }), warnings: padKeyWarnings(nextTransitions, nextSongs, at) };
  }

  if (action.kind === 'key') return planKey(recipe, action);

  const target = resolveRecipeSong(songs, action.song);
  if (!target.ok) return { ok: false, problems: [target.problem] };
  if (songs.length <= 1) {
    return { ok: false, problems: [`Cannot drop "${songs[0]!.title}" because it is the only song in the set.`] };
  }
  const nextSongs = songs.filter((_, index) => index + 1 !== target.position);
  const nextTransitions: Partial<Record<number, Transition>> = {};
  for (const [key, transition] of Object.entries(transitions)) {
    if (transition === undefined) continue;
    const position = Number(key);
    if (position === target.position) continue;
    const nextPos = position > target.position ? position - 1 : position;
    // An overlap cannot follow the new last song (only a pad can).
    if (nextPos === nextSongs.length && transition.type !== 'pad') continue;
    nextTransitions[nextPos] = transition;
  }
  return {
    ok: true,
    songs: nextSongs,
    transitions: nextTransitions,
    untouched: untouchedSongs(songs, nextSongs),
    boundary: boundaryBefore(target.position, { transitions, count: songs.length }, { transitions: nextTransitions, count: nextSongs.length }),
    warnings: padKeyWarnings(nextTransitions, nextSongs, target.position),
  };
}

// --key: the song moves to the library's own folder of it in the new key when there is one, as a swap that keeps the
// song's chart; back to its own folder's key, it loses its pitch shift; otherwise it keeps its folder and plays with a
// pitch shift from its folder's key. A pitch-shifted song plays the same audio at the same places, so it keeps its own
// Live edits too.
async function planKey(recipe: SetRecipe, action: Extract<EditAction, { kind: 'key' }>): Promise<({ ok: true } & PlannedEdit) | { ok: false; problems: string[] }> {
  const { songs, transitions } = recipe;
  const target = resolveRecipeSong(songs, action.song);
  if (!target.ok) return { ok: false, problems: [target.problem] };
  const { position } = target;
  const song = songs[position - 1]!;
  const wanted = action.key;
  if (!isKey(wanted)) return { ok: false, problems: [`"${wanted}" is not a key. ${KEY_GRAMMAR}`] };
  const own = songNoteKey(song.folder);
  if (!own.ok) return { ok: false, problems: [`${song.folder}: the folder name has no key before its BPM, so ${song.title} cannot change key.`] };
  const minor = (key: string) => readKey(key)?.minor === true;
  if (minor(own.key) !== minor(wanted)) {
    const kind = (key: string) => (minor(key) ? 'minor' : 'major');
    return { ok: false, problems: [`${song.title} is in ${own.key}, a ${kind(own.key)} key, and ${wanted} is ${kind(wanted)}. --key moves a song to a key of the same kind.`] };
  }
  const native = await nativeFolder({ library: recipe.library, ...(recipe.pads === undefined ? {} : { pads: recipe.pads }) }, song.folder, wanted);
  if (!native.ok) return { ok: false, problems: [native.problem] };
  // The song as the plan keeps it: its chart and its order, without its start, which the build places again, or its old
  // shift.
  const kept: Omit<RecipeSong, 'start'> = { folder: song.folder, title: song.title, ...(song.chartText === undefined ? {} : { ...(song.chartKey === undefined ? {} : { chartKey: song.chartKey }), chartText: song.chartText }), ...(song.order === undefined ? {} : { order: song.order }) };
  const padWarnings = typedPads(transitions, position, position === songs.length).map(
    ({ at, key }) => `The pad after song ${at} keeps its own key, ${key}, and ${song.title} is now in ${wanted}.`,
  );

  if (native.folder !== undefined && native.folder !== song.folder) {
    const nextSongs = songs.map((entry, index) => (index + 1 === position ? { ...kept, folder: native.folder!, title: songTitle(native.folder!) } : entry));
    const placed = { transitions, count: songs.length };
    return {
      ok: true,
      songs: nextSongs,
      transitions: { ...transitions },
      untouched: untouchedSongs(songs, nextSongs),
      boundary: boundaryBefore(position, placed, placed),
      warnings: [`Song ${position} is now ${native.folder}, the library's own ${wanted}.`, ...padWarnings],
    };
  }

  const semitones = native.folder === song.folder ? 0 : shiftBetween(own.key, wanted, action.direction);
  const shift: Transposition | undefined = semitones === 0 ? undefined : { key: wanted, semitones };
  const nextSongs = songs.map((entry, index) => (index + 1 === position ? { ...kept, ...(shift === undefined ? {} : { shift }) } : entry));
  const warnings =
    shift === undefined
      ? [`Song ${position} is back in ${own.key}, its folder's own key.`]
      : [
          `Song ${position} is shifted ${semitones > 0 ? 'up' : 'down'} ${Math.abs(semitones)} ${Math.abs(semitones) === 1 ? 'semitone' : 'semitones'}, from ${own.key} to ${wanted}, on its pitched stems: the library has no ${song.title} in ${wanted}.`,
          ...(Math.abs(semitones) > MAX_NATURAL_SHIFT
            ? [`Song ${position} is shifted ${Math.abs(semitones)} semitones, which can sound unnatural. Check it in Live before the service.`]
            : []),
        ];
  return { ok: true, songs: nextSongs, transitions: { ...transitions }, untouched: untouchedSongs(songs, nextSongs).set(position, position), boundary: new Set(), warnings: [...warnings, ...padWarnings] };
}

// The most semitones a pitch shift takes before the edit warns that it can sound unnatural.
const MAX_NATURAL_SHIFT = 3;

// The semitones from `from` to `to`, two keys of the same kind: the shortest, from 6 down to 5 up; or, with a
// direction, up 1 to 11 or down 1 to 11. Two names of one key are 0.
function shiftBetween(from: string, to: string, direction: ShiftDirection | undefined): number {
  const [a, b] = [readKey(from), readKey(to)];
  if (a === undefined || b === undefined) throw new Error(`${from} or ${to} is not a key.`);
  const up = (((b.tonic - a.tonic) % 12) + 12) % 12;
  if (up === 0) return 0;
  if (direction === 'up') return up;
  if (direction === 'down') return up - 12;
  return up > 5 ? up - 12 : up;
}

// The library's own folder of the song in `key`: a folder whose name is the song's folder name with only its key token
// changed (songFolderParts), the same title, artist and BPM, in a key that is `key` (sameKey). Another BPM is another
// arrangement, not the song in another key. The song's own folder when it is in that key; none when the library has no
// such folder; a problem when the library cannot be listed or holds two.
async function nativeFolder(library: LibraryFolders, folder: string, key: string): Promise<{ ok: true; folder?: string } | { ok: false; problem: string }> {
  const parts = songFolderParts(folder);
  if (parts === undefined) return { ok: true };
  if (sameKey(parts.key, key)) return { ok: true, folder };
  const folders = await songFolders(library);
  if (folders === undefined) return { ok: false, problem: unreadableLibrary(library.library) };
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const found = folders.filter((candidate) => {
    const other = songFolderParts(candidate);
    return other !== undefined && same(other.name, parts.name) && same(other.bpm, parts.bpm) && sameKey(other.key, key);
  });
  if (found.length > 1) return { ok: false, problem: `The library holds ${found.length} folders of ${songTitle(folder)} in ${key}; keep one:${listed(found)}` };
  return { ok: true, ...(found[0] === undefined ? {} : { folder: found[0] }) };
}

function padKeyWarnings(transitions: Partial<Record<number, Transition>>, songs: { title: string }[], position: number, swap = false): string[] {
  return typedPads(transitions, position, swap && position === songs.length).map(({ at, key }) => {
    if (at === position) return `The pad after song ${at} keeps its own key, ${key}, and now follows ${songs[position - 1]!.title}.`;
    const next = songs[position - 1];
    return `The pad after song ${at} keeps its own key, ${key}, and now ${next === undefined ? 'ends the set' : `leads into ${next.title}`}.`;
  });
}

// The pads with a key of their own next to song `position` that an edit of it leaves in their own key: the pad before
// it, and, with `trailing`, its own pad after it, which only the last song has.
function typedPads(transitions: Partial<Record<number, Transition>>, position: number, trailing: boolean): { at: number; key: string }[] {
  return [position - 1, ...(trailing ? [position] : [])].flatMap((at) => {
    const pad = transitions[at];
    return pad?.type === 'pad' && pad.key !== undefined ? [{ at, key: pad.key }] : [];
  });
}

type PlacedSet = { transitions: Partial<Record<number, Transition>>; count: number };

function boundaryBefore(position: number, old: PlacedSet, next: PlacedSet): Set<number> {
  if (position <= 1) return new Set();
  const prev = position - 1;
  const beforeType = placedType(old, prev);
  const afterType = placedType(next, prev);
  return new Set(beforeType === 'pad' || afterType === 'pad' || beforeType !== afterType ? [prev] : []);
}

function placedType({ transitions, count }: PlacedSet, position: number): Transition['type'] {
  return (position === count ? padAfterLast(transitions[position]) : transitions[position])?.type ?? 'gap';
}

// The overlap song `position` of the set hands off by, which cuts its sections from its start on, or undefined.
function overlapAfter({ songs, transitions }: { songs: readonly unknown[]; transitions: Partial<Record<number, Transition>> }, position: number): Extract<Transition, { type: 'overlap' }> | undefined {
  const transition = transitions[position];
  return position < songs.length && transition?.type === 'overlap' ? transition : undefined;
}

function listedSongs(songs: RecipeSong[]): string {
  return songs.map((song, index) => `\n  ${index + 1}. ${song.title} (${song.folder})`).join('');
}
