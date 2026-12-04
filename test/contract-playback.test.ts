import { afterEach, describe, expect, it, vi } from 'vitest';
import { INTERRUPTED } from '../src/contract/run.ts';
import { TEST_SET_TRACKS } from '../src/contract/test-set.ts';
import { CONTINUE, JUMP, LOOP, SET_TIME, START, STOP, afterStart, closeLive, interruptedRun, live } from './contract-harness.ts';

// The contract check against the in-process fake Live: starting and stopping Live, a jump and continue_playing,
// and a set current_song_time while stopped.

afterEach(async () => {
  vi.restoreAllMocks();
  await closeLive();
});

describe('the contract check, starting and stopping Live', () => {
  it('stops Live and turns the loop off when it is interrupted after Live started playing', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    await vi.waitFor(() => expect(afterStart().map((message) => message.address)).toEqual(expect.arrayContaining([STOP, LOOP])));
    expect(afterStart().find((message) => message.address === LOOP)?.args).toEqual([0]);
  }, 10_000);

  it('records that a jump then start_playing plays from the locator, and that continue_playing after a stop and a jump resumes at the stop point', async () => {
    // The first jump the fake Live receives after the run's continue_playing is the next step's, so by
    // then the continue-after-stop step has recorded what it saw.
    const { running, interrupt } = await interruptedRun(
      (message) => {
        const received = live?.received ?? [];
        const continued = received.findIndex((candidate) => candidate.address === CONTINUE);
        return continued >= 0 && message.address === JUMP && received.indexOf(message) > continued;
      },
      TEST_SET_TRACKS,
      22_000,
    );

    interrupt();
    const record = await running;

    const observed = (step: string, observation: string) => record.steps.find((candidate) => candidate.name === step)?.observations[observation];
    expect(observed('jump-then-start', 'plays from the locator')).toBe('yes');
    expect(observed('continue-after-stop', 'resumes at the stop point')).toBe('yes');
  }, 28_000);

  it('records how a set current_song_time while stopped behaves, as the fake Live assumes from setlist-controller-archive#619', async () => {
    // The parked seek step starts Live in the Chorus again once it has recorded what it saw: the third
    // start_playing after the first set current_song_time to the sought bar, beat 24. The count-in
    // steps before the seek steps set beat 20, so they do not count. Every seek step has recorded its
    // own by then.
    const { running, interrupt } = await interruptedRun(
      (message) => {
        const received = live?.received ?? [];
        const firstSet = received.findIndex((candidate) => candidate.address === SET_TIME && candidate.args[0] === 24);
        return firstSet >= 0 && message.address === START && received.slice(firstSet).filter((candidate) => candidate.address === START).length >= 3;
      },
      TEST_SET_TRACKS,
      25_000,
    );

    interrupt();
    const record = await running;

    const observed = (step: string, observation: string) => record.steps.find((candidate) => candidate.name === step)?.observations[observation];
    expect(observed('set-while-stopped', 'reports the sought beat at once')).toBe('yes');
    expect(observed('set-while-stopped', 'leaves the loop on')).toBe('yes');
    expect(observed('set-while-stopped', 'continue_playing resumes at the stop point')).toBe('yes');
    expect(observed('start-after-set', 'start_playing ignores the sought beat')).toBe('yes');
    expect(observed('parked-seek', 'plays from the sought bar')).toBe('yes');
    // The parked seek: the jump while stopped, then the start and the set back to back.
    const parked = live?.received.filter((message) => [JUMP, START, SET_TIME].includes(message.address)).slice(-5, -2);
    expect(parked?.map((message) => [message.address, ...message.args])).toEqual([
      [JUMP, 1],
      [START],
      [SET_TIME, 24],
    ]);
  }, 30_000);
});
