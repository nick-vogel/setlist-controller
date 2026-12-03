import { COUNT_OFF, isPad } from './count-in.ts';
import { namesMatch } from './match-name.ts';
import type { Section, Song } from './snapshot.ts';

// The rule Edit mode skips and restores a section by (setlist-controller#61), which the server refuses by and the
// Timeline page draws Edit mode by, so the two never disagree. A song's musical sections are all but its Count Off, Pad
// and Pad Out; End is no section, so an address never names it.

const isMusical = (section: Section) => !namesMatch(section.name, COUNT_OFF) && !isPad(section.name);

// What a tap on the song's section at `index` does in Edit mode: 'skip' for an active section that may be skipped,
// 'restore' for a skipped one, and null for a protected one. Protected are the Count Off, a Pad, a Pad Out, an index the
// song does not have, and the song's last active musical section, so a song always has one section to play. A
// protected section that carries `+SKIP` by hand stays protected.
export function skipChange(song: Song, index: number): 'skip' | 'restore' | null {
  const section = song.sections[index];
  if (!section || !isMusical(section)) return null;
  if (section.skip) return 'restore';
  const active = song.sections.filter((candidate) => isMusical(candidate) && !candidate.skip);
  return active.length > 1 ? 'skip' : null;
}
