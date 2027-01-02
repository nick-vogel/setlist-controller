# Re-check 2

- Branch: `agent-shell-like-linux`
- Reviewed: the fixes of review 1
- Reviewer: GPT-6.3 Astra (high)
- Verdict: hold for one finding. All the fixes of review 1 were closed for the input they gave. The three below are fixed in `112a1e31`.

| Finding | Proof by the reviewer | Fix |
| --- | --- | --- |
| MEDIUM. After a SIGQUIT to the wrapper, what the command started in the background lives on (`.claude/bin/timeout`) | A `sleep` was alive 400 ms after exit 131 | What is left of the group is ended after a signal that was passed on too, and the exit code stays the command's |
| LOW. What the command started is killed at once, in place of after `-k` | A worker that needed 150 ms to clean up did not finish | It gets the time of `-k`, or a second |
| LOW. A `timeout` in the PATH that cannot run keeps the hook's out (`session-shell.sh`) | `Permission denied`, exit 126 | The hook looks for one that can run |

Held: the signal reaches the command's own group and nothing beside it.
