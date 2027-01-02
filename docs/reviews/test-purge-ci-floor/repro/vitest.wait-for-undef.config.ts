import { defineConfig } from 'vitest/config';
import base from '../../../../vitest.config.ts';

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['docs/reviews/test-purge-ci-floor/repro/wait-for-undef-timeout.test.ts'],
    globalSetup: [],
  },
});
