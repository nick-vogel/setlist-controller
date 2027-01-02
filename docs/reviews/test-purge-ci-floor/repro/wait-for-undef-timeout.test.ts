import { describe, expect, it, vi } from 'vitest';

describe('vi.waitFor with explicit undefined timeout', () => {
  it('waits past Vitest 1 s default when options carries { timeout: undefined }', async () => {
    const start = Date.now();
    await vi.waitFor(() => {
      expect(Date.now() - start).toBeGreaterThanOrEqual(1300);
    }, { timeout: undefined, interval: 20 });
  });

  it('matches expect.poll, which keeps the 8 s default for { timeout: undefined }', async () => {
    const start = Date.now();
    await expect.poll(() => Date.now() - start, { timeout: undefined, interval: 20 }).toBeGreaterThanOrEqual(1300);
  });
});
