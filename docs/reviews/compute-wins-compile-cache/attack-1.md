# Attack 1

- Branch `compute-wins-compile-cache`
- HEAD `0e563913556e523137798523e38f09fc919f484b`
- Model GPT-6.3 Astra (high)
- Base `origin/main` at `0d033442`

| Check | Method and result |
| --- | --- |
| Review 1, LOW 1 | Closed. Recorded `getCompileCacheDir()` in a worker and a child. Both returned no directory with `CI=` and with `CI=true`. With CI absent both used the checkout cache. Both kept an explicit override. |
| Real children | Ran `pnpm vitest run --maxWorkers=2` on the usage test, the package script comparison for build-set and a temporary worker test. The script and pnpm agreed on exit and output cold and warm. |
| Edits | Changed an imported string from `first` to `other` without changing length. The child saw the edit. Changing a usage flag to `--lest` failed the README check on a warm run. Restoring it passed. |
| Overlap | Started two identical runs on one empty cache at the same time. All three checks passed in each and in the next run. The two runs produced one set of 209 files. |
| Read-only and damaged data | Used `chmod -R a-w` on the cache and edited the imported value again. Then restored write access and replaced every cache entry with `broken`. Both runs passed, with the current value and empty child stderr. |
| Growth | Counted files and ran `du -sk` after cold, warm, edited, overlapping and recovered runs and three more equal-length edits. The same test selection stayed at 209 files and 2,792 KiB. |

No breaks
