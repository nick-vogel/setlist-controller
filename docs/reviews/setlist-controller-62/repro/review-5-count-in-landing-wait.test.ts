import { describe, expect, it } from 'vitest';
import { manualClock } from '../../../../src/server/clock.ts';
import { startPlaybackController } from '../../../../src/server/playback-controller.ts';

// Song 2's Count Off (16 to 32), Intro at 32 and Verse at 36. A 2-bar count to the Verse starts on 28,
// inside the Count Off, so the count-in jumps to the Count Off's locator, the landing at 16, and holds
// its start_playing and its set to 28 until Live reports the playhead there while stopped.
const SET = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - End', time: 16 },
  { name: '2 - Count Off', time: 16 },
  { name: '2 - Intro', time: 32 },
  { name: '2 - Verse', time: 36 },
  { name: '2 - End', time: 52 },
];

// Live stopped at 14, with a 2-bar count-in setting.
function stoppedAt14() {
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
  return { played, sent };
}

describe('a count-in whose start waits for its landing', () => {
  // Finding 1. Play is refused while a count-in's start is unreported; Count in must be refused while
  // Play's start is unreported, or Play's own start report ends the count-in and leaves its jump in Live.
  it('is refused while the start Play sent is not yet reported', () => {
    const { played, sent } = stoppedAt14();
    played.command({ kind: 'play' });
    expect(sent).toEqual(['continue']);
    sent.length = 0;

    played.command({ kind: 'count-in', song: 2, section: 2 });

    expect(sent).toEqual([]);
  });

  // Finding 2. A stopped report inside the count before the start has gone is a move Live made before
  // the press, so it proves nothing, and the start's report on the landing while playing keeps the
  // count-in held.
  it('holds through the landing while playing after a stale stopped report inside the count', () => {
    const { played, sent } = stoppedAt14();
    played.command({ kind: 'jump', song: 2, section: 1 });
    played.command({ kind: 'count-in', song: 2, section: 2 });
    sent.length = 0;

    played.fromLive({ kind: 'position', beats: 32 });
    played.fromLive({ kind: 'position', beats: 16 });
    expect(sent).toEqual(['start', 'set 28']);
    played.fromLive({ kind: 'playing', playing: true });
    played.fromLive({ kind: 'position', beats: 16 });

    expect(played.snapshot()).toMatchObject({ countIn: true });
  });

  // Finding 3. Green at HEAD; red with the landing check dropped from the start's trigger in the
  // position case (the mutant in the finding's Proof).
  it('sends no start on a stopped report off its landing, and sends it on the landing', () => {
    const { played, sent } = stoppedAt14();
    played.command({ kind: 'count-in', song: 2, section: 2 });
    expect(sent).toEqual(['jump 2']);
    sent.length = 0;

    played.fromLive({ kind: 'position', beats: 40 });
    expect(sent).toEqual([]);

    played.fromLive({ kind: 'position', beats: 16 });
    expect(sent).toEqual(['start', 'set 28']);
  });
});
