# Pre-PR review: edit-leaves-lights Leave the lights alone after an edit that changes no song title or order (adversarial)

**Branch:** `edit-leaves-lights` vs `origin/main` (merge-base `2445422409158318d43318d7e5d62ab5ecc517e0`, Merge pull request #458 from nick-vogel/refused-picture-once)
**Reviewed at:** HEAD `4c56d76f77b180108feb68dbdf553c830d1a69d6` (Test an edit that cannot put its finished mark back), working tree clean, 9 files total (`README.md`, `docs/reviews/edit-leaves-lights/brief.md`, `src/set-builder/edit-set.ts`, `src/set-builder/main.ts`, `src/set-builder/recipe.ts`, `test/set-builder-edit-harness.ts`, `test/set-builder-edit-key.test.ts`, `test/set-builder-edit-lights-skip.test.ts`, `test/set-builder-edit-lights.test.ts`), +337 / -89
**Reviewed against:** `docs/reviews/edit-leaves-lights/brief.md`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-31
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck on branch HEAD | `pnpm typecheck` | Pass |
| Lint on branch HEAD | `pnpm lint` | Pass |
| Stage config check on branch HEAD | `pnpm check:config` | Pass |
| Public-repo private terms and IP check | `pnpm check:private --range origin/main..HEAD` | Pass |
| Targeted edit and lights-skip suites on branch HEAD | `pnpm exec vitest run test/set-builder-edit-lights-skip.test.ts test/set-builder-edit-lights.test.ts test/set-builder-edit-key.test.ts test/set-builder-edit.test.ts` | Pass (4 files, 58 passed, 0 failed) |
| Build-set skill test suite on branch HEAD | `pnpm test:skill` | Pass (3 files, 305 passed, 0 failed) |
| Full default test suite on branch HEAD | `pnpm test` | Pass (158 files, 3664 passed, 6 skipped, 0 failed) |
| Attack 1: `--lights` succeeds on an already-lit set whose folder is unwritable (`chmod 0o555`), leaving `finished: true` stale and dropping `stillFinished` from stderr | Preserved Node repro `node docs/reviews/edit-leaves-lights/repro/lights-unrecorded-still-finished.ts` (plus same-title variant in scratch script) | **Broke** (`stillFinished` is omitted on `src/set-builder/main.ts:523`; `set-recipe.json` retains `finished: true` and old `labelled`, and a subsequent `edit --key` after reverting a Live rename skips lights and leaves Eos cue 22 mislabelled) |
| Attack 2: `--lights` fails partway (`Record_Only` rejected) on an unwritable folder (`chmod 0o555`), followed by `edit --key` | Scratch Node script running `runBuildSetCli` against fake Eos and ProPresenter | Held (`stderr` prints both `run.problem` and `stillFinished` warning the operator to run `--lights` again before an edit, matching `src/set-builder/main.ts:510` and `test/set-builder-edit-lights-skip.test.ts:184-193`) |
| Attack 3: Count Off renamed in Live after `--lights` vs before `--lights`, across pitch-shift `--key` and native-folder `--key` | Scratch Node script mutating `.als` locators and running `edit --key` for both pitch shift and native folder | Held (Live rename after `--lights` causes `--key` pitch shift to run lights; subsequent pitch shift preserves the rename and skips lights; native-folder `--key` rebuilds the library title and runs lights) |
| Attack 4: Native-folder `--key` where the native folder's title differs only in letter case (`Trust in God` vs `Trust In God`) | Scratch Node script copying a lowercase-`in` native folder and running `edit --key trust C` | Held (`isDeepStrictEqual` detects the case difference, runs lights, and updates Eos cue 22 to `Trust in God`) |
| Attack 5: `edit --swap` for itself and for a different folder sharing the same song title | Scratch Node script running `edit --swap 3 trust` and `edit --swap 3 "Other Artist"` on a lit set | Held (both preserve exact titles and order, send 0 messages to Eos and ProPresenter, and print `LIGHTS_LEFT_ALONE`) |
| Attack 6: `parseRecipe` and `unfinished` edge inputs (`finished` omitted, `true`, `false`, `null`, `0`, `1`, `"true"`, `{}`; immutability) | Scratch Node script calling `parseRecipe` and `unfinished` directly | Held (pre-change recipe without `finished` and `finished: true` both parse; all invalid `finished` values are rejected; `unfinished` does not mutate its input) |
| Attack 7: Validation failures (`edit --key` bad key, `edit --swap` unknown song), unlit set (`recipe.lights === undefined`), and `edit --cues` on a lit set (including after a Live Count Off rename) | Scratch Node script with CUES track template and unlit workspace | Held (validation failures preserve `finished: true`; unlit set prints no `LIGHTS_LEFT_ALONE` and leaves `lights` undefined; `--cues` preserves `finished: true` without printing `LIGHTS_LEFT_ALONE`, and a subsequent `--key` after a Live rename runs lights) |
| Attack 8: `--lights` usage error (exit 2), `--lights` failing before Eos writes (unknown `--playlist`), and folder becoming read-only (`0o555`) mid-run during `lightsStep` | Scratch Node script with `eos.holdReads()` to verify `finished` is cleared before Eos reads and stays absent when final write fails | Held (exit 2 leaves `finished: true` intact; pre-write failure strips `finished` so next `edit --key` runs lights; mid-run `0o555` leaves `finished` stripped so next `edit --key` runs lights) |
| Attack 9: `writeManifest` failure (`setManifest` in read-only directory) on an edit that leaves lights alone | Scratch Node script pointing `recipe.setManifest` into a `0o555` directory and running `edit --key trust B` | Held (lights are still left alone with 0 Eos messages, `LIGHTS_LEFT_ALONE` prints, `finished: true` is restored, `manifestProblem` prints on stderr, exit 1) |
| Attack 10: Duplicate song titles (`[Grace, Grace]`) and a song with no title on its Count Off (`Song 3`) | Scratch Node script testing duplicate-title `--key`/`--drop` and untitled Count Off `--key`/`--swap` | Held (duplicate titles skip on `--key` and run on `--drop`; untitled Count Off skips on pitch-shift `--key` and runs on `--swap` when library title returns) |
| Attack 11: Direct `editSet` caller contract with relative folder path, CLI with `.als` file path, and `finished: true` with `labelled: []` | Scratch Node script calling `editSet` directly and `runBuildSetCli` with `.als` path and `labelled: []` | Held (relative folder and `.als` path both skip lights cleanly; `labelled: []` with `finished: true` runs lights rather than skipping) |
| Static clearances (no changes to `lights.ts` / `propresenter.ts`, no em-dashes in shipped copy, concurrent CLI edits) | `git diff`, `git show`, `grep`, and code inspection | Cleared (3 checks cleared) |

**Overall:** Ten of eleven executed attacks and all repository checks (`pnpm typecheck`, `pnpm lint`, `pnpm check:config`, `pnpm check:private`, `pnpm test`, `pnpm test:skill`) held on HEAD `4c56d76f77b180108feb68dbdf553c830d1a69d6`. One executed attack broke: when `pnpm build-set --lights` runs on an already-lit set whose folder is unwritable (`chmod 0o555`), fails to clear `lights.finished`, succeeds against Eos, and then fails to write the updated recipe, `src/set-builder/main.ts:523` silently drops the `stillFinished` warning that `src/set-builder/main.ts:510` emits on the failure branch. Because `set-recipe.json` retains the stale `finished: true` and old `labelled`, reverting a Live Count Off rename and running `build-set edit --key` later skips the lights step and leaves Eos with the stale cue label without `--lights` ever having told the operator to run `--lights` again before an edit. Fix this MEDIUM break before merging.

## Confirmed Issues

### 1. `pnpm build-set --lights` drops the `stillFinished` warning when the step succeeds but neither recipe write can land — MEDIUM

- **Location:** `src/set-builder/main.ts:523` (paired with `src/set-builder/main.ts:489-494` and `src/set-builder/main.ts:510`)
- **Attribution:** Introduced — commit `4166298b` (`Leave the lights alone after an edit that changes no song title or order`). Confirmed via `git show 2445422409158318d43318d7e5d62ab5ecc517e0:src/set-builder/main.ts` (lines 484-504 had no `stillFinished` variable and no pre-step `finished` removal) and `git log --oneline --reverse -S'stillFinished' 2445422409158318d43318d7e5d62ab5ecc517e0..HEAD` (sole commit `4166298b`).
- **Real-world trigger:** An already-lit set whose folder is temporarily read-only or locked (the exact `chmod(folder, 0o555)` failure mode already modelled in `test/set-builder-edit-lights-skip.test.ts:154` and `:184`) has `pnpm build-set --lights` run on it after a Live Count Off rename (or a ProPresenter background / playlist / weekly show change). `--lights` updates and saves Eos, fails both recipe writes, prints only `LIGHTS_UNRECORDED`, and omits `stillFinished`. Once permissions are restored, if the user reverts the Live Count Off rename (or restores `.als` from `Backup`) and runs `pnpm build-set edit --key`, the edit sees the stale `finished: true` and matching old `labelled`, skips the lights step with exit 0, and leaves Eos with the wrong cue label. Rated MEDIUM (not HIGH) because `--lights` still exits 1 with `LIGHTS_UNRECORDED` and leaving a mismatched cue label requires the compound sequence of an unwritable folder during `--lights` plus a Live rename and subsequent revert before `edit --key`.

**Evidence** — `src/set-builder/main.ts:509-524`:
```ts
  if (run.problem !== undefined) {
    fail([run.problem, ...(stillFinished === undefined ? [] : [stillFinished])]);
  } else {
    await updateRecipe(setFolder(outRoot, date), (recipe) => ({
      ...recipe,
      lights: {
        showFolder: showDir,
        connectionsConfig: connConfig,
        ...(values.playlist === undefined ? {} : { playlist: values.playlist }),
        labelled: run.labelled,
        templateColours: run.templateColours,
        finished: true,
      },
    })).catch((error: unknown) => fail([`${LIGHTS_UNRECORDED} ${oneLine(error)}`]));
  }
```

**Failure mode** — Given a lit set (`recipe.lights = { ..., labelled: ['This Is Amazing Grace', 'Yes and Amen', 'Trust In God'], finished: true }`), rename Song 3 in Live to `3 - Count Off (Trust)`, `chmod 0o555` the set folder, and run `pnpm build-set --lights`. Line 491 catches `EACCES` into `stillFinished`, `lightsStep` succeeds and saves Eos cue 22 as `Trust`, and line 513 catches `EACCES` at line 523. Line 523 calls `fail([`${LIGHTS_UNRECORDED} ${oneLine(error)}`])`, discarding `stillFinished` even though `set-recipe.json` still holds `finished: true` and the old `labelled` list. After restoring permissions, reverting Song 3 in Live to `3 - Count Off (Trust In God)`, and running `pnpm build-set edit --key trust B`, the edit exits 0, sends 0 messages to Eos, prints `The lights were left alone...`, and leaves Eos cue 22 labelled `Trust`. Proved by execution with `node docs/reviews/edit-leaves-lights/repro/lights-unrecorded-still-finished.ts`.

**Recommended fix**
```diff
--- a/src/set-builder/main.ts
+++ b/src/set-builder/main.ts
@@ -520,7 +520,9 @@ async function lights(): Promise<void> {
         templateColours: run.templateColours,
         finished: true,
       },
-    })).catch((error: unknown) => fail([`${LIGHTS_UNRECORDED} ${oneLine(error)}`]));
+    })).catch((error: unknown) =>
+      fail([`${LIGHTS_UNRECORDED} ${oneLine(error)}`, ...(stillFinished === undefined ? [] : [stillFinished])]),
+    );
   }
 }
```

**Remediation brief**
- **Design intent:** `pnpm build-set --lights` strips `lights.finished` from `set-recipe.json` before connecting to Eos so any interrupted or unrecorded run forces the next `build-set edit` to run lights. An unwritable recipe intentionally does not block `--lights` from lighting Eos (`src/set-builder/main.ts:487-488`); instead, if stripping `finished` fails, `stillFinished` captures a warning telling the operator that the recipe still says the lights are done so `build-set edit` may leave them alone and to run `--lights` again before an edit. Whenever the command ends with `finished: true` still unrefreshed on disk (either `run.problem !== undefined` or the final `updateRecipe` throwing), `stillFinished` must be emitted on stderr. If the final `updateRecipe` succeeds, the recipe now reflects the completed run and `stillFinished` must not be printed.
- **Full surface:**
  - `src/set-builder/main.ts:523` — append `...(stillFinished === undefined ? [] : [stillFinished])` to the `fail([...])` call, matching `src/set-builder/main.ts:510`.
  - `test/set-builder-edit-lights-skip.test.ts:154-166` — extend or add a sibling test asserting that when `--lights` succeeds on an already-lit set whose folder is unwritable (`chmod 0o555`), `stderr` contains both `LIGHTS_UNRECORDED` and the `stillFinished` warning (`recipe still says the lights are done` / `Run --lights again before an edit`).
- **Must preserve:**
  - `test/set-builder-edit-lights.test.ts:144-156` (`--lights on a set whose recipe does not parse says the cues will not follow an edit, and exits 1`): asserts `lit.stderr.trim().split('\n')` has length 1 when `set-recipe.json` is invalid JSON (`recorded.ok === false`, so `stillFinished` is `undefined`).
  - `test/set-builder-edit-lights-skip.test.ts:154-166` and `test/set-builder-edit-lights-skip.test.ts:184-193`: `--lights` still connects to Eos and lights the show when `set-recipe.json` cannot be written; do not abort `--lights` on `updateRecipe` failure at line 491.
  - Mid-run read-only failure (when clearing `finished` at line 491 succeeded so `stillFinished` is `undefined`, and only line 513 failed): stderr prints only `LIGHTS_UNRECORDED`, since `finished` is already absent on disk.
  - Transient clear failure followed by successful final write at line 513: stderr stays empty and exit code is 0 because `.catch` is not entered.
- **Do not touch:**
  - `src/set-builder/main.ts:489-494` — keeping `--lights` non-blocking when clearing `finished` fails is intentional (see Dismissed Attack 2).
  - `src/set-builder/edit-set.ts:205` — swallowing a write failure when restoring `finished: true` after leaving lights alone is safe because it leaves `finished` absent so the next edit runs lights.
  - `src/set-builder/lights.ts` and `src/set-builder/propresenter.ts` — the brief forbids changes to either file.
- **Proof:** `node docs/reviews/edit-leaves-lights/repro/lights-unrecorded-still-finished.ts` (fails on HEAD `4c56d76f` because `unrecorded.stderr` omits the `stillFinished` warning; passes after the fix). Also run `pnpm exec vitest run test/set-builder-edit-lights-skip.test.ts test/set-builder-edit-lights.test.ts`.

## Reviewed and Dismissed

- held: Attack 2 (`src/set-builder/main.ts:489-494,510`, failure path): when `--lights` fails partway (`Record_Only` rejected) on a `0o555` folder, `stderr` prints both `run.problem` and `stillFinished` warning the operator to run `--lights` again before an edit, matching the branch's design and `test/set-builder-edit-lights-skip.test.ts:184-193`.
- held: Attack 3 (`src/set-builder/edit-set.ts:151-153,202-206`, Live Count Off rename promise): renaming a Count Off in Live after `--lights` makes `edit --key` (pitch shift) run lights; a second pitch shift preserves the Live rename and skips lights with 0 Eos/ProPresenter requests; switching to a native key folder rebuilds the library Count Off and runs lights to update Eos.
- held: Attack 4 (`src/set-builder/edit-set.ts:152,435-446`, edge input): a native key folder whose title differs only in letter case (`Trust in God` vs `Trust In God`) causes `isDeepStrictEqual` to return `false`, so `edit --key` runs lights and updates Eos cue 22's label to exact case.
- held: Attack 5 (`src/set-builder/edit-set.ts:151-153,202-206`, edge input and promise): `edit --swap` for the same folder and `edit --swap` for another folder with the identical song title both leave lights alone with 0 Eos/ProPresenter traffic and print `LIGHTS_LEFT_ALONE`.
- held: Attack 6 (`src/set-builder/recipe.ts:54-58,291-312`, edge inputs and backward compatibility): `parseRecipe` accepts pre-change recipes without `finished` and recipes with `finished: true`, rejects `false`/`null`/`0`/`1`/`"true"`/`{}`, and `unfinished()` returns a copy without mutating its input.
- held: Attack 7 (`src/set-builder/edit-set.ts:108-130,202-235`, failure paths and `--cues`): validation errors leave `finished: true` intact and send 0 Eos traffic; an unlit set (`recipe.lights === undefined`) prints no `LIGHTS_LEFT_ALONE` and keeps `lights` undefined; `edit --cues` on a lit set preserves `finished: true` without printing `LIGHTS_LEFT_ALONE`, and a subsequent `edit --key` after a Live rename runs lights.
- held: Attack 8 (`src/set-builder/main.ts:476-525`, failure paths): `--lights` usage errors (exit 2) occur before `updateRecipe` and leave `finished: true` intact; pre-write failures (unknown `--playlist`) strip `finished` so the next `edit --key` runs lights; when the folder is writable at start and becomes `0o555` mid-run during `lightsStep`, `finished` is already stripped before connecting to Eos so the next `edit --key` runs lights.
- held: Attack 9 (`src/set-builder/edit-set.ts:196-206`, failure path): when `writeManifest` fails on a `--key` edit of a lit set, lights are still left alone with 0 Eos messages, `LIGHTS_LEFT_ALONE` prints, `finished: true` is restored, `manifestProblem` prints on stderr, and exit code is 1.
- held: Attack 10 (`src/set-builder/edit-set.ts:151-153,245-248`, edge inputs): duplicate song titles (`[Grace, Grace]`) skip lights on `--key` and run lights on `--drop`; an untitled Count Off (`Song 3`) skips on pitch-shift `--key` and runs lights on `--swap` when the library title returns.
- held: Attack 11 (`src/set-builder/edit-set.ts:108-153`, `src/set-builder/main.ts:456-464`, caller contract): calling `editSet` directly with a relative folder path and invoking the CLI with a `.als` file path both resolve the set folder and leave lights alone cleanly; a recipe with `finished: true` and `labelled: []` runs lights rather than skipping.
- cleared: `docs/reviews/edit-leaves-lights/brief.md` scope promise ("No change to `src/set-builder/lights.ts` or `src/set-builder/propresenter.ts`"): `git diff 2445422409158318d43318d7e5d62ab5ecc517e0 -- src/set-builder/lights.ts src/set-builder/propresenter.ts` is empty.
- cleared: `.claude/rules/public-repository.md` and shipped-copy em-dash rule: `pnpm check:private --range origin/main..HEAD` passes and `git diff 2445422409158318d43318d7e5d62ab5ecc517e0 -- README.md src/` contains zero em-dashes.
- cleared: `src/set-builder/edit-set.ts:151,205` and `src/set-builder/main.ts:491` concurrent CLI runs on one set folder: `build-set edit` already replaces the set folder atomically via `replaceFolder` (`src/set-builder/build-set.ts:212`) and assumes single-writer serial CLI invocation after closing Live (`README.md:161`), so concurrent `edit` + `--lights` on one folder is outside the CLI concurrency contract.

## Verdict

1 MEDIUM break (merge blocker): Finding 1 (`src/set-builder/main.ts:523`). 0 CRITICAL, 0 HIGH, 0 LOW. Fix Finding 1 before merging.

## Remediation — 2026-12-31

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `f8033ead` pre-PR review 1 finding 1: --lights did not say the recipe still calls the lights done | red→green: `node docs/reviews/edit-leaves-lights/repro/lights-unrecorded-still-finished.ts` and `pnpm exec vitest run test/set-builder-edit-lights-skip.test.ts` (the test of a `--lights` by hand that could not touch the recipe now expects both lines and exit 1) | 0 | proved by execution |

Preserve suites after the fix: `test/set-builder-edit-lights-skip.test.ts` (9 passed) and `test/set-builder-edit-lights.test.ts` (11 passed), with `pnpm typecheck`, `pnpm lint` and `pnpm check:config` clean.

Default suite, `pnpm test --maxWorkers=2`, run twice on the same code. First pass, with the checks above running beside it: 3663 passed, 6 skipped, 1 failed, `test/propresenter-lead.test.ts > the lyric lead > measures each slide change inside a loop, the wrap included, against its beat less the lead, as outside one`, whose server had not closed after 3000 ms. That test does not use the set builder. A likely reason, not measured: the load of the checks beside it. Second pass, with none of these checks beside it: 3664 passed, 6 skipped, 0 failed.

No test covers two cases the brief lists under Must preserve: a folder that becomes read-only partway through `--lights`, and a first write that fails before a last write that works. Both hold by reading the code: the warning is set only when the first write fails, and it is printed here only when the last write fails.

### Known regressions, deferred
- None.

### Rework briefs
- None.

## Approach decisions

- The warning that the recipe still says the lights are done: added after the main problem in the same `fail` call, as the failed-step branch of `lights()` in `src/set-builder/main.ts` already does.
