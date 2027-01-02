// How long a test waits for something before it fails. Long enough for the file rename in a save, which a busy Mac held up
// for more than 4.8 s (2026-12-29). A test that sets a shorter timeout of its own than vitest.config.ts does can end before
// its wait does, and then reports only that it timed out.
export const WAIT_TIMEOUT_MS = 8000;
