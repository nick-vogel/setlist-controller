# Pre-PR review 1

- Branch: `compute-wins-compile-cache`
- Reviewed HEAD: `b6b4babd7b9a83c1c0bdd9c41d0eb1a2145c736c`
- Reviewer: GPT-6.3 Astra (high)

| Check | Method and result |
| --- | --- |
| Scope and rules | Compared the diff from `0d033442`, the brief and PR body with the project, testing and public repository rules. The brief records no issue, consistent with prior sweeps. The general issue-first rule has no exception recorded here. |
| Readers | Inspected the config, worker environment, subprocess calls and installed test runner. Node reads the variable at startup. The worker and its child reported the same versioned checkout directory. No app or test code reads cache entries. The runner disables the cache for precise V8 coverage. |
| Isolation | With CI=true neither process had a cache. An explicit directory survived. Same-named modules in two directories sharing one cache returned their own values, including after an equal-length edit. |
| Stale results | Ran the usage test and a probe cold and warm with two workers. Both passed. Changing a documented flag in the command made the warm test fail. Restoring it passed. The entry count stayed at 208. |
| Scope and timing | Only test configuration changed. The recorded full runs passed 3,673 tests each. The cold and warm reductions against their respective baselines were 6.6% and 5.9%. The recorded 16 MB and 1,800 files describe one checkout after two runs. |

## Findings

### LOW 1. An explicitly empty CI variable enables the local cache

`vitest.config.ts:7` tests truthiness. The brief says to leave the environment unchanged whenever CI is set.
With `CI=` and no cache override, both the worker and child reported a cache under `dist`.
With `CI=true` they reported none. The current hosted jobs are unaffected.

Use `process.env.CI === undefined` for the guard and keep the existing nullish assignment.
