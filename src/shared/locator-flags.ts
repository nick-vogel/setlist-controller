// The flags on a Sunday locator's section name, which the set builder writes and the set parser reads, so the written
// and the read syntax never drift. A flag is a suffix after white space, in AbleSet's words: `3 - Bridge +LOOP` loops
// the Bridge until it is released, `3 - Chorus +LOOP:2` plays the Chorus twice in all, `3 - Verse 2 +SKIP` passes over
// the Verse 2, and `3 - Bridge >>> Chorus@2` goes to the song's second Chorus when the Bridge ends. Only the Sunday set
// carries flags; a library song never does.

// A planned loop: a section that braces itself when the playhead reaches it. `passes` is how many times it plays in
// all, the first included, or null for a loop that holds until it is released.
export type PlannedLoop = { passes: number | null };

// A planned jump's target, a section of the same song by name: the `occurrence`th section of that name, from 1, or the
// first of them for null (no `@n`).
export type JumpTarget = { name: string; occurrence: number | null };

// Every flag a section's locator can carry.
export type SectionFlags = { loop?: PlannedLoop; skip?: true; jump?: JumpTarget };

// A trailing ` >>> <target>` with an optional `@<n>`, n a whole number from 1, white space around the arrow loose.
const JUMP_FLAG = /^(.*?)\s*>>>\s*(\S.*?)\s*$/;
const OCCURRENCE = /^(.*?)@([1-9]\d*)$/;
// A trailing ` +SKIP`, ` +LOOP` or ` +LOOP:<n>`, letter case ignored. `+LOOPFULL` is not a flag and stays in the name.
const PLUS_FLAG = /^(.*?)\s+\+(skip|loop(?::(\d+))?)$/i;

// The section name with its flags, as the set builder writes it into a Sunday locator: the skip, the loop, then the
// jump.
export function withFlags(section: string, flags: SectionFlags): string {
  let name = section;
  if (flags.skip) name += ' +SKIP';
  if (flags.loop) name += flags.loop.passes === null ? ' +LOOP' : ` +LOOP:${flags.loop.passes}`;
  if (flags.jump) name += ` >>> ${flags.jump.name}${flags.jump.occurrence === null ? '' : `@${flags.jump.occurrence}`}`;
  return name;
}

// The section name with only a planned loop, as the summary's Loops line names it.
export function withLoopFlag(section: string, loop: PlannedLoop): string {
  return withFlags(section, { loop });
}

// The section name with its flags stripped, and the flags it carries. A name with no flag comes back unchanged. The
// jump is read off the end first, then the `+` flags in any order. A loop count below 2 is no loop, and its flag is
// stripped all the same, so it never reaches a page or a target.
export function readFlags(locatorName: string): { name: string } & SectionFlags {
  let name = locatorName;
  let jump: JumpTarget | undefined;
  let loop: PlannedLoop | undefined;
  let skip = false;
  const jumpMatch = JUMP_FLAG.exec(name);
  if (jumpMatch?.[1] && jumpMatch[2]) {
    name = jumpMatch[1];
    const occurrence = OCCURRENCE.exec(jumpMatch[2]);
    jump = occurrence?.[1] ? { name: occurrence[1].trim(), occurrence: Number(occurrence[2]) } : { name: jumpMatch[2], occurrence: null };
  }
  for (let plus = PLUS_FLAG.exec(name); plus?.[1] && plus[2]; plus = PLUS_FLAG.exec(name)) {
    name = plus[1];
    if (plus[2].toLowerCase() === 'skip') skip = true;
    else if (plus[3] === undefined) loop = { passes: null };
    else if (Number(plus[3]) >= 2) loop = { passes: Number(plus[3]) };
  }
  return { name, ...(skip && { skip: true as const }), ...(loop && { loop }), ...(jump && { jump }) };
}

// The whole locator name as Live holds it (`3 - Verse 2`, `1 - Intro (Title)`, `3 - Bridge +LOOP >>> Chorus@2`) with
// `+SKIP` added or stripped, for Edit mode's rename (setlist-controller#61), every other part kept as written: the song
// number, the separator, a title, a loop flag and a jump flag. Added, it goes before a jump flag, else at the end, since
// readFlags reads the jump off the end first; stripped, every `+SKIP` among the `+` flags goes, in any letter case. A
// name already in the asked state comes back unchanged.
export function withSkip(locatorName: string, skip: boolean): string {
  const jumpMatch = JUMP_FLAG.exec(locatorName);
  const head = jumpMatch?.[1] && jumpMatch[2] ? jumpMatch[1] : locatorName;
  const jump = locatorName.slice(head.length);
  // The `+` flags at the end of the head, each with the white space before it, in the order written.
  const plus: string[] = [];
  let name = head;
  for (let match = PLUS_FLAG.exec(name); match?.[1] && match[2]; match = PLUS_FLAG.exec(name)) {
    plus.unshift(name.slice(match[1].length));
    name = match[1];
  }
  const isSkip = (flag: string) => flag.trim().toLowerCase() === '+skip';
  if (plus.some(isSkip) === skip) return locatorName;
  if (skip) return `${head} +SKIP${jump}`;
  return `${name}${plus.filter((flag) => !isSkip(flag)).join('')}${jump}`;
}
