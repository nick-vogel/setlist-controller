#!/usr/bin/env bash
# Installs the Setlist Controller app on the stage MacBook: the server's two launchd job definitions in the app support
# folder, one for each choice of connections, and the applet in ~/Applications that asks which connections to use when
# it opens, loads the matching job, and removes it when it quits. It never starts the server, and login never loads
# either job. Run it from the main checkout, never a linked git worktree, with the app quit. Run it again after a git
# pull, after switching Node installs, or after moving the repository, since the definitions and the applet hold both
# paths.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/launcher-common.sh"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# A linked git worktree, such as a lane's, goes when its work lands, and the job files and the applet would go on
# naming it, so the app could neither start nor stop the server (setlist-controller#44). Only the main checkout, whose
# git folder is the common one, installs. A copy with no git at all installs as before.
if GIT_DIRS="$(git -C "$REPO_ROOT" rev-parse --path-format=absolute --git-dir --git-common-dir 2>/dev/null)" &&
  [[ "$(sed -n 1p <<<"$GIT_DIRS")" != "$(sed -n 2p <<<"$GIT_DIRS")" ]]; then
  MAIN_CHECKOUT="$(git -C "$REPO_ROOT" worktree list --porcelain | sed -n '1s/^worktree //p')"
  echo "$REPO_ROOT is a linked git worktree, and the app would stop working once it is removed. Nothing was installed. Run $MAIN_CHECKOUT/scripts/install-launcher.sh from the main checkout instead." >&2
  exit 1
fi

# The server's default connections file from before the choice, which the Dev file replaces. When both exist, only Nick
# can tell which one holds the Dev targets, so the script stops before it changes anything.
OLD_CONNECTIONS="$SUPPORT/connections.json"
DEV_CONNECTIONS="$SUPPORT/connections-dev.json"
if [[ -e "$OLD_CONNECTIONS" && -e "$DEV_CONNECTIONS" ]]; then
  echo "Both $OLD_CONNECTIONS and $DEV_CONNECTIONS exist. Keep the Dev targets in $DEV_CONNECTIONS, delete $OLD_CONNECTIONS, and run this again." >&2
  exit 1
fi

# The server serves the built web app from dist/web, which git does not hold.
pnpm install --frozen-lockfile
pnpm build

# The next open of the app loads a new definition.
stop_job || true
rm -f "$OLD_PLIST" "$OLD_JOB_PLIST"
# After the stop, so no running server reads or writes the file while it moves.
if [[ -e "$OLD_CONNECTIONS" ]]; then
  mv "$OLD_CONNECTIONS" "$DEV_CONNECTIONS"
fi

mkdir -p "$SUPPORT" "$LOGS" "$HOME/Applications"

# The node that runs these lines is the node the job and the applet run, by its absolute path.
NODE="$(command -v node)"
SETLIST_NODE="$NODE" node src/install/print-server-job.ts production | plutil -convert xml1 -o "$PRODUCTION_PLIST" -
SETLIST_NODE="$NODE" node src/install/print-server-job.ts dev | plutil -convert xml1 -o "$DEV_PLIST" -
plutil -lint "$PRODUCTION_PLIST" "$DEV_PLIST" >/dev/null

# osacompile keeps parts of an applet that already exists, so the applet is built beside it and then replaces it.
BUILD="$(mktemp -d "$SUPPORT/applet.XXXXXX")"
trap 'rm -rf "$BUILD"' EXIT
SETLIST_NODE="$NODE" node src/install/print-applet.ts | osacompile -s -o "$BUILD/Setlist Controller.app"
rm -rf "$APP"
mv "$BUILD/Setlist Controller.app" "$APP"

echo "Installed $APP. Drag it to the Dock once, then open it to start the server."
echo "Logs: $LOGS"
