import { useCallback } from 'react';
import type { Command } from '../../src/shared/command.ts';
import { useHold } from './hold.ts';

// Timeline view's one Play and Pause button. While Live is stopped it is Play, which sends play: Live
// resumes where it last stopped, or starts from the bar a seek parked the playhead on. It is off by
// Setlist view's Play rule: while Live is not connected, during a count-in, and while a start waits
// for Live to report it. While Live plays it is Pause. With Safe Mode on, Pause requires a one-second
// press-and-hold matching Setlist view's Stop, so a stray tap cannot stop the band mid-song; with it
// off, a single tap stops Live at once for fast rehearsal.

export function TimelinePauseButton({
  available,
  playing,
  countIn,
  starting,
  safeMode,
  send,
}: {
  available: boolean;
  playing: boolean;
  countIn: boolean;
  starting: boolean;
  safeMode: boolean;
  send(command: Command): void;
}) {
  const pauses = available && playing;
  const { holding, handlers } = useHold(
    safeMode && pauses,
    useCallback(() => send({ kind: 'stop' }), [send]),
  );

  if (!playing) {
    const plays = available && !countIn && !starting;
    return (
      <button
        type="button"
        className={['timeline-play', !plays && 'unavailable'].filter(Boolean).join(' ')}
        disabled={!plays}
        onClick={() => send({ kind: 'play' })}
      >
        Play
      </button>
    );
  }

  if (!safeMode) {
    return (
      <button
        type="button"
        className={['timeline-pause', !pauses && 'unavailable'].filter(Boolean).join(' ')}
        disabled={!pauses}
        onClick={() => send({ kind: 'stop' })}
      >
        Pause
      </button>
    );
  }

  return (
    <button
      type="button"
      className={['timeline-pause', 'hold-required', holding && 'holding', !pauses && 'unavailable'].filter(Boolean).join(' ')}
      disabled={!pauses}
      {...handlers}
    >
      <span className="stop-fill" aria-hidden="true" />
      <span className="timeline-pause-label">Pause</span>
      <span className="timeline-pause-hint">Hold to pause</span>
    </button>
  );
}
