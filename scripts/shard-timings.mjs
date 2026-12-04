#!/usr/bin/env node
// Writes test/shard-timings.json, the seconds each test file took, from a Vitest JSON report. CI weighs its shards by
// these (test/shard-plan.ts). `pnpm test:timings` runs the suite and this script; rerun it after a test file is added,
// split or made much slower or faster, and commit the result.
//
//   node scripts/shard-timings.mjs <report.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { timingsFromReport } from '../test/shard-plan.ts';

const [reportPath] = process.argv.slice(2);
if (!reportPath) {
  console.error('usage: node scripts/shard-timings.mjs <report.json>');
  process.exit(2);
}
const root = join(import.meta.dirname, '..');
const timings = timingsFromReport(JSON.parse(readFileSync(reportPath, 'utf8')), root);
writeFileSync(join(root, 'test/shard-timings.json'), `${JSON.stringify(timings, null, 2)}\n`);
console.log(`Wrote the seconds of ${Object.keys(timings).length} test files to test/shard-timings.json.`);
