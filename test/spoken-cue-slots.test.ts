import { describe, expect, it } from 'vitest';
import { checkCueClips, cueClipName, cueSlots, speaksCue, CUES_TRACK } from '../src/shared/spoken-cues.ts';

// The shared layout rule: the set builder writes one cue clip per distinct spoken section name per
// song into the CUES track's Session slots, each named `<song number> - <section>`, and the controller
// finds the clip to fire by that name.

const song = (number: number, ...names: string[]) => ({ number, sections: names.map((name) => ({ name })) });

describe('speaksCue', () => {
  it('speaks every section but the Count Off, the Pad and the Pad Out', () => {
    expect(speaksCue('Chorus')).toBe(true);
    expect(speaksCue('Verse 1')).toBe(true);
    expect(speaksCue('Intro')).toBe(true);
    expect(speaksCue('Count Off')).toBe(false);
    expect(speaksCue('Pad')).toBe(false);
    expect(speaksCue('Pad Out')).toBe(false);
  });

  it('names the track CUES', () => {
    expect(CUES_TRACK).toBe('CUES');
  });
});

describe('cueSlots', () => {
  it('gives one slot per distinct spoken name per song, in order of first appearance, from 0', () => {
    const slots = cueSlots([
      song(1, 'Count Off', 'Intro', 'Verse', 'Chorus', 'Verse', 'Chorus', 'Pad'),
      song(2, 'Count Off', 'Verse', 'Bridge', 'Chorus', 'Pad Out'),
    ]);
    expect(slots.list).toEqual([
      { song: 1, name: 'Intro', slot: 0 },
      { song: 1, name: 'Verse', slot: 1 },
      { song: 1, name: 'Chorus', slot: 2 },
      { song: 2, name: 'Verse', slot: 3 },
      { song: 2, name: 'Bridge', slot: 4 },
      { song: 2, name: 'Chorus', slot: 5 },
    ]);
  });

  it('has no slot for a name the song does not speak', () => {
    expect(cueSlots([song(1, 'Count Off', 'Intro', 'Pad')]).list).toEqual([{ song: 1, name: 'Intro', slot: 0 }]);
  });

  it('numbers in song-number order whatever order the songs come in', () => {
    expect(cueSlots([song(3, 'Verse'), song(1, 'Intro', 'Chorus')]).list).toEqual([
      { song: 1, name: 'Intro', slot: 0 },
      { song: 1, name: 'Chorus', slot: 1 },
      { song: 3, name: 'Verse', slot: 2 },
    ]);
  });

  it('gives no slots to an empty set', () => {
    expect(cueSlots([]).list).toEqual([]);
  });
});

describe('cueClipName', () => {
  it('names a cue clip by its song number and its section name, trimmed', () => {
    expect(cueClipName(2, ' Chorus ')).toBe('2 - Chorus');
  });
});

describe('checkCueClips', () => {
  const SONGS = [song(1, 'Count Off', 'Intro', 'Verse', 'Chorus', 'Pad'), song(2, 'Count Off', 'Verse')];
  const BUILT = ['1 - Intro', '1 - Verse', '1 - Chorus', '2 - Verse', null, null];

  it('finds nothing wrong with the clips a build laid out for the same locators', () => {
    expect(checkCueClips(SONGS, BUILT)).toEqual({ missing: [], unused: [] });
  });

  it('names a section the locators speak that has no clip, and a cue clip no locator calls for', () => {
    const renamed = [song(1, 'Count Off', 'Intro', 'Verse', 'Tag', 'Pad'), song(2, 'Count Off', 'Verse', 'Bridge')];
    expect(checkCueClips(renamed, BUILT)).toEqual({ missing: ['1 - Tag', '2 - Bridge'], unused: ['1 - Chorus'] });
  });

  it('takes a clip not named as a cue clip for no mismatch', () => {
    expect(checkCueClips(SONGS, [...BUILT, 'Applause'])).toEqual({ missing: [], unused: [] });
  });

  it('names every cue a set with no clips calls for', () => {
    expect(checkCueClips(SONGS, [])).toEqual({ missing: ['1 - Intro', '1 - Verse', '1 - Chorus', '2 - Verse'], unused: [] });
  });
});
