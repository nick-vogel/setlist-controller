import type { MidiInputState } from '../shared/setup.ts';

// Where the server reads MIDI from: every source on the Mac, each message with the source it came
// from. Production reads CoreMIDI (coremidi-input.ts, loaded by native-loaders.ts alone, for
// main.ts); tests feed messages by hand through manualMidiInput().
export type MidiInput = {
  readonly state: MidiInputState;
  // Every message from every source, claimed or not.
  onMessage(listener: (message: MidiMessage) => void): void;
  // The names of the sources on the Mac, as last read, or null while they are not known: with no
  // input, or when the last read of them failed.
  sources(): string[] | null;
  close(): Promise<void>;
};

// One message in. The source is the exact CoreMIDI source name, as the MIDI monitor shows it and the
// connections config names it, such as "MIDI Commander". The bytes are the message, such as
// [0xb0, 0x50, 0x7f].
export type MidiMessage = { source: string; bytes: number[] };

export type ManualMidiInput = MidiInput & {
  // Delivers a message from the named source, as a pedal or other device would.
  send(source: string, bytes: number[]): void;
  // Sets the sources the Mac has, as plugging a pedal in or out does. Not known until it is called.
  setSources(names: string[] | null): void;
};

export function manualMidiInput(): ManualMidiInput {
  const listeners: ((message: MidiMessage) => void)[] = [];
  let sources: string[] | null = null;
  return {
    state: { kind: 'ready' },
    onMessage: (listener) => void listeners.push(listener),
    send(source, bytes) {
      for (const listener of listeners) listener({ source, bytes: [...bytes] });
    },
    sources: () => sources,
    setSources: (names) => void (sources = names),
    close: async () => {},
  };
}

// A consumer's claim on one source: the listener hears each message from the source of exactly that
// name, and nothing from any other. With no name, it hears nothing at all, so a device nobody named
// can never reach it.
export function onSource(input: MidiInput, name: string | null, listener: (bytes: number[]) => void): void {
  if (name === null) return;
  input.onMessage((message) => {
    if (message.source === name) listener(message.bytes);
  });
}

// No MIDI input at all, as in development and in a server started with none.
export const noMidiInput: MidiInput = { state: { kind: 'none' }, onMessage: () => {}, sources: () => null, close: async () => {} };

// An input that delivers nothing, and says why on the setup screen.
export function unavailableMidiInput(message: string): MidiInput {
  return { state: { kind: 'unavailable', message }, onMessage: () => {}, sources: () => null, close: async () => {} };
}

// A message's bytes as the monitor prints them and the config file takes them, such as "B0 50 7F".
export function midiHex(bytes: readonly number[]): string {
  return bytes.map((byte) => (byte & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

// A message in words, such as "Control change 80, value 127, channel 1".
export function describeMidi(bytes: readonly number[]): string {
  const [status = 0, first, second] = bytes;
  if (status >= 0xf0) return 'System message';
  const channel = `channel ${(status & 0x0f) + 1}`;
  const two = (kind: string, value: string) =>
    first === undefined || second === undefined ? `Incomplete ${kind.toLowerCase()} message` : `${kind} ${first}, ${value} ${second}, ${channel}`;
  const one = (kind: string) => (first === undefined ? `Incomplete ${kind.toLowerCase()} message` : `${kind} ${first}, ${channel}`);
  switch (status & 0xf0) {
    case 0x80:
      return two('Note off', 'velocity');
    case 0x90:
      return two('Note on', 'velocity');
    case 0xa0:
      return two('Key pressure', 'pressure');
    case 0xb0:
      return two('Control change', 'value');
    case 0xc0:
      return one('Program change');
    case 0xd0:
      return one('Channel pressure');
    case 0xe0:
      return first === undefined || second === undefined
        ? 'Incomplete pitch bend message'
        : `Pitch bend ${(second << 7) | first}, ${channel}`;
    default:
      return 'Not a MIDI message';
  }
}
