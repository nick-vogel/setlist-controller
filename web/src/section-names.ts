import { plannedNext } from '../../src/shared/planned-order.ts';
import { sectionAt, type SetList, type Snapshot, type Song } from '../../src/shared/snapshot.ts';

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
// count-in it names the target's planned next, in the target's song, since the band comes in on the
// target and not on the section after the one the count plays in.
export function nextSectionName(
  set: SetList,
  song: Song,
  now: NonNullable<Snapshot['now']>,
  jump: Snapshot['jump'],
  countIn: boolean,
): string | null {
  if (countIn && jump && jump.section !== 'end') return nextAfter(set, jump.song, jump.section);
  if (now.next !== 'end') return song.sections[now.next]?.name ?? 'End';
  return song.end === null ? null : 'End';
}

// The name of the section the flags play after that one in its song (plannedNext, every planned
// jump still to make), End after the last section it plays when the song has an End, or null when
// it has none.
function nextAfter(set: SetList, songNumber: number, section: number): string | null {
  const song = set.songs.find((candidate) => candidate.number === songNumber);
  if (!song) return null;
  const next = plannedNext(song.sections, section, new Set());
  return next === 'end' ? (song.end === null ? null : 'End') : (song.sections[next]?.name ?? null);
}
