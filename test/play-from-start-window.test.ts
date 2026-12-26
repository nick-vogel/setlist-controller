import { describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { LOOP_REPORT_MS, startPlaybackController } from '../src/server/playback-controller.ts';
import { startController } from './controller-rig.ts';

// Live's reports follow the commands in order, so a start's report can land after a stop is sent and
// before the stop's own report. The fake Live releases held replies all at once, so no press can come
// between them at seam 1; this drives the controller directly.
const SET: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - End', time: 32 },
  { name: '2 - Intro', time: 40 },
  { name: '2 - Verse', time: 48 },
  { name: '2 - End', time: 64 },
];

it("plays from the locator when a start's report lands between a Stop and the press", () => {
  const sent: string[] = [];
  const controller = startPlaybackController(
    {
      onChange: () => {},
      jump: (cue) => sent.push(`jump ${cue}`),
      continuePlaying: () => sent.push('continue'),
      startPlaying: () => sent.push('start'),
      stopPlaying: () => sent.push('stop'),
      setSongTime: (beats) => sent.push(`set time ${beats}`),
      loopOn: () => {},
      loopOff: () => {},
      setMetronome: () => {},
      requestCuePoints: () => {},
      renameCuePoint: () => {},
      fadeOut: () => {},
      fadeIn: () => {},
      countOff: () => {},
      fireCue: () => {},
      stopCue: () => {},
      requestClipNames: () => {},
      muteGuide: () => {},
    },
    manualClock(),
  );
  controller.fromLive({ kind: 'connection', connected: true });
  controller.fromLive({ kind: 'cue-points', cuePoints: SET });
  controller.fromLive({ kind: 'position', beats: 8 });

  controller.command({ kind: 'play-from-start', song: 1 });
  controller.command({ kind: 'stop' });
  controller.fromLive({ kind: 'playing', playing: true });
  controller.command({ kind: 'play-from-start', song: 2 });

  expect(sent).toEqual(['jump 0', 'start', 'stop', 'jump 3', 'start']);
});

it('waits for the bar line on a second press once Live reports the start the first press sent', () => {
  const sent: string[] = [];
  const controller = startPlaybackController(
    {
      onChange: () => {},
      jump: (cue) => sent.push(`jump ${cue}`),
      continuePlaying: () => sent.push('continue'),
      startPlaying: () => sent.push('start'),
      stopPlaying: () => sent.push('stop'),
      setSongTime: (beats) => sent.push(`set time ${beats}`),
      loopOn: () => {},
      loopOff: () => {},
      setMetronome: () => {},
      requestCuePoints: () => {},
      renameCuePoint: () => {},
      fadeOut: () => {},
      fadeIn: () => {},
      countOff: () => {},
      fireCue: () => {},
      stopCue: () => {},
      requestClipNames: () => {},
      muteGuide: () => {},
    },
    manualClock(),
  );
  controller.fromLive({ kind: 'connection', connected: true });
  controller.fromLive({ kind: 'cue-points', cuePoints: SET });
  controller.fromLive({ kind: 'playing', playing: true });
  controller.fromLive({ kind: 'position', beats: 8 });
  controller.command({ kind: 'set-safe-mode', enabled: false });

  controller.command({ kind: 'stop' });
  controller.fromLive({ kind: 'playing', playing: false });
  controller.command({ kind: 'stop' });
  controller.command({ kind: 'play-from-start', song: 1 });
  controller.fromLive({ kind: 'playing', playing: true });
  controller.command({ kind: 'play-from-start', song: 2 });

  expect(sent).toEqual(['stop', 'stop', 'jump 0', 'start', 'jump 3', 'continue']);
});

// Until Live reports a start or a stop, the last one sent says what Live does, whatever a report of an
// earlier one says in between (setlist-controller#312).
describe('Play from start while Live has not reported the last start or stop', () => {
  const START_ONE = ['jump 0', 'start'];
  const START_TWO = ['jump 3', 'start'];

  function stoppedAt(beats: number) {
    const { controller, sent, clock } = startController(SET);
    controller.fromLive({ kind: 'position', beats });
    return { controller, sent, clock, reports: (playing: boolean) => controller.fromLive({ kind: 'playing', playing }) };
  }

  it('sends one start for a double tap', () => {
    const { controller, sent, reports } = stoppedAt(8);

    controller.command({ kind: 'play-from-start', song: 2 });
    controller.command({ kind: 'play-from-start', song: 2 });
    expect(sent).toEqual(START_TWO);

    reports(true);
    controller.fromLive({ kind: 'position', beats: 40.2 });
    expect(controller.snapshot()).toMatchObject({ playing: true, starting: false, jump: null, now: { song: 2, section: 0 } });
  });

  it('starts the song again on a tap once a start Live never made has had time to report', () => {
    const { controller, sent, clock } = stoppedAt(8);
    controller.command({ kind: 'play-from-start', song: 2 });
    controller.command({ kind: 'play-from-start', song: 2 });

    clock.advance(LOOP_REPORT_MS);
    controller.command({ kind: 'play-from-start', song: 2 });

    expect(sent).toEqual([...START_TWO, ...START_TWO]);
  });

  it('jumps, with no second start and nothing that resumes Live, just after a Play Live has not reported', () => {
    const { controller, sent } = stoppedAt(8);

    controller.command({ kind: 'play' });
    controller.command({ kind: 'play-from-start', song: 2 });

    expect(sent).toEqual(['continue', 'jump 3']);
    expect(controller.snapshot().jump).toEqual({ song: 2, section: 0 });
  });

  it('plays from the locator after Stop, Play from start and Stop, when Live has reported the first Stop and the start', () => {
    const { controller, sent, reports } = stoppedAt(8);
    reports(true);

    controller.command({ kind: 'stop' });
    controller.command({ kind: 'play-from-start', song: 1 });
    controller.command({ kind: 'stop' });
    reports(false);
    reports(true);
    controller.command({ kind: 'play-from-start', song: 2 });

    expect(sent).toEqual(['stop', ...START_ONE, 'stop', ...START_TWO]);
  });
});
