# Pre-PR review: setlist-controller#54 Run production from a release copy, not the dev checkout

**Branch:** `setlist-controller-54-release-copy` vs `origin/main` (merge-base `17f0ccc`, "Merge pull request #92 from nick-vogel/setlist-controller-67-feature-flags-per-ticket-flow")
**Reviewed at:** HEAD `d332cca` (setlist-controller#54 Rewrap the merge rules' after-the-merge item to 120 columns) + 0 files with uncommitted changes, 0 untracked files, 14 files total, +460 / −136
**Reviewed against:** issue `nick-vogel/setlist-controller#54`, `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/`. No `CONTEXT.md`, ADRs, plan docs, or prior review docs exist for this issue.
**Date:** 2026-12-03
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `vite`, `vitest`) |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Lint | `pnpm lint` | pass (exit 0) |
| Unit & script suites | `pnpm test` | pass: 123 files, 3764 passed, 6 skipped |
| Build | `pnpm build` | pass (exit 0; `dist/web` built in 90ms) |
| Private terms & commit metadata | `pnpm check:private`, `pnpm check:private --range 17f0ccc..HEAD`, `git log --format` | pass (exit 0 both); all 5 commits authored and committed by the GitHub noreply address |
| Real archive build & symlinked start | `git archive --format=tar HEAD \| tar -x` into `mktemp -d`, `pnpm install --frozen-lockfile --prefer-offline && pnpm build`, invoked `src/launcher/main.ts` and `src/server/main.ts` via a `current` symlink | pass: install (926ms) and vite build (279ms) succeed with no `.git`, `dist/web` and `config/slide-timing.json` present, both entry points load and exit with expected usage errors |
| macOS `ls -t` subsecond ordering | Created three 40-char SHA directories 50ms apart in `mktemp -d` and ran `/bin/ls -t` | pass: macOS APFS `/bin/ls -t` orders by subsecond mtime even within the same whole second |
| macOS bash `trap cleanup EXIT` on signals | Sent `SIGTERM` and `SIGINT` to `/usr/bin/env bash` (3.2.57) running `trap cleanup EXIT` in `mktemp -d` | pass: both signals invoked `cleanup` and deleted the temporary folder |
| Native addon ABI across Node switches | Read `node_modules/@julusian/midi/package.json` and `src/server/native-loaders.ts` | pass: `@julusian/midi` uses `node-addon-api` and `pkg-prebuilds` (N-API), so reusing a release across Node switches does not break ABI |
| Whole-surface path & doc audit | `git grep` across `src/`, `scripts/`, `docs/`, `README.md` for `serverJob`, `appletSource`, `import.meta.dirname`, `process.cwd`, `dist/web`, `config/`, `slide-timing` | confirmed no other `src/server/` or `src/launcher/` file reads from the checkout; found unupdated slide-timing Refresh claims in `docs/install.md:367`, `src/server/slide-timing.ts:45-46`, and `README.md:59` (Finding 1) |
| Tautology audit (base-checkout execution) | Not run in a scratch worktree | non-Claude runs keep `git worktree add` out of the run; inspected each new/changed test against `git show 17f0ccc:<path>` and audited all tautology shapes statically (see Test quality) |
| E2E suite | `pnpm test:e2e` — not run | branch touches no browser/UI code; unit, script, and build checks cover the full surface |
| Stage MacBook install check | Not run | Nick's manual acceptance step on the stage MacBook after merge (issue #54 last "Done when" bullet) |

**Overall:** The core release-copy implementation is solid: `scripts/install-launcher.sh` refuses dirty trees, unreachable `origin`, non-`origin/main` commits, linked worktrees, and non-git copies before touching the install; builds atomically in a temp folder via `git archive`, `pnpm install --frozen-lockfile`, and `pnpm build`; swaps `releases/current` atomically; prunes safely while keeping `KEEP_RELEASES` (5) and never pruning `current`; and points the Production job and applet at `releases/current` while keeping Dev on the checkout. All 123 test suites, typecheck, lint, build, private-terms checks, and a live `git archive` build pass. No CRITICAL or HIGH issues were found. Fix Finding 1 (MEDIUM — the contradictory slide-timing Refresh wording left behind by `575f04b`) before opening the PR; Findings 2 and 3 are LOW cleanup items that can land alongside it.

