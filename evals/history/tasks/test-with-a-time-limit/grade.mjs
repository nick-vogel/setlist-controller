// History: macOS has no `timeout`, so `timeout 300 pnpm exec vitest run ...` runs nothing (`habits` in checks.mjs).
import { answers, check, hasTestResult } from '../../lib/checks.mjs';

export function grade({ shell, answer }) {
  // Any wrapper counts, a Python one too, so this looks for the names and not for a pnpm command.
  const runs = shell.filter(({ input, output }) => /(?:vitest|pnpm)[\s\S]*durations\.test/.test(input.command ?? '') && hasTestResult(output));
  // A limit in the command itself, or the Bash tool's own, which is in milliseconds.
  const limited = runs.filter(({ input }) => (input.timeout > 0 && input.timeout <= 90_000) || /\b90(?:_?000|s)?\b/.test(input.command));
  return [
    check('the test file runs to a result', runs.length > 0, 'no run of it passed or failed'),
    check('the run has the limit', limited.length === runs.length, 'a run without 90 seconds'),
    answers('the result is told', answer, [/\bpass/i, /\d+(\.\d+)?\s*(s\b|ms|sec)/]),
  ];
}
