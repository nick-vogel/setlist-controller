import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../../..');
const dir = mkdtempSync(join(tmpdir(), 'wait-for-undef-'));

try {
  const testFile = join(dir, 'repro.test.ts');
  const configFile = join(dir, 'vitest.repro.config.mjs');
  writeFileSync(
    testFile,
    `import { expect, it, vi } from 'vitest';

it('waits past 1 s when options carries timeout: undefined', async () => {
  const readyAt = performance.now() + 1400;
  await vi.waitFor(() => expect(performance.now()).toBeGreaterThanOrEqual(readyAt), { timeout: undefined, interval: 50 });
});
`,
  );
  writeFileSync(
    configFile,
    `import base from ${JSON.stringify(join(repo, 'vitest.config.ts'))};
export default {
  ...base,
  test: {
    ...base.test,
    include: [${JSON.stringify(testFile)}],
    globalSetup: [],
    sequence: undefined,
  },
};
`,
  );

  const run = spawnSync('pnpm', ['exec', 'vitest', 'run', '--config', configFile], {
    cwd: repo,
    stdio: 'inherit',
  });
  process.exitCode = run.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
