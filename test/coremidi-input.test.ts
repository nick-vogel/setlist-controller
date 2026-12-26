import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startCoreMidiInput } from '../src/server/coremidi-input.ts';

// The sources the CoreMIDI adapter says it read, over a stand-in for the native package, so no test
// loads it. The stand-in lists the names the test gives it, or fails to.

const ports = vi.hoisted(() => ({ list: (): string[] => [] }));
vi.mock('@julusian/midi/lazy', () => ({
  verifyLibraryLoaded: () => {},
  Input: class {
    static getPortNames = () => ports.list();
    ignoreTypes() {}
    on() {}
    openPort() {}
    destroy() {}
  },
}));

// As coremidi-input.ts scans again.
const RESCAN_MS = 3000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the CoreMIDI adapter's sources", () => {
  it('are the names of the last scan, so a pedal plugged in or out shows on the next one', async () => {
    ports.list = () => ['IAC Driver Bus 1'];
    const input = startCoreMidiInput();
    expect(input.sources()).toEqual(['IAC Driver Bus 1']);

    ports.list = () => ['IAC Driver Bus 1', 'MIDI Commander'];
    vi.advanceTimersByTime(RESCAN_MS);
    expect(input.sources()).toEqual(['IAC Driver Bus 1', 'MIDI Commander']);

    ports.list = () => [];
    vi.advanceTimersByTime(RESCAN_MS);
    expect(input.sources()).toEqual([]);
    await input.close();
  });

  it('are not known while the last scan could not list them', async () => {
    ports.list = () => {
      throw new Error('CoreMIDI did not answer');
    };
    const input = startCoreMidiInput();
    expect(input.sources()).toBeNull();

    ports.list = () => ['MIDI Commander'];
    vi.advanceTimersByTime(RESCAN_MS);
    expect(input.sources()).toEqual(['MIDI Commander']);
    await input.close();
  });
});
