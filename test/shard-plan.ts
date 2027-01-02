import { relative } from 'node:path';

// How CI splits the test files over its shards (setlist-controller#227). Vitest's own split gives each shard an equal
// count of files by the hash of each path, so one shard can hold most of the slow files. This one weighs each file by
// the seconds it took in a recorded run (test/shard-timings.json, from CI's shards, or from `pnpm test:timings` on a
// Mac) and gives each file in turn, longest first, to the shard with the fewest seconds so far, or, at equal seconds,
// the fewest files.

/** Files are paths from the repository root, such as `test/eos.test.ts`. Returns `count` shards, each sorted by path. */
export function planShards(files: string[], seconds: Record<string, number>, count: number): string[][] {
  const weight = weigh(seconds);
  const order = [...files].sort((a, b) => weight(b) - weight(a) || byPath(a, b));
  const shards = Array.from({ length: count }, () => ({ ms: 0, files: [] as string[] }));
  for (const file of order) {
    // At equal seconds the shard with fewer files takes it, so files recorded at 0 seconds still spread.
    const lightest = shards.reduce((best, shard) =>
      shard.ms < best.ms || (shard.ms === best.ms && shard.files.length < best.files.length) ? shard : best,
    );
    lightest.files.push(file);
    lightest.ms += weight(file);
  }
  return shards.map((shard) => shard.files.sort());
}

/** What a file weighs, in whole milliseconds, by its path. */
export function weigh(seconds: Record<string, number>): (file: string) => number {
  const recorded = Object.values(seconds).sort((a, b) => a - b);
  // A file with no recorded seconds, such as a new one, weighs as one of the slowest tenth of the recorded files. Most files
  // take under a second, so the median started a new file of 26 s late in a full shard, whose tests then took about
  // twice as long as any other shard's (CI runs 53104556095 to 53104720278, 2027-01-01). A new fast file weighed too high
  // costs its shard far less. A suite with none recorded has files of equal weight, so the shards take them by count and
  // start them in Vitest's order.
  const fallback = recorded[Math.floor(recorded.length * 0.9)] ?? 0;
  // In whole milliseconds, since tenths of a second added as floats leave equal shards a hair apart.
  return (file) => Math.round((seconds[file] ?? fallback) * 1000);
}

type Report = { testResults: { name: string; startTime: number; endTime: number }[] };

/** The seconds of each file of a Vitest JSON report, by its path from `root`, to a tenth, sorted by path. */
export function timingsFromReport(report: Report, root: string): Record<string, number> {
  return sortedByPath(report.testResults.map((file) => [relative(root, file.name), Math.round((file.endTime - file.startTime) / 100) / 10]));
}

/** The timings of several shards as one, sorted by path. */
export function mergeTimings(shards: Record<string, number>[]): Record<string, number> {
  return sortedByPath(shards.flatMap((shard) => Object.entries(shard)));
}

function sortedByPath(entries: [string, number][]): Record<string, number> {
  return Object.fromEntries(entries.sort(([a], [b]) => byPath(a, b)));
}

const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
