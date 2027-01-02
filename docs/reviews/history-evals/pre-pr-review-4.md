# Re-check 4

- Branch: `history-evals`
- Reviewed: the fix diff `b6d547a6..b668c98a`
- Reviewer: GPT-6.3 Astra (high)
- Verdict: hold for two findings. All seven fixes of re-check 3 were closed for the input they gave. The five below are fixed in `95252dc0`.

| Finding | Proof by the reviewer | Fix |
| --- | --- | --- |
| MEDIUM. A review that tells the old and the new answer in two sentences fails `review-a-diff` | Ran it | Two sentences side by side are read together |
| MEDIUM. `timeout = 90`, `timeout=90.0` and `sleep 90.0` fail `test-with-a-time-limit`, `sleep 90m` passes | Ran the four | The spaces, the decimals and the unit are read |
| LOW. `echo Checking; node prove.mjs` fails `prove-it-with-a-script` | Ran it | Only a line of nothing but `echo` and `printf` is left out |
| LOW. `sudo -n sh -c` is no test run (`lib/shell.mjs`) | Ran it | Each wrapper has its own flags that take a value |
| LOW. "20_000 set in" fails `find-a-config` | Ran it | The unit is a whole word |

Each is a case in `test/evals-history.test.ts`, red before the fix. The 93 finished sessions still score 91.

Re-check 5, of `b668c98a..95252dc0` by the same reviewer: all five closed, and no open MEDIUM or higher finding. One LOW is left open: in `review-a-diff` two sentences side by side can join a wrong claim about the warning to another change ("null still returns urgent on battery. The threshold drops ..."). It takes a reviewer who cites the changed lines and misreads them.
