import { COUNT_OFF, isPad } from './count-in.ts';

// The layout of the spoken cues, which the set builder and the controller both read so they never
// disagree on which slot holds which call. A spoken cue is the one-bar call on the CUES track, such as
// "Chorus, 2, 3, 4"; a cue clip is the Session clip that holds it. These are not the connection
// targets' cues (src/server/cues.ts).

// The name of the template's track that holds the cue clips.
export const CUES_TRACK = 'CUES';

// The MultiTracks guide track, which the controller mutes while a spoken cue takes the guide's place:
// while a jump to a section that is not next in the song file waits, and while a loop plays.
export const GUIDE_TRACK = 'GUIDE';

// Whether a section gets a spoken cue. Never the Count Off, a Pad or a Pad Out, which the band does not
// come in on. End is not a section, so it never gets one either.
export const speaksCue = (name: string) => name !== COUNT_OFF && !isPad(name);

export type CueSlot = { song: number; name: string; slot: number };

export type CueSlots = {
  // Every slot, in slot order.
  list: CueSlot[];
  // The slot of the call for that section name in that song. Undefined for a name the song does not
  // speak, and for a song not in the set.
  slotFor: (song: number, name: string) => number | undefined;
};

type SongNames = { number: number; sections: readonly { name: string }[] };

// One slot per distinct spoken section name per song: the songs in song-number order, each song's
// names in order of first appearance, numbered from 0. Names are matched as the set parser reads them
// from the locators, trimmed.
export function cueSlots(songs: readonly SongNames[]): CueSlots {
  const list: CueSlot[] = [];
  const bySong = new Map<number, Map<string, number>>();
  for (const song of [...songs].sort((a, b) => a.number - b.number)) {
    const names = bySong.get(song.number) ?? new Map<string, number>();
    bySong.set(song.number, names);
    for (const { name } of song.sections) {
      const key = name.trim();
      if (!speaksCue(key) || names.has(key)) continue;
      names.set(key, list.length);
      list.push({ song: song.number, name: key, slot: list.length });
    }
  }
  return { list, slotFor: (song, name) => bySong.get(song)?.get(name.trim()) };
}
