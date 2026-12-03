# Pre-PR review: setlist-controller#62 Guide and cues

**Branch:** `setlist-controller-62-guide-and-cues` vs `origin/main` (merge-base `ad71c53`, "Merge pull request #52 from nick-vogel/merge-rules-reinstall-app")
**Reviewed at:** HEAD `789da18` (setlist-controller#62 E2E fix: WebKit stops loading pages after about 70 while the display is asleep) + 0 files with uncommitted changes, 0 untracked files, 107 files total, +7934 / −738
**Delta under review:** since `63a450b` (setlist-controller#62 pre-PR review 1 remediation closure table), the HEAD that `pre-pr-review-2.md` reviewed: 4 files, +149 / −2, of which 3 are code and tests (+41 / −2: `playwright.config.ts`, `e2e/browser-pages.spec.ts`, `e2e/webkit-without-window-animations.sh`) and 1 is the round 2 doc. Commits `8c6c23e` (pre-PR review 2) and `789da18`.
**Reviewed against:** epic `nick-vogel/setlist-controller#62` as round 1 distilled it; `pre-pr-review-2.md` and its Approach decisions (round 2 had no remediation); `microsoft/playwright#42385` read with `gh`, which the delta cites; `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, ADRs or plan docs. Delta-scoped (no `--fresh`).
**Date:** 2026-12-03
**Reviewer:** 1 code-review agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Lint | `pnpm lint` | pass (exit 0) |
| Private terms | `pnpm check:private`; `node scripts/check-private-terms.mjs --range origin/main..HEAD` | both pass (exit 0) |
| Em-dashes in shipped copy | `git diff 63a450b HEAD -- e2e playwright.config.ts \| grep '^+.*—'` | none added |
| The flag reaches WebKit | `pnpm exec playwright test e2e/browser-pages.spec.ts --project webkit-ipad` while sampling `ps -axww` | the Playwright binary runs as `Playwright --inspector-pipe --headless --no-startup-window -NSAutomaticWindowAnimationsEnabled NO`; the test passes (19.5 s) |
| The fix against its intent, display asleep | `pmset -g log` showed the display off since 2026-12-02 20:47 and through every run below. A detached scratch worktree at HEAD with `63a450b`'s `playwright.config.ts` (no wrapper), the same spec, removed after | red: `page.goto: Timeout 5000ms exceeded` at "Page 70". Green at HEAD. The commit's claim holds |
| Cocoa reads the setting after Playwright's arguments | the finder agent compiled a Foundation program that reads `NSAutomaticWindowAnimationsEnabled` through `NSUserDefaults`, with every argument shape Playwright 1.62.1's `defaultArgs` produces (headless, headed, persistent context, proxy flags) | `NO` in every shape, `nil` with no pair appended |
| Upstream claims in the comments | `gh issue view 42385 --repo microsoft/playwright --comments` | the display-asleep cause, the `-[NSAnimation _runBlocking]` threads and the fix bisected to WebKit build 2352 are all in the thread |
| Full e2e, display asleep | `pnpm test:e2e` at HEAD, 5-minute load 8.6 on 14 cores | 246 of 246 pass (2.7 min); `browser-pages.spec.ts` 12.9 s in WebKit, 3.8 s in Chromium. This closes round 2's "build and e2e owed" gate |
| A Mac without WebKit installed | `PLAYWRIGHT_BROWSERS_PATH` pointed at an empty folder, the spec at HEAD and at `63a450b`'s config | HEAD: "Target page, context or browser has been closed" and a bash "No such file or directory"; `63a450b`: "Executable doesn't exist" and Playwright's `pnpm exec playwright install` box. Finding 1 |
| Recommended fix for finding 1 | scratch worktree at HEAD with the fix applied, the repro, the spec with `ps` sampling, `tsc --noEmit`, `eslint playwright.config.ts`, removed after | repro green; the flag still reaches WebKit; the spec passes; typecheck and lint clean |
| Other WebKit launch sites | `git grep -il webkit`; the finder's grep for `webkit.launch`, `launchPersistentContext` and a second Playwright config | none: every spec gets its browser from the fixture, so every one runs through the wrapper |
| Whole unit suite, build | `pnpm test` not re-run: the delta touches nothing under `test/` (`vitest.config.ts` includes `test/**/*.test.ts` only) and no `src/` or `web/` file. `pnpm build` ran green inside `pnpm test:e2e` | unit suite green by round 2's record at `378a634`; build green |
| Live, AbletonOSC, Eos, ProPresenter | not run | guardrails |

**Overall:** The e2e fix does what it says. With the display asleep, WebKit without the wrapper stops at page 70 and with it opens all 100, and the whole e2e suite passes, 246 of 246, which clears the gate round 2 left. One LOW: on a Mac where WebKit is not installed yet, the failure no longer tells the reader to run `playwright install`. Nothing blocks the PR.

## Approach decisions
- Carried forward from round 2, unchanged: the order's path check judges only the sections the built set holds; a view's current highlight sets its own text colour over a skipped section's grey; the path warning names the first entry the built song cannot play; a called-back skipped section is tested as "the same as any current section"; the overlap wiring is pinned in `test/set-builder-plan-order.test.ts`.
- The WebKit display-asleep hang is avoided with a launch wrapper that adds `-NSAutomaticWindowAnimationsEnabled NO`, set as the `webkit-ipad` project's `executablePath` on a Mac only, not with a Playwright upgrade, since the upgrade downloads a browser outside the worktree (`.epic-loop/e2e/assumptions.md`). The upgrade to Playwright 1.63 or later, and the wrapper's removal, is a filed proposal (`.epic-loop/e2e/proposals.md`).
- The wrapper steps aside when the browser it would start is not installed, so Playwright's own missing-browser message shows (this round, finding 1).

## Prior-review closure
Round 2 (`pre-pr-review-2.md`, at `63a450b`) confirmed 2 findings, both LOW, and no remediation ran on them.
- **Fully fixed: 0.**
- **Partially fixed: 0.**
- **Untouched: 2.** Finding 1 (no build test of an overlap song whose order skips a section it plays) and finding 2 (comment hygiene, three entries): the delta touches neither `test/set-builder-plan-order.test.ts`, `src/set-builder/plan-order.ts` nor `src/set-builder/build-set.ts`. Both stand as round 2 wrote them. Round 1's ten open LOWs (findings 3 to 12) and its Needs Further Investigation A stand too.
- Round 2's gate, `pnpm build` and `pnpm test:e2e` before the PR, is met at `789da18` (above).
- No prior finding was resolved only by editing a comment or a doc.

## Confirmed Issues
### 1. On a Mac without WebKit installed, the e2e run no longer says to run `playwright install` — LOW
- **Location:** `playwright.config.ts:10-14`, `e2e/webkit-without-window-animations.sh:6`
- **Attribution:** introduced by `789da18`. At `63a450b` the `webkit-ipad` project sets no `executablePath` (`git show 63a450b:playwright.config.ts`), so Playwright resolves the browser itself and, when it is missing, throws its "Executable doesn't exist" error with the `pnpm exec playwright install` box. With a custom `executablePath`, Playwright only checks that the wrapper exists, and the wrapper then fails to `exec` the missing `pw_run.sh`.
- **Real-world trigger:** a Mac that has not run `pnpm exec playwright install webkit chromium` (`README.md:204`), or the Playwright upgrade the filed proposal asks for, after `pnpm up @playwright/test` and before the new browsers are downloaded. The run fails at the first WebKit test with a closed-browser error; the browser log does name the missing `pw_run.sh` path, so a careful reader can work it out. No user path (the e2e suite is a developer tool), so LOW.

**Evidence**
```ts
function webkitLaunchOptions(): LaunchOptions {
  if (process.platform !== 'darwin') return {};
  process.env.SETLIST_E2E_WEBKIT = webkit.executablePath();
  return { executablePath: fileURLToPath(new URL('e2e/webkit-without-window-animations.sh', import.meta.url)) };
}
```
**Failure mode** — `PLAYWRIGHT_BROWSERS_PATH` at an empty folder: at HEAD, `browserType.launch: Target page, context or browser has been closed` and `webkit-without-window-animations.sh: line 6: .../webkit-2336/pw_run.sh: No such file or directory`, exit 126, and no install hint; at `63a450b`'s config, `browserType.launch: Executable doesn't exist at .../webkit-2336/pw_run.sh` and the box naming `pnpm exec playwright install`. Proved by `docs/reviews/setlist-controller-62/repro/review-3-missing-webkit-hint.sh`, red at HEAD.
**Recommended fix**
```diff
+import { existsSync } from 'node:fs';
 import { fileURLToPath } from 'node:url';
 import { defineConfig, devices, webkit, type LaunchOptions } from '@playwright/test';
@@
 function webkitLaunchOptions(): LaunchOptions {
   if (process.platform !== 'darwin') return {};
-  process.env.SETLIST_E2E_WEBKIT = webkit.executablePath();
+  const installed = webkit.executablePath();
+  if (!existsSync(installed)) return {};
+  process.env.SETLIST_E2E_WEBKIT = installed;
   return { executablePath: fileURLToPath(new URL('e2e/webkit-without-window-animations.sh', import.meta.url)) };
 }
```
**Remediation brief**
- **Design intent:** on a Mac, the `webkit-ipad` project starts WebKit through `e2e/webkit-without-window-animations.sh`, which `exec`s the browser named in `SETLIST_E2E_WEBKIT` with Playwright's arguments plus `-NSAutomaticWindowAnimationsEnabled NO`, because Playwright 1.62's WebKit (build 2336) otherwise wedges after about 70 pages while the display is asleep (microsoft/playwright#42385). The config is evaluated in the runner and in each worker, and the browser launches in the worker with `process.env`, so the env var set at config load reaches the wrapper. When the browser is not installed, there is nothing for the wrapper to start, and the right outcome is Playwright's own missing-browser error, which it gives only when no `executablePath` is set.
- **Full surface:** `playwright.config.ts:1` (the `existsSync` import) and `:10-14` (`webkitLaunchOptions`). Nothing else sets `executablePath` or launches WebKit (`git grep -il webkit` gives the config, the wrapper, the two specs that name it in text, `test/hold-to-stop.test.ts`, `web/src/styles.css` and `README.md`, none of which launches a browser). The wrapper script needs no change.
- **Must preserve:** the platform check stays first, so a Linux load of the config never calls `webkit.executablePath()`. With WebKit installed, the Playwright process still runs with `-NSAutomaticWindowAnimationsEnabled NO` (check with `ps -axww -o command= | grep 'Playwright.app/Contents/MacOS/Playwright'` during a run) and `e2e/browser-pages.spec.ts` passes in both projects. `pnpm test:e2e` stays 246 of 246.
- **The fix's own failure:** when `existsSync` is true but the browser cannot start (a damaged install), the wrapper still runs and Playwright's browser log still carries the wrapper's stderr, as at HEAD. When it is false, Playwright launches nothing and throws its own error, so no run can hang on this path.
- **Do not touch:** the wrapper's argument order (Reviewed and Dismissed, first bullet) and the Chromium project.
- **Proof:** `bash docs/reviews/setlist-controller-62/repro/review-3-missing-webkit-hint.sh` from the repo root: exit 1 at HEAD, exit 0 with the fix (both executed in this review, the fix in a scratch worktree). Then `pnpm exec playwright test e2e/browser-pages.spec.ts --project webkit-ipad`, green, with the `ps` check above showing the flag. The repro is the test for the missing-browser branch; the e2e suite has no harness that runs Playwright inside Playwright, and adding one is out of proportion for a developer-tool message.

## Needs Further Investigation
### A. The hundred-page test may time out under heavy load — confirm by timing it at a load above the core count
`e2e/browser-pages.spec.ts:9` runs under the default 30 s test timeout (the config sets none). It took 19.5 s alone in WebKit and 12.9 s inside the full run, at 5-minute loads of 7 to 9 on 14 cores. The run's flake record (`.epic-loop/flakes/proposals.md`) shows other tests timing out at 5-minute loads of 9 to 18, so this one could too. To confirm: time `pnpm exec playwright test e2e/browser-pages.spec.ts --project webkit-ipad --repeat-each 3` while the 5-minute load is above 14. A failure there makes the fix a `test.setTimeout` sized for 100 pages in the spec (each `page.goto` keeps its own 5 s limit, so a real hang still fails fast), not a retry.

## Reviewed and Dismissed
- The setting appended after Playwright's own arguments not being read — Cocoa reads a `-Key value` pair anywhere in argv; the finder's Foundation program read `NO` in every argument shape Playwright 1.62.1 produces, and `ps` shows it on the real process.
- `SETLIST_E2E_WEBKIT` not reaching the process that launches the browser — the config runs in each worker too, workers fork after the runner loads it, and Playwright passes `process.env` when `launchOptions.env` is unset; the green run with the flag in `ps` confirms it.
- The wrapper run with `SETLIST_E2E_WEBKIT` unset fails with `exec: : not found` — only a hand run of the script reaches it; the config always sets the variable before it returns the wrapper.
- A persistent context opening the trailing `NO` as its first page — unverified, and no spec uses `launchPersistentContext`; every launch passes `--no-startup-window`.
- Paths with spaces — both `"$SETLIST_E2E_WEBKIT"` and `"$@"` are quoted, and Playwright spawns without a shell.
- `data:` URLs in the spec where the night failures were HTTP navigations — the spec goes red at page 70 without the wrapper, so `data:` reproduces the hang.
- "fixed from WebKit build 2352" in the config comment — the upstream thread bisects the fix to 2352.
- No test of the non-Mac branch — a one-line early return that CI never evaluates (CI runs no e2e), and every e2e run is on a Mac.

## Minor / nits
- `e2e/browser-pages.spec.ts` runs in `chromium-android` too (3.8 s), where it proves nothing about a WebKit-only hang; `test.skip(browserName !== 'webkit', 'the hang is WebKit-only (microsoft/playwright#42385)')` would say so. The config's "Every spec runs in both" is the repo's rule, so this is a choice, not a defect.
- `playwright.config.ts:8-9` "a run at night failed at the 70th page or so, whichever test that was (e2e/browser-pages.spec.ts)" reads as if the spec were the test that failed; the pointer belongs after a sentence such as "The spec e2e/browser-pages.spec.ts proves it." The spec's own comment repeats most of the config's story.
- The test name says what it does but not the condition that gives it meaning (WebKit, display asleep); its comment states that limit ("With the display awake it passes either way"), which is what `tests-state-a-rule` asks.

## Test quality
Tests added in the delta: 1 (`e2e/browser-pages.spec.ts`) · green against the code before the change: 0 in WebKit with the display asleep (red at page 70 with `63a450b`'s config, executed), green in Chromium and green in WebKit with the display awake, as its comment says · tautology shapes found: 0 · missing coverage: the missing-browser branch of finding 1, covered by its repro rather than the suite.

## Before opening the PR
- **CI readiness:** lint, typecheck and private terms pass at HEAD; `pnpm test:e2e` 246 of 246 and `pnpm build` green at HEAD; the unit suite green by round 2's record, untouched since. CI does not run e2e, and the new shell script is not linted (ESLint covers `js`, `ts` and `tsx`).
- **Commit hygiene:** commit this doc and its repro; nothing to drop. Run `node scripts/check-private-terms.mjs --range origin/main..HEAD` again after any further commit, and `--stdin` on the PR title and body.
- **Likely reviewer asks:** why a wrapper rather than a Playwright upgrade (the guardrail on downloads outside the worktree, and the filed upgrade proposal); round 1's notes stand (the AbletonOSC local patch and the CUES track as manual steps in `docs/install.md`, the early-slide removal moved to #64, the deferred proposals and the open LOWs in the PR body).

## Verdict
Ready with follow-ups. Nothing blocks the PR: the delta's e2e fix is proved against its intent with the display asleep, and the full e2e suite passes, which met round 2's gate. The one new LOW (the lost install hint) can ride along or ship as a follow-up with round 2's two LOWs and round 1's ten. The confirmed list went from 12 to 2 to 1, and this round's one is developer tooling, not app behaviour: the branch has converged.
