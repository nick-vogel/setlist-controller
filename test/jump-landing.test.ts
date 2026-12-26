import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { chartStrip } from '../web/src/chart-strip.ts';
import { startController } from './controller-rig.ts';

// What the chart strip says while a jump waits: the section the jump goes to, and the bars the band still plays until
// Live makes it, the bar playing included. The bars come from the controller, which alone knows the bar line, whether a
// spoken call plays first and whether the tap came too late for this bar line.

// Two songs in 4/4 at 120 BPM, in time order, so a cue's index is its place in the list.
const SET: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Verse', time: 8 },
  { name: '1 - Chorus', time: 24 },
  { name: '1 - Bridge', time: 40 },
  { name: '1 - Tag', time: 56 },
  { name: '1 - End', time: 64 },
  { name: '2 - Count Off (Song Two)', time: 72 },
  { name: '2 - Verse', time: 80 },
  { name: '2 - End', time: 96 },
];
const VERSE = 1;
const BRIDGE = 3;
const TAG = 4;
const CLIPS = ['1 - Verse', '1 - Chorus', '1 - Bridge', '1 - Tag', '2 - Verse'];

// The controller with Live playing from `position`, `calls` for a set with a spoken call for each section.
function playingFrom(position: number, { calls = false, cuePoints = SET }: { calls?: boolean; cuePoints?: CuePoint[] } = {}) {
  const { controller } = startController(cuePoints);
  if (calls) {
    controller.fromLive({ kind: 'track-names', names: ['CUES'] });
    controller.fromLive({ kind: 'clip-names', track: 0, names: CLIPS });
  }
  controller.fromLive({ kind: 'position', beats: position });
  controller.fromLive({ kind: 'playing', playing: true });
  const strip = () => {
    const { set, now, jump, countIn, loop, jumpBars } = controller.snapshot();
    return chartStrip(set!, now, jump, countIn, loop, jumpBars);
  };
  return {
    controller,
    strip,
    tap: (section: number, song = 1) => controller.command({ kind: 'jump', song, section }),
    // The strip once Live reports the playhead there.
    at(beats: number) {
      controller.fromLive({ kind: 'position', beats });
      return strip();
    },
  };
}

const next = (section: string, bars: number, song: string | null = null) => ({ kind: 'next', song, section, bars });

