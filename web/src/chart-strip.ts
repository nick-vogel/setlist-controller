import { sectionAt, songTitle, type JumpTarget, type Loop, type NowPlaying, type SetList } from '../../src/shared/snapshot.ts';

// What the chart view's pinned strip says. The next section and the bars until it starts, with the
// next song's title before it in a song's last section. "Loop" while the loop is on, since the next
// section is not coming on its count then, with a counted planned loop's passes still to come. "Last section" in the last section of the set's last song
// with no End, which no bar count closes. While a jump waits for its bar line, the jump's target and the bars until it
// lands, in place of all of that. Null when the playhead is in no section and no such jump waits.
export type ChartStrip =
  // left is the passes a counted planned loop still plays after the one playing (Loop in snapshot.ts).
  | { kind: 'loop'; left?: number }
  | { kind: 'last' }
  // song is the next song's title, only in a song's last section. bars is null when no bar count
  // closes the current section.
  | { kind: 'next'; song: string | null; section: string; bars: number | null };

// jumpBars is the snapshot's: the bars until a waiting jump lands. While it is given, the strip names the jump's target
// and counts to the landing, a loop still on included, since the jump leaves it. A server from before the field gives
// none, and the strip then names a waiting jump's target only during a count-in.
export function chartStrip(set: SetList, now: NowPlaying | null, jump: JumpTarget | null, countIn: boolean, loop: Loop | null, jumpBars?: number): ChartStrip | null {
  if (jump && jumpBars !== undefined) return jumpStrip(set, now, jump, jumpBars);
  if (!now) return null;
  const index = set.songs.findIndex((song) => song.number === now.song);
  const song = set.songs[index];
  if (!song?.sections[now.section]) return null;
  if (loop) return loop.left === undefined ? { kind: 'loop' } : { kind: 'loop', left: loop.left };

  // The bars left in the section, counting the one playing: bar 1 of 8 is 8, bar 8 of 8 is 1. A
  // report a hair past the last bar still counts that bar.
  const bars = now.bars === null ? null : Math.max(1, now.bars - now.bar + 1);

  // The band comes in on a count-in's target where the count ends, not on the section after the one
  // the count plays in.
  const target = countIn && jump ? sectionAt(set, jump) : undefined;
  if (target) return next(target.name, bars);
  if (now.next !== 'end') {
    const following = song.sections[now.next];
    return following ? next(following.name, bars) : null;
  }
  return afterSong(set, index, bars) ?? (song.end === null ? { kind: 'last' } : next('End', bars));
}

const next = (section: string, bars: number | null, song: string | null = null): ChartStrip => ({ kind: 'next', song, section, bars });

// The first section of the song after the one at `index`, with its title, or null when no song follows.
function afterSong(set: SetList, index: number, bars: number | null): ChartStrip | null {
  const after = set.songs[index + 1];
  const first = after?.sections[0];
  return after && first ? next(first.name, bars, songTitle(after)) : null;
}

// Where a waiting jump goes: a section, with its song's title when the playhead is not in that song, or for a song's End
// what the strip says in a song's last section. Null for a target the set does not hold.
function jumpStrip(set: SetList, now: NowPlaying | null, jump: JumpTarget, bars: number): ChartStrip | null {
  const index = set.songs.findIndex((song) => song.number === jump.song);
  const song = set.songs[index];
  if (!song) return null;
  if (jump.section === 'end') return afterSong(set, index, bars) ?? next('End', bars);
  const target = sectionAt(set, jump);
  return target ? next(target.name, bars, now?.song === jump.song ? null : songTitle(song)) : null;
}

// A counted planned loop's passes still to come after the one playing, as the chart strip and the now-playing
// panel both word them: "2 more passes", "1 more pass".
export function morePasses(left: number): string {
  return left === 1 ? '1 more pass' : `${left} more passes`;
}
