#!/usr/bin/env bash
# Proof for finding 4 of pre-pr-review-1.md. Breaks three rules of the config step, one at a time, in a scratch git
# worktree of HEAD outside the repository, and runs the tests that should notice. The live checkout is never edited.
# It reads HEAD's commit, so commit the new tests before running it.
#
#   docs/reviews/setlist-controller-189/repro/test-gap-mutations.sh
#
# Each mutation prints vitest's "Tests" line. Before the fix every line reads all passed, which is the gap. After it,
# each line shows at least one failed test.
#
#   after-stop   install-launcher.sh installs the config before it stops the server's job
#   check-copies install-config.sh check copies the three files as well as checking them
#   check-writes the check rewrites pedal.json in the folder it was asked to read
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

cat > "$WORK/mutate.mjs" <<'EOF'
import { readFileSync, writeFileSync } from 'node:fs';
const [root, id] = process.argv.slice(2);
const CHECK = 'src/check-config/main.ts';
const STEP = 'scripts/install-config.sh';
const LAUNCHER = 'scripts/install-launcher.sh';
const mutations = {
  'after-stop': [
    [LAUNCHER, 'if [[ -e "$OLD_CONNECTIONS" ]]; then\n  mv "$OLD_CONNECTIONS" "$DEV_CONNECTIONS"\nfi\n\nmkdir -p "$SUPPORT" "$LOGS" "$HOME/Applications"\n"$REPO_ROOT/scripts/install-config.sh" install\n', 'mkdir -p "$SUPPORT" "$LOGS" "$HOME/Applications"\n'],
    [LAUNCHER, 'stop_job || true\n', 'if [[ -e "$OLD_CONNECTIONS" ]]; then\n  mv "$OLD_CONNECTIONS" "$DEV_CONNECTIONS"\nfi\nmkdir -p "$SUPPORT"; "$REPO_ROOT/scripts/install-config.sh" install\nstop_job || true\n'],
  ],
  'check-copies': [[STEP, '  check)\n    check_config\n', '  check)\n    check_config\n    mkdir -p "$SUPPORT"; for FILE in "${CONFIG_FILES[@]}"; do cp "$CONFIG/$FILE" "$SUPPORT/$FILE"; done\n']],
  'check-writes': [[CHECK, 'await rm(scratch, { recursive: true, force: true });\n', "await rm(scratch, { recursive: true, force: true });\nawait (await import('node:fs/promises')).writeFile(join(folder, PEDAL_FILE), '{\"switches\": {}}');\n"]],
};
for (const [file, find, replacement] of mutations[id]) {
  const path = `${root}/${file}`;
  const text = readFileSync(path, 'utf8');
  if (text.split(find).length !== 2) {
    console.error(`The ${id} mutation did not apply to ${file}: the text it replaces has changed, so update this script.`);
    process.exit(2);
  }
  writeFileSync(path, text.replace(find, () => replacement));
}
EOF

mutate() {
  local id="$1"
  shift
  git -C "$COPY" checkout --quiet -- .
  node "$WORK/mutate.mjs" "$COPY" "$id"
  local out
  out="$(cd "$COPY" && pnpm exec vitest run "$@" 2>&1 || true)"
  echo "$id: $(grep -E '^ +Tests ' <<<"$out" | sed 's/^ *//')"
}

mutate after-stop test/server-job.test.ts
mutate check-copies test/install-config.test.ts
mutate check-writes test/check-config.test.ts test/install-config.test.ts
