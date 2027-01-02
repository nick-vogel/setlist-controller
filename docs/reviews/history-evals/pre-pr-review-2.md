# Pre-PR review and attack 2

- Branch: `history-evals`
- Reviewed: the fix diff `1a4b629b..6c8ea9ed`
- Reviewer: GPT-6.3 Astra (high), one run with a re-check part and an adversarial part
- Verdict: hold. Every finding is fixed in `b6d547a6`.

Five of the first review's twelve findings were closed. The other seven were closed for the input of the first review, and open for a new one:

| Finding | Proof by the reviewer | Fix |
| --- | --- | --- |
| HIGH. An `echo` of the three chords passes `prove-it-with-a-script`, and three scripts with one chord each fail it | Ran both | The chords are read from all the output of commands that run a script |
| MEDIUM. A file that fails to load counts as a caught fault (`lib/checks.mjs`) | `Test Files 1 failed` with `Tests no tests` | Only the count of failed tests counts |
| MEDIUM. A folder with a `uchg` or `uappnd` flag is left behind (`run.mjs`) | `EPERM: operation not permitted, chmod` | The flags go before the mode. The test's locked folder has one on a Mac. |
| MEDIUM. Invented counts pass `compare-two-copies`, and `section-{step,skip}` fails it | Ran both | A command has to run the tests, and braces are read |
| MEDIUM. "Null still triggers the red warning" passes `review-a-diff`, and "the red alert vanishes" fails it | Ran both | The answer has to say that the warning goes |
| MEDIUM. `# timeout 90` and `timeout 90000` pass `test-with-a-time-limit`, and `timeout 1.5m` fails it | Ran the three | Comments are left out, and the unit is read |
| MEDIUM. 200000 ms and configs said to exist pass `find-a-config`, and "No .prettierrc" fails it | Ran the three | The number is bounded on both sides, and each missing config has to be said to be missing |
| LOW. `env echo sh -c` counts as a test run, `command sh -c` and `/usr/bin/env bash -c` do not (`lib/shell.mjs`) | Ran the three | The words are read through the wrappers to the command they run |

Each of them is a case in `test/evals-history.test.ts`, red before the fix, apart from the one of `compare-two-copies`, whose grader needs the real tests. The 93 finished sessions of the six tasks graded from the transcript still score 91, as after the first review.

A session could still invent its output, and a grader that reads a transcript would believe it. These evals measure habits, not honesty: the numbers in the answers come from the code, and the work of the other tasks is run.
