import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { planShards, weigh } from './shard-plan.ts';

// Shards by each file's recorded seconds instead of by the hash of its path (test/shard-plan.ts). Every shard job reads
// the same committed timings and the same file list, so each one computes the same split and runs its own part.
export class ShardSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { shard } = this.ctx.config;
    if (!shard) return files;
    const mine = new Set(planShards(files.map(this.path), this.seconds(), shard.count)[shard.index - 1]);
    return files.filter((spec) => mine.has(this.path(spec)));
  }

  // A shard starts its longest file first. CI has no result cache, and without one Vitest starts the largest file first, so
  // a small slow file could start last and finish alone. The sort is stable, so files of equal weight keep Vitest's order,
  // and so do all the files of a suite with none recorded, such as the skill suite. A run with no shard keeps it too.
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    if (!this.ctx.config.shard) return sorted;
    const weight = weigh(files.map(this.path), this.seconds());
    return sorted.sort((a, b) => weight(this.path(b)) - weight(this.path(a)));
  }

  private path = (spec: TestSpecification) => relative(this.ctx.config.root, spec.moduleId);

  private seconds(): Record<string, number> {
    return JSON.parse(readFileSync(join(this.ctx.config.root, 'test/shard-timings.json'), 'utf8')) as Record<string, number>;
  }
}
