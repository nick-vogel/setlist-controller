import { defineConfig } from 'vitest/config';
import { ShardSequencer } from './test/shard-sequencer.ts';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    maxWorkers: 2,
    // CI runs the suite in shards (.github/workflows/ci.yml), split by each file's recorded seconds.
    sequence: { sequencer: ShardSequencer },
  },
});
