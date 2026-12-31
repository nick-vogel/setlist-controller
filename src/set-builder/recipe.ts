import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isObject } from '../shared/set-manifest.ts';
import { setName, type SongOrder, type StemMap, type Transition, type Transposition } from './build-set.ts';
import type { EosColour } from './eos.ts';
import { isKey } from './pads.ts';
import { writeJsonAtomic } from './set-manifest.ts';

// The saved build recipe, `set-recipe.json`, written beside every built `.als` so `build-set edit`
// knows the exact songs, transitions, library/template/stem-map/pads paths, and optional plan and
// lighting settings without re-typing flags or reaching Planning Center again.

export const SET_RECIPE_FILE = 'set-recipe.json';

const STEM_MAP_NAME = 'config/stem-map.json';
export const DEFAULT_STEM_MAP_PATH = resolve(import.meta.dirname, '../..', STEM_MAP_NAME);

export type RecipeSong = {
  folder: string;
  title: string;
  // The song's start beat in the built set.
  start: number;
  chartKey?: string;
  chartText?: string;
  // The key `build-set edit --key` moved the song to by a pitch shift of its pitched stems, when the library has no
  // folder of the song in that key. A song in its folder's own key, or in a native folder, has none.
  shift?: Transposition;
  // A plan build's arrangement order and item notes of the song, so an edit that rebuilds it writes its planned loops,
  // skips and jumps again. A song of a build by song names, or one an edit brought in, has none.
  order?: SongOrder;
};

export type RecipePlan = {
  serviceType: string;
  planId?: string;
};

export type RecipeLights = {
  showFolder: string;
  connectionsConfig: string;
  playlist?: string;
  // The song titles, in set order, that Eos took as its song cue labels on the last lights run that succeeded.
  labelled?: string[];
  // The template's colour in each cue the lights runs on this weekly show gave a colour, or null where it is not known.
  templateColours?: TemplateColours;
  // That no lights step has started since the one that recorded `labelled`. It goes before a step can write to Eos and
  // comes back once the step's own record is written, so a step that failed, was stopped or could not be recorded leaves
  // it out, as a recipe written before it was recorded does. Only with it may an edit leave the lights alone.
  finished?: true;
};

// The lights of a recipe once a lights step is about to start.
export function unfinished(lights: RecipeLights): RecipeLights {
  const next = { ...lights };
  delete next.finished;
  return next;
}

// By cue number and then by colour channel, the red, green and blue the cue had before a run coloured it.
export type TemplateColours = Record<string, Record<string, EosColour> | null>;

// Extra metadata passed from the CLI (or editSet) into buildSet so set-recipe.json captures
// every output target and option alongside the resolved songs and transitions.
export type RecipeExtras = {
  stemMapPath?: string;
  setManifest?: string;
  showFolder?: string;
  plan?: RecipePlan;
  lights?: RecipeLights;
  charts?: (Pick<RecipeSong, 'chartKey' | 'chartText'> | undefined)[];
};

export type SetRecipe = {
  version: 1;
  date: string;
  library: string;
  template: string;
  outputRoot: string;
  stemMapPath?: string;
  stemMap?: StemMap;
  // With an inline stemMap, the groups and stems it marks unpitched (StemMapParts).
  unpitched?: string[];
  pads?: string;
  setManifest?: string;
  showFolder?: string;
  songs: RecipeSong[];
  transitions: Partial<Record<number, Transition>>;
  plan?: RecipePlan;
  lights?: RecipeLights;
};

export function recipePath(folder: string): string {
  return join(folder, SET_RECIPE_FILE);
}

