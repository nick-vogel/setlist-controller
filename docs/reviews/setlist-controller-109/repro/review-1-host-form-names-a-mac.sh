#!/bin/sh
# Pre-PR review 1, finding 2. Gives the "host" form's one Mac a name in a scratch checkout of HEAD,
# with the working tree's test/eos.test.ts copied in, and counts the tests of that file that go red
# other than `read a "host" config ...`. A count above 0 says those tests hold the rule that the
# "host" form names no Mac, so the test finding 2 deletes holds nothing of its own.
# Run from the repo root: sh docs/reviews/setlist-controller-109/repro/review-1-host-form-names-a-mac.sh
# It never changes the working tree: the scratch checkout is in a mktemp folder and is removed at exit.
set -eu

ROOT=$(git rev-parse --show-toplevel)
TMP=$(mktemp -d)
WT="$TMP/checkout"
cleanup() {
  git -C "$ROOT" worktree unlock "$WT" 2>/dev/null || true
  git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || true
  git -C "$ROOT" worktree prune
  rm -rf "$TMP"
}
trap cleanup EXIT

git -C "$ROOT" worktree add --detach "$WT" HEAD >/dev/null 2>&1
cp "$ROOT/test/eos.test.ts" "$WT/test/eos.test.ts"
cd "$WT"
pnpm install --frozen-lockfile --prefer-offline >/dev/null 2>&1

perl -pi -e 's/macs: \[\{ name: null, host: section\.host as string/macs: [{ name: "Eos", host: section.host as string/' src/server/eos.ts
if git diff --quiet -- src/server/eos.ts; then
  echo 'The mutation changed nothing: the "host" form no longer reads `name: null` in readEosSection.' >&2
  exit 2
fi

pnpm vitest run test/eos.test.ts --reporter=json --outputFile="$TMP/report.json" >/dev/null 2>&1 || true
node -e '
const report = require(process.argv[1]);
const failed = report.testResults.flatMap((file) => file.assertionResults).filter((test) => test.status === "failed");
const others = failed.filter((test) => !test.fullName.includes("read a \"host\" config"));
console.log(`passed ${report.numPassedTests}, failed ${report.numFailedTests}, failed other than the "host" config test: ${others.length}`);
process.exit(others.length > 0 ? 0 : 1);
' "$TMP/report.json"