## Approach decisions
- Release build and swap: build `git archive` of `HEAD` in `mktemp -d "$RELEASES/.build.XXXXXX"`, run `pnpm install --frozen-lockfile && pnpm build` before `stop_job`, rename only on success to `$RELEASES/$SHA`, then `touch "$RELEASE"` and atomically replace `$CURRENT` via `ln -sfh "$SHA" "$RELEASES/.current.next"` + `mv -fh`. Reuse an existing `$RELEASES/$SHA` without rebuilding.
- Release pruning: keep `KEEP_RELEASES=5` newest releases by mtime (`ls -t "$RELEASES"`), starting with `KEPT=1` and skipping `$SHA` unconditionally so `current` is never deleted even if the system clock moves backwards.
- Slide timing file lifecycle: the server reads `config/slide-timing.json` relative to `import.meta.dirname` on every Refresh, so editing the checkout's file takes effect on Refresh for Dev alone; on Production, a change reaches the stage only through a merge to `main` and a new install.

## Confirmed Issues
### 1. Slide-timing docs and comment still claim edits take effect on Refresh with no restart — MEDIUM
- **Location:** `docs/install.md:367`, `src/server/slide-timing.ts:45-46`, `README.md:59`
- **Attribution:** pre-existing, exposed by `96da869` (`setlist-controller#54 Run production from a release copy of main`) and partially fixed by `575f04b` (`setlist-controller#54 code review 2`). `git show 17f0ccc:docs/install.md` (`:353`), `git show 17f0ccc:src/server/slide-timing.ts` (`:44-45`), and `git show 17f0ccc:README.md` (`:59`) held the unconditional Refresh claim when Production ran from the checkout. Commit `575f04b` updated `docs/install.md:342`, `src/server/slide-timing.ts:7-9`, and `src/server/start-up.ts:66` to say Production reads its release's copy and checkout edits reach the stage only through a merge to `main` and an install, but left the closing paragraph of the same doc section, the closing paragraph of the same comment block, and the README sentence unchanged.
- **Real-world trigger:** During Saturday rehearsal on the stage MacBook running Production, Nick checks the end of `docs/install.md` section 7 ("The slide timing file"), edits `config/slide-timing.json` in the checkout trusting "After you change it, press Refresh: no restart is needed", presses Refresh, and sees no change — and the uncommitted edit then blocks `scripts/install-launcher.sh`.
**Evidence** —
`docs/install.md:367`:
```markdown
The server reads the slide timing file with the set and the presentations, and again on every Refresh. After you change it, press Refresh: no restart is needed.
```
`src/server/slide-timing.ts:45-46`:
```ts
// The file is read with the set and the presentations, on each ProPresenter check, so on Refresh too,
// and an edit takes effect from the next Refresh with nothing to restart.
```
`README.md:59` (excerpt):
```markdown
The server reads the file with the set and the presentations, and again on Refresh, so an edit takes effect from the next Refresh with nothing to restart, and a missing file means no exceptions (docs/install.md, section 7).
```
**Failure mode** — `docs/install.md:367` directly contradicts `docs/install.md:342` ("An edit to the checkout's file reaches the stage only once it is merged to `main` and installed") within the same subsection; `src/server/slide-timing.ts:45-46` directly contradicts `src/server/slide-timing.ts:7-9` within the same header comment; and `README.md:59` still states the old checkout-only lifecycle unconditionally. Violates `whole-surface-of-a-change` and `comments-must-be-load-bearing`.
**Recommended fix** —
```diff
--- a/docs/install.md
+++ b/docs/install.md
@@ -364,4 +364,4 @@
 
 The check also notes each unnamed group with words that no section reaches, such as "Holy Forever: unnamed group 12 (2 slides), no section shows it", with the position to give an entry's `group`.
 
-The server reads the slide timing file with the set and the presentations, and again on every Refresh. After you change it, press Refresh: no restart is needed.
+The server reads the slide timing file with the set and the presentations, and again on every Refresh. On Dev, after you change the checkout's file, press Refresh with no restart; on Production, a change reaches the stage only once it is merged to `main` and installed (section 4).
--- a/src/server/slide-timing.ts
+++ b/src/server/slide-timing.ts
@@ -42,5 +42,6 @@
 // libraries, under the name rule: a title that matches neither is a problem, as a typo is, whether or
 // not the song it misspells plays this week.
 //
-// The file is read with the set and the presentations, on each ProPresenter check, so on Refresh too,
-// and an edit takes effect from the next Refresh with nothing to restart.
+// The file is read with the set and the presentations, on each ProPresenter check, so on Refresh too:
+// an edit to the copy the server runs takes effect from the next Refresh with nothing to restart (for
+// Production, a change reaches the stage only through a merge to main and an install).
--- a/README.md
+++ b/README.md
@@ -56,4 +56,4 @@
-The server reads the file with the set and the presentations, and again on Refresh, so an edit takes effect from the next Refresh with nothing to restart, and a missing file means no exceptions (docs/install.md, section 7).
+The server reads the file from the copy it runs with the set and the presentations, and again on Refresh, so on Dev an edit in the checkout takes effect from the next Refresh with nothing to restart while on Production a change reaches the stage only through a merge to `main` and an install, and a missing file means no exceptions (docs/install.md, section 7).
```
*(In `README.md:59`, replace only that sentence inside the single long paragraph.)*
**Remediation brief**
- **Design intent:** `src/server/start-up.ts:67` resolves `config/slide-timing.json` relative to `import.meta.dirname` and hands that path to `proPresenterKind`, which re-reads it on every check and Refresh. For Dev (which runs from the checkout), editing the checkout's file takes effect on Refresh with no restart; for Production (which runs from `releases/<sha>`), the release copy is immutable and a change reaches the stage only through a merge to `main` and a new install.
- **Full surface:** `docs/install.md:367`, `src/server/slide-timing.ts:45-46`, and the slide-timing sentence in `README.md:59`. Already updated and consistent: `docs/install.md:342`, `src/server/slide-timing.ts:6-9`, and `src/server/start-up.ts:66`.
- **Must preserve:** the factual statement that the server re-reads the slide timing file on every Refresh (which remains true for the copy it runs and for Dev edits); 120-column wrapping in `src/server/slide-timing.ts`; existing README/doc tests (`test/readme.test.ts`, `test/readme-propresenter.test.ts`, `test/conflict-markers.test.ts`).
- **Do not touch:** `src/server/start-up.ts:67` (path resolution is correct); `docs/install.md:342` and `src/server/slide-timing.ts:6-9` (already updated in `575f04b`).
- **Proof:** `git grep -n 'with nothing to restart\|no restart is needed' docs/install.md src/server/slide-timing.ts README.md` shows every hit qualifies Dev vs Production, and `pnpm lint && pnpm typecheck && pnpm exec vitest run test/readme.test.ts test/readme-propresenter.test.ts test/conflict-markers.test.ts && pnpm check:private` passes.

