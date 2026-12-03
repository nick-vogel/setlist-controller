#!/usr/bin/env bash
# Proof for finding 1 of pre-pr-review-1.md. Runs the install script's config check from a copy of the working tree that
# has no node_modules in it or above it, as a fresh clone has, with HOME on a scratch folder. It copies the files git
# tracks plus new files git does not ignore, so an edit that is not committed yet is in the copy.
#
#   docs/reviews/setlist-controller-189/repro/bare-checkout-check.sh
#
# Before the fix it prints ERR_MODULE_NOT_FOUND, the line that blames the config, and exit=1. After it, exit=0.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/checkout" "$WORK/home"
(cd "$ROOT" && git ls-files -co --exclude-standard -z | tar --null -T - -cf - 2>/dev/null) | tar -x -C "$WORK/checkout"

HOME="$WORK/home" "$WORK/checkout/scripts/install-config.sh" check 2>&1 | grep -vE '^\s+at '
echo "exit=${PIPESTATUS[0]}"
