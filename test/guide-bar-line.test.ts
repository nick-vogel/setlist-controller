import { describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { startPlaybackController } from '../src/server/playback-controller.ts';
import { cueClipName } from '../src/shared/spoken-cues.ts';

// The guide's mute at a bar line, on the clock. Live reports the playhead about once per AbletonOSC tick, so the first
// report past a bar line comes up to a tick late, and the guide's own call starts on the bar line. The controller times
// the bar line from the last report before it. The controller runs on its own here, so each test sets both the clock
// and the reports.

// One song in 4/4 at 120 BPM, so a beat is 500 ms. The Verse skips to the Chorus, so its last bar, 12 to 16, is the
// cue bar.
const SET: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - Verse', time: 8 },
  { name: '1 - Verse 2 +SKIP', time: 16 },
  { name: '1 - Chorus', time: 24 },
  { name: '1 - Bridge', time: 40 },
  { name: '1 - End', time: 56 },
];

function playing(cuePoints = SET, clips = ['Intro', 'Verse', 'Verse 2', 'Chorus', 'Bridge', 'Tag', 'Vamp']) {
  const mutes: boolean[] = [];
  let stops = 0;
  // The reads of the guide's mute Live has not answered. It answers them before its next report.
  const reads: boolean[] = [];
  const noop = () => {};
  const clock = manualClock();
  const controller = startPlaybackController(
    {
      onChange: noop,
      jump: noop,
      continuePlaying: noop,
      startPlaying: noop,
      stopPlaying: () => {
        stops += 1;
      },
      setSongTime: noop,
      loopOn: noop,
      loopOff: noop,
      setMetronome: noop,
      requestCuePoints: noop,
      renameCuePoint: noop,
      fadeOut: noop,
      fadeIn: noop,
      countOff: noop,
      fireCue: noop,
      stopCue: noop,
      requestClipNames: noop,
      muteGuide: (_track, muted) => {
        mutes.push(muted);
        reads.push(muted);
      },
    },
    clock,
  );
  controller.fromLive({ kind: 'connection', connected: true });
  controller.fromLive({ kind: 'cue-points', cuePoints });
  controller.fromLive({ kind: 'track-names', names: ['GUIDE', 'CUES'] });
  controller.fromLive({ kind: 'clip-names', track: 1, names: clips.map((name) => cueClipName(1, name)) });
  controller.fromLive({ kind: 'tempo', bpm: 120 });
  controller.fromLive({ kind: 'playing', playing: true });
  return {
    controller,
    clock,
    muted: () => mutes.at(-1),
    mutes,
    stops: () => stops,
    // Reports the playhead at each beat in turn, the clock moving on by the time between them.
    play(...beats: number[]) {
      let last: number | undefined;
      for (const beat of beats) {
        if (last !== undefined && beat > last) clock.advance((beat - last) * 500);
        last = beat;
        for (const muted of reads.splice(0)) controller.fromLive({ kind: 'track-mute', track: 0, muted });
        controller.fromLive({ kind: 'position', beats: beat });
      }
    },
  };
}

describe("a planned jump's cue bar", () => {
  it('mutes the guide on its downbeat, not before it and not a report later', () => {
    const { clock, muted, play } = playing();
    play(10, 11.8);
    clock.advance(99);
    expect(muted()).toBe(false);
    clock.advance(1);
    expect(muted()).toBe(true);
  });

  it('mutes the guide on the downbeat of a one-bar section that is all cue bar', () => {
    const oneBar: CuePoint[] = [
      { name: '1 - Verse', time: 8 },
      { name: '1 - Tag', time: 16 },
      { name: '1 - Verse 2 +SKIP', time: 20 },
      { name: '1 - Chorus', time: 28 },
      { name: '1 - End', time: 36 },
    ];
    const { clock, muted, play } = playing(oneBar);
    play(14, 15.8);
    expect(muted()).toBe(false);
    clock.advance(100);
    expect(muted()).toBe(true);
  });

  it('times the downbeat again when Live reports another tempo on the way to it', () => {
    const { controller, clock, muted, play } = playing();
    play(10, 11.9);
    // The tenth of a beat left takes 50 ms at 120 BPM, and 75 at 80.
    controller.fromLive({ kind: 'tempo', bpm: 80 });
    clock.advance(74);
    expect(muted()).toBe(false);
    clock.advance(1);
    expect(muted()).toBe(true);
  });

  it('leaves the guide on when Live stops on the way to it', () => {
    const { controller, clock, mutes, play } = playing();
    play(10, 11.9);
    controller.fromLive({ kind: 'playing', playing: false });
    clock.advance(1000);
    expect(mutes).toEqual([false]);
  });

  it('leaves the guide on when the playhead moves back on the way to it', () => {
    const { controller, clock, muted, play } = playing();
    play(10, 11.9);
    controller.fromLive({ kind: 'position', beats: 8 });
    clock.advance(1000);
    expect(muted()).toBe(false);
  });

  it('leaves the guide on for a planned next whose call has no clip', () => {
    const { clock, mutes, play } = playing(SET, ['Intro', 'Verse']);
    play(10, 11.9);
    clock.advance(100);
    play(12.1);
    expect(mutes).toEqual([false]);
  });
});