### 2. Branch-switch isolation test names the applet in its title but never asserts on it — LOW
- **Location:** `test/server-job.test.ts:263-280`
- **Attribution:** introduced by `96da869` (`setlist-controller#54 Run production from a release copy of main`), verified via `git log --oneline --reverse -S'and the applet run as they were' 17f0ccc..HEAD`.
- **Real-world trigger:** none for a user today, because the applet's path to `releases/current/src/launcher/main.ts` is checked by `test/server-job.test.ts:217` and `:467`. A maintainer reading `:263`'s title expects this test to catch an applet regression on checkout switches, when it currently does not check the applet at all.
**Evidence** —
```ts
  it('leaves releases/current and what the Production job and the applet run as they were, after a branch switch and a build in the checkout', async ({ onTestFinished }) => {
    ...
    expect(readFileSync(join(scratch.checkout, 'dist/web/index.html'), 'utf8')).toContain(scratch.checkout);
    expect(await tree(current)).toStrictEqual(before);
    expect(realpathSync(production.WorkingDirectory as string)).toBe(join(realpathSync(releases(rig.home)), scratch.first));
    expect((production.ProgramArguments as string[])[1]).toBe(join(production.WorkingDirectory as string, 'src/server/main.ts'));
  });
```
**Failure mode** — violates `tests-state-a-rule` ("Its name says which rule"): the test name claims it checks "what the Production job and the applet run" after the branch switch and build, while the body checks only `releases/current` and `production.plist`.
**Recommended fix** —
```diff
--- a/test/server-job.test.ts
+++ b/test/server-job.test.ts
@@ -277,4 +277,5 @@
     expect(await tree(current)).toStrictEqual(before);
     expect(realpathSync(production.WorkingDirectory as string)).toBe(join(realpathSync(releases(rig.home)), scratch.first));
     expect((production.ProgramArguments as string[])[1]).toBe(join(production.WorkingDirectory as string, 'src/server/main.ts'));
+    expect(appletText(rig.home)).toContain(`"${join(releases(rig.home), 'current/src/launcher/main.ts')}"`);
   });
```
**Remediation brief**
- **Design intent:** The isolation test verifies issue #54's core invariant: switching branches and running `pnpm build` in the main checkout leaves `releases/current`, the Production launchd job, and the compiled applet pointing at and serving the installed release.
- **Full surface:** `test/server-job.test.ts:263-280`. `appletText` (`:114`) and `releases` (`:106`) are already in scope.
- **Must preserve:** all existing assertions in `test/server-job.test.ts:276-279`, and the rest of the `the install and uninstall scripts` suite.
- **Do not touch:** `test/server-job.test.ts:217` and `:467` (those test the initial install and post-worktree-refusal install).
- **Proof:** `pnpm exec vitest run test/server-job.test.ts` passes, and temporarily pointing `src/install/applet.ts:36` at the checkout turns `:263` red.

