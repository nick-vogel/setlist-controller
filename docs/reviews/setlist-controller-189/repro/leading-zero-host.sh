#!/usr/bin/env bash
# Proof for finding 2 of pre-pr-review-1.md. Runs pnpm check:config on a folder whose production file names a host with
# a zero-padded octet, then shows the address each reader of that host takes it for.
#
#   docs/reviews/setlist-controller-189/repro/leading-zero-host.sh
#
# Before the fix the check prints "is good" and exit=0. After it, the check names connections-production.json and the
# host, and prints exit=1. The last line is the same before and after: it is why the host must not pass.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp "$ROOT/config/connections-dev.json" "$ROOT/config/pedal.json" "$WORK/"
printf '{ "targets": { "propresenter": { "host": "10.0.010.20" } } }\n' > "$WORK/connections-production.json"

node "$ROOT/src/check-config/main.ts" --folder "$WORK"
echo "exit=$?"
node -e "console.log('fetch dials', new URL('http://10.0.010.20:1025/').hostname, 'and node:net isIPv4 says', require('node:net').isIPv4('10.0.010.20'))"
