#!/usr/bin/env bash
# Proof for finding 1 of pre-pr-review-6.md. In a scratch git worktree of HEAD outside the repository,
# removes the landing the contract check's count-in step names (`, verse` in jumpThenStartAndSetStep's
# observePlaysFromSetTime call, src/contract/run.ts), and runs test/contract.test.ts. The live checkout
# is never edited. It reads HEAD's commit, so commit the fix before running it.
#
#   bash docs/reviews/setlist-controller-62/repro/review-6-count-in-step-landing.sh
#
# Exits 1 while the mutant passes every contract test (the gap, red at 13b03a2), and 0 once a contract
# test fails without the landing (the fix in place).
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
COPY="$WORK/head"
cleanup() {
  git -C "$ROOT" worktree remove --force --force "$COPY" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT
git -C "$ROOT" worktree add --quiet --detach "$COPY" HEAD
ln -s "$ROOT/node_modules" "$COPY/node_modules"

FILE="$COPY/src/contract/run.ts"
perl -0pi -e 's/(observePlaysFromSetTime\(run, current, \w+, PLAYS_FROM_SET_TIME_AFTER_JUMP\.observation), verse\)/$1)/' "$FILE"
if git -C "$COPY" diff --quiet -- src/contract/run.ts; then
  echo 'error: the count-in step call was not found, so nothing was mutated'
  exit 2
fi

if (cd "$COPY" && pnpm exec vitest run test/contract.test.ts >"$WORK/out.log" 2>&1); then
  echo 'fail: the count-in step names no landing and every contract test still passes'
  grep -E 'Tests ' "$WORK/out.log" || true
  exit 1
fi
echo 'pass: a contract test fails when the count-in step names no landing'
grep -E 'FAIL|Tests ' "$WORK/out.log" | head -4
exit 0
