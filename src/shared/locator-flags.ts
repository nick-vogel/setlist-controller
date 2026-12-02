// The flags on a Sunday locator's section name, which the set builder writes and the set parser reads, so the written
// and the read syntax never drift. A flag is a suffix after white space, in AbleSet's words: `3 - Bridge +LOOP` loops
// the Bridge until it is released, `3 - Chorus +LOOP:2` plays the Chorus twice in all. Only the Sunday set carries
// flags; a library song never does.

// A planned loop: a section that braces itself when the playhead reaches it. `passes` is how many times it plays in
// all, the first included, or null for a loop that holds until it is released.
export type PlannedLoop = { passes: number | null };

// A trailing ` +LOOP` or ` +LOOP:<n>`, letter case ignored. `+LOOPFULL` is not a flag and stays in the name.
const LOOP_FLAG = /^(.*?)\s+\+loop(?::(\d+))?$/i;

// The section name with its flag, as the set builder writes it into a Sunday locator.
export function withLoopFlag(section: string, loop: PlannedLoop): string {
  return loop.passes === null ? `${section} +LOOP` : `${section} +LOOP:${loop.passes}`;
}

// The section name with its flag stripped, and the loop it names. A name with no flag comes back unchanged. A count
// below 2 is no loop, and its flag is stripped all the same, so it never reaches a page or a target.
export function readLoopFlag(name: string): { name: string; loop?: PlannedLoop } {
  const match = LOOP_FLAG.exec(name);
  if (!match?.[1]) return { name };
  const stripped = match[1];
  if (match[2] === undefined) return { name: stripped, loop: { passes: null } };
  const passes = Number(match[2]);
  return passes >= 2 ? { name: stripped, loop: { passes } } : { name: stripped };
}
