import { defineConfig } from 'vitest/config';
import { ShardSequencer } from './test/shard-sequencer.ts';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    maxWorkers: 4,
    // CI runs the suite in shards (.github/workflows/ci.yml), split by each file's recorded seconds.
    sequence: { sequencer: ShardSequencer },
  },
});
