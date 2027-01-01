# Attack 1

- Branch `compute-wins-private-terms-git`
- HEAD `ecafad1b442f2b1c581ffe27a94f6953c2db8353`
- Model GPT-6.3 Astra (high)
- Base `origin/main` at `0d033442`

| Check | Method and result |
| --- | --- |
| Review 1, LOW 1 | Closed. Ran the test with `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=commit.gpgsign GIT_CONFIG_VALUE_0=invalid` on both versions. Both reported only the bad boolean at the first commit. No second cleanup error and zero entries under `dist/`. |
| Review 1, LOW 2 | Closed. Read the updated #465 body. The paired differences are 2.3 and 2.6 CPU-seconds for this file. The body explicitly says the saving in a full run was unmeasured. |
| Normal run | Ran `pnpm vitest run --maxWorkers=2 test/check-private-terms.test.ts` in a fresh copy. All 41 passed. The checker and test assertions match the base. |
| Shared commits | Repeated all 41 with assertions after each copy. The repository top level was the new folder, HEAD matched the seed, only the main branch existed and `git rev-list --all --count` returned 1. All passed, including after branch, merge and checkout tests. |
| Lost coverage | Replaced the checker in two temporary copies with `process.exit(0)`. Ran the same file on each with the JSON reporter and compared sorted failed test names. Both failed the same 39 and passed the same two. |
| Cleanup | Counted entries with `find dist -mindepth 1` after the clean, instrumented, setup failure and assertion failure runs. Zero each time. |

No breaks
