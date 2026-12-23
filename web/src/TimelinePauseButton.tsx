import { useCallback, useEffect, useRef, useState } from 'react';
import type { Command } from '../../src/shared/command.ts';
import { createHoldReleaseGuard, isHoldKey, useHold } from './hold.ts';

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
  const holdRequired = safeMode && pauses;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [guard] = useState(createHoldReleaseGuard);
  const { holding, handlers } = useHold(
    holdRequired,
    useCallback(() => send({ kind: 'stop' }), [send]),
  );

  useEffect(() => {
    guard.syncPlaying(playing);
  }, [guard, playing]);

  useEffect(() => {
    const onPointerUp = (event: globalThis.PointerEvent) => {
      guard.pointerEnd(event.pointerId);
    };
    const onPointerCancel = (event: globalThis.PointerEvent) => {
      guard.pointerEnd(event.pointerId, true);
    };
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (!guard.keyUp(event.key)) return;
      const target = event.target;
      if (target instanceof Node && buttonRef.current?.contains(target)) {
        event.preventDefault();
      }
    };
    const onWindowBlur = () => {
      guard.windowBlur();
    };
    window.addEventListener('pointerup', onPointerUp, { capture: true });
    window.addEventListener('pointercancel', onPointerCancel, { capture: true });
    window.addEventListener('keyup', onKeyUp, { capture: true });
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointerup', onPointerUp, { capture: true });
      window.removeEventListener('pointercancel', onPointerCancel, { capture: true });
      window.removeEventListener('keyup', onKeyUp, { capture: true });
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [guard]);

  if (!playing) {
    const plays = available && !countIn && !starting;
    return (
      <button
        ref={buttonRef}
        type="button"
        className={['timeline-play', !plays && 'unavailable'].filter(Boolean).join(' ')}
        disabled={!plays}
        onPointerDown={(event) => {
          if (event.button === 0) guard.playPointerDown(event.pointerId, event.isPrimary);
        }}
        onKeyDown={(event) => {
          if (isHoldKey(event.key) && guard.playKeyDown(event.key, event.repeat)) {
            event.preventDefault();
          }
        }}
        onContextMenu={(event) => {
          if (guard.hasHeldPointer()) event.preventDefault();
        }}
        onClick={() => {
          if (guard.allowPlayClick()) send({ kind: 'play' });
        }}
      >
        Play
      </button>
    );
  }

  if (!safeMode) {
    return (
      <button
        ref={buttonRef}
        type="button"
        className={['timeline-pause', !pauses && 'unavailable'].filter(Boolean).join(' ')}
        disabled={!pauses}
        onClick={() => {
          guard.pauseClick();
          send({ kind: 'stop' });
        }}
      >
        Pause
      </button>
    );
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      className={['timeline-pause', 'hold-required', holding && 'holding', !pauses && 'unavailable'].filter(Boolean).join(' ')}
      disabled={!pauses}
      {...handlers}
      onPointerDown={(event) => {
        if (holdRequired && event.button === 0) guard.pausePointerDown(event.pointerId);
        handlers.onPointerDown(event);
      }}
      onKeyDown={(event) => {
        if (holdRequired && isHoldKey(event.key)) guard.pauseKeyDown(event.key);
        handlers.onKeyDown(event);
      }}
      onClick={() => {
        guard.pauseClick();
      }}
    >
      <span className="stop-fill" aria-hidden="true" />
      <span className="timeline-pause-label">Pause</span>
      <span className="timeline-pause-hint">Hold to pause</span>
    </button>
  );
}
