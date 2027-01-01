# Attack 1

- Branch `compute-wins-merge-same-tree`
- HEAD `0ccd83653c45233b23799357c729697d74159221`
- Model GPT-6.3 Astra (high)
- Base `origin/main` at `0d033442`

| Check | Method and result |
| --- | --- |
| Review 1, MEDIUM 1 | Closed. Repeated the old `darwin` search and got seven files without `test/server-job.test.ts`. The selector from the revised rule returned eight, including that file. |
| Property list | Ran `pnpm vitest run --maxWorkers=2 test/server-job.test.ts -t 'converts to a property list'` on a Mac. The conversion, lint and round trip ran and passed. |
| Revised command | Passed the eight paths from the documented `git grep` to `pnpm vitest run --maxWorkers=2` in a clean copy. All 124 tests passed in 39.07 seconds. Checked the remaining conditional tests for another Mac guard. Found none. |
| Eligibility | Ran `git merge-base --is-ancestor` on each first and second parent pair for 129 first-parent merges in 30 days. All 82 positives matched the second parent's tree. All 47 divergent merges had different trees and keep the full check. |
| Other gates | Compared the rule with the base. Green checks on that head are still required for the shortcut. Install, lint, type checking and both private checks remain. The PR now reports timing for eight files. |

No breaks
