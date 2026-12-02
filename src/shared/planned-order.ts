// The order a song's sections play in by their locator flags (locator-flags.ts): the one rule the playback controller,
// the pages, the slide look-ahead and the set builder's check all share. A skipped section is passed over; a planned
// jump goes, when its section ends, to its target, an earlier section of the same song, once per play of the song (it
// is then spent), since with a jump made every time file order from the target always comes back to it.

type Flagged = { skip?: true; jump?: number };

// The section the playhead goes to when the section at `index` ends: its planned jump's target while that jump is not
// spent, else the first section after it in the file that is not skipped, else the song's End. A skipped section a
// leader tapped has a planned next as any other does.
export function plannedNext(sections: readonly Flagged[], index: number, spent: ReadonlySet<number>): number | 'end' {
  const jump = sections[index]?.jump;
  if (jump !== undefined && !spent.has(index)) return jump;
  const next = sections.findIndex((section, at) => at > index && !section.skip);
  return next === -1 ? 'end' : next;
}

// The section indexes the flags play, from the first section at or after `from` that is not skipped, to the song's
// End: a counted loop's section `passes` times on every visit, an open loop's once (it holds until it is released), and
// each planned jump made once. Each jump is made at most once, so the path always reaches End.
export function playedPath(sections: readonly (Flagged & { plannedLoop?: { passes: number | null } })[], from = 0): number[] {
  const path: number[] = [];
  const spent = new Set<number>();
  let at: number | 'end' = sections.findIndex((section, index) => index >= from && !section.skip);
  if (at === -1) return path;
  while (at !== 'end') {
    const passes = sections[at]?.plannedLoop?.passes ?? 1;
    for (let pass = 0; pass < passes; pass++) path.push(at);
    const next = plannedNext(sections, at, spent);
    if (sections[at]?.jump !== undefined) spent.add(at);
    at = next;
  }
  return path;
}