describe('the chart strip while a jump waits for its bar line', () => {
  it("names the jump's target and counts to the bar line, not to the end of the section", () => {
    const { strip, tap, at } = playingFrom(9);
    expect(strip()).toEqual(next('Chorus', 4));
    tap(BRIDGE);
    expect(strip()).toEqual(next('Bridge', 1));
    // Landed: what the strip says of the Bridge, 4 bars long.
    expect(at(40.1)).toEqual(next('Tag', 4));
  });

  it('counts forward to the landing of a jump back', () => {
    const { strip, tap } = playingFrom(45);
    tap(VERSE);
    expect(strip()).toEqual(next('Verse', 1));
  });

  it('counts the bar a spoken call plays in', () => {
    const { strip, tap, at } = playingFrom(9, { calls: true });
    tap(BRIDGE);
    // The call plays from beat 12 to 16, and Live lands the jump at 16.
    expect(strip()).toEqual(next('Bridge', 2));
    expect(at(11.9)).toEqual(next('Bridge', 2));
    expect(at(12.1)).toEqual(next('Bridge', 1));
    expect(at(15.9)).toEqual(next('Bridge', 1));
    expect(at(40.1)).toEqual(next('Tag', 4));
  });

  it('tells a jump already sent from one that still waits for its call, at the same beat', () => {
    const sent = playingFrom(9, { calls: true });
    sent.tap(BRIDGE);
    expect(sent.at(12.25)).toEqual(next('Bridge', 1));
    const waits = playingFrom(12.25, { calls: true });
    waits.tap(BRIDGE);
    expect(waits.strip()).toEqual(next('Bridge', 2));
  });

  it('counts one bar more for a tap too late for its call to play from this bar line', () => {
    // A quarter of a second is half a beat: the call fires past beat 12, plays from 16, and the jump lands at 20.
    const { strip, tap, at } = playingFrom(11.7, { calls: true });
    tap(BRIDGE);
    expect(strip()).toEqual(next('Bridge', 3));
    expect(at(12.1)).toEqual(next('Bridge', 2));
    expect(at(16.1)).toEqual(next('Bridge', 1));
  });

  it('keeps counting to the bar line after when a late jump missed this one', () => {
    const { strip, tap, at } = playingFrom(11.7);
    tap(BRIDGE);
    expect(strip()).toEqual(next('Bridge', 1));
    expect(at(12.1)).toEqual(next('Bridge', 1));
    expect(at(15.9)).toEqual(next('Bridge', 1));
  });

  it('says what plays next once a late jump to the next section is made, or playback got there first', () => {
    const { controller, strip, at } = playingFrom(23.7);
    controller.command({ kind: 'next' });
    expect(strip()).toEqual(next('Chorus', 1));
    // The Chorus plays, and Live may still jump back to its start, which the controller cannot tell yet.
    expect(at(24.2)).toEqual(next('Bridge', 4));
    expect(at(27.9)).toEqual(next('Bridge', 4));
    expect(at(28.1)).toEqual(next('Bridge', 3));
    // A late restart of the section playing has not landed until the playhead goes back.
    const restart = playingFrom(27.7);
    restart.tap(2);
    expect(restart.at(28.2)).toEqual(next('Chorus', 1));
    expect(restart.at(24.1)).toEqual(next('Bridge', 4));
  });

  it('counts on through a loop that wraps before the jump lands', () => {
    const { controller, strip, tap, at } = playingFrom(33, { calls: true });
    controller.fromLive({ kind: 'loop-start', beats: 24 });
    controller.fromLive({ kind: 'loop-length', beats: 16 });
    controller.fromLive({ kind: 'loop', on: true });
    expect(at(37)).toEqual({ kind: 'loop' });
    tap(VERSE);
    // The loop wraps from 40 to 24, the call plays there, and the jump lands at 28.
    expect(strip()).toEqual(next('Verse', 2));
    expect(at(24.1)).toEqual(next('Verse', 1));
    // The jump leaves the loop, and Live reports it off.
    controller.fromLive({ kind: 'loop', on: false });
    expect(at(8.1)).toEqual(next('Chorus', 4));
  });

  it('counts in the bars of a song in 6/8', () => {
    const { controller, strip, tap, at } = playingFrom(9, { calls: true });
    controller.fromLive({ kind: 'signature-numerator', numerator: 6 });
    controller.fromLive({ kind: 'signature-denominator', denominator: 8 });
    // Bars of 3 beats from beat 0: the call plays from 12 to 15.
    tap(BRIDGE);
    expect(strip()).toEqual(next('Bridge', 2));
    expect(at(12.1)).toEqual(next('Bridge', 1));
  });

  it("gives the title of another song the jump goes to, as in a song's last section", () => {
    const { controller, strip, tap } = playingFrom(9);
    controller.command({ kind: 'set-safe-mode', enabled: false });
    tap(1, 2);
    expect(strip()).toEqual(next('Verse', 1, 'Song Two'));
  });

  it("names what follows a song's End for a jump to it, and End itself after the last song", () => {
    const first = playingFrom(57);
    first.controller.command({ kind: 'next' });
    expect(first.controller.snapshot().jump).toEqual({ song: 1, section: 'end' });
    expect(first.strip()).toEqual(next('Count Off', 1, 'Song Two'));
    const last = playingFrom(81);
    last.controller.command({ kind: 'next' });
    expect(last.strip()).toEqual(next('End', 1));
  });

  it('names the target of a jump made between two songs', () => {
    const { controller, strip, tap } = playingFrom(65);
    expect(strip()).toBeNull();
    controller.command({ kind: 'set-safe-mode', enabled: false });
    tap(1, 2);
    expect(strip()).toEqual(next('Verse', 1, 'Song Two'));
  });

  it("shows on a band member's page", () => {
    const { controller, tap } = playingFrom(9, { calls: true });
    tap(BRIDGE);
    const snapshot: Snapshot = { ...controller.snapshot(), fade: null, chartRevision: 1, songMeters: { 1: 4, 2: 4 }, songTimings: {}, power: { source: 'ac', percent: 100 }, cuesTrack: 'found' };
    const markup = renderToStaticMarkup(createElement(Page, { role: 'viewer', snapshot, connected: true, send: () => {}, part: 'Keys' }));
    const strip = /<section class="chart-strip"[^>]*>(.*?)<\/section>/.exec(markup)?.[1] ?? '';
    expect(strip.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).toBe('Next Bridge in 2 bars');
  });

  it('says what it said before for a jump while stopped, which waits for no bar line, and once a jump is lost', () => {
    const { controller, strip, tap } = playingFrom(9);
    controller.fromLive({ kind: 'playing', playing: false });
    tap(TAG);
    expect(controller.snapshot()).toMatchObject({ jump: { song: 1, section: TAG } });
    expect(controller.snapshot()).not.toHaveProperty('jumpBars');
    expect(strip()).toEqual(next('Chorus', 4));
    const lost = playingFrom(9);
    lost.tap(TAG);
    expect(lost.at(17)).toEqual(next('Chorus', 2));
    expect(lost.controller.snapshot()).not.toHaveProperty('jumpBars');
  });
});

