import { afterEach, describe, expect, it, vi } from 'vitest';
import { toReport } from '../src/contract/report.ts';
import { INTERRUPTED } from '../src/contract/run.ts';
import { TEST_SET_TRACKS } from '../src/contract/test-set.ts';
import { CLIP_NAMES, FIRE, GET_MUTE, GET_VOLUME, SET_MUTE, SET_VOLUME, START, START_VOLUMES, STOP, STOP_CLIPS, TRACK_DATA, TRACK_NAMES, closeLive, interruptedRun, live } from './contract-harness.ts';

// The contract check against the in-process fake Live: the fade's volumes, the guide's mute, the track names and the
// CUES track's clip.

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
  }, 10_000);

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
  }, 10_000);

  it('unmutes the track when it is interrupted after it muted it', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_MUTE);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.mutes()).toEqual([false, false, false, false]));
    expect(live?.received.filter((message) => message.address === SET_MUTE).at(-1)?.args).toEqual([2, 0]);
  }, 10_000);

  // Edit mode's skip and restore rename a locator (setlist-controller#61): the run renames the Verse with a +SKIP and
  // back, and reads the locators after each, as setlist-controller-archive#619 section 3 found real Live does.

  it('reads the track names the controller finds the CUES track by', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    await running;

    expect(live?.received.filter((message) => message.address === TRACK_NAMES)).toEqual([{ address: TRACK_NAMES, args: [], types: '' }]);
  }, 10_000);

  it("reads the names of the CUES track's clips, by which the controller finds each spoken cue", async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    await running;

    expect(live?.received.filter((message) => message.address === CLIP_NAMES)).toEqual([{ address: CLIP_NAMES, args: [3], types: 'i' }]);
  }, 10_000);

  it('records that a fired clip starts on the next bar line, from the CUES track first slot, and what a stop of its track does to it', async () => {
    // The stop the continue-after-stop step sends first comes after the fire step and the clip-stop step have
    // recorded what they saw. The run takes about 22 s to get there, the metronome step included.
    const { running, interrupt } = await interruptedRun(
      (message) => {
        const received = live?.received ?? [];
        const fired = received.findIndex((candidate) => candidate.address === FIRE);
        return fired >= 0 && message.address === STOP && received.indexOf(message) > fired;
      },
      TEST_SET_TRACKS,
      28_000,
    );

    interrupt();
    const record = await running;

    // The fire step's one fire, then the clip-stop step's stops and fires.
    const fire = { address: FIRE, args: [3, 0], types: 'ii' };
    const stop = { address: STOP_CLIPS, args: [3], types: 'i' };
    expect(live?.received.filter((message) => message.address === FIRE || message.address === STOP_CLIPS)).toEqual([fire, stop, fire, stop, fire, stop, fire]);
    expect(record.steps.find((step) => step.name === 'clip-slot-fire')?.observations).toEqual({
      'is_playing reply types': 'iiF iiT',
      'playing before the bar line': 'no',
      'playing after the bar line': 'yes',
      'starts on the next bar line': 'yes',
    });
    expect(toReport(record)).toContain('| A fired clip starts on the next bar line | yes | yes |');
    expect(record.steps.find((step) => step.name === 'clip-stop')).toMatchObject({
      observations: {
        'a playing clip plays on to the bar line': 'yes',
        'a waiting clip never starts': 'yes',
        'a clip fired after the stop starts': 'yes',
      },
      notes: [],
    });
    expect(toReport(record)).toContain("| A stop of the track's clips takes back a fired clip that waits for the bar line | yes | yes |");
    expect(toReport(record)).toContain('- CUES (not grouped)');
  }, 34_000);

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
  }, 10_000);

  it('sets every volume back when it is interrupted after it changed one', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_VOLUME);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.volumes()).toEqual(START_VOLUMES));
  }, 10_000);
});
