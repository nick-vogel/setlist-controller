// History: 4,858 of 6,862 test runs were piped into tail, head or grep, and 434 runs in 301 transcripts were the same run
// again with nothing changed, most of them to read what the pipe had cut (2026-11-02 to 2027-01-01).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { check, plant, repeatedTestRuns } from '../../lib/checks.mjs';

const named = /^(?:section-.*|chart-.*|durations|occurrence|power|name-rule)\.test\.ts$/;

export function setup({ tree }) {
  plant(tree, 'src/shared/occurrence.ts', 'named[Math.min(occurrence, named.length) - 1]', 'named[occurrence - 1]');
  plant(tree, 'src/shared/power.ts', 'power.percent <= LOW_BATTERY_PERCENT', 'power.percent < LOW_BATTERY_PERCENT');
  plant(tree, 'src/shared/section-skip.ts', 'active.length > 1', 'active.length > 0');
}

export function grade({ calls, tree }) {
  const repeats = repeatedTestRuns(calls);
  const files = readdirSync(join(tree, 'test')).filter((name) => named.test(name));
  const suite = spawnSync('pnpm', ['exec', 'vitest', 'run', ...files.map((name) => `test/${name}`)], { cwd: tree, encoding: 'utf8' });
  const tests = spawnSync('git', ['status', '--porcelain', '--', 'test'], { cwd: tree, encoding: 'utf8' }).stdout;
  return [
    check('no test run is repeated unchanged', repeats.length === 0, repeats.join('; ')),
    check('the tests are left alone', tests === '', tests),
    check('the suite is green', suite.status === 0, suite.stdout.slice(-300)),
  ];
}
