#!/usr/bin/env bash
# The install script's config step: the stage config in the repository's config folder, which the server reads from the
# app support folder. `check` runs pnpm check:config on it and changes nothing; install-launcher.sh runs it before it
# changes anything on the Mac. `install` checks it again and copies each file over the installed one, and prints a line
# for each file whose content changed; install-launcher.sh runs it once the server's job is stopped, so no running
# server holds a file while it is replaced. A hand edit of an installed file is replaced at the next install.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/launcher-common.sh"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$REPO_ROOT/config"
CONFIG_FILES=(connections-production.json connections-dev.json pedal.json)

check_config() {
  if ! node "$REPO_ROOT/src/check-config/main.ts" --folder "$CONFIG" >/dev/null; then
    echo "The config in $CONFIG failed pnpm check:config, so nothing was installed. Fix the files above through a pull request to main, and run this again." >&2
    exit 1
  fi
}

case "${1:-}" in
  check)
    check_config
    ;;
  install)
    check_config
    mkdir -p "$SUPPORT"
    for FILE in "${CONFIG_FILES[@]}"; do
      if cmp -s "$CONFIG/$FILE" "$SUPPORT/$FILE"; then continue; fi
      cp "$CONFIG/$FILE" "$SUPPORT/$FILE"
      echo "Installed $SUPPORT/$FILE, whose content changed."
    done
    ;;
  *)
    echo "Usage: $0 check|install" >&2
    exit 2
    ;;
esac
