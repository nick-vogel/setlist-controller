#!/usr/bin/env bash
# Proof for finding 4 of pre-pr-review-1.md. Runs the seed command with --help, with HOME and SOPS_ENV_DIR on folders
# under the OS temp folder, the three files the seed reads made there, and a fake sops first on PATH whose encrypt copies
# its stdin to the path --output names. It never runs the real sops and reads no real secret.
#
#   docs/reviews/setlist-controller-190/repro/seed-unknown-option.sh
#
# Before the fix it prints the Wrote line, exit=0, and "SOPS file: written". After it, it prints the option it does not
# know and the usage, exit=2, and "SOPS file: not written".
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
SUPPORT="$WORK/home/Library/Application Support/setlist-controller"
mkdir -p "$SUPPORT" "$WORK/home/.config/setlist-controller" "$WORK/bin" "$WORK/envs"
(umask 077
 printf '0f1e2d3c4b5a69788796a5b4c3d2e1f0\n' > "$SUPPORT/leader-secret"
 printf 'a1b2c3d4e5f60718293a4b5c6d7e8f90\n' > "$SUPPORT/producer-secret"
 printf 'PCO_CLIENT_ID=client-id-5e7a9c\nPCO_SECRET=pco-secret-3b8d1f\n' > "$WORK/home/.config/setlist-controller/pco.env")

cat > "$WORK/bin/sops" <<'FAKE'
#!/bin/bash
if [[ "$1" != "encrypt" ]]; then echo "fake sops: no $1" >&2; exit 2; fi
shift
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "--output" ]]; then OUTPUT="$2"; shift; fi
  shift
done
cat > "$OUTPUT"
FAKE
chmod 755 "$WORK/bin/sops"

RUN_PATH="$WORK/bin:$(dirname "$(command -v node)"):/usr/bin:/bin"
if [[ "$(PATH="$RUN_PATH" command -v sops)" != "$WORK/bin/sops" ]]; then
  echo "The fake sops is not the first sops on PATH, so nothing was run." >&2
  exit 2
fi

env -i HOME="$WORK/home" SOPS_ENV_DIR="$WORK/envs" PATH="$RUN_PATH" node "$ROOT/src/install/seed-secrets.ts" --help 2>&1 | sed "s#$WORK#<work>#g"
echo "exit=${PIPESTATUS[0]}"
if [[ -e "$WORK/envs/setlist-controller/local.env" ]]; then echo "SOPS file: written"; else echo "SOPS file: not written"; fi
