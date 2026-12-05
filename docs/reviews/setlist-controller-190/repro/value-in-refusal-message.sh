#!/usr/bin/env bash
# Proof for finding 1 of pre-pr-review-1.md. In a copy of the working tree under the OS temp folder, it changes one line of
# src/install/secrets.ts so the refusal of a leader or producer secret prints the value it refuses, then runs the secrets
# step's tests and the seed's tests there. It copies the files git tracks plus new files git does not ignore, so an edit
# that is not committed yet is in the copy. The tests use the fake sops and a HOME inside the copy.
#
#   docs/reviews/setlist-controller-190/repro/value-in-refusal-message.sh
#
# Before the fix it prints SURVIVED and exits 1: every test passes while a value is printed. After it, it prints CAUGHT,
# the tests that failed, and exits 0.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/checkout"
(cd "$ROOT" && git ls-files -co --exclude-standard -z | tar --null -T - -cf - 2>/dev/null) | tar -x -C "$WORK/checkout"
ln -s "$ROOT/node_modules" "$WORK/checkout/node_modules"
cd "$WORK/checkout" || exit 2

perl -0pi -e 's/is not 32 lowercase hex characters\.` \};/is not 32 lowercase hex characters. It is \${value}.` };/' src/install/secrets.ts
if ! grep -q 'It is ${value}' src/install/secrets.ts; then
  echo "The line to change was not found in src/install/secrets.ts, so nothing was proved." >&2
  exit 2
fi

if pnpm exec vitest run test/install-secrets.test.ts test/seed-secrets.test.ts >"$WORK/out" 2>&1; then
  grep -E 'Test Files|Tests ' "$WORK/out"
  echo "SURVIVED: the refusal printed the value it refused, and no test failed."
  exit 1
fi
grep -E '^ FAIL|Test Files|Tests ' "$WORK/out" | sort -u
echo "CAUGHT: a test failed on the printed value."
