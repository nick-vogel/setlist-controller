# Pre-PR review and attack 1

- Branch: `agent-shell-like-linux`
- Reviewed HEAD: `7c4db7e9`
- Reviewer: GPT-6.3 Astra (high), one run
- Verdict: hold. Every finding but the two named below is fixed in the commit after it.

| Finding | Proof by the reviewer | Outcome |
| --- | --- | --- |
| HIGH. What ignores the signal outlives the command, and the wrapper returns 124 (`.claude/bin/timeout`) | A worker that ignored TERM was alive 400 ms later | Fixed: what is left of the group is killed once the command has ended. A process in a group of its own gets no signal, as with GNU's, and the file now says so. |
| HIGH. `rm -f -- known missing-*.tmp && echo continued` removes `known`, where stock zsh stops | Ran both | Kept, for the maintainer to decide. It is what bash does, and the same line runs so in every Linux session. Claude Code's own removal check still reads the command. The hook's comment and the pull request say it. |
| MEDIUM. A `:` in the checkout's path puts other folders in the PATH (`session-shell.sh`) | A command from the current folder ran | Fixed: no PATH line for such a path |
| MEDIUM. SIGQUIT ends the wrapper and not the command | Sent it | Fixed |
| LOW. A time past 24 days overflows the timer | `-k 30d` became 1 ms | Fixed: held at 24 days |
| LOW. Linux's PATH changes | Ran in Linux | Fixed: the PATH changes only where no `timeout` is installed |
| LOW. `timeout` is gone once its checkout is | Removed the worktree | Kept: the message says `command not found`, as it does today |

Held: no output of the hook, a file with no final line break, quoting, stdin, Ctrl-C, the exit codes 124 to 137, and an installed `timeout` first.
