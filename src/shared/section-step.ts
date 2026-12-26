import { countInLandsOn, hasCountOff, isPad } from './count-in.ts';
import { plannedNext } from './planned-order.ts';
import { gapAfter, type JumpTarget, type SectionAddress, type SetList, type Song } from './snapshot.ts';

// The rule for where Previous and Next go, which the server keeps, Safe Mode refuses by, and the
// leader's page reads to enable the two buttons, so the three never disagree (setlist-controller#53).
//
// Inside a song both step one section, counted from the section playing: Next to the section the
// locator flags play next (planned-order.ts), a Pad included, and from the song's last section to its
// End when it has an End cue, and Previous back one section, or with none before it back to its own
// start. Neither lands on a section flagged to be skipped, inside the song or across: a song's first and
// last sections are its first and last ones that are not skipped (setlist-controller#96).
// Timeline view's buttons send `across`, which lets a step leave the song: Next from the last section of
// a song with no End cue, or from a song's End, goes to the next song's first section; Previous on a
// song's first section or anything before it, the Count Off included, goes to the previous song's last
// section, and from a song's End back to that song's last section. A Pad after the last section is not
// part of it, so an `across` Next from the last section passes over the Pad, to the End or into the next
// song at once (setlist-controller#94), but steps onto it where there is no End and no song to cross to.
// Only the adjacent song counts, and one with no section to land on refuses the step. While a
// count-in is held both move its target instead, by countInStep below, which never leaves the held song.

const EPSILON = 1e-4;

// A song's first section: the first one a count-in can land on (count-in.ts), so its Count Off and a
// Pad are passed over, or, in a song with no Count Off, its first section that is not a Pad, skipped ones
// passed over in both. Null for a song with none.
export function firstSection(song: Song): number | null {
  const lands = hasCountOff(song)
    ? (index: number) => countInLandsOn(song, index)
    : (index: number) => !isPad(song.sections[index]?.name ?? '');
  for (let index = 0; index < song.sections.length; index++) if (lands(index) && !song.sections[index]?.skip) return index;
  return null;
}

// A song's last section: its last one that is not a Pad, a Pad Out or skipped, End not being a section. Null for
// a song with no first section, which has nothing to land on.
export function lastSection(song: Song): number | null {
  if (firstSection(song) === null) return null;
  for (let index = song.sections.length - 1; index >= 0; index--) {
    const section = song.sections[index];
    if (section && !section.skip && !isPad(section.name)) return index;
  }
  return null;
}

// Where a bar parked in the section at `index` goes once that section is skipped: to the first section
// after it that is not skipped or a Pad, or with none to the song's last section (setlist-controller#202).
export function sectionAfterSkip(song: Song, index: number): number | null {
  const after = song.sections.findIndex((section, at) => at > index && !section.skip && !isPad(section.name));
  return after === -1 ? lastSection(song) : after;
}

// Where Previous or Next goes from the section playing, `now`, or with no section playing from the
// playhead at `position`. Null when the step goes nowhere. Next inside the song goes to `now.next`,
// the planned next the snapshot shows, or with none given to the next section in the file.
export function stepTarget(
  set: SetList,
  now: (SectionAddress & { next?: number | 'end' }) | null,
  position: number | null,
  direction: 'next' | 'previous',
  across: boolean,
): JumpTarget | null {
  const songs = set.songs;
  if (!now) {
    // With no section playing, only a crossing step goes anywhere, and only from a song's End.
    if (!across || position === null) return null;
    const index = endBefore(songs, position);
    const ended = songs[index];
    if (!ended) return null;
    return direction === 'previous' ? landing(ended, lastSection) : landing(songs[index + 1], firstSection);
  }

  const index = songs.findIndex((candidate) => candidate.number === now.song);
  const song = songs[index];
  if (!song) return null;

  if (direction === 'next') {
    const next = now.next ?? (now.section + 1 < song.sections.length ? now.section + 1 : 'end');
    const inSong = next === 'end' ? null : { song: song.number, section: next };
    if (inSong && !(across && endsOnPad(song, now.section, inSong.section))) return inSong;
    // The End cue keeps the ending: from the last section to the song's End, where the end toggle decides.
    if (song.endCue !== null && song.end !== null) return { song: song.number, section: 'end' };
    return across ? (landing(songs[index + 1], firstSection) ?? inSong) : null;
  }

  const first = firstSection(song);
  if (across && first !== null && now.section <= first) return landing(songs[index - 1], lastSection);
  return landing(song, () => sectionBefore(song, now.section));
}

// The section Previous goes to from the one at `index`: the nearest one before it that is not skipped, or
// with none the section itself, back to its own start. Null when that one is skipped too.
function sectionBefore(song: Song, index: number): number | null {
  const before = song.sections.findLastIndex((section, at) => at < index && !section.skip);
  if (before !== -1) return before;
  return song.sections[index]?.skip ? null : index;
}

// The section Previous or Next moves a held count-in's target to from the one at `index`, or null when the
// press does nothing. Next goes where the page's Next line says, the planned next with every planned jump
// still to make, but in file order where that jump goes to a skipped section, and Previous to the nearest
// section before that is not skipped. Each goes only onto a section a count-in can land on
// (setlist-controller#145).
export function countInStep(song: Song, index: number, direction: 'next' | 'previous'): number | null {
  const { sections } = song;
  let target = direction === 'next' ? plannedNext(sections, index, new Set()) : sections.findLastIndex((section, at) => at < index && !section.skip);
  if (target !== 'end' && sections[target]?.skip) target = plannedNext(sections, index, new Set([index]));
  return target !== 'end' && countInLandsOn(song, target) ? target : null;
}

// Whether a step from the section at `from` to the one at `to` goes from the song's music onto the Pad
// that follows its last section.
function endsOnPad(song: Song, from: number, to: number): boolean {
  const last = lastSection(song);
  return last !== null && to > last && !isPad(song.sections[from]?.name ?? '');
}

// The address of the section `pick` finds in the song, or null when there is no song or no such section.
function landing(song: Song | undefined, pick: (song: Song) => number | null): JumpTarget | null {
  const index = song ? pick(song) : null;
  return song && index !== null ? { song: song.number, section: index } : null;
}

// The index of the song whose End the playhead sits at or after, before the next song's first
// locator, or after the last song's End. -1 when there is none.
function endBefore(songs: readonly Song[], position: number): number {
  const at = position + EPSILON;
  return songs.findIndex((song, index) => {
    if (song.end === null) return false;
    const gap = index === songs.length - 1 ? { start: song.end, end: Infinity } : gapAfter(songs, index);
    return gap !== null && at >= gap.start && at < gap.end;
  });
}
