import type { Command } from '../../src/shared/command.ts';

// The leader's Click, which turns Live's metronome off and on. Every other track plays on, MT CLICK
// included. The button shows the metronome as Live reports it, so a change made at the laptop shows
// too, and is disabled while that is not known.

export function ClickButton({
  metronome,
  available,
  send,
}: {
  metronome: boolean | null;
  available: boolean;
  send(command: Command): void;
}) {
  const enabled = available && metronome !== null;
  const on = metronome === true;
  return (
    <button
      type="button"
      className={['click-toggle', on ? 'on' : 'off', !enabled && 'unavailable'].filter(Boolean).join(' ')}
      aria-pressed={on}
      disabled={!enabled}
      onClick={() => send({ kind: 'set-metronome', on: !on })}
    >
      {on ? 'Click: On' : 'Click: Off'}
    </button>
  );
}
