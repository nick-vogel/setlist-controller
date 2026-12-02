import type { PlannedLoop } from '../shared/locator-flags.ts';
import { orderNameMatches, sameName } from './name-rule.ts';

// A Planning Center arrangement order walked over a song file's sections, and the planned loops it gives. The order is
// the arrangement's sequence (plan-reader.ts), such as `Intro, Verse 1, Chorus, Chorus`; the sections are the song
// file's, in file order, less its Count Off and its end marker. An entry names a section by the order name rule
// (orderNameMatches). A repeated name in the file is often a different part of the song (Build My Life's two Bridges),
// so a repeat is a loop only when no matching section comes right after the one playing.

// How a step of the walk reached its section from the one before: the next section in the file, a section further on
// past others, an earlier one (a step back), or the same section again (one more pass of a loop).
export type StepKind = 'next' | 'skip-to' | 'back' | 'again';

// One order entry as written, and the section it plays, by its index into the sections.
export type OrderStep = { entry: string; section: number; kind: StepKind };

// The walk's steps, one per entry, and the sections it passes over and never plays, in file order; or the first entry
// no section of the file matches, as written.
export type OrderWalk = { ok: true; steps: OrderStep[]; skipped: number[] } | { ok: false; unmatched: string };

// Walks the order over the sections from before the first section. An entry that repeats the one before it takes the
// section right after the one playing when it matches, and otherwise plays the section playing again. Any other entry
// takes the first matching section after the one playing, passing over the sections between; with none after, the
// nearest matching section at or before the one playing, which plays it again when it is the one playing, and steps
// back otherwise. An entry no section matches stops the walk.
export function walkOrder(sections: readonly string[], order: readonly string[]): OrderWalk {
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
    if (step === undefined) return { ok: false, unmatched: entry };
    steps.push(step);
    cursor = step.section;
    previous = entry;
  }
  const played = new Set(steps.map((step) => step.section));
  return { ok: true, steps, skipped: [...passed].filter((index) => !played.has(index)).toSorted((a, b) => a - b) };
}

// The section name a plan item note asks to loop open: a note whose whole text is `loop <name>`, letter case and white
// space read by the name rule. Any other note names none.
export function loopNote(note: string): string | undefined {
  return /^\s*loop\s+(\S.*?)\s*$/i.exec(note)?.[1]?.replace(/\s+/g, ' ');
}

// What a song's order and notes say that the build cannot follow: an order entry no section of the song is named, so
// the song plays in file order with no counted loop, or a loop note whose name flags no section the song plays.
export type OrderWarning = { kind: 'unmatched'; entry: string } | { kind: 'note'; name: string };

// The planned loop of each section the song's order and notes flag, by section index, and the warnings. A section the
// walk plays again right after itself is a counted loop of 1 + the repeats in that run, and a section looped at more
// than one place keeps the passes of the first. An empty order, or one the walk stops on, flags no counted loop: the
// song plays in file order. Each loop note flags open every section the song plays under its name: the sections the
// walk takes for an entry of that name, or, playing in file order, every section of that name by the order name rule.
// Open replaces a count on the same section. A note whose name flags no section is a warning.
export function plannedLoops({ sections, order, notes }: { sections: readonly string[]; order: readonly string[]; notes: readonly string[] }): {
  loops: Map<number, PlannedLoop>;
  warnings: OrderWarning[];
} {
  const loops = new Map<number, PlannedLoop>();
  const warnings: OrderWarning[] = [];
  const walk = order.length === 0 ? undefined : walkOrder(sections, order);
  if (walk && !walk.ok) warnings.push({ kind: 'unmatched', entry: walk.unmatched });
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
    const flagged = steps
      ? steps.filter((step) => sameName(step.entry, name)).map((step) => step.section)
      : sections.flatMap((section, index) => (orderNameMatches(name, section) ? [index] : []));
    if (flagged.length === 0) warnings.push({ kind: 'note', name });
    for (const index of flagged) loops.set(index, { passes: null });
  }
  return { loops: new Map([...loops].toSorted(([a], [b]) => a - b)), warnings };
}
