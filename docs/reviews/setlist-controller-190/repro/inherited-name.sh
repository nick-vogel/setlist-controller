#!/usr/bin/env bash
# Proof for finding 2 of pre-pr-review-1.md. Runs the secrets step from a copy of the working tree under the OS temp
# folder, with HOME and SOPS_ENV_DIR there and a fake sops first on PATH, which exports the file's lines over the
# environment it was given and runs the inner command through sh, as the real exec-env does. The SOPS file has no
# PCO_SECRET, and the shell that runs the step exports one. It never runs the real sops.
#
#   docs/reviews/setlist-controller-190/repro/inherited-name.sh
#
# Before the fix it prints three Wrote lines, exit=0, and a token file that holds the shell's value. After it, it prints
# "PCO_SECRET is missing or empty.", exit=1, and no token file.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/checkout" "$WORK/home" "$WORK/bin" "$WORK/envs/setlist-controller"
(cd "$ROOT" && git ls-files -co --exclude-standard -z | tar --null -T - -cf - 2>/dev/null) | tar -x -C "$WORK/checkout"

cat > "$WORK/bin/sops" <<'FAKE'
#!/bin/bash
case "$1" in
  exec-env)
    while IFS= read -r LINE || [[ -n "$LINE" ]]; do
      if [[ "$LINE" == *=* ]]; then export "$LINE"; fi
    done < "$2"
    exec /bin/sh -c "$3" ;;
  *)
    echo "fake sops: no $1" >&2
    exit 2 ;;
esac
FAKE
chmod 755 "$WORK/bin/sops"
printf 'LEADER_SECRET=0f1e2d3c4b5a69788796a5b4c3d2e1f0\nPRODUCER_SECRET=a1b2c3d4e5f60718293a4b5c6d7e8f90\nPCO_CLIENT_ID=client-id-5e7a9c\n' > "$WORK/envs/setlist-controller/local.env"

RUN_PATH="$WORK/bin:$(dirname "$(command -v node)"):/usr/bin:/bin"
if [[ "$(PATH="$RUN_PATH" command -v sops)" != "$WORK/bin/sops" ]]; then
  echo "The fake sops is not the first sops on PATH, so nothing was run." >&2
  exit 2
fi

env -i HOME="$WORK/home" SOPS_ENV_DIR="$WORK/envs" PATH="$RUN_PATH" PCO_SECRET=from-the-shell-7c1d "$WORK/checkout/scripts/install-secrets.sh" 2>&1 | sed "s#$WORK#<work>#g"
echo "exit=${PIPESTATUS[0]}"
TOKEN="$WORK/home/.config/setlist-controller/pco.env"
if [[ -e "$TOKEN" ]]; then
  echo "token file: written, lines holding the shell's value: $(grep -c 'from-the-shell-7c1d' "$TOKEN")"
else
  echo "token file: not written"
fi
