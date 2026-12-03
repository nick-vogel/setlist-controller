import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const TSC = join(REPO_ROOT, 'node_modules/.bin/tsc');
const FLAGS_MODULE = join(REPO_ROOT, 'src/server/flags.ts');

test('a call site that reads a flag the registry does not hold fails the typecheck', () => {
  const dir = mkdtempSync(join(tmpdir(), 'flag-name-'));
  try {
    const probe = join(dir, 'probe.ts');
    writeFileSync(
      probe,
      [
        `import type { Flags } from ${JSON.stringify(FLAGS_MODULE)};`,
        'declare const flags: Flags;',
        "export const misspelt: boolean = flags.read('release_chart_veiw');",
        '',
      ].join('\n'),
    );
    const run = spawnSync(
      TSC,
      ['--ignoreConfig', '--noEmit', '--strict', '--allowImportingTsExtensions', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--target', 'esnext', '--types', 'node', '--skipLibCheck', probe],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    assert.notEqual(run.status, 0, 'tsc accepted a flag name that is in no registry');
    assert.match(run.stdout, /TS2345/);
    assert.match(run.stdout, /release_chart_veiw/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
