# Pre-PR review: setlist-controller clone set audio re-check (adversarial)

**Branch:** `clone-set-audio` vs `origin/main` (merge-base `9c2e4cb1`, “Merge pull request #288 from Aschenbath/fix/jump-grid-across-audio-tail-122”)  
**Reviewed at:** HEAD `b5ceddae6c66d6557461dcf8b82aaa6572ef8fb4` (“pre-PR review 1 finding 1: two linked stems could silently play the same audio”), 0 tracked changes and 1 untracked file at start (`fix-brief-1.md`). Branch total 8 files, +715 / -16.  
**Delta under review:** Re-check of `docs/reviews/clone-set-audio/pre-pr-review-1.md`. The sole matching commit was HEAD. It changed `src/set-builder/audio.ts` (+26 / -7) and `test/set-builder-clone.test.ts` (+55 / -8).  
**Reviewed against:** Finding 1, its remediation table and `docs/reviews/clone-set-audio/brief.md` (no issue)  
**Date:** 2026-12-31  
**Reviewer:** GPT-6.3 Astra (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Checkout and scope | Checked origin, project instructions, branch, status, merge-base and commit objects. Ran the case-sensitive fix lookup after the first review landed. | The closure table names `4012727e` (“Pre-PR review 1 finding 1: two linked stems could silently play the same audio”). Its revert, `b7f2d5a5` (“Revert "Pre-PR review 1 finding 1: two linked stems could silently play the same audio"”), is the parent of HEAD. Only HEAD matched. Both changed files are identical to the versions in the recorded fix. |
| Parent comparison | Extracted the parent into a temporary directory, including the project config, and ran the same three saved scripts and focused tests on macOS. | All 30 original tests passed on the parent. The comparison below uses the current tests on both revisions. |
| Full build | `node docs/reviews/clone-set-audio/repro/build-links.mjs` | Held. The parent published a set with both paths reading Bass. HEAD returned `ERR_FS_CP_EEXIST` and left the output folder empty. |
| Two links with names the disk treats as one | `node docs/reviews/clone-set-audio/repro/collision.mjs links` | Held. The parent silently kept the second target. HEAD rejected the copy and preserved the first link and its bytes. |
| Existing link | `node docs/reviews/clone-set-audio/repro/collision.mjs existing` | Held. The parent replaced the link. HEAD returned `ERR_FS_CP_EEXIST` and kept the original link and bytes. |
| Fix tests and regression comparison | `pnpm exec vitest run test/set-builder-clone.test.ts test/set-builder-edit-failures.test.ts --maxWorkers=1` | Held. On the parent, five new cases failed to reject and one existing case returned the older error code. The other 29 passed. All 35 passed on HEAD, including relative targets, dangling and late links, clone identity, carry-over and cleanup. |
| First full run | `pnpm test` | 3,613 passed, 6 skipped, 1 failed. The ProPresenter test at `test/start-up.test.ts:172` could not read the picks file. Cleanup found the folder nonempty. The file was present after the run. |
| Startup rerun | `pnpm exec vitest run test/start-up.test.ts --maxWorkers=1` | 13 passed. |
| Second full run | `pnpm test` | 3,612 passed, 6 skipped, 2 failed. Startup passed. The manual slide and lyric loop tests timed out waiting for snapshots at `test/harness.ts:482`. Both reported nonempty folders during cleanup. |
| Slide and loop rerun | `pnpm exec vitest run test/propresenter-buttons-move.test.ts test/propresenter-lead.test.ts --maxWorkers=1` | 128 passed. |

**Overall:** The build now refuses the two linked stems that previously played the same audio. No comparison showed a regression from the fix. Both full runs failed outside the re-check, and the isolated passes do not clear the full-suite gate.

## Prior-review closure

One of three findings fixed and verified, none partially fixed. Finding 1 (MEDIUM) is closed on macOS. Findings 2 and 3 (LOW) remain deferred and untouched. This pass did not exercise Linux.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: The full build rejected the conflicting stems and published no partial set.
- held: Two equivalent names left the first link and audio intact.
- held: A link already at the destination survived the attempted copy.
- held: The focused comparison found no behavior that passed on the parent and failed on HEAD.

## Verdict

No proven break. Zero CRITICAL, HIGH, MEDIUM or LOW findings in the re-check. The full suite remains red, so this pass gives no merge clearance.
