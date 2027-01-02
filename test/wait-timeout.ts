// How long a test waits for something before it fails. Long enough for the file rename in a save, which a busy Mac held up
// for more than 4.8 s (2026-12-29), and shorter than Vitest's own test timeout (vitest.config.ts), so this error is the one
// a test reports.
export const WAIT_TIMEOUT_MS = 8000;
