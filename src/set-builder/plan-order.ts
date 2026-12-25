import type { PlannedLoop } from '../shared/locator-flags.ts';
import { playedPath } from '../shared/planned-order.ts';
import { orderNameMatches, sameName } from './name-rule.ts';

// A Planning Center arrangement order walked over a song file's sections, and the planned loops, skips and jumps it
// gives. The order is
// the arrangement's sequence (plan-reader.ts), such as `Intro, Verse 1, Chorus, Chorus`; the sections are the song
// file's, in file order, less its Count Off and its end marker. An entry names a section by the order name rule
// (orderNameMatches). A repeated name in the file is often a different part of the song (Build My Life's two Bridges),
// so a repeat is a loop only when no matching section comes right after the one playing.

// How a step of the walk reached its section from the one before: the next section in the file, a section further on
// past others, an earlier one (a step back), or the same section again (one more pass of a loop).
export type StepKind = 'next' | 'skip-to' | 'back' | 'again';

// One order entry as written, and the section it plays, by its index into the sections.
export type OrderStep = { entry: string; section: number; kind: StepKind };

// The walk's steps, one per entry, and the sections it never plays, in file order: those it passes over, and those after
// the last entry's section, so an order that leaves out the end of the file ends the song early; or every entry no
// section of the file matches, as written, in the order's order, each name once by the name rule.
export type OrderWalk = { ok: true; steps: OrderStep[]; skipped: number[] } | { ok: false; unmatched: string[] };

// Walks the order over the sections from before the first section. An entry that repeats the one before it takes the
// section right after the one playing when it matches, and otherwise plays the section playing again. Any other entry
// takes the first matching section after the one playing, passing over the sections between; with none after, the
// nearest matching section at or before the one playing, which plays it again when it is the one playing, and steps
// back otherwise. An order with an entry no section matches is not walked.
export function walkOrder(sections: readonly string[], order: readonly string[]): OrderWalk {
  const unmatched = order.filter((entry) => !sections.some((section) => orderNameMatches(entry, section)));
  if (unmatched.length > 0) return { ok: false, unmatched: unmatched.filter((entry, index) => unmatched.findIndex((other) => sameName(entry, other)) === index) };
  const steps: OrderStep[] = [];
  const passed = new Set<number>();
  let cursor = -1;
  let previous: string | undefined;
  for (const entry of order) {
    const matches = (index: number) => sections[index] !== undefined && orderNameMatches(entry, sections[index]);
    let step: OrderStep | undefined;
    if (previous !== undefined && sameName(entry, previous) && cursor >= 0) {
      step = matches(cursor + 1) ? { entry, section: cursor + 1, kind: 'next' } : { entry, section: cursor, kind: 'again' };
    } else {
      const ahead = sections.findIndex((_, index) => index > cursor && matches(index));
      if (ahead !== -1) {
        for (let index = cursor + 1; index < ahead; index++) passed.add(index);
        step = { entry, section: ahead, kind: ahead === cursor + 1 ? 'next' : 'skip-to' };
      } else {
        const behind = sections.findLastIndex((_, index) => index <= cursor && matches(index));
        if (behind !== -1) step = { entry, section: behind, kind: behind === cursor ? 'again' : 'back' };
      }
    }
    if (step === undefined) throw new Error(`The order entry "${entry}" matches no section.`);
    steps.push(step);
    cursor = step.section;
    previous = entry;
  }
  for (let index = cursor + 1; index < sections.length; index++) passed.add(index);
  const played = new Set(steps.map((step) => step.section));
  return { ok: true, steps, skipped: [...passed].filter((index) => !played.has(index)).toSorted((a, b) => a - b) };
}

// The section name a plan item note asks to loop open: a note whose whole text is `loop <name>`, letter case and white
// space read by the name rule. Any other note names none.
export function loopNote(note: string): string | undefined {
  return /^\s*loop\s+(\S.*?)\s*$/i.exec(note)?.[1]?.replace(/\s+/g, ' ');
}

// What a song's order and notes say that the build cannot follow: an order entry no section of the song is named, so
// the song plays in file order with no counted loop, skip or jump; a loop note whose name flags no section the song
// plays; the first entry of an order the skip and jump flags cannot play, so the song plays in file order with its
// loops and no skip or jump; or an order that leaves out the first section of a song with no Count Off, where playback
// starts, so the song plays the same way.
export type OrderWarning = { kind: 'unmatched'; entry: string } | { kind: 'note'; name: string } | { kind: 'path'; entry: string } | { kind: 'noCountOff' };

// The flags a section of a song carries, its planned jump's target by index into the sections.
export type PlannedFlags = { loop?: PlannedLoop; skip?: true; jump?: number };