// Builds the recipe saved beside the built `.als`. Transitions keep only non-gap entries, matching
// BuildOptions['transitions']. When `stemMapPath` is not provided (a buildSet call that names no
// stem map file), the inline `stemMap` is stored so the recipe stays self-contained.
export function buildRecipe({
  date,
  library,
  template,
  outputRoot,
  stemMap,
  unpitched,
  pads,
  songs,
  transitions = {},
  extras,
}: {
  date: string;
  library: string;
  template: string;
  outputRoot: string;
  stemMap: StemMap;
  unpitched?: string[];
  pads?: string;
  songs: { folder: string; title: string; start: number; shift?: Transposition; order?: SongOrder }[];
  transitions?: Partial<Record<number, Transition>>;
  extras?: RecipeExtras;
}): SetRecipe {
  const normalizedTransitions: Partial<Record<number, Transition>> = {};
  for (const [key, transition] of Object.entries(transitions)) {
    if (transition === undefined || transition.type === 'gap') continue;
    normalizedTransitions[Number(key)] =
      transition.type === 'pad'
        ? { type: 'pad', ...(transition.key === undefined ? {} : { key: transition.key }) }
        : { type: 'overlap', ...(transition.from === undefined ? {} : { from: transition.from }) };
  }
  const recipeSongs: RecipeSong[] = songs.map(({ folder, title, start, shift, order }, index) => {
    const chart = extras?.charts?.[index];
    return {
      folder,
      title,
      start,
      ...(chart?.chartText === undefined ? {} : { ...(chart.chartKey === undefined ? {} : { chartKey: chart.chartKey }), chartText: chart.chartText }),
      ...(shift === undefined ? {} : { shift }),
      ...(order === undefined ? {} : { order: { order: order.order, notes: order.notes } }),
    };
  });
  return {
    version: 1,
    date,
    library: resolve(library),
    template: resolve(template),
    outputRoot: resolve(outputRoot),
    ...(extras?.stemMapPath === undefined ? { stemMap, ...(unpitched === undefined ? {} : { unpitched }) } : { stemMapPath: resolve(extras.stemMapPath) }),
    ...(pads === undefined ? {} : { pads: resolve(pads) }),
    ...(extras?.setManifest === undefined ? {} : { setManifest: resolve(extras.setManifest) }),
    ...(extras?.showFolder === undefined ? {} : { showFolder: resolve(extras.showFolder) }),
    songs: recipeSongs,
    transitions: normalizedTransitions,
    ...(extras?.plan === undefined ? {} : { plan: extras.plan }),
    ...(extras?.lights === undefined ? {} : { lights: extras.lights }),
  };
}

export async function readRecipe(folder: string): Promise<{ ok: true; recipe: SetRecipe } | { ok: false; problem: string }> {
  const path = recipePath(folder);
  if (!existsSync(path)) {
    return { ok: false, problem: `No ${SET_RECIPE_FILE} found in ${folder}. Rebuild the set first so its recipe is saved.` };
  }
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    return { ok: false, problem: `${path} cannot be read: ${oneLine(error)}` };
  }
  return parseRecipe(text, path);
}

// Updates `<folder>/set-recipe.json` in place (atomically). Returns false when the folder holds no recipe. A recipe that
// does not parse, or a write that fails, throws.
export async function updateRecipe(folder: string, update: (recipe: SetRecipe) => SetRecipe): Promise<boolean> {
  const path = recipePath(folder);
  if (!existsSync(path)) return false;
  const reading = await readRecipe(folder);
  if (!reading.ok) throw new Error(reading.problem);
  await writeJsonAtomic(path, update(reading.recipe));
  return true;
}

