import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { setSeconds, songSeconds, timeLeft } from '../web/src/durations.ts';
import { Setup } from '../web/src/Setup.tsx';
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
const [VERSE, TURN, CHORUS, BRIDGE] = [1, 2, 3, 4];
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

// The time left line, as the leader page and the setup screen each show it.
function lines(controller: ReturnType<typeof startController>['controller']) {
  const snapshot: Snapshot = { ...controller.snapshot(), fade: null, chartRevision: 1, songMeters: { 1: 4, 2: 4 }, songTimings: TIMINGS, power: { source: 'ac', percent: 100 }, cuesTrack: null };
  return [
    createElement(Page, { role: 'leader', snapshot, connected: true, send: () => {} }),
    createElement(Setup, { snapshot, connected: true, dismissedPower: null, onDismissPower: () => {} }),
  ].map((page) => /<p class="now-time-left">(.*?)<\/p>/.exec(renderToStaticMarkup(page))?.[1]);
}

describe('the time left during a count-in', () => {
  // A 4 bar count to the Chorus at 28 starts at 12, in the Count Off, and plays the Verse and the Turn: 8 seconds.
  const countIn = (section: number, bars = 4) => {
    const live = start(56, false);
    live.controller.fromLive({ kind: 'count-in-length', bars });
    live.controller.command({ kind: 'count-in', song: 1, section });
    return live;
  };
  const FROM_CHORUS = 8 + 4 + 8 + 4 + 4;

  it("counts the count's bars, all of them until Live plays the first", () => {
    const { controller, left, at } = countIn(CHORUS);
    expect(left()).toBe(8 + FROM_CHORUS);
    expect(at(0)).toBe(8 + FROM_CHORUS);
    controller.fromLive({ kind: 'playing', playing: true });
    expect(left()).toBe(8 + FROM_CHORUS);
    expect(at(12)).toBe(8 + FROM_CHORUS);
    expect(at(20)).toBe(4 + FROM_CHORUS);
    expect(at(26)).toBe(1 + FROM_CHORUS);
    expect(at(28)).toBe(FROM_CHORUS);
  });

  it("counts as many bars as Live's count-in setting gives", () => {
    expect(countIn(CHORUS, 1).left()).toBe(2 + FROM_CHORUS);
  });

  it('keeps the count and changes what follows it when the target moves, and stops at a target inside the count', () => {
    const { controller, left, at } = countIn(CHORUS);
    at(0);
    controller.fromLive({ kind: 'playing', playing: true });
    at(12);
    controller.command({ kind: 'jump', song: 1, section: BRIDGE });
    expect(left()).toBe(8 + 4 + 8 + 4 + 4);
    controller.command({ kind: 'jump', song: 1, section: TURN });
    expect(left()).toBe(6 + 2 + FROM_CHORUS);
    // In the count's last bar the jump to the Bridge goes to Live, and past the count nothing of it is left.
    controller.command({ kind: 'jump', song: 1, section: BRIDGE });
    expect(at(26)).toBe(1 + 4 + 8 + 4 + 4);
    expect(at(28.1)).toBe(4 + 8 + 4 + 4);
  });

  it('shows on the leader page and the setup screen', () => {
    const line = '0:30 left in song \u00b7 1:00 left in set';
    expect(lines(countIn(CHORUS, 1).controller)).toEqual([line, line]);
  });
});

describe("a planned step back's second pass", () => {
  it("counts in the song's duration, the set's total, and the time left from the top", () => {
    const { controller, left } = start(0);
    const { set } = controller.snapshot();
    expect(songSeconds(set!.songs[0]!, TIMINGS[1])).toEqual({ seconds: SONG_1, atLeast: false });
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

  it('shows on the leader page and the setup screen, while the jump waits and once it is made', () => {
    const { controller, at } = start(46);
    at(49);
    const line = '0:16 left in song \u00b7 0:46 left in set';
    expect(lines(controller)).toEqual([line, line]);
    at(28);
    expect(lines(controller)).toEqual([line, line]);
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
