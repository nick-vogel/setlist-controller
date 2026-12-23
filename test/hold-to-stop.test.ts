import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHold, createHoldReleaseGuard, isHoldKey, STOP_HOLD_MS } from '../web/src/hold.ts';
import { StopButton } from '../web/src/StopButton.tsx';
import { readStylesheet, type Element } from './css.ts';

// The leader's Stop: a press shorter than the hold sends nothing, a full hold sends one stop. The
// press itself in a browser is the Playwright suite's to prove.

describe('the hold timer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('holds for one second', () => {
    expect(STOP_HOLD_MS).toBe(1000);
  });

  it('does nothing on a release before the hold is done', () => {
    const onComplete = vi.fn();
    const hold = createHold(1000, onComplete);

    hold.press();
    vi.advanceTimersByTime(999);
    hold.release();
    vi.advanceTimersByTime(5000);

    expect(onComplete).not.toHaveBeenCalled();
  });

  it('completes once on a full hold, and a release after that does nothing', () => {
    const onComplete = vi.fn();
    const hold = createHold(1000, onComplete);

    hold.press();
    vi.advanceTimersByTime(1000);
    hold.release();
    vi.advanceTimersByTime(5000);

    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('starts again from zero on a press after a release, and ignores a second press while held', () => {
    const onComplete = vi.fn();
    const hold = createHold(1000, onComplete);

    hold.press();
    vi.advanceTimersByTime(600);
    hold.release();
    hold.press();
    vi.advanceTimersByTime(600);
    hold.press();
    vi.advanceTimersByTime(399);
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
    // The second press started no timer of its own.
    vi.advanceTimersByTime(5000);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('sends nothing on a release after a second press while held', () => {
    const onComplete = vi.fn();
    const hold = createHold(1000, onComplete);

    hold.press();
    vi.advanceTimersByTime(300);
    hold.press();
    vi.advanceTimersByTime(300);
    hold.release();
    vi.advanceTimersByTime(5000);

    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe('the Pause-to-Play release guard', () => {
  it('recognizes only Space and Enter as hold keys', () => {
    expect(isHoldKey(' ')).toBe(true);
    expect(isHoldKey('Enter')).toBe(true);
    expect(isHoldKey('Tab')).toBe(false);
    expect(isHoldKey('Escape')).toBe(false);
    expect(isHoldKey('a')).toBe(false);
  });

  it('ignores a trailing Play click from a mouse or touch Pause hold, and accepts a new press on Play at once', () => {
    const guard = createHoldReleaseGuard();

    guard.pausePointerDown(1);
    expect(guard.hasHeldPointer()).toBe(true);
    guard.pointerEnd(1);
    expect(guard.hasHeldPointer()).toBe(false);

    // Trailing mouseup/click or touch compatibility click lands on Play with no new pointerdown.
    expect(guard.allowPlayClick()).toBe(false);

    // A new press on Play works immediately.
    expect(guard.playPointerDown(2, true)).toBe(true);
    expect(guard.allowPlayClick()).toBe(true);
  });

  it('keeps Play working after a release outside the button with no trailing click', () => {
    const guard = createHoldReleaseGuard();

    guard.pausePointerDown(1);
    guard.pointerEnd(1);

    // No click fired because the release was outside the button; the next press on Play unlocks it.
    expect(guard.playPointerDown(1, true)).toBe(true);
    expect(guard.allowPlayClick()).toBe(true);
  });

  it('keeps Play working if a pointerup was missed (for example released outside the window)', () => {
    const guard = createHoldReleaseGuard();

    guard.pausePointerDown(1);
    // No pointerEnd arrives. A fresh primary press on Play proves the earlier press ended.
    expect(guard.playPointerDown(1, true)).toBe(true);
    expect(guard.hasHeldPointer()).toBe(false);
    expect(guard.allowPlayClick()).toBe(true);
  });

  it('clears immediately on a cancelled pointer so Play is never left dead', () => {
    const guard = createHoldReleaseGuard();

    guard.pausePointerDown(7);
    guard.pointerEnd(7, true);
    expect(guard.hasHeldPointer()).toBe(false);
    expect(guard.allowPlayClick()).toBe(true);
  });

  it('clears held pointers and keys when the window loses focus', () => {
    const guard = createHoldReleaseGuard();

    guard.pausePointerDown(1);
    guard.pauseKeyDown(' ');
    guard.windowBlur();
    expect(guard.hasHeldPointer()).toBe(false);
    expect(guard.keyUp(' ')).toBe(false);
    expect(guard.allowPlayClick()).toBe(true);
  });

  it('handles a second finger on Pause and on Play without unlocking before release or leaving Play dead after', () => {
    const guard = createHoldReleaseGuard();

    // Two fingers start on Pause.
    guard.pausePointerDown(1);
    guard.pausePointerDown(2);
    guard.pointerEnd(1);
    // Finger 2 is still down, so a trailing click does not clear the guard.
    expect(guard.allowPlayClick()).toBe(false);
    expect(guard.hasHeldPointer()).toBe(true);
    // While Finger 2 is still down, a non-primary finger touching Play does not unlock it.
    expect(guard.playPointerDown(3, false)).toBe(false);
    expect(guard.allowPlayClick()).toBe(false);

    // Finger 2 lifts and its trailing click is ignored.
    guard.pointerEnd(2);
    expect(guard.hasHeldPointer()).toBe(false);
    expect(guard.allowPlayClick()).toBe(false);

    // After release, even a non-primary finger (while another finger rests elsewhere) unlocks Play.
    expect(guard.playPointerDown(4, false)).toBe(true);
    expect(guard.allowPlayClick()).toBe(true);
  });

  it('suppresses key repeat and release after a held Enter or Space on Pause, then accepts a fresh key press', () => {
    for (const key of ['Enter', ' '] as const) {
      const guard = createHoldReleaseGuard();

      guard.pauseKeyDown(key);
      // Key repeats arriving after Play mounts are suppressed.
      expect(guard.playKeyDown(key, true)).toBe(true);
      expect(guard.allowPlayClick()).toBe(false);

      // Releasing the held key reports that it belonged to the Pause hold and still blocks a trailing click.
      expect(guard.keyUp(key)).toBe(true);
      expect(guard.allowPlayClick()).toBe(false);

      // A fresh non-repeat press of the key unlocks Play.
      expect(guard.playKeyDown(key, false)).toBe(false);
      expect(guard.allowPlayClick()).toBe(true);
    }
  });

  it('suppresses pressing the other hold key while a Pause key is still held, and recovers from a missed keyup', () => {
    const guard = createHoldReleaseGuard();

    guard.pauseKeyDown(' ');
    expect(guard.playKeyDown('Enter', false)).toBe(true);
    expect(guard.allowPlayClick()).toBe(false);

    // A non-repeat keydown for Space itself proves Space was already released (missed keyup).
    expect(guard.playKeyDown(' ', false)).toBe(false);
    expect(guard.allowPlayClick()).toBe(true);
  });

  it('suppresses key repeat on Play even when Safe Mode is off and no Pause hold ran', () => {
    const guard = createHoldReleaseGuard();

    expect(guard.allowPlayClick()).toBe(true);
    expect(guard.playKeyDown('Enter', true)).toBe(true);
    expect(guard.playKeyDown(' ', true)).toBe(true);
    expect(guard.playKeyDown('Enter', false)).toBe(false);
    expect(guard.playKeyDown(' ', false)).toBe(false);
  });

  it('clears cleanly after a hold that ends early or a late/refused stop', () => {
    const guard = createHoldReleaseGuard();

    // Hold ends early: pointer ends while still on Pause and a harmless click lands on Pause.
    guard.pausePointerDown(1);
    guard.pointerEnd(1);
    guard.pauseClick();
    expect(guard.allowPlayClick()).toBe(true);

    // Hold ends early on a label (no pauseClick), then playing stays true: syncPlaying clears stale block.
    guard.pausePointerDown(2);
    guard.pointerEnd(2);
    guard.syncPlaying(true);
    expect(guard.allowPlayClick()).toBe(true);

    // Late stop: touch lifts while still Pause, then Play mounts before compatibility click arrives.
    guard.pausePointerDown(3);
    guard.pointerEnd(3);
    expect(guard.allowPlayClick()).toBe(false);
    expect(guard.playPointerDown(4, true)).toBe(true);
    expect(guard.allowPlayClick()).toBe(true);
  });
});

describe('the Stop button', () => {
  const markup = renderToStaticMarkup(createElement(StopButton, { available: true, send: () => {} }));
  const stylesheet = readStylesheet(resolve(import.meta.dirname, '../web/src/styles.css'));
  const fill = (button: string[]): Element[] => [
    { tag: 'html' },
    { tag: 'body' },
    { tag: 'div' },
    { tag: 'main' },
    { tag: 'section', classes: ['transport'] },
    { tag: 'button', classes: button },
    { tag: 'span', classes: ['stop-fill'] },
  ];

  it('has a fill bar in the button', () => {
    expect(markup).toMatch(/<button type="button" class="stop"[^>]*>.*<span class="stop-fill" aria-hidden="true">/);
    expect(markup).toContain('Stop');
  });

  it('fills the bar over the hold, and empties it at rest', () => {
    expect(stylesheet.value(fill(['stop']), 'transform')).toBe('scaleX(0)');
    expect(stylesheet.value(fill(['stop']), 'transition')).toBeUndefined();
    expect(stylesheet.value(fill(['stop', 'holding']), 'transform')).toBe('scaleX(1)');
    expect(stylesheet.value(fill(['stop', 'holding']), 'transition')).toBe(`transform ${STOP_HOLD_MS}ms linear`);
  });

  it('never selects text or opens a callout on a long press', () => {
    const button: Element[] = fill(['stop']).slice(0, -1);
    expect(stylesheet.value(button, 'touch-action')).toBe('none');
    expect(stylesheet.value(button, 'user-select')).toBe('none');
    expect(stylesheet.value(button, '-webkit-user-select')).toBe('none');
    expect(stylesheet.value(button, '-webkit-touch-callout')).toBe('none');
  });
});
