import { describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { setSeconds, songSeconds, timeLeft } from '../web/src/durations.ts';
import { startController } from './controller-rig.ts';

// The time left in the song and the set by the way the song plays from here, on the controller's own snapshots: a count-in
// counts the bars it plays, and a planned step back counts the sections it plays again until it is made.

// Two songs in 4/4 at 120 BPM, two beats a second. Song 1's Bridge steps back to its Chorus once.
const SET: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - Turn', time: 24 },
  { name: '1 - Chorus', time: 28 },
  { name: '1 - Bridge >>> Chorus', time: 44 },
  { name: '1 - Tag', time: 52 },
  { name: '1 - End', time: 60 },
  { name: '2 - Count Off (Song Two)', time: 64 },
  { name: '2 - Verse', time: 72 },
  { name: '2 - Bridge >>> Verse', time: 88 },
  { name: '2 - End', time: 96 },
];
const TIMINGS: Snapshot['songTimings'] = {
  1: { sections: [8, 4, 2, 8, 4, 4], gap: 2, source: 'build' },
  2: { sections: [4, 8, 4], gap: null, source: 'build' },
};
const [VERSE, CHORUS] = [1, 3];
// Song 1 with its step back: 8 + 4 + 2 + 8 + 4, the Chorus and the Bridge again, then the Tag. Song 2's Verse and Bridge twice.
const SONG_1 = 42;
const SONG_2 = 28;
const AFTER_SONG_1 = 2 + SONG_2;

function start(position: number, playing = true) {
  const { controller } = startController(SET);
  controller.fromLive({ kind: 'position', beats: position });
  if (playing) controller.fromLive({ kind: 'playing', playing: true });
  const left = () => {
    const snapshot = controller.snapshot();
    const found = timeLeft(snapshot.set!, TIMINGS, snapshot);
    // The set's time left always holds the song's, and here nothing is unknown.
    expect(found.set).toEqual({ seconds: found.song! + AFTER_SONG_1, atLeast: false });
    return found.song;
  };
  return {
    controller,
    left,
    at(beats: number) {
      controller.fromLive({ kind: 'position', beats });
      return left();
    },
  };
}

describe("a planned step back's second pass", () => {
  it("counts in the song's duration, the set's total, and the time left from the top", () => {
    const { controller, left } = start(0);
    const { set } = controller.snapshot();
    expect(songSeconds(set!.songs[0]!, TIMINGS[1])).toBe(SONG_1);
    expect(setSeconds(set!, TIMINGS)).toEqual({ seconds: SONG_1 + AFTER_SONG_1, atLeast: false });
    expect(left()).toBe(SONG_1);
  });

  it('counts in the time left until the step back is made, and no more after it', () => {
    const { controller, left, at } = start(30);
    // 14 of the Chorus's 16 beats, the Bridge, then the Chorus, the Bridge and the Tag.
    expect(left()).toBe(7 + 4 + 8 + 4 + 4);
    expect(at(46)).toBe(3 + 8 + 4 + 4);
    // In the Bridge's last bar the jump waits for the bar line, and is counted from where it lands, once.
    expect(at(49)).toBe(8 + 4 + 4);
    expect(controller.snapshot().jump).toEqual({ song: 1, section: CHORUS });
    expect(at(28)).toBe(8 + 4 + 4);
    expect(at(48)).toBe(2 + 4);
    expect(at(52)).toBe(4);
  });

  it('is counted again after a tap that goes back to the same section, which makes no planned jump', () => {
    const { controller, left, at } = start(45);
    controller.command({ kind: 'jump', song: 1, section: CHORUS });
    expect(left()).toBe(8 + 4 + 8 + 4 + 4);
    expect(at(28)).toBe(8 + 4 + 8 + 4 + 4);
  });

  it('is counted from a jump to a section before it, and not for one after it', () => {
    const { controller, left } = start(30);
    controller.command({ kind: 'jump', song: 1, section: VERSE });
    expect(left()).toBe(SONG_1 - 8);
    controller.command({ kind: 'jump', song: 1, section: 5 });
    expect(left()).toBe(4);
  });
});
