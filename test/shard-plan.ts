import { relative } from 'node:path';

// How CI splits the test files over its shards (setlist-controller#227). Vitest's own split gives each shard an equal
// count of files by the hash of each path, so one shard can hold most of the slow files. This one weighs each file by
// the seconds it took in a recorded run (test/shard-timings.json, from CI's shards, or from `pnpm test:timings` on a
// Mac) and gives each file in turn, longest first, to the shard with the fewest seconds so far, or, at equal seconds,
// the fewest files.

/** Files are paths from the repository root, such as `test/eos.test.ts`. Returns `count` shards, each sorted by path. */
export function planShards(files: string[], seconds: Record<string, number>, count: number): string[][] {
  const recorded = files.map((file) => seconds[file]).filter((value) => value !== undefined).sort((a, b) => a - b);
  // A file with no recorded seconds, such as a new one, weighs the median of the recorded files. With none recorded, every
  // file weighs 0, and the shards take them by count.
  const fallback = recorded[Math.floor(recorded.length / 2)] ?? 0;
  const weight = (file: string) => seconds[file] ?? fallback;
  const order = [...files].sort((a, b) => weight(b) - weight(a) || byPath(a, b));
  const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] as string[] }));
  for (const file of order) {
    // At equal seconds the shard with fewer files takes it, so files recorded at 0 seconds still spread.
    const lightest = shards.reduce((best, shard) =>
      shard.seconds < best.seconds || (shard.seconds === best.seconds && shard.files.length < best.files.length) ? shard : best,
    );
    lightest.files.push(file);
    lightest.seconds += weight(file);
  }
  return shards.map((shard) => shard.files.sort());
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
