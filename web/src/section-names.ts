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

const nameOf = (song: Song, next: number | 'end'): string | null => {
  if (next !== 'end') return song.sections[next]?.name ?? 'End';
  return song.end === null ? null : 'End';
};
