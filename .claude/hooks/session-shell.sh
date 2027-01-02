#!/bin/sh
# SessionStart hook: Claude Code runs what this writes to $CLAUDE_ENV_FILE before each Bash command
# (code.claude.com/docs/en/hooks, "Persist environment variables"). On a Mac the Bash tool runs zsh, and agents write
# commands for bash on Linux. Two of those fail here, and take the rest of their line with them:
#
# - zsh refuses to start a command when an unquoted glob matches no file, as in `ls .prettierrc* vite.config.*`. Bash passes
#   such a glob on as it stands. Only zsh has the builtin, and $ZSH_VERSION would not tell, since a bash started from zsh
#   can inherit it. So `rm known missing-*` removes what it does name, as in bash, where zsh would stop.
# - macOS has no `timeout`. .claude/bin holds one, and it joins the PATH only where none is installed.
[ -n "$CLAUDE_ENV_FILE" ] || exit 0
bin="$(cd "$(dirname "$0")/../bin" && pwd)" || exit 0
quoted=$(printf '%s' "$bin" | sed "s/'/'\\\\''/g")

# The hook runs again on a resume, a clear and a compaction, and the file stays. Each line starts with a line break, since
# another hook may have left the file without one.
add() {
  grep -qxF -- "$1" "$CLAUDE_ENV_FILE" 2>/dev/null || printf '\n%s\n' "$1" >>"$CLAUDE_ENV_FILE"
}
add 'builtin setopt NO_NOMATCH 2>/dev/null || :'
# A `:` in the checkout's path would split into other folders to run commands from, and no quoting escapes it.
case $bin in
  *:*) ;;
  *) add "command -v timeout >/dev/null 2>&1 || export PATH=\"\$PATH\":'$quoted'" ;;
esac
