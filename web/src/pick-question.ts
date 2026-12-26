import type { ConnectionChoice, ConnectionPick } from '../../src/shared/snapshot.ts';

// What a pick on a connection row does with a choice, and which question the row then asks.

// Whether a choice is sent at once or asks its question first. A choice that names no option, such as
// the select's prompt, does nothing.
export function onChoice(options: ConnectionChoice[], choice: string): 'send' | 'ask' | 'nothing' {
  if (!choice) return 'nothing';
  return options.find(({ id }) => id === choice)?.question === undefined ? 'send' : 'ask';
}

// The question to show for the choice being asked about, as the server words it now. Null while none
// is, and once the question has nothing left to ask: the target no longer offers the choice, or it
// is the one picked, as after another producer's page picked it.
export function openQuestion({ options, picked }: ConnectionPick, asking: string | null): string | null {
  if (asking === null || picked?.id === asking) return null;
  return options.find(({ id }) => id === asking)?.question ?? null;
}
