import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

// A press that must be held to count, as the leader's Stop is, so a brush of the screen never
// stops a song.

export const STOP_HOLD_MS = 1000;

export function isHoldKey(key: string): boolean {
  return key === ' ' || key === 'Enter';
}

export type Hold = {
  // Starts the hold. A second press while held changes nothing.
  press(): void;
  // Ends the hold. Before the time is up, nothing happens.
  release(): void;
};

// Calls onComplete once a press has been held for `ms`, unless it is released first.
export function createHold(ms: number, onComplete: () => void): Hold {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    press() {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        onComplete();
      }, ms);
    },
    release() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

export type HoldReleaseGuard = {
  // Records that a pointer press began on Pause while hold-to-pause was active.
  pausePointerDown(pointerId: number): void;
  // Records that a hold key began on Pause while hold-to-pause was active.
  pauseKeyDown(key: string): void;
  // Records a pointer ending anywhere in the window. A cancelled pointer produces no trailing
  // click, so when nothing else is held it clears the guard at once.
  pointerEnd(pointerId: number, cancelled?: boolean): void;
  // Records a key release anywhere in the window. Returns true if the key belonged to an active
  // Pause hold so the caller can suppress its keyup on the button.
  keyUp(key: string): boolean;
  // Records the window losing focus: any in-flight press or key hold is gone.
  windowBlur(): void;
  // Records a click that landed harmlessly while still in Pause mode (for example a hold that
  // ended early, or a late stop whose release finished before Play appeared).
  pauseClick(): void;
  // Records that Live is playing again. If no Pause input is held, any leftover block is stale.
  syncPlaying(playing: boolean): void;
  // Records a new pointer press starting on Play. Returns true when this press unlocks Play.
  playPointerDown(pointerId: number, isPrimary: boolean): boolean;
  // Records a hold key press on Play. Returns true when Play should suppress it (key repeat or
  // an unreleased Pause key hold); returns false when it is a fresh press that unlocks Play.
  playKeyDown(key: string, repeat: boolean): boolean;
  // Returns true if a Play click should run; false if it is the trailing activation of a press
  // that began on Pause.
  allowPlayClick(): boolean;
  // Whether any Pause pointer press is still physically down.
  hasHeldPointer(): boolean;
};

// Keeps releasing a Pause hold from activating the Play button that replaces it under the same
// press, while guaranteeing that a fresh press on Play after release always works at once.
export function createHoldReleaseGuard(): HoldReleaseGuard {
  const heldPointers = new Set<number>();
  const heldKeys = new Set<string>();
  let blockPlay = false;

  const hasHeld = () => heldPointers.size > 0 || heldKeys.size > 0;

  return {
    pausePointerDown(pointerId) {
      heldPointers.add(pointerId);
      blockPlay = true;
    },
    pauseKeyDown(key) {
      if (!isHoldKey(key)) return;
      heldKeys.add(key);
      blockPlay = true;
    },
    pointerEnd(pointerId, cancelled = false) {
      if (!heldPointers.delete(pointerId)) return;
      if (cancelled && !hasHeld()) blockPlay = false;
    },
    keyUp(key) {
      return heldKeys.delete(key);
    },
    windowBlur() {
      heldPointers.clear();
      heldKeys.clear();
      blockPlay = false;
    },
    pauseClick() {
      if (!hasHeld()) blockPlay = false;
    },
    syncPlaying(playing) {
      if (playing && !hasHeld()) blockPlay = false;
    },
    playPointerDown(pointerId, isPrimary) {
      // A pointer cannot fire pointerdown twice without ending first, and a primary pointerdown
      // starts a new interaction. Clearing stale pointers here prevents a missed pointerup
      // (such as releasing outside the browser window) from leaving Play dead.
      heldPointers.delete(pointerId);
      if (isPrimary) heldPointers.clear();
      if (heldPointers.size > 0) return false;
      blockPlay = false;
      return true;
    },
    playKeyDown(key, repeat) {
      if (!isHoldKey(key)) return false;
      if (repeat) return true;
      // A non-repeat keydown for the same key proves its earlier keyup was missed.
      heldKeys.delete(key);
      if (heldKeys.size > 0) return true;
      blockPlay = false;
      return false;
    },
    allowPlayClick() {
      if (!blockPlay) return true;
      if (!hasHeld()) blockPlay = false;
      return false;
    },
    hasHeldPointer() {
      return heldPointers.size > 0;
    },
  };
}

type ActiveHoldInput = { kind: 'pointer'; pointerId: number } | { kind: 'key'; key: string };

// onComplete must keep its identity across renders, as a useCallback gives it: a new one rebuilds
// the hold and drops a press under way.
export function useHold(enabled: boolean, onComplete: () => void) {
  const [holding, setHolding] = useState(false);
  const hold = useRef<Hold | null>(null);
  const activeInput = useRef<ActiveHoldInput | null>(null);
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    setHolding(false);
  }

  useEffect(() => {
    if (!enabled) return;
    const created = createHold(STOP_HOLD_MS, () => {
      activeInput.current = null;
      setHolding(false);
      onComplete();
    });
    hold.current = created;
    const onWindowBlur = () => {
      created.release();
      activeInput.current = null;
      setHolding(false);
    };
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('blur', onWindowBlur);
      created.release();
      hold.current = null;
      activeInput.current = null;
    };
  }, [enabled, onComplete]);

  const press = (input: ActiveHoldInput) => {
    if (!enabled || activeInput.current !== null) return;
    activeInput.current = input;
    hold.current?.press();
    setHolding(true);
  };
  const release = () => {
    activeInput.current = null;
    hold.current?.release();
    setHolding(false);
  };
  const releasePointer = (event: PointerEvent) => {
    if (activeInput.current?.kind === 'pointer' && activeInput.current.pointerId === event.pointerId) {
      release();
    }
  };

  return {
    holding: enabled && holding,
    handlers: {
      onPointerDown: (event: PointerEvent) => {
        if (event.button === 0) press({ kind: 'pointer', pointerId: event.pointerId });
      },
      onPointerUp: releasePointer,
      onPointerCancel: releasePointer,
      onPointerLeave: releasePointer,
      onKeyDown: (event: KeyboardEvent) => {
        if (!isHoldKey(event.key)) return;
        event.preventDefault();
        if (!event.repeat) press({ kind: 'key', key: event.key });
      },
      onKeyUp: (event: KeyboardEvent) => {
        if (activeInput.current?.kind === 'key' && activeInput.current.key === event.key) release();
      },
      onBlur: release,
      // A long press on the iPad would open the callout menu.
      onContextMenu: (event: { preventDefault(): void }) => event.preventDefault(),
    },
  };
}
