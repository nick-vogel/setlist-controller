# Give agents a shell that takes commands written for Linux

No issue: this file is the brief.

## What should change, and why

On a Mac, Claude Code's Bash tool runs zsh, and agents write commands for bash on Linux. Two things then fail, and the
rest of the command line fails with them:

- zsh refuses a command when an unquoted glob matches no file: 1,122 commands in 653 of the maintainer's 1,893
  transcripts of this repository (2026-11-02 to 2027-01-01).
- macOS has no `timeout`: 139 commands in 125 transcripts.

A SessionStart hook in the project's `.claude/settings.json` turns the first off for the session's shell, and puts a small
`timeout` last in its PATH.

## How we know it works

- [ ] In the history evals (`evals/history`), no run is stopped by a dead glob or a missing `timeout`.
- [ ] `timeout` ends the command and what it started, and exits 124, 137 or as the command did, as GNU's does.
- [ ] An installed `timeout` stays the one that runs.
- [ ] The hook does nothing to a bash session, such as one on Linux.

## What must stay true

- Nothing outside a Claude Code session of this repository changes: no shell profile, no installed tool.
- The hook prints nothing, since what it prints goes into the model's context.
- No app code changes.

## Risk

Medium. It runs in every session here, and a fault in it would touch every command of an agent.