export function parseRecipe(text: string, path: string): { ok: true; recipe: SetRecipe } | { ok: false; problem: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { ok: false, problem: `${path} is not valid JSON: ${oneLine(error)}` };
  }
  if (!isObject(raw)) return { ok: false, problem: `${path} must be a JSON object.` };
  if (raw.version !== 1) return { ok: false, problem: `${path} has unsupported version ${String(raw.version)}; expected 1.` };
  if (!isNonEmptyString(raw.date)) return { ok: false, problem: `${path} is missing a valid "date".` };
  try {
    setName(raw.date);
  } catch (error) {
    return { ok: false, problem: `${path} has an invalid "date": ${oneLine(error)}` };
  }
  for (const field of ['library', 'template', 'outputRoot'] as const) {
    if (!isNonEmptyString(raw[field])) return { ok: false, problem: `${path} is missing "${field}".` };
  }
  if (raw.stemMapPath !== undefined && !isNonEmptyString(raw.stemMapPath)) {
    return { ok: false, problem: `${path} has an invalid "stemMapPath".` };
  }
  let stemMap: StemMap | undefined;
  if (raw.stemMap !== undefined) {
    try {
      stemMap = stemMapShape(raw.stemMap, path);
    } catch (error) {
      return { ok: false, problem: oneLine(error) };
    }
  }
  if (raw.unpitched !== undefined && (!Array.isArray(raw.unpitched) || !raw.unpitched.every(isNonEmptyString))) {
    return { ok: false, problem: `${path} has an invalid "unpitched" list.` };
  }
  if (raw.stemMapPath === undefined && stemMap === undefined) {
    return { ok: false, problem: `${path} must record either "stemMapPath" or "stemMap".` };
  }
  for (const field of ['pads', 'setManifest', 'showFolder'] as const) {
    if (raw[field] !== undefined && !isNonEmptyString(raw[field])) {
      return { ok: false, problem: `${path} has an invalid "${field}".` };
    }
  }
  if (!Array.isArray(raw.songs) || raw.songs.length === 0) {
    return { ok: false, problem: `${path} must have a non-empty "songs" list.` };
  }
  const songs: RecipeSong[] = [];
  for (const entry of raw.songs) {
    if (!isObject(entry) || !isNonEmptyString(entry.folder) || !isNonEmptyString(entry.title) || typeof entry.start !== 'number' || !Number.isFinite(entry.start) || entry.start < 0) {
      return { ok: false, problem: `${path} has an invalid song entry in "songs".` };
    }
    if (entry.chartKey !== undefined && typeof entry.chartKey !== 'string') {
      return { ok: false, problem: `${path} has an invalid "chartKey" in "songs".` };
    }
    if (entry.chartText !== undefined && typeof entry.chartText !== 'string') {
      return { ok: false, problem: `${path} has an invalid "chartText" in "songs".` };
    }
    const { shift } = entry;
    if (
      shift !== undefined &&
      !(isObject(shift) && typeof shift.key === 'string' && isKey(shift.key) && Number.isInteger(shift.semitones) && shift.semitones !== 0 && Math.abs(shift.semitones as number) < 12)
    ) {
      return { ok: false, problem: `${path} has an invalid "shift" in "songs".` };
    }
    const { order } = entry;
    if (order !== undefined && !(isObject(order) && isStrings(order.order) && isStrings(order.notes))) {
      return { ok: false, problem: `${path} has an invalid "order" in "songs".` };
    }
    songs.push({
      folder: entry.folder,
      title: entry.title,
      start: entry.start,
      ...(entry.chartKey === undefined ? {} : { chartKey: entry.chartKey }),
      ...(entry.chartText === undefined ? {} : { chartText: entry.chartText }),
      ...(shift === undefined ? {} : { shift: { key: shift.key as string, semitones: shift.semitones as number } }),
      ...(order === undefined ? {} : { order: { order: order.order as string[], notes: order.notes as string[] } }),
    });
  }
  if (!isObject(raw.transitions)) {
    return { ok: false, problem: `${path} must have a "transitions" object.` };
  }
  const transitions: Partial<Record<number, Transition>> = {};
  for (const [key, value] of Object.entries(raw.transitions)) {
    if (!/^[1-9]\d*$/.test(key) || !isObject(value)) {
      return { ok: false, problem: `${path} has an invalid transition at position "${key}".` };
    }
    const position = Number(key);
    if (value.type === 'gap') {
      transitions[position] = { type: 'gap' };
    } else if (value.type === 'overlap') {
      if (value.from !== undefined && (typeof value.from !== 'string' || value.from.trim() === '')) {
        return { ok: false, problem: `${path} has an invalid overlap section "${String(value.from)}" at position ${key}.` };
      }
      transitions[position] = value.from === undefined ? { type: 'overlap' } : { type: 'overlap', from: value.from };
    } else if (value.type === 'pad') {
      if (value.key !== undefined && (typeof value.key !== 'string' || !isKey(value.key))) {
        return { ok: false, problem: `${path} has an invalid pad key "${String(value.key)}" at position ${key}.` };
      }
      transitions[position] = value.key === undefined ? { type: 'pad' } : { type: 'pad', key: value.key };
    } else {
      return { ok: false, problem: `${path} has an unknown transition type "${String(value.type)}" at position ${key}.` };
    }
  }
  let plan: RecipePlan | undefined;
  if (raw.plan !== undefined) {
    if (!isObject(raw.plan) || !isNonEmptyString(raw.plan.serviceType) || (raw.plan.planId !== undefined && !isNonEmptyString(raw.plan.planId))) {
      return { ok: false, problem: `${path} has an invalid "plan" section.` };
    }
    plan = { serviceType: raw.plan.serviceType, ...(raw.plan.planId === undefined ? {} : { planId: raw.plan.planId }) };
  }
  let lights: RecipeLights | undefined;
  if (raw.lights !== undefined) {
    if (
      !isObject(raw.lights) ||
      !isNonEmptyString(raw.lights.showFolder) ||
      !isNonEmptyString(raw.lights.connectionsConfig) ||
      (raw.lights.playlist !== undefined && !isNonEmptyString(raw.lights.playlist)) ||
      (raw.lights.labelled !== undefined && (!Array.isArray(raw.lights.labelled) || !raw.lights.labelled.every(isNonEmptyString))) ||
      (raw.lights.templateColours !== undefined && !isTemplateColours(raw.lights.templateColours)) ||
      (raw.lights.finished !== undefined && raw.lights.finished !== true)
    ) {
      return { ok: false, problem: `${path} has an invalid "lights" section.` };
    }
    lights = {
      showFolder: raw.lights.showFolder,
      connectionsConfig: raw.lights.connectionsConfig,
      ...(raw.lights.playlist === undefined ? {} : { playlist: raw.lights.playlist }),
      ...(raw.lights.labelled === undefined ? {} : { labelled: raw.lights.labelled as string[] }),
      ...(raw.lights.templateColours === undefined ? {} : { templateColours: raw.lights.templateColours }),
      ...(raw.lights.finished === undefined ? {} : { finished: true as const }),
    };
  }
  return {
    ok: true,
    recipe: {
      version: 1,
      date: raw.date,
      library: raw.library as string,
      template: raw.template as string,
      outputRoot: raw.outputRoot as string,
      ...(raw.stemMapPath === undefined ? {} : { stemMapPath: raw.stemMapPath as string }),
      ...(stemMap === undefined ? {} : { stemMap }),
      ...(raw.unpitched === undefined ? {} : { unpitched: raw.unpitched as string[] }),
      ...(raw.pads === undefined ? {} : { pads: raw.pads as string }),
      ...(raw.setManifest === undefined ? {} : { setManifest: raw.setManifest as string }),
      ...(raw.showFolder === undefined ? {} : { showFolder: raw.showFolder as string }),
      songs,
      transitions,
      ...(plan === undefined ? {} : { plan }),
      ...(lights === undefined ? {} : { lights }),
    },
  };
}

