# Pre-PR review: edit-leaves-lights Leave the lights alone after an edit that changes no song title or order (adversarial)

**Branch:** `edit-leaves-lights` vs `origin/main` (merge-base `2445422409158318d43318d7e5d62ab5ecc517e0`, Merge pull request #458 from nick-vogel/refused-picture-once)
**Reviewed at:** HEAD `d8c087631d9f067b481c2093e4bf9f334d697948` (Record the fix of the skipped lights step's one medium), 0 uncommitted, 1 untracked (`docs/reviews/edit-leaves-lights/fix-brief-1.md`), 11 files total vs merge-base, +557 / -90
**Re-checked doc:** `docs/reviews/edit-leaves-lights/pre-pr-review-1.md`, added in `a851730e1e0161d09a6dd70298a7ffdcef95caba` (Record the attack pass on the skipped lights step: one medium), closure appended in `d8c087631d9f067b481c2093e4bf9f334d697948` (Record the fix of the skipped lights step's one medium)
**Scope (fix commits):** 1 commit matching `--grep "pre-PR review 1 finding"` after `a851730e` (2 files, +5 / -2; matches the closure table):
- `f8033eada69cbc69b63d2075463643fc19329917` (pre-PR review 1 finding 1: --lights did not say the recipe still calls the lights done): `src/set-builder/main.ts` (+3 / -1), `test/set-builder-edit-lights-skip.test.ts` (+2 / -1)

**Reviewed against:** `docs/reviews/edit-leaves-lights/pre-pr-review-1.md`, `docs/reviews/edit-leaves-lights/brief.md` (no issue), `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-31
**Reviewer:** Gemini Neon (high), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Checkout, scope and SHAs | Checked `git remote -v`, `review-source`, `git merge-base`, `git status --porcelain`, `git log --diff-filter=A` on review 1, `git log --grep "pre-PR review 1 finding"`, `git show f8033ead` and `git cat-file -t` on all cited SHAs | Correct repo (`origin` is `setlist-controller`), brief source confirmed (`docs/reviews/edit-leaves-lights/brief.md`), 1 fix commit (`f8033ead`) matches the closure table, all cited SHAs verified as commits, `src/set-builder/lights.ts`, `src/set-builder/propresenter.ts`, `src/set-builder/edit-set.ts`, and `src/set-builder/main.ts:489-494` untouched by the fix. |
| Finding 1 preserved repro | `node docs/reviews/edit-leaves-lights/repro/lights-unrecorded-still-finished.ts` | Held (exit 0). On a `0o555` already-lit set folder after a Live Count Off rename, `unrecorded.code` is 1, Eos cue 22 is updated to `Trust`, and `stderr` prints both `LIGHTS_UNRECORDED` and the `stillFinished` warning telling the operator to run `--lights` again before an edit. |
| Differential regression check (parent `f8033ead^` vs HEAD) | Imported `git show f8033ead^:src/set-builder/main.ts` in a `mktemp -d` folder beside HEAD and ran 7 `--lights` scenarios on both: (1) `0o555` throughout (Finding 1), (2) invalid JSON recipe, (3) missing recipe, (4) mid-run `0o555` after clear succeeds, (5) transient `0o555` during clear then `0o755` before final write, (6) `Record_Only` rejected on `0o555`, (7) normal writable re-run | Held. Cases 2 through 7 matched identically between parent and HEAD (including the two cases without dedicated unit tests: mid-run `0o555` emitted only `LIGHTS_UNRECORDED` with `finished` absent, and transient `0o555` exited 0 with empty `stderr` and updated `labelled`/`finished: true`). On Case 1, parent emitted 1 stderr line (`LIGHTS_UNRECORDED` only) while HEAD emitted both `LIGHTS_UNRECORDED` and `stillFinished`. |
| Targeted edit and lights suites | `pnpm exec vitest run test/set-builder-edit-lights-skip.test.ts test/set-builder-edit-lights.test.ts test/set-builder-edit.test.ts test/set-builder-edit-key.test.ts` | Passed: 58 passed across 4 files (`test/set-builder-edit-lights-skip.test.ts` 9/9 including the strengthened unwritable-folder assertion, `test/set-builder-edit-lights.test.ts` 11/11, `test/set-builder-edit.test.ts` 17/17, `test/set-builder-edit-key.test.ts` 21/21). |
| Build-set CLI and skill caller suites | `pnpm test:skill` and `pnpm exec vitest run test/set-builder-command.test.ts` | Passed: 388 passed across 4 files (`test/build-set-skill*.test.ts` 305/305 across 3 files; `test/set-builder-command.test.ts` 83/83). |
| Static and repo checks | `pnpm exec tsc --noEmit --incremental false`, `pnpm exec eslint --no-cache src/set-builder/main.ts test/set-builder-edit-lights-skip.test.ts`, `pnpm check:config`, `pnpm check:private --range origin/main..HEAD` and `git diff --check origin/main...HEAD` | Passed (exit 0 on all five). |

**Overall:** Finding 1 (MEDIUM) from pre-PR review 1 is closed. `lights()` in `src/set-builder/main.ts:523-525` now emits `stillFinished` alongside `LIGHTS_UNRECORDED` when the final recipe write fails after clearing `lights.finished` also failed, matching the `run.problem !== undefined` branch at line 510 while leaving `lights()` non-blocking and all other paths unchanged. The preserved repro passes, all 446 tests across the edit, lights, command and skill suites pass, static checks pass, and differential execution against `f8033ead^` confirms zero regressions across all preserved behaviours, including mid-run read-only and transient clear-failure paths.

## Prior-review closure

- **Fully fixed (1 of 1):**
  - **Finding 1 (MEDIUM):** Fixed in `f8033eada69cbc69b63d2075463643fc19329917`. `src/set-builder/main.ts:523-525` appends `...(stillFinished === undefined ? [] : [stillFinished])` to the `fail([...])` call in the final `updateRecipe(...).catch(...)`, matching `src/set-builder/main.ts:510`. `test/set-builder-edit-lights-skip.test.ts:160-161` asserts exit code 1 and that `stderr` contains both `LIGHTS_UNRECORDED` (`EACCES`) and the `stillFinished` warning (`recipe still says the lights are done` / `Run --lights again before an edit`, `EACCES`). The preserved repro (`docs/reviews/edit-leaves-lights/repro/lights-unrecorded-still-finished.ts`) passes, and differential execution proves the warning is emitted only when both the pre-step clear and the final write fail.
- **Partially fixed:** 0.
- **Untouched:** 0.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 preserved repro (`node docs/reviews/edit-leaves-lights/repro/lights-unrecorded-still-finished.ts`) exited 0, confirming `unrecorded.code === 1` and both `LIGHTS_UNRECORDED` and the `stillFinished` warning on `stderr` when `--lights` succeeds on an already-lit `0o555` set folder.
- held: Differential check against `f8033ead^` confirmed identical behaviour on invalid JSON recipes (exit 1, 1 stderr line, Eos lit), missing recipes (exit 0, empty stderr, Eos lit), mid-run `0o555` after clear succeeds (exit 1, 1 stderr line without `stillFinished`, `finished` absent on disk), transient `0o555` during clear followed by writable final write (exit 0, empty stderr, recipe updated with `finished: true` and new `labelled`), `Record_Only` rejection on `0o555` (exit 1, 2 stderr lines), and normal writable re-runs (exit 0, empty stderr).
- cleared: `git show f8033ead` changes only `src/set-builder/main.ts:523-525` and `test/set-builder-edit-lights-skip.test.ts:160-161`, leaving `src/set-builder/main.ts:489-494`, `src/set-builder/edit-set.ts`, `src/set-builder/lights.ts`, `src/set-builder/propresenter.ts`, and `test/set-builder-edit-lights.test.ts` untouched.

## Verdict

No proven break. 0 CRITICAL, 0 HIGH, 0 MEDIUM and 0 LOW in this re-check. Finding 1 (MEDIUM) from pre-PR review 1 is closed, and no merge blocker remains.
