#!/bin/bash
set -euo pipefail

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git archive HEAD | tar -x -C "$work"
ln -s "$PWD/node_modules" "$work/node_modules"
cp test/server.test.ts "$work/test/server.test.ts"
cp src/server/server.ts "$work/src/server/server.ts"
git show 662cd889132c0c3584a5499fb7f7f76f070c491a:src/server/server.ts > "$work/base.ts"
cd "$work"

run_case() {
  pnpm test test/server.test.ts -t 'sends a built asset with no gzipped copy' --reporter=json --outputFile="$work/$1.json"
}

run_case branch
cp base.ts src/server/server.ts
result=0
run_case base || result=$?
node --input-type=module - "$result" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
function outcome(name) {
  const report = JSON.parse(readFileSync(name + '.json', 'utf8'));
  const cases = report.testResults.flatMap(suite => suite.assertionResults).filter(test => test.title.includes('sends a built asset with no gzipped copy'));
  assert.equal(cases.length, 1);
  console.log(name, cases[0].status, cases[0].title);
  return cases[0];
}
assert.equal(outcome('branch').status, 'passed');
const prior = outcome('base');
assert.equal(prior.status, 'failed', 'The new compatibility case passed against the server without gzip support');
assert.match(prior.failureMessages.join('\n'), /expected/i);
assert.equal(process.argv[2], '1');
JS