// The flags of each section the song's order and notes flag, by section index, and the warnings. The loops are
// plannedLoops'. Each section the walk never plays is a skip, and each step back jumps from the section of the step
// before it to the step's section. The skips and jumps are written only when the flags play the walk's order exactly
// (playedPath, an open loop's section matching a run of one or more steps of it) as far as the first section the built
// set drops (`dropped`, as an overlap drops its song's Ending and every section after it), where the song hands off: an
// order that comes back from a dropped section to a held one cannot be played. They are written only when a skip of the
// first section has a Count Off to jump from (`countOff`): with none, playback starts on the first section and plays it
// whole, and the warning says so. Otherwise the song gets its loops alone and a warning that names the first entry the
// flags cannot play. An empty order, or one with an unmatched name, flags no skip or jump.
export function plannedFlags({
  sections,
  order,
  notes,
  dropped = new Set(),
  countOff = true,
}: {
  sections: readonly string[];
  order: readonly string[];
  notes: readonly string[];
  dropped?: ReadonlySet<number>;
  countOff?: boolean;
}): { flags: Map<number, PlannedFlags>; warnings: OrderWarning[] } {
  const { loops, warnings } = plannedLoops({ sections, order, notes, dropped });
  const loopsOnly = new Map([...loops].map(([index, loop]) => [index, { loop }]));
  const walk = order.length === 0 ? undefined : walkOrder(sections, order);
  if (!walk?.ok) return { flags: loopsOnly, warnings };
  const flags = new Map<number, PlannedFlags>(loopsOnly);
  const flag = (index: number, add: PlannedFlags) => flags.set(index, { ...flags.get(index), ...add });
  for (const index of walk.skipped) flag(index, { skip: true });
  walk.steps.forEach((step, index) => {
    const before = walk.steps[index - 1];
    if (step.kind === 'back' && before) flag(before.section, { jump: step.section });
  });
  const firstDropped = sections.findIndex((_, index) => dropped.has(index));
  const heldCount = firstDropped === -1 ? sections.length : firstDropped;
  const held = sections.slice(0, heldCount).map((_, index) => flags.get(index) ?? {});
  const tail = walk.steps.findIndex((step) => step.section >= heldCount);
  const returns = tail !== -1 && walk.steps.slice(tail).some((step) => step.section < heldCount);
  const steps = tail === -1 ? walk.steps : walk.steps.slice(0, tail);
  const handOff = tail === -1 ? steps.at(-1) : walk.steps[tail];
  const path = playedPath(held.map(({ loop, ...rest }) => ({ ...rest, ...(loop && { plannedLoop: loop }) })));
  if (!countOff && held[0]?.skip) return { flags: loopsOnly, warnings: [...warnings, { kind: 'noCountOff' }] };
  const unplayed =
    steps.length === 0 ? walk.steps[0]?.entry
    : (firstUnplayed(steps, path, held, handOff) ?? (returns ? handOff?.entry : undefined));
  if (unplayed === undefined) return { flags: new Map([...flags].toSorted(([a], [b]) => a - b)), warnings };
  return { flags: loopsOnly, warnings: [...warnings, { kind: 'path', entry: unplayed }] };
}

// The first entry of the steps the path does not play, `after`'s entry when the path plays on past them, or undefined
// when it plays them all and no more. A section with an open loop plays a run of one or more steps of it.
function firstUnplayed(steps: readonly OrderStep[], path: readonly number[], flags: readonly PlannedFlags[], after: OrderStep | undefined): string | undefined {
  let at = 0;
  for (const section of path) {
    const step = steps[at];
    if (step === undefined) return after?.entry;
    if (step.section !== section) return step.entry;
    at += 1;
    if (flags[section]?.loop?.passes === null) while (steps[at]?.section === section) at += 1;
  }
  return steps[at]?.entry;
}

// The planned loop of each section the song's order and notes flag, by section index, and the warnings. A section the
// walk plays again right after itself is a counted loop of 1 + the repeats in that run, and a section looped at more
// than one place keeps the passes of the first. An empty order, or one with an unmatched name, flags no counted loop: the
// song plays in file order. Each loop note flags open every section the song plays under its name: the sections the
// walk takes for an entry of that name, or, with no entry of that name, each section the walk plays whose own name is
// the note's by the order name rule, so "loop Chorus" flags the "Chorus 1" and "Chorus 2" of an order that numbers
// them. Playing in file order, it is every section of that name by the order name rule. Open replaces a count on the
// same section. A note whose name flags no section, or only sections the built set drops, is a warning.
function plannedLoops({
  sections,
  order,
  notes,
  dropped,
}: {
  sections: readonly string[];
  order: readonly string[];
  notes: readonly string[];
  dropped: ReadonlySet<number>;
}): {
  loops: Map<number, PlannedLoop>;
  warnings: OrderWarning[];
} {
  const loops = new Map<number, PlannedLoop>();
  const warnings: OrderWarning[] = [];
  const walk = order.length === 0 ? undefined : walkOrder(sections, order);
  if (walk && !walk.ok) warnings.push(...walk.unmatched.map((entry): OrderWarning => ({ kind: 'unmatched', entry })));
  const steps = walk?.ok ? walk.steps : undefined;
  if (steps) {
    steps.forEach((step, index) => {
      if (step.kind === 'again' || steps[index + 1]?.kind !== 'again' || loops.has(step.section)) return;
      let passes = 1;
      while (steps[index + passes]?.kind === 'again') passes += 1;
      loops.set(step.section, { passes });
    });
  }
  for (const name of notes.map(loopNote).filter((name) => name !== undefined)) {
    const flagged = notedSections(name, sections, steps);
    if (flagged.every((index) => dropped.has(index))) warnings.push({ kind: 'note', name });
    for (const index of flagged) loops.set(index, { passes: null });
  }
  return { loops: new Map([...loops].toSorted(([a], [b]) => a - b)), warnings };
}

// The sections a loop note's name flags, by index: with the steps of an order, those of the entries of that name, or,
// with none, the sections it plays of that name by the order name rule; without, every section of that name.
function notedSections(name: string, sections: readonly string[], steps: readonly OrderStep[] | undefined): number[] {
  const named = sections.flatMap((section, index) => (orderNameMatches(name, section) ? [index] : []));
  if (steps === undefined) return named;
  const entered = steps.filter((step) => sameName(step.entry, name)).map((step) => step.section);
  if (entered.length > 0) return entered;
  const played = new Set(steps.map((step) => step.section));
  return named.filter((index) => played.has(index));
}
