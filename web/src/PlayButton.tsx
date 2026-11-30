import type { Command } from '../../src/shared/command.ts';

// The leader's plain Play, in the transport row beside Play from start. While Live is connected and
// stopped, it sends play so Live resumes from where it last stopped. Starting from a section after
// a jump while stopped stays with Play from start and Count in. While Live plays, a count-in
// included, or is not connected, it is disabled.

export function PlayButton({ available, playing, countIn, send }: { available: boolean; playing: boolean; countIn: boolean; send(command: Command): void }) {
  const plays = available && !playing && !countIn;

  return (
    <button
      type="button"
      className={plays ? 'play' : 'play unavailable'}
      disabled={!plays}
      onClick={() => send({ kind: 'play' })}
    >
      Play
    </button>
  );
}
