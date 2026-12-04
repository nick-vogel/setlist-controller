#!/usr/bin/env node
// Writes the seconds each test file took, which CI weighs its shards by (test/shard-plan.ts).
//
//   node scripts/shard-timings.mjs <report.json> [--out <file>]
//       from a Vitest JSON report, to test/shard-timings.json or to --out. `pnpm test:timings` runs the suite on this Mac
//       and this; each CI shard runs it on its own report and uploads the result as the artifact shard-timings-<n>.
//   node scripts/shard-timings.mjs --merge <shard-timings.json>...
//       joins the timings of CI's shards into test/shard-timings.json. Take them from the newest green CI run:
//         gh run download <run id> --pattern 'shard-timings-*' --dir dist/ci-timings
//         node scripts/shard-timings.mjs --merge dist/ci-timings/*/shard-timings.json
//
// CI's seconds weigh the shards best, since a file's seconds on a Mac can be far from CI's: test/server-job.test.ts took
// 89 s in a full run on a 14-CPU Mac and 0.5 s on CI run 47404052123. Refresh them after a test file is added, split, or
// made much slower or faster, and commit the result.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { mergeTimings, timingsFromReport } from '../test/shard-plan.ts';

const root = join(import.meta.dirname, '..');
const usage = (problem) => {
  if (problem) console.error(`shard-timings: ${problem}`);
  console.error('usage: node scripts/shard-timings.mjs <report.json> [--out <file>]\n       node scripts/shard-timings.mjs --merge <shard-timings.json>...');
  process.exit(2);
};
let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, merge: { type: 'boolean' } } });
} catch (error) {
  usage(error instanceof Error ? error.message : String(error));
}
const { values, positionals } = parsed;
if (positionals.length === 0 || (!values.merge && positionals.length !== 1) || (values.merge && values.out !== undefined)) usage();

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const timings = values.merge ? mergeTimings(positionals.map(read)) : timingsFromReport(read(positionals[0]), root);
const out = values.out ?? join(root, 'test/shard-timings.json');
writeFileSync(out, `${JSON.stringify(timings, null, 2)}\n`);
console.log(`Wrote the seconds of ${Object.keys(timings).length} test files to ${out}.`);
