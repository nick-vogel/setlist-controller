#!/usr/bin/env bash
# Proof for finding 3 of pre-pr-review-1.md. Runs the secrets step's inner command, src/install/write-secrets.ts, as sops
# exec-env would, with the four values in its environment and HOME on a folder under the OS temp folder, where the token
# file's path is a folder, so the third write fails. It runs no sops and writes nothing outside that folder.
#
#   docs/reviews/setlist-controller-190/repro/write-failure.sh
#
# Before the fix it prints two Wrote lines, an EISDIR error with stack lines, and exit=1. After it, it prints two Wrote
# lines, one "Could not write" line that names the token file, stack lines: 0, and exit=1.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/home/.config/setlist-controller/pco.env"

env -i HOME="$WORK/home" PATH="$(dirname "$(command -v node)"):/usr/bin:/bin" \
  LEADER_SECRET=0f1e2d3c4b5a69788796a5b4c3d2e1f0 PRODUCER_SECRET=a1b2c3d4e5f60718293a4b5c6d7e8f90 \
  PCO_CLIENT_ID=client-id-5e7a9c PCO_SECRET=pco-secret-3b8d1f \
  node "$ROOT/src/install/write-secrets.ts" >"$WORK/out" 2>&1
CODE=$?
sed -e "s#$WORK#<work>#g" -e "s#$ROOT#<repo>#g" "$WORK/out" | grep -vE '^\s+at |^\s*$' | cut -c1-220
echo "stack lines: $(grep -cE '^\s+at ' "$WORK/out")"
echo "exit=$CODE"
