import { parseSet } from '../server/set-parser.ts';
import type { GapSpan, Span, SongDurations } from '../shared/set-manifest.ts';
import { gapAfter, type Song } from '../shared/snapshot.ts';
import { child, childElements, valueOf, type AlsDocument, type Element } from './als.ts';
import { mainEnvelope } from './song.ts';
import { secondsThrough, tempoPoints, type TempoPoint } from './tempo.ts';

// How long each song of a built set plays, read back from the set as written: its locators, read as the server reads
// them from Live (parseSet), and its main track's stitched Tempo envelope, through which Live plays every beat. Live
// gives the server the arrangement in beats and only the tempo it plays now, so the seconds across a tempo change come
// from here, by way of the set manifest.

// The songs a set's locators give, read as the server reads them from Live (parseSet).
export function setSongs(liveSet: Element): Song[] {
  const locators = childElements(child(liveSet, 'Locators', 'Locators'), 'Locator');
  return parseSet(locators.map((locator) => ({ name: valueOf(locator, 'Name'), time: Number(valueOf(locator, 'Time')) }))).songs;
}

// Each song's durations, in set order: its sections, the last one to its End, and the gap from its End to the next
// song's first locator, with the beat of it the next song's meter comes in on. A song with no End, which a build never
// writes, gives the sections it can measure and no gap.
export function setDurations(set: AlsDocument): SongDurations[] {
  const liveSet = child(set.root, 'LiveSet');
  const songs = setSongs(liveSet);
  const mainTrack = child(liveSet, 'MainTrack');
  const tempo = tempoPoints(childElements(child(mainEnvelope(mainTrack, 'Tempo'), 'Automation', 'Events'), 'FloatEvent'));
  const meterEvents = childElements(child(mainEnvelope(mainTrack, 'TimeSignature'), 'Automation', 'Events'), 'EnumEvent');
  const meterTimes = meterEvents.map((event) => Number(event.attributes.Time)).sort((a, b) => a - b);
  return songs.map((song, index) => {
    const gap = gapAfter(songs, index);
    return {
      sections: song.sections.flatMap((section) => (section.end === null ? [] : [spanOf(tempo, section.time, section.end)])),
      gap: gap && { ...spanOf(tempo, gap.start, gap.end), ...handoffIn(meterTimes, gap) },
    };
  });
}

// An audio end a hair past a bar line hands off on that line (timeline.ts, ON_BAR_LINE_TOLERANCE), so the End may come
// this many beats after the handoff.
const HANDOFF_BEFORE_END = 1e-3;

// Where in the gap the next song's meter comes in: the set's last meter change up to that song, since a build writes one
// at each handoff and none after it before the song starts. None in a gap of no beats, after an overlap or a pad, or when
// the last change is inside the song before, as in a set whose change was taken out in Live.
function handoffIn(meterTimes: number[], { start, end }: { start: number; end: number }): Pick<GapSpan, 'handoff'> {
  const handoff = meterTimes.findLast((time) => time <= end);
  if (end <= start || handoff === undefined || handoff < start - HANDOFF_BEFORE_END) return {};
  return { handoff: Math.max(0, handoff - start) };
}

function spanOf(tempo: TempoPoint[], from: number, to: number): Span {
  return { beats: to - from, seconds: secondsThrough(tempo, from, to) };
}
