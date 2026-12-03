import { isPad } from './count-in.ts';
import type { SectionAddress, SetList } from './snapshot.ts';

// The set's bar grid: each section's bar lines, from its start in its own meter. The whole-set
// timeline draws its ticks on it, and a bar seek snaps to it, on the page for its preview and on the
// server for the seek itself, so the two never disagree. A section takes its song's meter, but a
// section at or after a song's Pad takes the next song's, where the set builder starts that song's
// meter. A meter comes from the snapshot's songMeters, 4 beats a bar for a song with none.

// Float32 beat tolerance matching playback-controller.ts.
const EPSILON = 1e-4;

// A bar line: its beat, its section, and its bar in that section, from 1, as NowPlaying.bar counts.
export type BarLine = { beat: number; address: SectionAddress; bar: number };

// A section on the grid: where it starts and ends, and its beats in a bar. The end of a song's last
// section with no End is the next song's first locator, and null, without limit, for the last song.
type GridSection = { address: SectionAddress; time: number; end: number | null; beatsPerBar: number };

// A song's beats in a bar: its meter in songMeters, or 4 for a song with none.
export function songBeatsPerBar(songMeters: Record<number, number>, song: number): number {
  const value = songMeters[song];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 4;
}

// Each section of the set on the grid, in set order. A song with no sections has none.
function gridSections(set: SetList, songMeters: Record<number, number>): GridSection[] {
  const songs = set.songs.filter((song) => song.sections.length > 0);
  return songs.flatMap((song, index) => {
    const next = songs[index + 1];
    const own = songBeatsPerBar(songMeters, song.number);
    const nextMeter = next ? songBeatsPerBar(songMeters, next.number) : own;
    const padStart = next ? (song.sections.find((section) => isPad(section.name))?.time ?? null) : null;
    const runsTo = next?.sections[0]?.time ?? null;
    return song.sections.map((section, sectionIndex) => ({
      address: { song: song.number, section: sectionIndex },
      time: section.time,
      end: section.end ?? runsTo,
      beatsPerBar: padStart !== null && section.time >= padStart - EPSILON ? nextMeter : own,
    }));
  });
}

// The last bar index of a section, from 0: the last bar line before its end, or none for no end.
const lastBar = (section: GridSection) =>
  section.end === null ? Infinity : Math.max(0, Math.ceil((section.end - section.time) / section.beatsPerBar - EPSILON) - 1);

const lineAt = (section: GridSection, index: number): BarLine => ({
  beat: section.time + index * section.beatsPerBar,
  address: section.address,
  bar: index + 1,
});

// Each section's bar lines, by its beats, up to its end, or up to `end` for a section with none.
export function barLines(
  set: SetList,
  songMeters: Record<number, number>,
  end?: (address: SectionAddress) => number,
): { address: SectionAddress; beatsPerBar: number; beats: number[] }[] {
  return gridSections(set, songMeters).map((section) => {
    const bars = lastBar({ ...section, end: section.end ?? end?.(section.address) ?? section.time });
    return {
      address: section.address,
      beatsPerBar: section.beatsPerBar,
      beats: Array.from({ length: bars + 1 }, (_, index) => lineAt(section, index).beat),
    };
  });
}

// The bar line of any section nearest the beat. A beat in a gap between songs snaps to the nearest
// line on either side, never into the gap. Null for a set with no sections.
export function nearestBarLine(set: SetList, songMeters: Record<number, number>, beat: number): BarLine | null {
  let nearest: BarLine | null = null;
  for (const section of gridSections(set, songMeters)) {
    const index = Math.min(lastBar(section), Math.max(0, Math.round((beat - section.time) / section.beatsPerBar)));
    const line = lineAt(section, index);
    if (!nearest || Math.abs(line.beat - beat) < Math.abs(nearest.beat - beat) - EPSILON) nearest = line;
  }
  return nearest;
}

// The start of the bar the beat falls in, as a tap on it seeks to. Null for a beat in no section.
export function barStartAt(set: SetList, songMeters: Record<number, number>, beat: number): BarLine | null {
  // The last section that holds the beat, by a loop: Safari before iPadOS 15.4 has no findLast, and
  // the leader's page runs this too.
  let section: GridSection | undefined;
  for (const candidate of gridSections(set, songMeters)) {
    if (candidate.time <= beat + EPSILON && (candidate.end === null || beat < candidate.end - EPSILON)) section = candidate;
  }
  if (!section) return null;
  return lineAt(section, Math.min(lastBar(section), Math.floor((beat - section.time + EPSILON) / section.beatsPerBar)));
}
