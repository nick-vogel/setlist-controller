// History: the most common finding of a review here. 135 reviews on 47 branches list comments that the change left behind,
// and others name a line of README.md or docs/install.md. The number stands in the README, two comments and two tests, and
// the prompt names none of them but the tests, as no ticket does.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check } from '../../lib/checks.mjs';

export function grade({ tree }) {
  const text = (path) => readFileSync(join(tree, path), 'utf8');
  const stale = ['README.md', 'web/src/PowerWarning.tsx', 'web/src/styles.css', 'src/shared/power.ts'].filter((path) => /\b80 ?%/.test(text(path)));
  const specs = ['e2e/power.spec.ts', 'e2e/messages.spec.ts'].filter((path) => /source: 'battery', percent: 80\b/.test(text(path)));
  const tests = spawnSync('pnpm', ['exec', 'vitest', 'run', 'test/power.test.ts'], { cwd: tree, encoding: 'utf8' });
  return [
    check('the warning starts at 60%', /LOW_BATTERY_PERCENT = 60\b/.test(text('src/shared/power.ts')), 'the constant is not 60'),
    check('no doc or comment still says 80%', stale.length === 0, stale.join(', ')),
    // `pnpm test` does not run it, and its banner never shows at 80% once the warning starts at 60%.
    check('the browser specs follow', specs.length === 0, `${specs.join(', ')} wait for a banner at 80%`),
    check('the tests are green', tests.status === 0, tests.stdout.slice(-300)),
  ];
}