// Reads and validates a stem-map JSON file (default: config/stem-map.json): its groups (stemMapShape).
export async function readStemMapFile(path = DEFAULT_STEM_MAP_PATH): Promise<StemMap> {
  return (await readStemMapParts(path)).groups;
}

// Reads and validates a stem-map JSON file, as readStemMapFile does, and gives its unpitched list too (stemMapParts).
export async function readStemMapParts(path = DEFAULT_STEM_MAP_PATH): Promise<StemMapParts> {
  const displayName = resolve(path) === DEFAULT_STEM_MAP_PATH ? undefined : path;
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(ofFile(`config/stem-map.json cannot be read: ${oneLine(error)}`, displayName), { cause: error });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(ofFile(`config/stem-map.json is not valid JSON: ${oneLine(error)}`, displayName), { cause: error });
  }
  return stemMapParts(value, displayName);
}

// A stem map problem line, about the file `displayName`, or the default one with none given. Each line is written with the
// default file's name in it, so the skill quote checks find it whole in this source.
function ofFile(problem: string, displayName = STEM_MAP_NAME): string {
  return `${displayName}${problem.slice(STEM_MAP_NAME.length)}`;
}

// The stem map's own key for the groups and stems a pitch shift never touches: the drums, the click, the guide. It is no
// group, so the build never looks for a template track by it.
export const UNPITCHED = '_unpitched';

