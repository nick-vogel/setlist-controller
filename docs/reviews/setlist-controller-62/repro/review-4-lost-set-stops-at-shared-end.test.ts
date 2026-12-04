import { describe, expect, it } from 'vitest';
import { manualClock } from '../../../../src/server/clock.ts';
import { startPlaybackController } from '../../../../src/server/playback-controller.ts';

// Song 1's End shares beat 16 with song 2's Count Off (16 to 32), then song 2's Intro at 32 and Verse
// at 36. A 2-bar count to the Verse starts on 28, inside the Count Off, so the count-in jumps to the
// Count Off's locator, the landing at 16, then sends start_playing and a set to 28.
const SET = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
  { name: '2 - Count Off', time: 16 },
  { name: '2 - Intro', time: 32 },
  { name: '2 - Verse', time: 36 },
  { name: '2 - End', time: 52 },
];

// Live stopped by hand at 14, in song 1's last bar, with song 1's End set to stop.
function countingIn() {
  const sent: string[] = [];
  const noop = () => {};
  const played = startPlaybackController(
    {
      onChange: noop,
      jump: (cue) => sent.push(`jump ${cue}`),
      continuePlaying: () => sent.push('continue'),
      startPlaying: () => sent.push('start'),
      stopPlaying: () => sent.push('stop'),
      setSongTime: (beat) => sent.push(`set ${beat}`),
      loopOn: noop,
      loopOff: noop,
      setMetronome: noop,
      requestCuePoints: noop,
      fadeOut: noop,
      fadeIn: noop,
      countOff: noop,
      fireCue: noop,
      muteGuide: noop,
    },
    manualClock(),
  );
  played.fromLive({ kind: 'connection', connected: true });
  played.fromLive({ kind: 'cue-points', cuePoints: SET });
  played.fromLive({ kind: 'playing', playing: false });
  played.fromLive({ kind: 'position', beats: 14 });
  played.fromLive({ kind: 'count-in-length', bars: 2 });
  played.command({ kind: 'set-end-toggle', song: 1, toggle: 'stop' });
  played.command({ kind: 'count-in', song: 2, section: 2 });
  expect(sent).toEqual(['jump 2', 'start', 'set 28']);
  sent.length = 0;
  return { played, sent };
}

// The set to 28 is lost, so Live plays on from the landing at 16 and the count-in ends on the report
// past it. That move onto 16 is Live's start, not playback reaching song 1's End, so song 1's stop at
// End never fires in song 2's Count Off.
describe('a lost count-in set never stops Live at the End of the song before', () => {
  it('when Live reports the landing while playing, with no stopped report of the jump before it', () => {
    const { played, sent } = countingIn();

    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: 16 });
    played.fromLive({ kind: 'position', beats: 17 });

    expect(played.snapshot()).toMatchObject({ countIn: false, jump: null });
    expect(sent).not.toContain('stop');
  });

  it("when Live reports the jump's move while stopped first, as the fake Live does", () => {
    const { played, sent } = countingIn();

    played.fromLive({ kind: 'position', beats: 16 });
    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: 17 });

    expect(played.snapshot()).toMatchObject({ countIn: false, jump: null });
    expect(sent).not.toContain('stop');
  });
});
