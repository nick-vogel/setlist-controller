import { COUNT_OFF, isPad } from './count-in.ts';

// The layout and the names of the spoken cues: the set builder lays the clips out by cueSlots and names each by
// cueClipName, and the controller finds each call by that name on the CUES track, so the two never disagree on which
// clip holds which call. A spoken cue is the one-bar call on the CUES track, such as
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
  return { list };
}

// The name of a spoken cue's clip on the CUES track, `<song number> - <section name>`, the name trimmed as cueSlots
// reads it. The build names each clip and its file so, and the controller finds the clip to fire by it, so a locator
// added, renamed or deleted in Live after the build never moves a call onto another section.
export const cueClipName = (song: number, name: string) => `${song} - ${name.trim()}`;

// How the clips on the CUES track match the set's locators: the cue clip names the locators call for with no clip of
// that name (missing), and the cue clip names on the track that no locator calls for (unused), each in order. Only a
// clip named as a cue clip is, `<number> - <anything>`, can be unused, so another clip on the track is no mismatch.
export type CueClipCheck = { missing: string[]; unused: string[] };

export function checkCueClips(songs: readonly SongNames[], clips: readonly (string | null)[]): CueClipCheck {
  const wanted = cueSlots(songs).list.map(({ song, name }) => cueClipName(song, name));
  const present = new Set(clips.filter((clip): clip is string => clip !== null));
  const unused = [...present].filter((clip) => /^\d+ - /.test(clip) && !wanted.includes(clip));
  return { missing: wanted.filter((name) => !present.has(name)), unused };
}
