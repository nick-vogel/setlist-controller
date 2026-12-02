import type { Command } from '../../src/shared/command.ts';

// The leader's Click, which turns Live's metronome off and on. Every other track plays on, MT CLICK
// included. The button shows the metronome as Live reports it, so a change made at the laptop shows
// too. While the server or Live is not connected, or Live has not reported the metronome, it reads
// Click alone and is disabled.

export function ClickButton({
  metronome,
  available,
  send,
}: {
  metronome: boolean | null;
  available: boolean;
  send(command: Command): void;
}) {
  const known = available && metronome !== null;
  const on = metronome === true;
  return (
    <button
      type="button"
      className={['click-toggle', known && (on ? 'on' : 'off'), !known && 'unavailable'].filter(Boolean).join(' ')}
      aria-pressed={known ? on : undefined}
      disabled={!known}
      onClick={() => send({ kind: 'set-metronome', on: !on })}
    >
      {known ? (on ? 'Click: On' : 'Click: Off') : 'Click'}
    </button>
  );
}
