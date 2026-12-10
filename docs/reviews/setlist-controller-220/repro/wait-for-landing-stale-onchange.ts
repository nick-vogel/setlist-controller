import assert from 'node:assert/strict';
import { manualClock } from '../../../../src/server/clock.ts';
import { startPlaybackController, type PlaybackController } from '../../../../src/server/playback-controller.ts';
import { COUNT_IN_LANDING_MS } from '../../../../src/shared/abletonosc.ts';

const SET = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Bridge', time: 40 },
  { name: '1 - End', time: 56 },
];

const cases: [string, (controller: PlaybackController) => void][] = [
  ['connection lost', (controller) => controller.fromLive({ kind: 'connection', connected: false })],
  ['playing started at laptop', (controller) => controller.fromLive({ kind: 'playing', playing: true })],
  ['stop command', (controller) => controller.command({ kind: 'stop' })],
  ['landing position report', (controller) => controller.fromLive({ kind: 'position', beats: 24 })],
];

for (const [label, earlierEvent] of cases) {
  const clock = manualClock();
  let onChangeCalls = 0;
  const noop = () => {};
  const controller = startPlaybackController(
    {
      onChange: () => {
        onChangeCalls += 1;
      },
      jump: noop,
      continuePlaying: noop,
      startPlaying: noop,
      stopPlaying: noop,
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
      muteGuide: noop,
    },
    clock,
  );
  controller.fromLive({ kind: 'connection', connected: true });
  controller.fromLive({ kind: 'cue-points', cuePoints: SET });
  controller.fromLive({ kind: 'playing', playing: false });
  controller.fromLive({ kind: 'position', beats: 40 });

  // An earlier timer on the shared clock (such as live-bridge's probe timer) fires during a stall
  // and clears or starts the count-in before landingWait's already-due callback runs.
  const stopEarlier = clock.every(100, () => {
    stopEarlier();
    earlierEvent(controller);
  });
  controller.command({ kind: 'count-in', song: 1, section: 3 });
  onChangeCalls = 0;

  clock.stall(COUNT_IN_LANDING_MS + 50);

  assert.equal(
    onChangeCalls,
    1,
    `Expected 1 onChange call during stall (${label}), got ${onChangeCalls}: waitForLanding called onChange(snapshot()) even though startCount() did nothing.`,
  );
}
