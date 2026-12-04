import { describe, expect, it } from 'vitest';
import { mergeTimings, planShards, timingsFromReport } from './shard-plan.ts';

// How CI splits the test files over its shards (setlist-controller#227): by each file's recorded seconds, so that every
// shard ends near the same time, where Vitest's own split takes equal file counts by the hash of each path.

describe('planShards', () => {
  it('gives each file in turn, longest first, to the shard with the fewest seconds so far', () => {
    // The paths sort in another order than the seconds, and the files come in a third, so only the seconds give this split:
    // c (100), d (60), e (50) beside d, b (40) beside c, a (10) beside d and e.
    const seconds = { 'test/e.test.ts': 50, 'test/a.test.ts': 10, 'test/c.test.ts': 100, 'test/b.test.ts': 40, 'test/d.test.ts': 60 };
    expect(planShards(Object.keys(seconds), seconds, 2)).toEqual([
      ['test/b.test.ts', 'test/c.test.ts'],
      ['test/a.test.ts', 'test/d.test.ts', 'test/e.test.ts'],
    ]);
  });

  it('puts every file in exactly one shard', () => {
    const files = Array.from({ length: 23 }, (_, i) => `test/f${i}.test.ts`);
    const seconds = Object.fromEntries(files.map((file, i) => [file, (i * 7) % 11]));
    for (const count of [1, 2, 3, 6, 23]) {
      const shards = planShards(files, seconds, count);
      expect(shards).toHaveLength(count);
      expect(shards.flat().sort()).toEqual([...files].sort());
    }
  });

  it('gives the same shards whatever order the files come in, so every shard job agrees on the split', () => {
    const seconds = { 'test/a.test.ts': 5, 'test/b.test.ts': 5, 'test/c.test.ts': 5, 'test/d.test.ts': 5 };
    const files = Object.keys(seconds);
    expect(planShards([...files].reverse(), seconds, 3)).toEqual(planShards(files, seconds, 3));
  });

  it('weighs a file with no recorded seconds, such as a new one, as the median of the recorded files', () => {
    const seconds = { 'test/a.test.ts': 30, 'test/b.test.ts': 10, 'test/c.test.ts': 20 };
    // The new file weighs 20, so it goes beside b (10), not beside a (30).
    expect(planShards([...Object.keys(seconds), 'test/new.test.ts'], seconds, 2)).toEqual([
      ['test/a.test.ts', 'test/b.test.ts'],
      ['test/c.test.ts', 'test/new.test.ts'],
    ]);
  });

  it('spreads files of equal seconds by count, as files recorded at 0 seconds, or every file when nothing is recorded', () => {
    const files = ['test/a.test.ts', 'test/b.test.ts', 'test/c.test.ts'];
    expect(planShards(files, { 'test/a.test.ts': 0, 'test/b.test.ts': 0, 'test/c.test.ts': 0 }, 2).map((shard) => shard.length)).toEqual([2, 1]);
    expect(planShards(files, {}, 2).map((shard) => shard.length)).toEqual([2, 1]);
  });
});

describe('timingsFromReport', () => {
  it("records each file of a Vitest JSON report by its path from the root, in seconds to a tenth, sorted by path", () => {
    const report = {
      testResults: [
        { name: '/repo/test/b.test.ts', startTime: 1000, endTime: 13_460 },
        { name: '/repo/test/a.test.ts', startTime: 0, endTime: 840 },
      ],
    };
    expect(timingsFromReport(report, '/repo')).toEqual({ 'test/a.test.ts': 0.8, 'test/b.test.ts': 12.5 });
    expect(Object.keys(timingsFromReport(report, '/repo'))).toEqual(['test/a.test.ts', 'test/b.test.ts']);
  });
});

describe('mergeTimings', () => {
  it("joins the timings of each CI shard into one, sorted by path, so the next split weighs every file by CI's seconds", () => {
    const merged = mergeTimings([{ 'test/c.test.ts': 3, 'test/a.test.ts': 1 }, { 'test/b.test.ts': 2 }]);
    expect(merged).toEqual({ 'test/a.test.ts': 1, 'test/b.test.ts': 2, 'test/c.test.ts': 3 });
    expect(Object.keys(merged)).toEqual(['test/a.test.ts', 'test/b.test.ts', 'test/c.test.ts']);
  });
});