describe('the landing of a jump that muted the guide', () => {
  // The tap on the Bridge in the Intro, at 1, holds the jump for its call, from 4 to 8, and lands it at 8.
  function tapped(cuePoints = SET) {
    const rig = playing(cuePoints);
    rig.play(1);
    rig.controller.command({ kind: 'jump', song: 1, section: 4 });
    rig.play(1, 4.1, 7.8);
    expect(rig.muted()).toBe(true);
    return rig;
  }

  it('unmutes the guide on the landing bar line, not before it and not a report later', () => {
    const { clock, muted, mutes, play } = tapped();
    clock.advance(99);
    expect(muted()).toBe(true);
    clock.advance(1);
    expect(muted()).toBe(false);
    play(40.1);
    expect(mutes).toEqual([false, true, false]);
  });

  it('times the landing again when Live reports another tempo on the way to it', () => {
    const { controller, clock, muted } = tapped();
    controller.fromLive({ kind: 'position', beats: 7.9 });
    controller.fromLive({ kind: 'tempo', bpm: 80 });
    clock.advance(74);
    expect(muted()).toBe(true);
    clock.advance(1);
    expect(muted()).toBe(false);
  });

  it('mutes the guide again when the report past the bar line shows no landing, until the jump lands or is lost', () => {
    // With no skip, so the Verse has no cue bar of its own.
    const { clock, muted, play } = tapped(SET.map((cue) => ({ ...cue, name: cue.name.replace(' +SKIP', '') })));
    clock.advance(100);
    expect(muted()).toBe(false);
    play(8.1);
    expect(muted()).toBe(true);
    play(8.1, 12.1);
    expect(muted()).toBe(false);
  });

  // The guide would sound for one report and go quiet again, a clipped call.
  it.each([
    ['a planned loop, which mutes it from its first bar', { name: '1 - Vamp +LOOP', time: 40 }, { name: '1 - Tag', time: 48 }],
    ['one bar that is all cue bar', { name: '1 - Tag >>> Chorus', time: 40 }, { name: '1 - Bridge', time: 44 }],
  ])('keeps the guide muted into %s', (_name, target, after) => {
    const { clock, mutes, play } = tapped([...SET.slice(0, 4), target, after, SET.at(-1)!]);
    clock.advance(100);
    play(40.1);
    expect(mutes).toEqual([false, true]);
  });

  it('keeps the guide muted for a restart of a looped section', () => {
    const { controller, clock, mutes, play } = playing();
    play(25);
    controller.fromLive({ kind: 'loop-start', beats: 24 });
    controller.fromLive({ kind: 'loop-length', beats: 16 });
    controller.fromLive({ kind: 'loop', on: true });
    controller.command({ kind: 'jump', song: 1, section: 3 });
    play(25, 28.1, 31.8);
    clock.advance(100);
    play(24.1);
    expect(mutes).toEqual([false, true]);
  });

  // Live may make a tap this late on either bar line, so only the report tells.
  it('waits for the report after a tap so late that Live may land it a bar later', () => {
    const { controller, clock, muted, play } = tapped();
    play(7.8, 7.9);
    controller.command({ kind: 'jump', song: 1, section: 2 });
    clock.advance(100);
    expect(muted()).toBe(true);
    play(16.1);
    expect(muted()).toBe(false);
  });
});

// Live reports a bar line up to a tick late, so a press in that moment is made with Live already past it.
describe('a press just after a bar line Live has not reported yet', () => {
  // The controller holds the jump for the Bridge's call, though the Bridge is the next section in the file by then.
  it('mutes the guide under the call of a tap two sections ahead, until the jump lands', () => {
    const { controller, clock, muted, play } = playing([
      { name: '1 - Verse', time: 0 },
      { name: '1 - Chorus', time: 16 },
      { name: '1 - Bridge', time: 20 },
      { name: '1 - End', time: 36 },
    ]);
    play(14, 15.875);
    clock.advance(100);
    controller.command({ kind: 'jump', song: 1, section: 2 });
    play(16.2, 19.8, 20.2);
    expect(muted()).toBe(true);
    play(20.2, 23.8);
    expect(muted()).toBe(true);
    play(20.1);
    expect(muted()).toBe(false);
  });

  // Loop sends the held restart to Live at once. Live never got the loop in time to wrap, so it plays on past the Verse.
  it('keeps the guide muted under the call of a restart when Loop is pressed', () => {
    const { controller, clock, muted, play } = playing([
      { name: '1 - Verse', time: 0 },
      { name: '1 - Chorus', time: 8 },
      { name: '1 - End', time: 24 },
    ]);
    play(5);
    controller.command({ kind: 'jump', song: 1, section: 0 });
    play(5, 7.9);
    clock.advance(75);
    controller.command({ kind: 'loop' });
    for (const beat of [8.1, 8.2, 10, 11.8]) {
      play(beat);
      expect(muted()).toBe(true);
    }
  });

  it("stops at a song's End set to stop there, for a jump that never reaches Live", () => {
    const { controller, clock, play, stops } = playing([
      { name: '1 - Verse', time: 0 },
      { name: '1 - Outro', time: 32 },
      { name: '1 - End', time: 48 },
      { name: '2 - Intro', time: 64 },
      { name: '2 - End', time: 80 },
    ]);
    play(46, 47.875);
    clock.advance(100);
    controller.command({ kind: 'jump', song: 1, section: 1 });
    play(48.1, 50, 52.1, 54);
    expect(stops()).toBe(1);
  });
});
