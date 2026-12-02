import { countInLandsOn } from '../../src/shared/count-in.ts';
import { sameSection, sectionAt, type Section, type SectionAddress, type SetList, type Snapshot } from '../../src/shared/snapshot.ts';

// Whether a jump waits for a section, and the classes that mark it as playing, as waiting, as
// looping, and, given the section, as skipped, which shows it grey. The setlist, the leader's tap
// targets, the Timeline view and the chart view mark a section the same way. A jump to a song's End
// marks no section.
export function sectionState(
  address: SectionAddress,
  now: Snapshot['now'],
  jump: Snapshot['jump'],
  loop: Snapshot['loop'],
  section?: Pick<Section, 'skip'>,
) {
  const current = sameSection(now, address);
  const waiting = sameSection(jump, address);
  const looping = sameSection(loop?.section, address);
  const skipped = section?.skip === true;
  return {
    waiting,
    classes: [current && 'current', waiting && 'waiting', looping && 'looping', skipped && 'skipped'].filter(Boolean).join(' '),
  };
}

export function sectionControlState(
  set: SetList,
  now: Snapshot['now'],
  jump: Snapshot['jump'],
  countIn: Snapshot['countIn'],
  loop: Snapshot['loop'],
) {
  const looping = loop !== null;
  const song = now && set.songs.find((candidate) => candidate.number === now.song);
  const target = jump ?? now;
  const section = target && sectionAt(set, target);
  const held =
    countIn && jump !== null && jump.section !== 'end'
      ? { song: set.songs.find((candidate) => candidate.number === jump.song), section: jump.section }
      : null;
  const canPrevious = held ? held.song !== undefined && countInLandsOn(held.song, held.section - 1) : now !== null;
  const canNext = held
    ? held.song !== undefined && countInLandsOn(held.song, held.section + 1)
    : now !== null && (now.next !== 'end' || (song?.endCue ?? null) !== null);
  const canLoop = looping || (section?.end ?? null) !== null;
  return { looping, canPrevious, canNext, canLoop };
}

// The marks a section shows after its name, as the setlist, the tap targets and the chart view show
// them: Skip for a section playback passes over, and to <name> for one whose planned jump goes to
// another section of the song when it ends, AbleSet's arrow in words. None for any other section.
export function sectionMarks(skip: boolean, jumpTo: string | undefined): string[] {
  return [...(skip ? ['Skip'] : []), ...(jumpTo === undefined ? [] : [`to ${jumpTo}`])];
}

// The marks of the section at that index of a song's sections (sectionMarks).
export function marksOf(sections: readonly Section[], index: number): string[] {
  const section = sections[index];
  if (!section) return [];
  return sectionMarks(section.skip === true, section.jump === undefined ? undefined : sections[section.jump]?.name);
}
