import { afterEach, describe, expect, it, vi } from 'vitest';
import { INTERRUPTED } from '../src/contract/run.ts';
import { LOOP, STOP, afterStart, closeLive, interruptedRun } from './contract-harness.ts';

// The contract check against the in-process fake Live: starting and stopping Live.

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
  });
});
