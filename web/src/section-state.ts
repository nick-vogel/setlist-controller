import { countInLandsOn } from '../../src/shared/count-in.ts';
import { activeSong } from '../../src/shared/safe-mode.ts';
import { stepTarget } from '../../src/shared/section-step.ts';
import { sameSection, sectionAt, type Section, type SectionAddress, type SetList, type Snapshot } from '../../src/shared/snapshot.ts';

// Shared section state classes across setlist, tap targets, timeline, and chart view. `section` is
// optional and passed only by TimelineView here; the other views adopt skipped styling in #585.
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

// Whether the leader's Previous, Loop and Next would act, the way the server judges them. Without
// `across`, as Setlist view calls it, Previous and Next step inside the song. With it, as Timeline view
// calls it, they cross into the neighbouring song by the rule in section-step.ts, and each is off where
// it has nowhere to go, or where Safe Mode would refuse it: a step into another song while Live plays
// with Safe Mode on. During a held count-in both move its target inside its song whichever view asks,
// so they are off where the move would leave the sections a count-in can land on.
export function sectionControlState(
  set: SetList,
  now: Snapshot['now'],
  jump: Snapshot['jump'],
  countIn: Snapshot['countIn'],
  loop: Snapshot['loop'],
  across?: { position: Snapshot['position']; playing: Snapshot['playing']; safeMode: Snapshot['safeMode'] },
) {
  const looping = loop !== null;
  const song = now && set.songs.find((candidate) => candidate.number === now.song);
  const target = jump ?? now;
  const section = target && sectionAt(set, target);
  const held =
    countIn && jump !== null && jump.section !== 'end'
      ? { song: set.songs.find((candidate) => candidate.number === jump.song), section: jump.section }
      : null;
  const canStep = (direction: 'next' | 'previous') => {
    if (held) return held.song !== undefined && countInLandsOn(held.song, held.section + (direction === 'next' ? 1 : -1));
    if (!across) return direction === 'previous' ? now !== null : now !== null && (now.next !== 'end' || (song?.endCue ?? null) !== null);
    const step = stepTarget(set, now, across.position, direction, true);
    return step !== null && !(across.safeMode && across.playing && step.song !== activeSong(countIn, jump, now));
  };
  const canPrevious = canStep('previous');
  const canNext = canStep('next');
  const canLoop = looping || (section?.end ?? null) !== null;
  return { looping, canPrevious, canNext, canLoop };
}