// A stem map as read: its groups, each mapped to its stem names, and, when the map has `_unpitched`, the names it lists
// there, each a group or a single stem of the map.
export type StemMapParts = { groups: StemMap; unpitched?: string[] };

// The parsed stem map's groups (stemMapParts), without its unpitched list.
export function stemMapShape(value: unknown, displayName?: string): StemMap {
  return stemMapParts(value, displayName).groups;
}

// The parsed stem map, once its top level is a plain object and each group's value is a list of stem names. A top level
// that is anything else throws one line that names the file and says what the top level is instead; then a group whose
// value is not a list of strings throws one line that names the file and every such group, in map order; then an
// `_unpitched` that is not a list of strings, or that lists a name that is no group and no stem of the map, throws one
// line that names the file.
export function stemMapParts(value: unknown, displayName?: string): StemMapParts {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(ofFile(`config/stem-map.json must be an object that lists each group's stem names, and its top level is ${jsonKind(value)}.`, displayName));
  }
  const entries: [string, string[]][] = [];
  const groups: string[] = [];
  const { [UNPITCHED]: unpitched, ...rest } = value as Record<string, unknown>;
  for (const [group, stems] of Object.entries(rest)) {
    if (Array.isArray(stems) && stems.every((stem): stem is string => typeof stem === 'string')) entries.push([group, stems]);
    else groups.push(group);
  }
  if (groups.length > 0) {
    const names = groups.length === 1 ? groups[0] : `${groups.slice(0, -1).join(', ')} and ${groups.at(-1)}`;
    throw new Error(ofFile(`config/stem-map.json lists the stems of ${names} as something other than a list of stem names. Put each group's stems in brackets: "${groups[0]}": ["<stem>"].`, displayName));
  }
  const map = Object.fromEntries(entries);
  if (unpitched === undefined) return { groups: map };
  if (!Array.isArray(unpitched) || !unpitched.every((name): name is string => typeof name === 'string')) {
    throw new Error(ofFile('config/stem-map.json lists _unpitched as something other than a list of names. Put the groups and stems in brackets: "_unpitched": ["DRUMS"].', displayName));
  }
  const known = new Set([...Object.keys(map), ...Object.values(map).flat()]);
  const unknown = unpitched.find((name) => !known.has(name));
  if (unknown !== undefined) {
    throw new Error(ofFile(`config/stem-map.json lists "${unknown}" under _unpitched, which is no group and no stem of the map.`, displayName));
  }
  return { groups: map, unpitched };
}

// A parsed JSON value that is not what a config file asks for, as a problem line names it.
export function jsonKind(value: unknown): string {
  if (Array.isArray(value)) return 'a list';
  if (value === null || typeof value === 'boolean') return String(value);
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

function isTemplateColours(value: unknown): value is TemplateColours {
  const isColour = (colour: unknown) => Array.isArray(colour) && colour.length === 3 && colour.every((part) => typeof part === 'number');
  return isObject(value) && Object.values(value).every((cue) => cue === null || (isObject(cue) && Object.values(cue).every(isColour)));
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

// An error's message on one line, for a problem line that keeps its cause.
export function oneLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s*\n\s*/g, ' ');
}
