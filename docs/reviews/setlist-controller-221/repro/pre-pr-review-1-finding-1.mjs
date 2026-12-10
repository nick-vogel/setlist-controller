// Pre-PR review 1, finding 1: the src/contract import boundary reads .ts files only.
// Run from the repo root: node docs/reviews/setlist-controller-221/repro/pre-pr-review-1-finding-1.mjs
// It lints text as if it sat at each path, with the repo's own eslint.config.js, and writes no file.
// Exit 0 when the boundary fires on every file ESLint lints under src/contract, 1 when one escapes.
import { resolve } from 'node:path';
import { ESLint } from 'eslint';

const root = resolve(import.meta.dirname, '../../../..');
const eslint = new ESLint({ cwd: root });
const BOUNDARY = 'src/contract must not import from src/server';
const code = "import { LOOP_REPORT_MS } from '../server/playback-controller.ts';\nconsole.log(LOOP_REPORT_MS);\n";

const paths = ['src/contract/probe.ts', 'src/contract/probe.js', 'src/contract/probe.mjs', 'src/contract/probe.tsx'];

let escaped = 0;
for (const filePath of paths) {
  const [result] = await eslint.lintText(code, { filePath, warnIgnored: true });
  const messages = result ? result.messages : [];
  const linted = !messages.some((message) => message.message.startsWith('File ignored'));
  const fired = messages.some((message) => message.message.includes(BOUNDARY));
  if (!linted) throw new Error(`${filePath} is not linted at all, so it cannot show the boundary`);
  if (!fired) escaped++;
  console.log(`${fired ? 'fires  ' : 'ESCAPES'}  ${filePath}`);
}

console.log(escaped === 0 ? 'The boundary fires on every linted file under src/contract.' : `${escaped} linted file type(s) under src/contract import src/server with no lint error.`);
process.exit(escaped === 0 ? 0 : 1);
