// Pre-PR review 1, finding 2: the src/contract import boundary reads import syntax only.
// Run from the repo root: node docs/reviews/setlist-controller-221/repro/pre-pr-review-1-finding-2.mjs
// It lints text as if it sat at src/contract/probe.ts, with the repo's own eslint.config.js, and
// writes no file. It also loads src/server the same two ways, resolved from src/contract, to show
// that both loaders work under Node. Exit 0 when the boundary fires on each loader, 1 when one escapes.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ESLint } from 'eslint';

const root = resolve(import.meta.dirname, '../../../..');
const eslint = new ESLint({ cwd: root });
const BOUNDARY = 'src/contract must not import from src/server';
const SPECIFIER = '../server/playback-controller.ts';

const cases = [
  ['control: a static import', `import { LOOP_REPORT_MS } from '${SPECIFIER}';\nconsole.log(LOOP_REPORT_MS);\n`],
  ['createRequire', `import { createRequire } from 'node:module';\nconst load = createRequire(import.meta.url);\nexport const controller = load('${SPECIFIER}');\n`],
  ['createRequire, template literal', `import { createRequire } from 'node:module';\nconst load = createRequire(import.meta.url);\nexport const controller = load(\`${SPECIFIER}\`);\n`],
  ['import.meta.resolve', `export const controller = await import(import.meta.resolve('${SPECIFIER}'));\n`],
];

let escaped = 0;
for (const [name, code] of cases) {
  const [result] = await eslint.lintText(code, { filePath: 'src/contract/probe.ts' });
  const fired = result.messages.some((message) => message.message.includes(BOUNDARY));
  if (!fired) escaped++;
  console.log(`${fired ? 'fires  ' : 'ESCAPES'}  ${name}`);
}

const from = pathToFileURL(resolve(root, 'src/contract/run.ts')).href;
const viaRequire = createRequire(from)(SPECIFIER);
const viaResolve = await import(new URL(SPECIFIER, from).href);
console.log(`Under Node, from src/contract: createRequire loads ${Object.keys(viaRequire).length} exports of src/server/playback-controller.ts, a resolved import() loads ${Object.keys(viaResolve).length}.`);

console.log(escaped === 0 ? 'The boundary fires on each loader.' : `${escaped} loader(s) reach src/server from src/contract with no lint error.`);
process.exit(escaped === 0 ? 0 : 1);
