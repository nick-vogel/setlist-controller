#!/usr/bin/env bash
# Installs the Setlist Controller app on the stage MacBook: a release of the main checkout's HEAD in the app support
# folder, the server's two launchd job definitions beside it, one for each choice of connections, and the applet in
# ~/Applications that asks which connections to use when it opens, loads the matching job, and removes it when it quits.
# It copies the stage config from the repository's config folder beside them, after pnpm check:config passes
# (install-config.sh). It writes the leader secret, the producer secret and the Planning Center token file from the
# maintainer's SOPS file when there is one, and skips them with one line when there is none (install-secrets.sh).
# The Production job and the applet run the release at releases/current, never the checkout, so a change reaches the
# stage only through a new install from main; the Dev job runs the checkout. It never starts the server, and login never
# loads either job. Run it from the main checkout, never a linked git worktree, with the app quit. Run it again after a
# pull of main, after switching Node installs, or after moving the repository, since the definitions and the applet hold
# the node path and the Dev job holds the checkout's.
set -euo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/launcher-common.sh"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"
"$REPO_ROOT/scripts/install-config.sh" check

# A linked git worktree, such as a lane's, goes when its work lands, and the Dev job would go on naming it, so the app
# could not start the server with Dev (setlist-controller#44). Only the main checkout, whose git folder is the common
# one, installs.
if ! GIT_DIRS="$(git -C "$REPO_ROOT" rev-parse --path-format=absolute --git-dir --git-common-dir 2>/dev/null)"; then
  echo "$REPO_ROOT is not a git checkout, so there is no commit of main to release. Nothing was installed. Run the script from the main checkout." >&2
  exit 1
fi
if [[ "$(sed -n 1p <<<"$GIT_DIRS")" != "$(sed -n 2p <<<"$GIT_DIRS")" ]]; then
  MAIN_CHECKOUT="$(git -C "$REPO_ROOT" worktree list --porcelain | sed -n '1s/^worktree //p')"
  echo "$REPO_ROOT is a linked git worktree, and the Dev job would stop working once it is removed. Nothing was installed. Run $MAIN_CHECKOUT/scripts/install-launcher.sh from the main checkout instead." >&2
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

# Main is the only releasable branch, and the release is HEAD's commit, so a change in the working tree would not be in
# it. Untracked files count, since a file left out of a commit is a change that would not ship.
CHANGES="$(git -C "$REPO_ROOT" status --porcelain)"
if [[ -n "$CHANGES" ]]; then
  echo "$REPO_ROOT has changes that are not committed, and the release is HEAD's commit alone. Nothing was installed. Commit them through a pull request to main, or remove them, and run this again:" >&2
  echo "$CHANGES" >&2
  exit 1
fi
if ! git -C "$REPO_ROOT" fetch --quiet origin main; then
  echo "Could not fetch origin, so there is no telling whether HEAD is on main. Nothing was installed. Connect to the internet and run this again." >&2
  exit 1
fi
SHA="$(git -C "$REPO_ROOT" rev-parse HEAD)"
if ! git -C "$REPO_ROOT" merge-base --is-ancestor "$SHA" origin/main; then
  echo "HEAD, $SHA, is not on origin/main, and main is the only branch that reaches the stage. Nothing was installed. Check out main, pull, and run this again." >&2
  exit 1
fi

# The release is built in a folder of its own and renamed to its sha only once the build is complete, so a release
# folder is always a whole build. A release that exists for the sha is reused. The running server is not stopped yet,
# so a failed build leaves it, and releases/current, as they were.
RELEASE="$RELEASES/$SHA"
mkdir -p "$RELEASES"
cleanup() {
  if [[ -n "${RELEASE_BUILD:-}" ]]; then rm -rf "$RELEASE_BUILD"; fi
  if [[ -n "${APPLET_BUILD:-}" ]]; then rm -rf "$APPLET_BUILD"; fi
}
trap cleanup EXIT
if [[ ! -d "$RELEASE" ]]; then
  RELEASE_BUILD="$(mktemp -d "$RELEASES/.build.XXXXXX")"
  git -C "$REPO_ROOT" archive --format=tar "$SHA" | tar -x -C "$RELEASE_BUILD"
  # The server serves the built web app from dist/web, which git does not hold.
  if ! (cd "$RELEASE_BUILD" && pnpm install --frozen-lockfile && pnpm build); then
    echo "The build of $SHA failed. Nothing was installed, and the app still runs $(readlink "$CURRENT" 2>/dev/null || echo "no release")." >&2
    exit 1
  fi
  mv "$RELEASE_BUILD" "$RELEASE"
  RELEASE_BUILD=""
fi

# After every refusal and the build, and before the stop, so a failed step leaves the server and releases/current as
# they were. It checks every value before it writes any file.
"$REPO_ROOT/scripts/install-secrets.sh"

# The next open of the app loads a new definition.
stop_job || true
rm -f "$OLD_PLIST" "$OLD_JOB_PLIST"
# After the stop, so no running server reads or writes the file while it moves.
if [[ -e "$OLD_CONNECTIONS" ]]; then
  mv "$OLD_CONNECTIONS" "$DEV_CONNECTIONS"
fi

mkdir -p "$SUPPORT" "$LOGS" "$HOME/Applications"
"$REPO_ROOT/scripts/install-config.sh" install

# A new symlink renamed over the old one, so current names one whole release at every moment. mv -h renames the link
# itself rather than moving it into the release current points to. The release's mtime is when it last became current,
# which the pruning below sorts by.
touch "$RELEASE"
ln -sfh "$SHA" "$RELEASES/.current.next"
mv -fh "$RELEASES/.current.next" "$CURRENT"

# The KEEP_RELEASES newest releases stay, so the one before current is on disk to go back to. current is kept whatever
# its date, since a clock set back makes a new release older than the ones before it.
KEPT=1
for NAME in $(ls -t "$RELEASES"); do
  [[ "$NAME" =~ ^[0-9a-f]{40,64}$ && "$NAME" != "$SHA" ]] || continue
  if ((KEPT < KEEP_RELEASES)); then
    KEPT=$((KEPT + 1))
  else
    rm -rf "${RELEASES:?}/$NAME"
  fi
done

# The node that runs these lines is the node the job and the applet run, by its absolute path.
NODE="$(command -v node)"
SETLIST_NODE="$NODE" node src/install/print-server-job.ts production | plutil -convert xml1 -o "$PRODUCTION_PLIST" -
SETLIST_NODE="$NODE" node src/install/print-server-job.ts dev | plutil -convert xml1 -o "$DEV_PLIST" -
plutil -lint "$PRODUCTION_PLIST" "$DEV_PLIST" >/dev/null

# osacompile keeps parts of an applet that already exists, so the applet is built beside it and then replaces it.
APPLET_BUILD="$(mktemp -d "$SUPPORT/applet.XXXXXX")"
SETLIST_NODE="$NODE" node src/install/print-applet.ts | osacompile -s -o "$APPLET_BUILD/Setlist Controller.app"
rm -rf "$APP"
mv "$APPLET_BUILD/Setlist Controller.app" "$APP"

echo "Installed release $SHA at $CURRENT, and $APP. Drag the app to the Dock once, then open it to start the server."
echo "Logs: $LOGS"
