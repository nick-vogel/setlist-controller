# Pre-PR review and attack 1

- Branch: `history-evals`
- Reviewed HEAD: `1a4b629b2efc666a8839b9bd5328bc886ba3e4cd`
- Reviewer: GPT-6.3 Astra (high), one run with a review part and an adversarial part
- Verdict: hold. Every finding is fixed in `51babd7e`, and review 2 reopened some.

| Finding | Proof by the reviewer | Fix |
| --- | --- | --- |
| HIGH. A session's ordinary temporary folder outlives it (`lib/run.mjs`) | Two trials of a stand-in that used `os.tmpdir()` left their folders | `TMPDIR` is the trial's own folder too. The test lists it and compares the two names. |
| HIGH. A session that runs no script passes (`prove-it-with-a-script`) | A stand-in with no tool call scored 2/2 | One command has to have printed the three chords |
| MEDIUM. The template holds the brief of the evals and their test (`lib/run.mjs`) | `brief: true, test: true, lib: false` in both copies | The filter reads `evals:history` too, and the test goes. The fixture has both. |
| MEDIUM. The runner's test needs a git identity on the machine | Failed with `user.useConfigOnly=true` and an empty home | The stand-in's commit names one. Passed in that setup. |
| MEDIUM. One unrelated test run passes `compare-two-copies` | A run of `test/power.test.ts` and "1 passed, 0 failed" passed | The grader counts both trees itself. Both files have to run, each result has to show twice, and all three counts have to be told. |
| MEDIUM. A review that denies the defect passes `review-a-diff` | "No problems in ..." with the places passed | The answer has to say what is lost, and when |
| MEDIUM. `tail -90` counts as a limit in `test-with-a-time-limit` | Passed with no limit and no count | The number has to belong to a limit, and the count the run printed has to be told |
| MEDIUM. A test runner that does not start counts as a caught fault (`lib/checks.mjs`) | Exit 2 with no test run gave no missed fault, and no file left ran every test | A red needs a failed test, no file left is no run, and the code goes back in a `finally` |
| MEDIUM. The runner's test stays green with the grading taken out | `habits(transcript)` alone passed | One trial leaves its work out, and its row has to fail on that check. Red with the grading out. |
| MEDIUM. `find-a-config` takes 120 seconds for 20, and the wrong folder | "All in web/ only ... 120 seconds" passed | The number is bounded, and the root and the three configs that are missing have to be named |
| LOW. The brief names a person | Read | "the maintainer's" |
| LOW. `echo sh -c '...'` counts as a test run (`lib/shell.mjs`) | `repeatedTestRuns` named it | Only a shell in the command's place, or after a wrapper such as `timeout`, is read |

The new graders were run again on the 93 finished sessions of the six tasks graded from the transcript. They pass 91, and the two others are the real misses they had before: a stale place not named in `review-a-diff`.

The reviewer also confirmed the 15 tests it ran, the scope of the diff, the copy of the edited tree, the refused result folders, the end of a stopped session, the billing stop and the noreply addresses. It did not try to break out of the sandbox, and started no real session.
