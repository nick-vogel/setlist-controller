import { describe, expect, it } from 'vitest';
import type { EosCue } from '../src/set-builder/eos.ts';
import { findSongCues } from '../src/set-builder/song-cues.ts';

// Which cues of the cue list a set with fewer songs than the list has song cues owns: each song cue past the set's last
// song is an unused song's cue, and no song of the set takes it over, colours it or counts it into its chain.

const cue = (number: string, label: string, runsOn: Partial<EosCue> = {}): EosCue => ({ number, label, link: null, follow: false, hang: false, ...runsOn });
const songs = (...titles: string[]) => titles.map((title, index) => ({ position: index + 1, title }));
const OPTIONS = { songCueLabel: 'Song {n}', cueList: 1 };
const PROBLEM = "A song's chain has to end before another song's cue.";

describe('a chain in a set with fewer songs than song cues', () => {
  it('stops on a chain that runs on into an unused song cue, as a full set stops on it, and names the cue', () => {
    const list = [cue('1', 'Song 1'), cue('11', 'Song 2', { follow: true }), cue('22', 'Song 3'), cue('35', 'Closing')];

    expect(findSongCues(list, songs('Grace', 'Amen', 'Jesus'), OPTIONS)).toEqual({ problem: `the chain of cue 1/11 (song 2, Amen) runs on into cue 1/22, the cue of song 3, Jesus. ${PROBLEM}` });
    expect(findSongCues(list, songs('Grace', 'Amen'), OPTIONS)).toEqual({ problem: `the chain of cue 1/11 (song 2, Amen) runs on into cue 1/22, the cue for song 3, which this set does not have. ${PROBLEM}` });
  });

  it('stops on one that gets there through a build, by a hang or by a link, in any letter case and spacing of the label', () => {
    const through = [cue('1', 'Song 1'), cue('11', 'Song 2', { follow: true }), cue('12', '', { hang: true }), cue('22', ' SONG  3 ')];
    expect(findSongCues(through, songs('Grace', 'Amen'), OPTIONS)).toEqual({ problem: `the chain of cue 1/11 (song 2, Amen) runs on into cue 1/22, the cue for song 3, which this set does not have. ${PROBLEM}` });
    const linked = [cue('1', 'Song 1', { follow: true, link: { cue: '33' } }), cue('11', 'Song 2'), cue('22', 'Song 3'), cue('33', 'Song 4')];
    expect(findSongCues(linked, songs('Grace', 'Amen'), OPTIONS)).toEqual({ problem: `the chain of cue 1/1 (song 1, Grace) runs on into cue 1/33, the cue for song 4, which this set does not have. ${PROBLEM}` });
  });

  it("stops on one that runs on into the cue of a song an edit dropped, still labelled with that song's title", () => {
    const list = [cue('1', 'Grace'), cue('11', 'Amen', { follow: true }), cue('22', 'Jesus')];

    expect(findSongCues(list, songs('Grace', 'Amen'), { ...OPTIONS, previousTitles: ['Grace', 'Amen', 'Jesus'] })).toEqual({
      problem: `the chain of cue 1/11 (song 2, Amen) runs on into cue 1/22, the cue for song 3, which this set does not have. ${PROBLEM}`,
    });
  });

  it('keeps a chain that ends before the unused song cue, and gives that cue its own colour back', () => {
    const list = [cue('1', 'Song 1'), cue('11', 'Song 2', { follow: true }), cue('12', ''), cue('22', 'Song 3'), cue('35', 'Closing')];

    expect(findSongCues(list, songs('Grace', 'Amen'), OPTIONS)).toEqual({
      songCues: [
        { song: { position: 1, title: 'Grace' }, cue: '1', chain: [] },
        { song: { position: 2, title: 'Amen' }, cue: '11', chain: ['12'] },
      ],
      restore: ['22'],
      reset: [],
    });
  });

  it('keeps a chain into a cue that only holds a number, such as a build of its own name', () => {
    const list = [cue('1', 'Song 1'), cue('11', 'Song 2', { follow: true }), cue('12', 'Song 2 build 3'), cue('35', 'Closing')];

    expect(findSongCues(list, songs('Grace', 'Amen'), OPTIONS)).toMatchObject({ songCues: [{ chain: [] }, { chain: ['12'] }] });
  });
});
