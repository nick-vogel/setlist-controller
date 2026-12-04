import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { planShards } from './shard-plan.ts';

// Shards by each file's recorded seconds instead of by the hash of its path (test/shard-plan.ts). Every shard job reads
// the same committed timings and the same file list, so each one computes the same split and runs its own part.
export class ShardSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { root, shard } = this.ctx.config;
    if (!shard) return files;
    const seconds = JSON.parse(readFileSync(join(root, 'test/shard-timings.json'), 'utf8')) as Record<string, number>;
    const path = (spec: TestSpecification) => relative(root, spec.moduleId);
    const mine = new Set(planShards(files.map(path), seconds, shard.count)[shard.index - 1]);
    return files.filter((spec) => mine.has(path(spec)));
  }
}
