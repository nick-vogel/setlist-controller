import { spawn } from 'node:child_process';
import { Socket } from 'node:dgram';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toReport } from '../src/contract/report.ts';
import { INTERRUPTED, RENAME_IN_PLACE, RENAME_RESTORES } from '../src/contract/run.ts';
import { TEST_SET, TEST_SET_TRACKS } from '../src/contract/test-set.ts';
import { GET_METRONOME, REPO_ROOT, SET_METRONOME, SET_NAME, START, closeLive, interruptedRun, listening, live, observation, runAtRename } from './contract-harness.ts';

// The contract check against the in-process fake Live: the locator renames, the metronome, and the clean-up after an
// interrupt or a failed send.

afterEach(async () => {
  vi.restoreAllMocks();
  await closeLive();
});

describe('the contract check, the renames, the metronome and the clean-up', () => {
  it('records that a locator rename lands in place and a second rename restores it, and leaves the Verse as it found it', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    expect(live?.received.filter((message) => message.address === SET_NAME)).toEqual([
      { address: SET_NAME, args: [1, '1 - Verse +SKIP'], types: 'is' },
      { address: SET_NAME, args: [1, '1 - Verse'], types: 'is' },
    ]);
    expect(observation(record, RENAME_IN_PLACE)).toBe('yes');
    expect(observation(record, RENAME_RESTORES)).toBe('yes');
    expect(live?.cuePoints()).toEqual(TEST_SET);
    // The step runs before anything plays.
    const addresses = live?.received.map((message) => message.address) ?? [];
    expect(addresses.lastIndexOf(SET_NAME)).toBeLessThan(addresses.indexOf(START));
    expect(toReport(record)).toContain('A locator renamed with cue_point/set/name keeps its index and beat');
  }, 10_000);

  it('records that a rename did not land in place when Live loses it', async () => {
    const { running, interrupt } = await interruptedRun(listening, TEST_SET_TRACKS, 5000, { lose: SET_NAME });

    interrupt();
    const record = await running;

    expect(live?.lost.map((message) => message.args)).toEqual([[1, '1 - Verse +SKIP']]);
    expect(observation(record, RENAME_IN_PLACE)).toBe('no');
    expect(observation(record, RENAME_RESTORES)).toBe('yes');
  }, 10_000);

  it('records that a second rename did not restore the Verse when Live loses it, and puts the name back itself', async () => {
    const { live: fake, running, interrupt } = await runAtRename((fake) => fake.loseNext(SET_NAME));
    await vi.waitFor(() => expect(fake.received.some(listening)).toBe(true), { timeout: 5000 });

    interrupt();
    const record = await running;

    expect(fake.lost.map((message) => message.args)).toEqual([[1, '1 - Verse']]);
    expect(observation(record, RENAME_IN_PLACE)).toBe('yes');
    expect(observation(record, RENAME_RESTORES)).toBe('no');
    await vi.waitFor(() => expect(fake.cuePoints()).toEqual(TEST_SET));
  }, 10_000);

  it("puts the Verse's name back when it is interrupted between the step's two renames", async () => {
    const { live: fake, running } = await runAtRename((_fake, interrupt) => interrupt());

    expect((await running).aborted).toBe(INTERRUPTED);
    await vi.waitFor(() => expect(fake.cuePoints()).toEqual(TEST_SET));
    // The step's own second rename never went: the run was interrupted before it, so the clean-up sent this one.
    expect(fake.received.filter((message) => message.address === SET_NAME).map((message) => message.args)).toEqual([
      [1, '1 - Verse +SKIP'],
      [1, '1 - Verse'],
    ]);
  }, 10_000);

  it('covers the metronome message, and leaves the metronome as it found it', async () => {
    const { running, interrupt } = await interruptedRun();

    interrupt();
    const record = await running;

    const metronomeMessages = live?.received
      .filter((message) => message.address === GET_METRONOME || message.address === SET_METRONOME)
      .map((message) => [message.address, ...message.args]);
    expect(metronomeMessages).toEqual([[GET_METRONOME], [SET_METRONOME, 1], [GET_METRONOME], [SET_METRONOME, 0], [GET_METRONOME]]);
    expect(live?.metronome()).toBe(false);
    expect(record.steps.find((step) => step.name === 'metronome')?.observations).toEqual({
      'reply types': 'T',
      'reads back on': 'yes',
      'set back as it was': 'yes',
    });
  }, 10_000);

  it('turns a metronome that was on off and on again, and leaves it on', async () => {
    const { running, interrupt } = await interruptedRun(undefined, undefined, 8000, { metronome: true });

    interrupt();
    const record = await running;

    expect(live?.received.filter((message) => message.address === SET_METRONOME).map((message) => message.args)).toEqual([[0], [1], [1]]);
    expect(live?.metronome()).toBe(true);
    expect(record.steps.find((step) => step.name === 'metronome')?.observations['reads back on']).toBe('yes');
  }, 10_000);

  it('records that the metronome does not read back on when Live never gets a metronome set', async () => {
    const { running, interrupt } = await interruptedRun(undefined, undefined, 8000, { metronome: true, lose: SET_METRONOME });

    interrupt();
    const record = await running;

    expect(record.steps.find((step) => step.name === 'metronome')?.observations['reads back on']).toBe('no');
  }, 10_000);

  it('turns the metronome back off when it is interrupted after it turned it on', async () => {
    const { running, interrupt } = await interruptedRun((message) => message.address === SET_METRONOME);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(live?.received.some((message) => message.address === START)).toBe(false);
    await vi.waitFor(() => expect(live?.metronome()).toBe(false));
  }, 10_000);

  it('still finishes the run when a clean-up send fails', async () => {
    const { running, interrupt } = await interruptedRun();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(Socket.prototype, 'send').mockImplementation(function (this: Socket, ...args: unknown[]) {
      const callback = args.at(-1);
      if (typeof callback === 'function') callback(new Error('send failed'));
    } as Socket['send']);

    interrupt();

    expect((await running).aborted).toBe(INTERRUPTED);
    expect(logged).toHaveBeenCalledWith('Contract check: UDP socket error', expect.objectContaining({ message: 'send failed' }));
  }, 10_000);

  it('leaves the last complete report as it was when Ctrl-C stops a run, and writes the partial one beside it', async () => {
    await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
    const dir = await mkdtemp(join(REPO_ROOT, 'dist/contract-'));
    try {
      const out = join(dir, 'rep');
      const complete = '{ "complete": true }\n';
      await writeFile(`${out}.json`, complete);
      const child = spawn(process.execPath, [join(REPO_ROOT, 'src/contract/main.ts'), 'run', '--target', 'fake', '--out', out], { stdio: 'ignore' });
      const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
      setTimeout(() => child.kill('SIGINT'), 1000);

      expect(await exited).toBe(130);
      expect(await readFile(`${out}.json`, 'utf8')).toBe(complete);
      expect(existsSync(`${out}.interrupted.json`)).toBe(true);
      expect(existsSync(`${out}.interrupted.md`)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