### 3. Comment hygiene — LOW (aggregated)
- `docs/install.md:94` — `Run the install script again after you switch Node installs (for example from Homebrew to nvm), or after you move the repository, or the app keeps pointing at the old ones and the server does not start.` → `Run the install script again after you switch Node installs (for example from Homebrew to nvm), or after you move the repository, or the jobs and the app keep pointing at the old node (and the Dev job at the old folder) and the server does not start.`

## Needs Further Investigation
None.

## Reviewed and Dismissed
- Real `git archive` + `pnpm install --frozen-lockfile` + `pnpm build` without `.git` — verified by execution in `mktemp -d`; install and vite build succeed cleanly and both `src/launcher/main.ts` and `src/server/main.ts` start through a `current` symlink.
- `ls -t "$RELEASES"` tie-breaking on macOS APFS — verified `/bin/ls -t` sorts with subsecond mtime precision even within the same whole second.
- `trap cleanup EXIT` on `SIGINT` / `SIGTERM` in macOS bash 3.2.57 — verified both signals trigger `cleanup` and remove temporary build folders.
- `git fetch --quiet origin main` updating `origin/main` — standard `remote.origin.fetch` maps `refs/heads/*:refs/remotes/origin/*`, and `test/server-job.test.ts:329-333` proves the script's fetch updates `origin/main` after a direct path push.
- Reusing a cached release after switching Node installs — `@julusian/midi` uses `node-addon-api` and `pkg-prebuilds` (N-API), so reusing a release's `node_modules` across Node installs stays ABI-compatible.
- `docs/merge-rules.md:21` keeping `pnpm install --frozen-lockfile` in the main checkout before `scripts/install-launcher.sh` — keeps the main checkout's `node_modules` current for `pnpm build-set`, `pnpm dev`, `pnpm test`, and the Dev job, and `node_modules` is gitignored so it does not dirty the working tree.
- `scripts/install-launcher.sh:80` calling `stop_job || true` after the temp build rather than before — satisfies both issue #54 decisions ("stops the job before it changes anything" and "a failed build leaves `current` and the running install as they were").
- `scripts/install-launcher.sh:61` creating `$RELEASES` before a build that might fail on a first-time install — required so `mktemp -d "$RELEASES/.build.XXXXXX"` sits on the same filesystem for an atomic `mv`; an empty `releases/` folder is harmless.
- `test/server-job.test.ts:248-259` overlapping `:211-213` — pre-existing regression test for the 29 November service incident (`tests-state-a-rule` requires keeping live-incident tests).

