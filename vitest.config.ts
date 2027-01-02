import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
import { ShardSequencer } from './test/shard-sequencer.ts';
import { WAIT_TIMEOUT_MS } from './test/wait-timeout.ts';

// The processes a run starts, its workers among them, keep their compiled code in dist/, so the next run on this checkout
// does not compile it again. CI starts each job with no dist/, so it would only write the cache.
if (process.env.CI === undefined) process.env.NODE_COMPILE_CACHE ??= join(import.meta.dirname, 'dist/.node-compile-cache');

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/wait-for.ts'],
    expect: { poll: { timeout: WAIT_TIMEOUT_MS } },
    maxWorkers: 4,
    // More than twice the longest wait (test/wait-timeout.ts), so a wait that fails after a slow
    // one still says what it waited for.
    testTimeout: 20_000,
    // CI runs the suite in shards (.github/workflows/ci.yml), split by each file's recorded seconds.
    sequence: { sequencer: ShardSequencer },
  },
});
