import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestSpecification, Vitest } from 'vitest/node';
import { mergeTimings, planShards, timingsFromReport, weigh } from './shard-plan.ts';
import { ShardSequencer } from './shard-sequencer.ts';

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

  it('spreads files of equal seconds by count, as files recorded at 0 seconds, or every file when nothing is recorded', () => {
    const files = ['test/a.test.ts', 'test/b.test.ts', 'test/c.test.ts'];
    expect(planShards(files, { 'test/a.test.ts': 0, 'test/b.test.ts': 0, 'test/c.test.ts': 0 }, 2).map((shard) => shard.length)).toEqual([2, 1]);
    expect(planShards(files, {}, 2).map((shard) => shard.length)).toEqual([2, 1]);
  });

  it('spreads files recorded at 0 seconds over shards whose tenths add up to the same total', () => {
    // 0.3 is alone on one shard and 0.2 and 0.1 share the other. As floats, 0.2 + 0.1 is more than 0.3.
    const seconds = {
      'test/a.test.ts': 0.3, 'test/b.test.ts': 0.2, 'test/c.test.ts': 0.1,
      'test/w.test.ts': 0, 'test/x.test.ts': 0, 'test/y.test.ts': 0, 'test/z.test.ts': 0,
    };
    expect(planShards(Object.keys(seconds), seconds, 2).map((shard) => shard.length)).toEqual([4, 3]);
  });
});

describe('weigh', () => {
  it('weighs a file with no recorded seconds, such as a new one, as one of the slowest tenth of the recorded files', () => {
    // 20 recorded files of 1 to 20 s, so the slowest tenth is the files of 19 and 20 s.
    const seconds = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`test/f${i}.test.ts`, i + 1]));
    expect(weigh(seconds)('test/new.test.ts')).toBe(19_000);
    expect(weigh(seconds)('test/f3.test.ts')).toBe(4000);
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

// The order a shard starts its files in. With no result cache, as on CI, Vitest starts the largest file first.
describe('ShardSequencer', () => {
  const seconds = { 'test/large.test.ts': 1, 'test/medium.test.ts': 10, 'test/small.test.ts': 30 };
  const bytes = {
    'test/large.test.ts': 500, 'test/medium.test.ts': 300, 'test/small.test.ts': 100,
    // These two have no recorded seconds.
    'test/new-large.test.ts': 400, 'test/new-small.test.ts': 200,
  };
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'shard-sequencer-'));
    await mkdir(join(root, 'test'));
    await writeFile(join(root, 'test/shard-timings.json'), JSON.stringify(seconds));
    for (const [file, size] of Object.entries(bytes)) await writeFile(join(root, file), '/'.repeat(size));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  const sequencer = (shard?: { index: number; count: number }) =>
    new ShardSequencer({ config: { root, shard }, cache: { getTestSpecificationResult: () => undefined } } as unknown as Vitest);
  const project = { name: '', config: { isolate: true, sequence: { groupOrder: 0 } } };
  const specs = (files: string[]) => files.map((file) => ({ moduleId: join(root, file), project }) as unknown as TestSpecification);
  const paths = (sorted: TestSpecification[]) => sorted.map((spec) => relative(root, spec.moduleId));
  const oneShard = { index: 1, count: 1 };

  it("starts a shard's files by their recorded seconds, longest first, and a run with no shard in Vitest's order", async () => {
    const files = ['test/medium.test.ts', 'test/large.test.ts', 'test/small.test.ts'];
    expect(paths(await sequencer(oneShard).sort(specs(files)))).toEqual(['test/small.test.ts', 'test/medium.test.ts', 'test/large.test.ts']);
    expect(paths(await sequencer().sort(specs(files)))).toEqual(['test/large.test.ts', 'test/medium.test.ts', 'test/small.test.ts']);
  });

  it("starts a file with no recorded seconds among the slowest files, and files with none recorded in Vitest's order", async () => {
    // The new files weigh 30 s, as small does, and files of equal seconds keep Vitest's order.
    expect(paths(await sequencer(oneShard).sort(specs(Object.keys(bytes))))).toEqual([
      'test/new-large.test.ts', 'test/new-small.test.ts', 'test/small.test.ts', 'test/medium.test.ts', 'test/large.test.ts',
    ]);
    const unrecorded = ['test/new-small.test.ts', 'test/new-large.test.ts'];
    expect(paths(await sequencer(oneShard).sort(specs(unrecorded)))).toEqual(['test/new-large.test.ts', 'test/new-small.test.ts']);
  });

  it("weighs a file with no recorded seconds by the whole suite's seconds, not by its shard's", async () => {
    // By the suite the new file weighs 30 s and starts first. By the two recorded files here it would weigh 10 s, as medium
    // does, and start after it, in Vitest's order.
    const files = ['test/large.test.ts', 'test/medium.test.ts', 'test/new-small.test.ts'];
    expect(paths(await sequencer(oneShard).sort(specs(files)))).toEqual(['test/new-small.test.ts', 'test/medium.test.ts', 'test/large.test.ts']);
  });

  it('starts every file once over all the shards, each shard longest first', async () => {
    const files = specs(Object.keys(bytes));
    const started = [];
    for (const index of [1, 2]) {
      const shard = sequencer({ index, count: 2 });
      started.push(paths(await shard.sort(await shard.shard(files))));
    }
    // small and the two new files weigh 30 each, so one shard takes two of them and the other the third with medium (10) and
    // large (1).
    expect(started).toEqual([
      ['test/new-large.test.ts', 'test/small.test.ts'],
      ['test/new-small.test.ts', 'test/medium.test.ts', 'test/large.test.ts'],
    ]);
  });
});
