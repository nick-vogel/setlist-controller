import { itemsNamed, occurrenceAt } from '../../src/shared/occurrence.ts';
import { plannedJump } from '../../src/shared/planned-order.ts';
import { sectionAt, type Section, type SetList, type Snapshot, type Song } from '../../src/shared/snapshot.ts';

// The names the now-playing panel and the stage status line both show for where the set is going:
// the jump that waits, and the next section. One place, so the two never name different sections.

// The section a waiting jump goes to, End for a song's End, which is not a section, or undefined
// with no jump or a jump to no section of the set.
export function jumpTargetName(set: SetList, jump: Snapshot['jump']): string | undefined {
  if (!jump) return undefined;
  return jump.section === 'end' ? 'End' : sectionAt(set, jump)?.name;
}

// The section that plays after the playhead's (the snapshot's next, which follows the flags), End
// after the last section a song plays when the song has an End, or null when it has none. During a
// count-in it names what plays after the target (the snapshot's countInNext), in the target's song, since
// the band comes in on the target and not on the section after the one the count plays in.
export function nextSectionName(
  set: SetList,
  song: Song,
  now: NonNullable<Snapshot['now']>,
  jump: Snapshot['jump'],
  countInNext: Snapshot['countInNext'],
): string | null {
  const target = countInNext !== undefined && jump ? set.songs.find((candidate) => candidate.number === jump.song) : undefined;
  if (target) return nameOf(target, countInNext!);
  return nameOf(song, now.next);
}

// The indexes of the song's sections whose planned jump has been made in this play of it (the snapshot's jumpsMade).
export function jumpsMadeIn(jumpsMade: Snapshot['jumpsMade'], song: number): ReadonlySet<number> {
  return new Set((jumpsMade ?? []).flatMap((address) => (address.song === song ? [address.section] : [])));
}

// Where the planned jump of the song's section at `index` goes, as every page marks it: the target's name, with `@n`
// for the nth section of that name in a song that has more than one, as the locators and the setup screen's warning
// write it. Undefined for a section with no planned jump, and for one whose jump is made, which plays on in file order.
export function plannedJumpName(sections: readonly Section[], index: number, made: ReadonlySet<number>): string | undefined {
  const jump = made.has(index) ? undefined : plannedJump(sections, index);
  const name = jump === undefined ? undefined : sections[jump]?.name;
  if (jump === undefined || name === undefined) return undefined;
  return itemsNamed(sections, name).length > 1 ? `${name}@${occurrenceAt(sections, jump, name)}` : name;
}

const nameOf = (song: Song, next: number | 'end'): string | null => {
  if (next !== 'end') return song.sections[next]?.name ?? 'End';
  return song.end === null ? null : 'End';
};
