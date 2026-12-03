import { describe, expect, it } from 'vitest';
import { skipChange } from '../src/shared/section-skip.ts';
import type { Section, Song } from '../src/shared/snapshot.ts';

// The rule Edit mode skips and restores by, which the server refuses by and the Timeline page draws by
// (setlist-controller#61).

function song(sections: (string | [string, 'skip'])[]): Song {
  const built: Section[] = sections.map((entry, index) => {
    const [name, skip] = typeof entry === 'string' ? [entry, undefined] : entry;
    return { name, time: index * 16, end: (index + 1) * 16, cue: index, ...(skip && { skip: true as const }) };
  });
  return { number: 1, title: 'Song', sections: built, end: sections.length * 16, endCue: sections.length };
}

describe('the skip rule', () => {
  const full = song(['Count Off', 'Intro', 'Verse', 'Chorus', 'Pad', 'Pad Out']);

  it('skips an active musical section', () => {
    expect(skipChange(full, 1)).toBe('skip');
    expect(skipChange(full, 2)).toBe('skip');
    expect(skipChange(full, 3)).toBe('skip');
  });

  it('protects the Count Off, the Pad and the Pad Out', () => {
    expect(skipChange(full, 0)).toBeNull();
    expect(skipChange(full, 4)).toBeNull();
    expect(skipChange(full, 5)).toBeNull();
    expect(skipChange(song(['count off', 'Verse', 'Chorus']), 0)).toBeNull();
  });

  it('protects an index the song does not have', () => {
    expect(skipChange(full, 6)).toBeNull();
    expect(skipChange(full, -1)).toBeNull();
  });

  it("protects the song's last active musical section", () => {
    expect(skipChange(song(['Count Off', 'Verse', 'Pad']), 1)).toBeNull();
    expect(skipChange(song(['Count Off', ['Intro', 'skip'], 'Verse', ['Chorus', 'skip'], 'Pad']), 2)).toBeNull();
  });

  it('lets either of two active sections be skipped, then protects the other once one is', () => {
    expect(skipChange(song(['Count Off', 'Verse', 'Chorus', 'Pad']), 1)).toBe('skip');
    expect(skipChange(song(['Count Off', 'Verse', 'Chorus', 'Pad']), 2)).toBe('skip');
    expect(skipChange(song(['Count Off', ['Verse', 'skip'], 'Chorus', 'Pad']), 2)).toBeNull();
    expect(skipChange(song(['Count Off', 'Verse', ['Chorus', 'skip'], 'Pad']), 1)).toBeNull();
  });

  it('restores a skipped section, one Planning Center skipped included', () => {
    expect(skipChange(song(['Count Off', ['Verse', 'skip'], 'Chorus', 'Pad']), 1)).toBe('restore');
    expect(skipChange(song(['Count Off', 'Intro', ['Verse 2', 'skip'], ['Tag', 'skip'], 'Outro']), 3)).toBe('restore');
  });

  it('keeps a skipped protected section protected', () => {
    expect(skipChange(song(['Count Off', 'Verse', 'Chorus', ['Pad', 'skip']]), 3)).toBeNull();
    expect(skipChange(song([['Count Off', 'skip'], 'Verse', 'Chorus']), 0)).toBeNull();
  });
});
