import { describe, expect, it } from 'vitest';
import { cueSlots, speaksCue, CUES_TRACK } from '../src/shared/spoken-cues.ts';

// The shared layout rule: the set builder writes one cue clip per distinct spoken section name per
// song into the CUES track's Session slots, and the controller fires the slot the same rule gives.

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
    expect(slots.slotFor(1, 'Chorus')).toBe(2);
    expect(slots.slotFor(2, 'Chorus')).toBe(5);
    expect(slots.slotFor(2, 'Bridge')).toBe(4);
  });

  it('has no slot for a name the song does not speak or have, nor for a song not in the set', () => {
    const slots = cueSlots([song(1, 'Count Off', 'Intro', 'Pad')]);
    expect(slots.slotFor(1, 'Count Off')).toBeUndefined();
    expect(slots.slotFor(1, 'Pad')).toBeUndefined();
    expect(slots.slotFor(1, 'Bridge')).toBeUndefined();
    expect(slots.slotFor(2, 'Intro')).toBeUndefined();
  });

  it('numbers in song-number order whatever order the songs come in', () => {
    const slots = cueSlots([song(3, 'Verse'), song(1, 'Intro', 'Chorus')]);
    expect(slots.slotFor(1, 'Intro')).toBe(0);
    expect(slots.slotFor(1, 'Chorus')).toBe(1);
    expect(slots.slotFor(3, 'Verse')).toBe(2);
  });

  it('gives no slots to an empty set', () => {
    expect(cueSlots([]).list).toEqual([]);
  });
});