## Minor / nits
- `scripts/install-launcher.sh:99`: `for NAME in $(ls -t "$RELEASES")` uses unquoted command substitution; `while IFS= read -r NAME; do ... done < <(ls -t "$RELEASES")` avoids word-splitting and globbing if a stray filename ever appeared in `releases/`.
- `scripts/install-launcher.sh:20`: a copy without `.git` placed inside a gitignored subdirectory of another git repository walks up to the parent `.git` rather than tripping the "not a git checkout" refusal; comparing `git rev-parse --show-toplevel` against `pwd -P` would close that edge case, though it is not attainable on the stage MacBook's clone.
- `test/server-job.test.ts:240`: `new RegExp(\`^built from ${releases(rig.home)}/\`)` interpolates a raw path into a regular expression; `.startsWith(\`built from ${releases(rig.home)}/\`)` avoids breaking if the checkout path ever contains regex metacharacters (`+`, `(`, `[`).
- `scripts/install-launcher.sh:72`: on the first upgrade from a pre-#54 install where `releases/current` does not exist yet, a failed build reports "the app still runs no release" even though the prior install still points at the checkout.

## Test quality
tests added: 11 (1 unit test in `the launchd job` + 10 install-script tests in `the install and uninstall scripts`; 7 existing tests updated for the release copy) · green against `$BASE`: not executed in a scratch worktree (non-Claude runs exclude `git worktree add`); static comparison against `git show 17f0ccc:<path>` confirms all 11 new tests assert behaviours absent at `$BASE` · tautology shapes found: 0 · 1 title-vs-assertion mismatch (Finding 2: `test/server-job.test.ts:263` names the applet in its title without asserting on it).

## Before opening the PR
- **CI readiness:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (123 files, 3764 passed, 6 skipped), `pnpm build`, and `pnpm check:private` (tree and `17f0ccc..HEAD`) all pass.
- **Commit hygiene:** working tree is clean on `d332cca`; every commit carries the GitHub noreply author/committer address. Commit the review doc and any remediation commits before opening the PR.
- **Likely reviewer asks:** Nick's manual acceptance test on the stage MacBook after merge (install from `main`, open the app with Production, confirm the setup screen loads and `ps` + server log show `releases/current`).

## Verdict
**Ready with follow-ups** — no CRITICAL or HIGH defects. Gate before opening the PR: fix **Finding 1 (MEDIUM)** so `docs/install.md:367`, `src/server/slide-timing.ts:45-46`, and `README.md:59` match the release-copy lifecycle introduced in `575f04b`. Findings **2 (LOW)** and **3 (LOW)** are small enough to include in the same remediation pass or defer as follow-ups.

## Remediation, 2026-12-03
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `c2d7cbe` pre-PR review 1 finding 1: slide timing docs promised Refresh picks up checkout edits on Production | `git grep` before: three unqualified Refresh claims; after: each names Dev and Production. `pnpm lint`, `pnpm typecheck`, readme, readme-propresenter, conflict-markers and propresenter suites (392 tests) and `pnpm check:private` green | 2 (the Production constraint in `slide-timing.ts`'s header, which the code cannot express) | proved by execution |
| 2 (LOW) | deferred | | | LOW tail, not requested |
| 3 (LOW) | deferred | | | LOW tail, not requested |

### Known regressions, deferred
- None.

### Rework briefs
- None.

Approach decision added this round: every statement that an edit to `config/slide-timing.json` takes effect on Refresh names Dev (the checkout) and Production (its release, changed only through a merge to `main` and an install), in the wording 575f04b used for the same section.
