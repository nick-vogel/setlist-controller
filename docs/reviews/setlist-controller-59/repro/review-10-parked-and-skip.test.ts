import { describe, expect, it } from 'vitest';
import type { Clock } from '../src/server/clock.ts';
import { startCues, type Cue } from '../src/server/cues.ts';
import { startPlaybackController } from '../src/server/playback-controller.ts';
import type { PlaybackState } from '../src/shared/snapshot.ts';

// Pre-PR review 10 in-process repro (zero sockets): proves findings 1, 2, 3, 4 and 5 against
// startPlaybackController and startCues directly.

function fakeClock() {
  const now = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; ms: number; fn: () => void }>();
  const clock: Clock = {
    now: () => now,
    every(ms, fn) {
      const id = ++nextId;
      timers.set(id, { at: now + ms, ms, fn });
      return () => {
        timers.delete(id);
      };
    },
  };
  return { clock };
}

const CUE_POINTS = [
  { name: '1 - Count Off (Alpha)', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Ending', time: 40 },
  { name: '1 - End', time: 56 },
  { name: '2 - Count Off (Beta)', time: 64 },
  { name: '2 - Intro', time: 72 },
  { name: '2 - Chorus', time: 88 },
  { name: '2 - End', time: 104 },
];

function setup(position = 26) {
  const { clock } = fakeClock();
  const snapshots: PlaybackState[] = [];
  const cuesFired: Cue[] = [];
  const moves: { cue: Cue; from: number; to: number }[] = [];
  const cues = startCues(
    (cue) => cuesFired.push(cue),
    (cue, from, to) => moves.push({ cue, from, to }),
  );
  const sent: string[] = [];
  const controller = startPlaybackController(
    {
      onChange: (state) => {
        snapshots.push(state);
        cues.observe(state);
      },
      jump: (cue) => sent.push(`jump:${cue}`),
      continuePlaying: () => sent.push('continue'),
      startPlaying: () => sent.push('start'),
      stopPlaying: () => sent.push('stop'),
      setSongTime: (beat) => sent.push(`set:${beat}`),
      loopOn: (start, length) => sent.push(`loopOn:${start}:${length}`),
      loopOff: () => sent.push('loopOff'),
      setMetronome: (on) => sent.push(`met:${on}`),
      requestCuePoints: () => sent.push('getCuePoints'),
      renameCuePoint: (cue, name) => sent.push(`rename:${cue}:${name}`),
      fadeOut: () => {},
      fadeIn: () => {},
      countOff: () => {},
      fireCue: () => {},
      muteGuide: () => {},
    },
    clock,
  );
  controller.fromLive({ kind: 'connection', connected: true });
  controller.fromLive({ kind: 'cue-points', cuePoints: CUE_POINTS });
  controller.fromLive({ kind: 'playing', playing: false });
  controller.fromLive({ kind: 'position', beats: position });
  sent.length = 0;
  snapshots.length = 0;
  cuesFired.length = 0;
  moves.length = 0;
  return { controller, sent, snapshots, cuesFired, moves };
}

describe('pre-PR review 10 repros', () => {
  it('finding 1: a laptop start while a bar is parked clears the park and raises the section cue', () => {
    const { controller, snapshots, cuesFired } = setup(8);
    controller.command({ kind: 'seek', beat: 32 });
    controller.fromLive({ kind: 'position', beats: 24 });
    snapshots.length = 0;
    cuesFired.length = 0;

    controller.fromLive({ kind: 'playing', playing: true });
    controller.fromLive({ kind: 'position', beats: 24.1 });

    expect(snapshots.map((state) => state.position)).toEqual([24, 24.1]);
    expect(cuesFired.map((cue) => `${cue.name}:${cue.cause}`)).toEqual(['Verse:played-into']);
  });

  it('finding 2: Loop and a second Timeline step use the parked playhead shown on the page', () => {
    const afterSeek = setup(8);
    afterSeek.controller.command({ kind: 'seek', beat: 92 });
    afterSeek.controller.command({ kind: 'loop' });
    expect(afterSeek.sent).toEqual(['jump:7', 'loopOn:88:16']);

    const afterLateLanding = setup(8);
    afterLateLanding.controller.command({ kind: 'seek', beat: 28 });
    afterLateLanding.controller.command({ kind: 'seek', beat: 92 });
    afterLateLanding.controller.fromLive({ kind: 'position', beats: 88 });
    afterLateLanding.controller.fromLive({ kind: 'position', beats: 24 });
    afterLateLanding.controller.command({ kind: 'loop' });
    expect(afterLateLanding.sent).toEqual(['jump:2', 'jump:7', 'loopOn:88:16']);

    const fromGap = setup(60);
    fromGap.controller.command({ kind: 'seek', beat: 92 });
    fromGap.controller.command({ kind: 'loop' });
    expect(fromGap.sent).toEqual(['jump:7', 'loopOn:88:16']);

    const twoSteps = setup(26);
    twoSteps.controller.command({ kind: 'next', across: true });
    twoSteps.controller.command({ kind: 'previous', across: true });
    expect(twoSteps.sent).toEqual(['jump:3', 'jump:2']);
  });

  it('finding 3: a skip rename is dropped when Play or Count in is pressed while the aiming read is out', () => {
    const onPlay = setup(24);
    onPlay.controller.command({ kind: 'set-skip', song: 1, section: 2, skip: true });
    onPlay.controller.command({ kind: 'play' });
    onPlay.controller.fromLive({ kind: 'cue-points', cuePoints: CUE_POINTS });
    expect(onPlay.sent.filter((message) => message.startsWith('rename:'))).toEqual([]);

    const onCountIn = setup(24);
    onCountIn.controller.command({ kind: 'set-skip', song: 1, section: 2, skip: true });
    onCountIn.controller.command({ kind: 'count-in', song: 1, section: 2 });
    onCountIn.controller.fromLive({ kind: 'cue-points', cuePoints: CUE_POINTS });
    expect(onCountIn.sent.filter((message) => message.startsWith('rename:'))).toEqual([]);
  });

  it("finding 4: a stopped Timeline Next to a song's End parks so Play starts from the End", () => {
    const { controller, sent } = setup(42);
    controller.command({ kind: 'next', across: true });
    controller.fromLive({ kind: 'position', beats: 56 });
    controller.command({ kind: 'play' });
    expect(sent).toEqual(['jump:4', 'met:true', 'start']);
  });

  it('finding 5: a Stop pressed while already stopped does not block the next Timeline step from parking', () => {
    const { controller, sent } = setup(26);
    controller.command({ kind: 'stop' });
    controller.command({ kind: 'next', across: true });
    controller.fromLive({ kind: 'position', beats: 40 });
    controller.command({ kind: 'play' });
    expect(sent).toEqual(['stop', 'jump:3', 'met:true', 'start']);
  });
});
