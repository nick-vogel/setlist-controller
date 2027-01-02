# Re-check 3

- Branch: `agent-shell-like-linux`
- Reviewed: the fixes of re-check 2
- Reviewer: GPT-6.3 Astra (high)
- Verdict: no open MEDIUM or higher finding. Both LOW findings are fixed in `1bffc691`.

| Finding | Proof by the reviewer | Fix |
| --- | --- | --- |
| LOW. A signal that the command ignored uses up the time that `-k` gives after the limit | A worker that needed 150 ms did not finish its clean-up | Each signal starts that time anew |
| LOW. The limit sends a second signal to what cleans up after the command has ended | A worker that needed 750 ms did not finish | The limit ends with the command. A test holds it, red before the fix. |
