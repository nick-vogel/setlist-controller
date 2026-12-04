import { afterEach, describe, expect, it, vi } from 'vitest';
import { toReport } from '../src/contract/report.ts';
import { playsFromSetTime } from '../src/contract/run.ts';
import { CUE, TEST_SET_TRACKS } from '../src/contract/test-set.ts';
import { JUMP, SET_TIME, START, afterSet, closeLive, interruptedRun, live, observationsOf } from './contract-harness.ts';

// The contract check against the in-process fake Live: the set-time and count-in steps, and whether Live plays from
// the beat set.

afterEach(async () => {
  vi.restoreAllMocks();
  await closeLive();
});

describe('the contract check, the set-time and count-in steps', () => {
  // A set current_song_time while stopped moves the playhead alone, so start_playing plays from the
  // start marker the step before left on the Verse's locator (setlist-controller-archive#619, Live
  // 12.4.16). And a set sent in the tick of a jump while stopped and a start_playing plays from the
  // beat set, as Live 12.4.16 did on the contract test set (the run of 2026-12-03,
  // setlist-controller#195); that step judges only the reports after the jump's landing on the Verse's
  // locator. Both are what the fake Live models. One run covers both, since the steps run in order.
  it('records that a set current_song_time while stopped then start_playing does not play from that beat, but a jump while stopped, start_playing and a set in one tick does', async () => {
    const { running, interrupt } = await interruptedRun(afterSet(2), TEST_SET_TRACKS, 14_000);

    interrupt();
    const record = await running;

    const received = live?.received ?? [];
    const firstSet = received.findIndex((message) => message.address === SET_TIME);
    expect(received.slice(firstSet, firstSet + 2)).toEqual([
      { address: SET_TIME, args: [20], types: 'f' },
      { address: START, args: [], types: '' },
    ]);
    // The one-tick step jumps to the Chorus first, so its jump to the Verse moves Live, then sends the
    // three back to back.
    const step = record.steps.find((candidate) => candidate.name === 'jump-start-and-set-in-one-tick');
    expect((step?.sent ?? []).map(({ address, args }) => [address, args]).slice(0, 4)).toEqual([
      [JUMP, `${CUE.chorus} (int32)`],
      [JUMP, `${CUE.verse} (int32)`],
      [START, ''],
      [SET_TIME, '20 (float32)'],
    ]);
    expect(observationsOf(record, 'set-time-then-start')).toMatchObject({ playing: 'yes', section: 'Verse', 'plays from the beat set': 'no' });
    expect(observationsOf(record, 'jump-start-and-set-in-one-tick')).toMatchObject({ playing: 'yes', section: 'Verse', 'plays from the beat set': 'yes' });
    const report = toReport(record);
    expect(report).toContain('| A set current_song_time while stopped then start_playing plays from that beat | no | no |');
    expect(report).toContain('| A jump while stopped, start_playing and set current_song_time in one tick play from that beat | yes | yes |');
  }, 18_000);

  // The count-in's own sequence: a jump to the locator while stopped, then, once Live reports it,
  // start_playing and the set back to back, which plays from the beat set.

  it("records that the count-in's jump, then its start and set once Live reports the jump, plays from that beat", async () => {
    const { running, interrupt } = await interruptedRun(afterSet(3), TEST_SET_TRACKS, 18_000);

    interrupt();
    const record = await running;

    const step = record.steps.find((candidate) => candidate.name === 'jump-then-start-and-set');
    const sent = (step?.sent ?? []).map(({ address, args }) => [address, args]);
    expect(sent.slice(0, 4)).toEqual([
      [JUMP, `${CUE.chorus} (int32)`],
      [JUMP, `${CUE.verse} (int32)`],
      [START, ''],
      [SET_TIME, '20 (float32)'],
    ]);
    // The start goes once the fake Live has reported the jump's move to the Verse's locator at 16.
    const landing = step?.received.find((report) => report.address === '/live/song/get/current_song_time' && report.args === '16');
    const started = step?.sent.find((message) => message.address === START);
    expect(landing).toBeDefined();
    expect(landing!.at).toBeLessThanOrEqual(started!.at);
    expect(observationsOf(record, 'jump-then-start-and-set')).toMatchObject({
      playing: 'yes',
      section: 'Verse',
      'landing reported': 'yes',
      'plays from the beat set': 'yes',
    });
    expect(toReport(record)).toContain(
      '| A jump while stopped, then start_playing and set current_song_time together once Live reports the jump, plays from that beat | yes | yes |',
    );
  }, 22_000);

  it("warns when Live's count-in setting is not the test set's None", async () => {
    const { running, interrupt } = await interruptedRun(undefined, TEST_SET_TRACKS, 5000, { countInDuration: 2 });

    interrupt();
    const record = await running;

    expect(record.warnings).toEqual(["Live's count-in setting is 2 Bars, not the test set's None."]);
    expect(observationsOf(record, 'listen')?.['count_in_duration']).toEqual({
      'reported at once': 'yes',
      address: '/live/song/get/count_in_duration',
      types: 'i',
      value: 2,
    });
  }, 10_000);
});


// The judgement of the set-time steps, fed the playhead reports real Live sent after the sends in the
// contract run of 2026-12-03 (Live 12.4.16, the contract test set, at be29ebe). The jump's landing
// report on the Verse's locator at 16 is left out when the step names it, so the rest say where Live
// played from.
describe('whether Live plays from the beat set', () => {
  const at = (...beats: number[]) => beats.map((value) => ({ beats: value }));
  const verse = 16;

  it("reads yes on the count-in step's reports, the landing at 16 then the bar from 20", () => {
    expect(playsFromSetTime(at(16, 20.012, 20.052, 20.072, 20.092), 'yes', { beat: 20, landing: verse })).toBe('yes');
  });

  it("reads yes on the one-tick step's reports, all in the bar from 20", () => {
    expect(playsFromSetTime(at(20.014, 20.054, 20.094, 20.114), 'yes', { beat: 20, landing: verse })).toBe('yes');
  });

  it('reads no when Live ignores the set and plays on from the landing, since 16.004 is not the landing', () => {
    expect(playsFromSetTime(at(16, 16.004, 16.024, 16.064), 'yes', { beat: 20, landing: verse })).toBe('no');
  });

  it("reads no on the stopped set's reports, which name no landing", () => {
    expect(playsFromSetTime(at(16.004, 16.024, 16.064), 'yes', { beat: 20 })).toBe('no');
  });

  it('reads no when Live is not playing', () => {
    expect(playsFromSetTime(at(20.014, 20.054), 'no', { beat: 20, landing: verse })).toBe('no');
  });

  it('reads unobserved when the landing is the only report', () => {
    expect(playsFromSetTime(at(16), 'yes', { beat: 20, landing: verse })).toBe('unobserved');
  });
});
