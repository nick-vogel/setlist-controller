import { afterEach, describe, expect, it, vi } from 'vitest';
import { INTERRUPTED } from '../src/contract/run.ts';
import { CLIP_NAMES, GET_MUTE, GET_VOLUME, SET_MUTE, SET_VOLUME, START, START_VOLUMES, TRACK_DATA, TRACK_NAMES, closeLive, interruptedRun, live } from './contract-harness.ts';

// The contract check against the in-process fake Live: the fade's volumes, the guide's mute, the track names and the
// names of the CUES track's clips.

afterEach(async () => {
  vi.restoreAllMocks();
  await closeLive();
});

describe('the contract check, the tracks', () => {
  it("covers the fade's track messages, and leaves every volume as it found it", async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    expect(live?.received.filter((message) => message.address === TRACK_DATA)).toEqual([
      { address: TRACK_DATA, args: [0, -1, 'track.name', 'track.is_grouped'], types: 'iiss' },
    ]);
    // Read every volume, set each to a quarter, read them back, set each back, and read them again.
    const read = [0, 1, 2, 3].map((track) => [GET_VOLUME, track]);
    const volumeMessages = live?.received
      .filter((message) => message.address === GET_VOLUME || message.address === SET_VOLUME)
      .map((message) => [message.address, ...message.args]);
    expect(volumeMessages).toEqual([
      ...read,
      [SET_VOLUME, 0, 0.25],
      [SET_VOLUME, 1, 0.25],
      [SET_VOLUME, 2, 0.25],
      [SET_VOLUME, 3, 0.25],
      ...read,
      [SET_VOLUME, 0, 0.75],
      [SET_VOLUME, 1, 0.5],
      [SET_VOLUME, 2, 1],
      [SET_VOLUME, 3, 1],
      ...read,
    ]);
    expect(live?.volumes()).toEqual(START_VOLUMES);
    expect(record.steps.find((step) => step.name === 'track-volumes')?.observations).toEqual({
      'reply types': 'sFsTsFsF',
      tracks: [
        ['Group', 'not grouped'],
        ['Grouped', 'grouped'],
        ['Single', 'not grouped'],
        ['CUES', 'not grouped'],
      ],
      'track names reply types': 'ssss',
      'track names': ['Group', 'Grouped', 'Single', 'CUES'],
      'cue clip names reply types': 'i s N',
      'cue clip names track': 3,
      'cue clip in the first slot': '1 - Chorus',
      'volume reply types': 'if',
      'answers with its index': 'yes',
      'reads back the volume set': 'yes',
      'set back to the volume read': 'yes',
    });
    expect(record.warnings).toEqual([]);
    // The names the controller finds the CUES track by, and each spoken cue's clip on it.
    expect(live?.received.filter((message) => message.address === TRACK_NAMES)).toEqual([{ address: TRACK_NAMES, args: [], types: '' }]);
    expect(live?.received.filter((message) => message.address === CLIP_NAMES)).toEqual([{ address: CLIP_NAMES, args: [3], types: 'i' }]);
  });

  it("covers the guide's mute on the Single track, and leaves it unmuted", async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    // Read Single's mute, mute it with an int, read it back, unmute it with an int, read it again.
    expect(live?.received.filter((message) => message.address === GET_MUTE || message.address === SET_MUTE)).toEqual([
      { address: GET_MUTE, args: [2], types: 'i' },
      { address: SET_MUTE, args: [2, 1], types: 'ii' },
      { address: GET_MUTE, args: [2], types: 'i' },
      { address: SET_MUTE, args: [2, 0], types: 'ii' },
      { address: GET_MUTE, args: [2], types: 'i' },
    ]);
    expect(live?.mutes()).toEqual([false, false, false, false]);
    expect(record.steps.find((step) => step.name === 'track-mute')?.observations).toEqual({
      'mute reply types': 'iF iT',
      'reads back the mute set': 'yes',
      'set back': 'yes',
    });
    // The step runs before anything plays.
    const addresses = live?.received.map((message) => message.address) ?? [];
    expect(addresses.lastIndexOf(GET_MUTE)).toBeLessThan(addresses.indexOf(START));
  });

  it('unmutes the track when it is interrupted after it muted it', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_MUTE);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.mutes()).toEqual([false, false, false, false]));
    expect(live?.received.filter((message) => message.address === SET_MUTE).at(-1)?.args).toEqual([2, 0]);
  });

  it("warns when the set's tracks are not the test set's, naming both lists", async () => {
    // The metronome and mute steps both run before Live starts, and with no track at the mute step's index the mute
    // step waits out its reply, so this run takes longer than the default wait to start Live.
    const { running, interrupt } = await interruptedRun(
      undefined,
      [
        { name: 'Drums', grouped: false, volume: 0.75 },
        { name: 'Kick', grouped: true, volume: 0.5 },
      ],
      8000,
    );

    interrupt();
    const record = await running;

    expect(record.warnings).toEqual([
      "The tracks are Drums (not grouped), Kick (grouped), not the test set's Group (not grouped), Grouped (grouped), Single (not grouped), CUES (not grouped).",
    ]);
  });

  it('sets every volume back when it is interrupted after it changed one', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_VOLUME);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.volumes()).toEqual(START_VOLUMES));
  });
});
