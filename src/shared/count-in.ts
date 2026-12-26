import { plannedNext } from './planned-order.ts';
import type { Song } from './snapshot.ts';

// The rule for a count-in, which the server keeps and the leader's page reads to enable its button:
// the leader taps a section while Live is stopped and presses Count in, Live plays the bars just
// before that section, as many as its own count-in setting gives, and lands on the section's downbeat
// by playback. The count never starts before the song's first locator, so near the top of a song it
// is shorter.

// The name of the locator a song counts off from, before its first downbeat. The music comes back on
// it, and so do the connection targets a Fade out paused (connections.ts).
export const COUNT_OFF = 'Count Off';

// The set builder puts a Pad after a song's Ending, and a Pad Out on the fade after it (write-set.ts).
// Neither is a section the band comes in on.
const PAD_SECTIONS = ['Pad', 'Pad Out'];

// Whether a section is a song's Pad or Pad Out, which the set builder gives the next song's meter.
export const isPad = (name: string) => PAD_SECTIONS.includes(name);

// What a count-in to a section of the song does: on the Count Off, the section right after it (the
// Intro in the library) or anything before it, what Play from start does, and so on the first section
// after it that is not skipped, where the Count Off then goes (setlist-controller#154); on any later
// section, a count through the bars before it (countStart), in a song whose Count Off is at that index
// into its sections. Refused for a song with no
// section named Count Off, which is the reason the page shows, for a section the song does not have,
// and for a Pad.
export type CountInRule =
  | { kind: 'play-from-start' }
  | { kind: 'count-in'; countOff: number }
  | { kind: 'refused'; reason: 'no-count-off' | 'no-section' | 'pad' };

export function countInFor(song: Song, section: number): CountInRule {
  const target = song.sections[section];
  if (!target) return { kind: 'refused', reason: 'no-section' };
  const countOff = countOffIndex(song);
  if (countOff === -1) return { kind: 'refused', reason: 'no-count-off' };
  if (isPad(target.name)) return { kind: 'refused', reason: 'pad' };
  if (section <= countOff + 1 || entersFrom(song, countOff, section)) return { kind: 'play-from-start' };
  return { kind: 'count-in', countOff };
}

// Whether the Count Off goes straight into that section, every section between the two being skipped.
function entersFrom(song: Song, countOff: number, section: number): boolean {
  return song.sections.slice(countOff + 1, section).every(({ skip }) => skip) && plannedNext(song.sections, countOff, new Set()) === section;
}

// The section Play from start begins the song on: its first one, the Count Off in the library. A
// skipped one is passed over for the next that is not skipped or a Pad, but a Count Off always plays,
// so the band never loses its count. The first one too when nothing else is left.
export function songTop(song: Song): number {
  const starts = ({ name, skip }: Song['sections'][number], index: number) => name === COUNT_OFF || (!skip && (index === 0 || !isPad(name)));
  return Math.max(0, song.sections.findIndex(starts));
}

// Whether a held count-in can land on that section of the song: the section right after the Count
// Off or the first one after it that is not skipped, or any section a count-in counts in to. Not the Count Off
// or anything before it, nor a Pad, nor a section the song does not have. The server moves a held
// count-in's target with Next, Previous or a tap only onto such a section, and the page enables Next,
// Previous and the jump targets from it.
export function countInLandsOn(song: Song, section: number): boolean {
  const rule = countInFor(song, section);
  return rule.kind === 'count-in' || (rule.kind === 'play-from-start' && section > countOffIndex(song));
}

// The index of the song's first section named Count Off, or -1 when it has none.
export function countOffIndex(song: Song): number {
  return song.sections.findIndex((section) => section.name === COUNT_OFF);
}

// Whether the song has a section named Count Off, without which it has no count-in at all.
export function hasCountOff(song: Song): boolean {
  return song.sections.some((section) => section.name === COUNT_OFF);
}

// The bars Live's count-in setting counts, from Song.count_in_duration: 0 is None, 1 is 1 Bar, 2 is 2
// Bars and 3 is 4 Bars. None counts 1 bar, so a count-in is never just a jump, and so does an index
// Live does not have.
const COUNT_IN_BARS: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 4 };

export const countInBars = (index: number): number => COUNT_IN_BARS[index] ?? 1;

// The beat a count-in to that section of the song starts on: that many bars of barLength beats
// before the section, or the song's first locator when the song has fewer bars than that before it,
// so the bars counted never belong to another song.
export function countStart(song: Song, section: number, bars: number, barLength: number): number {
  const target = song.sections[section]!;
  const first = song.sections[0]!.time;
  return Math.max(first, target.time - bars * barLength);
}
