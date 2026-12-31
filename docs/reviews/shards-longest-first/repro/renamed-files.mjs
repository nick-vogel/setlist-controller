import assert from 'node:assert/strict';
import { planShards } from '../../../../test/shard-plan.ts';
import seconds from '../../../../test/shard-timings.json' with { type: 'json' };

const renamed = ['test/atem.test.ts', 'test/bar-seek.test.ts'];
const files = Object.keys(seconds).map((file) => renamed.includes(file) ? file.replace('.test.ts', '.renamed.test.ts') : file);
const active = Object.fromEntries(Object.entries(seconds).filter(([file]) => files.includes(file)));
const withOldNames = planShards(files, seconds, 6);
const withoutOldNames = planShards(files, active, 6);
const shardOf = (plan, file) => plan.findIndex((shard) => shard.includes(file)) + 1;
const moved = files.filter((file) => shardOf(withOldNames, file) !== shardOf(withoutOldNames, file));

assert.deepEqual(withOldNames.flat().sort(), [...files].sort());
console.log(moved.length, 'of', files.length, 'files change shards when the two obsolete timing rows are removed');
for (const file of files.filter((name) => name.includes('.renamed.'))) {
  console.log(file, 'with obsolete rows', shardOf(withOldNames, file), 'without', shardOf(withoutOldNames, file));
}
assert.equal(moved.length, 0, 'Only files in this run should contribute to the median used for splitting');
