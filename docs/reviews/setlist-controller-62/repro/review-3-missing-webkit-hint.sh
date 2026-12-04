#!/usr/bin/env bash
# Pre-PR review 3, finding 1. Runs the WebKit project against an empty browsers folder, as on a Mac
# where `pnpm exec playwright install` has not run yet, and passes only when the failure still tells
# the reader to run it. Red at 789da18, green at 63a450b's playwright.config.ts. Run from the repo
# root: bash docs/reviews/setlist-controller-62/repro/review-3-missing-webkit-hint.sh
set -u
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/browsers"
output=$(PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers" pnpm exec playwright test e2e/browser-pages.spec.ts \
  --project webkit-ipad --output "$scratch/results" 2>&1)
if grep -q 'playwright install' <<<"$output"; then
  echo 'pass: the missing WebKit names the install command'
  exit 0
fi
echo 'fail: the missing WebKit does not name the install command'
grep -E 'Error:|err\]' <<<"$output" | head -4
exit 1
