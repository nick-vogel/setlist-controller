import { vi } from 'vitest';
import { WAIT_TIMEOUT_MS } from './wait-timeout.ts';

// Gives every vi.waitFor the limit the rest of the suite waits by. Vitest gives up after 1 s and has no setting for it, and
// a busy Mac or CI runner can hold up a file rename or a reply for longer. A call that names its own timeout keeps it.
const waitFor = vi.waitFor;
vi.waitFor = (callback, options) => waitFor(callback, typeof options === 'number' ? options : { timeout: WAIT_TIMEOUT_MS, ...options });