// A count-in lands where its count ends, whatever sections the count plays through and wherever its target moves to. The
// bars it counts are Live's count-in setting, 4 here.
describe('the chart strip during a count-in', () => {
  // Counting in from stopped at `from`, with Live's reports up to its first beat of the count.
  function countingIn(section: number, { from = 60, landing, count, cuePoints = SHORT }: { from?: number; landing: number; count: number; cuePoints?: CuePoint[] }) {
    const rig = playingFrom(from, { cuePoints });
    rig.controller.fromLive({ kind: 'playing', playing: false });
    rig.controller.fromLive({ kind: 'count-in-length', bars: 4 });
    rig.controller.command({ kind: 'count-in', song: 1, section });
    const pressed = rig.strip();
    rig.controller.fromLive({ kind: 'position', beats: landing });
    const landed = rig.strip();
    rig.controller.fromLive({ kind: 'playing', playing: true });
    const started = rig.strip();
    return { ...rig, pressed, landed, started, first: rig.at(count) };
  }
  // The Turn before the Chorus is one bar, so 4 bars before the Chorus is in the Intro.
  const SHORT: CuePoint[] = [
    { name: '1 - Count Off (Song One)', time: 0 },
    { name: '1 - Intro', time: 8 },
    { name: '1 - Verse', time: 20 },
    { name: '1 - Turn', time: 28 },
    { name: '1 - Chorus', time: 32 },
    { name: '1 - Bridge', time: 48 },
    { name: '1 - End', time: 64 },
  ];
  const [VERSE_NOW, TURN, SHORT_CHORUS, SHORT_BRIDGE] = [2, 3, 4, 5];

  it('counts the bars left of the count, across the sections it plays through', () => {
    const { pressed, landed, started, first, at } = countingIn(SHORT_CHORUS, { landing: 8, count: 16 });
    // The whole count from the press on, wherever Live stood and until it reports the count's first beat.
    expect([pressed, landed, started, first]).toEqual(Array(4).fill(next('Chorus', 4)));
    expect(at(19.9)).toEqual(next('Chorus', 4));
    expect(at(20)).toEqual(next('Chorus', 3));
    expect(at(24)).toEqual(next('Chorus', 2));
    expect(at(28)).toEqual(next('Chorus', 1));
    expect(at(31.9)).toEqual(next('Chorus', 1));
    expect(at(32)).toEqual(next('Bridge', 4));
  });

  it("keeps counting to the count's end once its target moves to another section", () => {
    const { tap, strip, at } = countingIn(SHORT_CHORUS, { landing: 8, count: 16 });
    tap(SHORT_BRIDGE);
    expect(strip()).toEqual(next('Bridge', 4));
    expect(at(20)).toEqual(next('Bridge', 3));
    expect(at(28)).toEqual(next('Bridge', 1));
    // Live makes the jump where the count ends.
    expect(at(48)).toEqual({ kind: 'next', song: null, section: 'End', bars: 4 });
  });

  it('counts to a moved target that starts inside the count, where playback lands on it', () => {
    const { tap, strip, at } = countingIn(SHORT_CHORUS, { landing: 8, count: 16 });
    tap(TURN);
    expect(strip()).toEqual(next('Turn', 3));
    expect(at(24)).toEqual(next('Turn', 1));
    // The Turn plays, and the count-in is over.
    expect(at(28)).toEqual(next('Chorus', 1));
    // A target the count has passed, or plays now, waits for the count's end.
    const passed = countingIn(SHORT_CHORUS, { landing: 8, count: 16 });
    passed.at(21);
    passed.tap(VERSE_NOW);
    expect(passed.strip()).toEqual(next('Verse', 3));
    expect(passed.at(28)).toEqual(next('Verse', 1));
  });

  it('counts only the bars there are before a target near the top of the song', () => {
    const { first, at } = countingIn(2, { landing: 0, count: 4 });
    expect(first).toEqual(next('Verse', 4));
    expect(at(8)).toEqual(next('Verse', 3));
    const top: CuePoint[] = [
      { name: '1 - Count Off (Song One)', time: 0 },
      { name: '1 - Intro', time: 4 },
      { name: '1 - Verse', time: 8 },
      { name: '1 - End', time: 24 },
    ];
    const short = countingIn(2, { from: 12, landing: 0, count: 0, cuePoints: top });
    expect(short.pressed).toEqual(next('Verse', 2));
    expect(short.at(4)).toEqual(next('Verse', 1));
  });

  it('counts to the bar line after when the count ended before the jump to a moved target went', () => {
    const { tap, at } = countingIn(SHORT_CHORUS, { landing: 8, count: 16 });
    tap(SHORT_BRIDGE);
    expect(at(27)).toEqual(next('Bridge', 2));
    expect(at(33)).toEqual(next('Bridge', 1));
    expect(at(48)).toEqual(next('End', 4));
  });
});
