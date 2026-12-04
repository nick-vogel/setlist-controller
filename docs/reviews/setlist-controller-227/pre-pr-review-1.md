# Pre-PR review: setlist-controller#227 CI finishes in 2 to 3 minutes

**Branch:** `setlist-controller-227-ci-shards` vs `origin/main` (merge-base `f2a608e`, "Merge pull request #226 from nick-vogel/setlist-controller-104-lights-pick-restart")
**Reviewed at:** HEAD `1cad780` (setlist-controller#227 Drop the blank lines the Result alias left) + 0 files with uncommitted changes, 0 untracked files, 38 files total against `f2a608e`, +3912 / −3334. 15 commits.
**Reviewed against:** issue not read: no network; judged against commit messages (`f2a608e..1cad780`), `docs/HANDOFF-setlist-controller-227.md`, `docs/merge-rules.md`, `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/` (`comments-must-be-load-bearing`, `tests-state-a-rule`, `leave-the-code-better`, `tests-can-go-red`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`). Fresh full review (`--fresh`).
**Date:** 2026-12-04
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon (High)) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Lint | `pnpm lint` at `1cad780` | pass (0 errors, 0 warnings) |
| Typecheck | `pnpm typecheck` at `1cad780` | pass |
| Build | `pnpm build` at `1cad780` | pass (`dist/web` built in 86 ms) |
| Config check | `pnpm check:config` at `1cad780` | pass (`connections-production.json`, `connections-dev.json`, `pedal.json`) |
| Private terms check | `pnpm check:private --range origin/main..HEAD` | not run: sandbox blocks reading `/Users/nick/.config/setlist-controller/private-terms.txt` (`EPERM`). Manual check of all 15 commit authors/committers (`139508085+nick-vogel@users.noreply.github.com`) and added lines found no private terms, host names, or personal paths |
| Shard plan unit suite | `pnpm exec vitest run test/shard-plan.test.ts` at `1cad780` | pass (7/7) |
| Vitest `ShardSequencer` integration | `pnpm exec vitest run --shard=1/2` and `--shard=2/2` over 6 test files (`shard-plan`, `bar-grid`, `bar-seek`, `battery`, `chart`, `chart-blocks`), plus direct `ShardSequencer.shard()` across all 154 `test/*.test.ts` files for shards `1/6`..`6/6` | pass: Vitest invoked `ShardSequencer` and split by `test/shard-timings.json` (1 slow file in shard 1, 5 fast files in shard 2, 54/54 passed on shard 2); direct 6-shard split partitioned all 154 files disjointly (`[43, 17, 17, 42, 17, 18]`, total 154, unique 154, shard sums 208.7–208.8 s) |
| `scripts/shard-timings.mjs` CLI | Vitest JSON report written to a temp folder via `--reporter=default --reporter=json --outputFile.json=...`, then `node scripts/shard-timings.mjs <report> --out <out>` plus error cases (no args, 2 files without `--merge`, `--merge` with `--out`, unknown option `--bogus`) | pass: parses real Vitest 5 JSON report and writes sorted JSON; exits 2 on every bad invocation |
| `test/shard-timings.json` coverage | Node check of `Object.keys(timings)` against `test/*.test.ts` on disk | pass: 154 entries, 154 test files on disk, 0 missing, 0 extra, sorted by path |
| Converted CLI test suites (non-network) | `pnpm exec vitest run test/lateness-command.test.ts test/set-builder-command.test.ts test/set-builder-skeleton.test.ts test/set-builder-weekly-show.test.ts` | non-network cases pass (`lateness-command`, `set-builder-command`, 25/28 of `set-builder-skeleton`, 29/31 of `set-builder-weekly-show`); the 5 `--plan` cases failed on sandbox localhost HTTP restriction |
| `test/package-script.test.ts` | `pnpm exec vitest run test/package-script.test.ts` | 1/3 passed (`scriptEntry` refusal); the 2 `pnpm` comparison cases failed only because sandbox `pnpm` emits two `EPERM` warnings reading `~/.npmrc` and `~/Library/Preferences/pnpm/rc` to stderr, while exit code, stdout, and command stderr matched identically |
| Full `pnpm test` and localhost socket suites (`contract-*`, `set-builder-lights-*`, `set-builder-edit*`, `set-builder-plan*`, `build-set-skill*`, `set-builder-charts`) | attempted `pnpm test` and `test/contract-playback.test.ts` | not run to completion: sandbox blocks localhost TCP/UDP sockets (`EPERM 127.0.0.1`), timing out fake Live / Eos / ProPresenter / Planning Center suites |
| Split integrity (`contract.test.ts` and `set-builder-lights.test.ts`) | Scripted diff of all `it`/`it.each` titles and non-import lines between `git show f2a608e:test/contract.test.ts` and the 4 `test/contract-*.test.ts` files + `test/contract-harness.ts`, and between `git show f2a608e:test/set-builder-lights.test.ts` and the 4 `test/set-builder-lights-*.test.ts` files + `test/set-builder-lights-harness.ts` | pass: `contract` 29 -> 29 (0 missing, 0 duplicated); `set-builder-lights` 82 -> 83 (0 missing, 0 duplicated, +1 new 500 ms key-gap test in `9e4fb3f`); 0 unused exports in either harness |
| Base-checkout tautology oracle | not run | non-Claude review rule forbids `git worktree add`; every added test was audited statically and against `planShards` / `scriptEntry` / `eosLimits` mutants instead |
| Playwright (`pnpm test:e2e`) | not run | sandbox blocks local server sockets; branch touches no `web/`, `e2e/`, or server runtime code |

**Overall:** The sharding pipeline, GitHub Actions gate job, `EOS_KEY_GAP_MS` override, `package-script` runner, and both four-way test splits hold up cleanly: every test file on disk is accounted for in `test/shard-timings.json`, the 6 shards partition all 154 test files disjointly and evenly (208.7–208.8 s each), all 29 contract tests and all 82 lights tests survived their splits intact (plus the new 500 ms key-gap guard), and lint, typecheck, config check, and build are all green. This review found no CRITICAL, no HIGH, and no MEDIUM defects. Three LOW findings remain, all test-file hygiene left behind by the splits and review-fix passes: one redundant direct `runScript` call, two inline result types where `ScriptResult` was introduced, and two comment-hygiene entries.

## Approach decisions
- Shards are split by recorded CI durations (`test/shard-timings.json`, updated by `scripts/shard-timings.mjs --merge` from shard artifacts) via `test/shard-sequencer.ts` and `test/shard-plan.ts`, with a separate `static` job and an `always()` gate job keeping the exact ruleset check name `Lint, type check, test and build` (`docs/merge-rules.md`).
- `build-set` and `lateness` tests run their `package.json` entry directly under `node` through `test/package-script.ts` (`runScript` / `outputOf` / `ScriptResult`) with `npm_lifecycle_event` and `INIT_CWD` set; tests that exercise pnpm scripts or builds themselves (`check-config`, `package-script`, `server-job`, `server-scripts`) keep spawning `pnpm`.
- `EOS_KEY_GAP_MS` mirrors `EOS_SETTLE_MS` and `PROPRESENTER_AGAIN_MS` via `nonNegative()` in `src/set-builder/main.ts`, defaulting to `EOS_LIMITS.keyGapMs` (`500`), and one dedicated test (`test/set-builder-lights-first-run.test.ts:116-134`) verifies the real 500 ms gap via `eos.arrivals`, mirroring `test/set-builder-lights-pictures.test.ts:235-250`.

## Confirmed Issues

### 1. `test/set-builder-edit.test.ts:193` calls `runScript('build-set', ...)` directly after `run()` in the same file became `runScript('build-set', ...)` — LOW
- **Location:** `test/set-builder-edit.test.ts:193` (beside `run()` at `:64-66`).
- **Attribution:** introduced by `a1e29f0` (`setlist-controller#227 Code review 3 fixes`): at `f2a608e`, `run` spawned `node src/set-builder/main.ts` directly while `runViaPnpm` spawned `pnpm --silent build-set`, so line 207 called `runViaPnpm`. Commit `9e4fb3f` replaced that call with `runScript('build-set', ...)`, and `a1e29f0` then changed `run` itself to `runScript('build-set', args, { env })`, leaving line 193 as a redundant direct `runScript` call (`git log --oneline --reverse -S"runScript('build-set', ['grace'" f2a608e..HEAD -- test/set-builder-edit.test.ts` gives `9e4fb3f`).
- **Real-world trigger:** none (test-file hygiene; no runtime or user path). Capped at LOW under `leave-the-code-better`; no upgrade condition.

**Evidence** — `test/set-builder-edit.test.ts:64-66` and `:193`:
```ts
function run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<ScriptResult> {
  return runScript('build-set', args, { env });
}
```
```ts
    const built = await runScript('build-set', ['grace', 'goodness', '--pad', '1', '--date', DATE, ...buildPaths(workspace)]);
```

**Failure mode** — The test file now has two spellings for the exact same invocation (`run(...)` everywhere else, `runScript('build-set', ...)` on line 193), which implies a behavioural distinction between line 193 and `run(...)` that no longer exists.

**Recommended fix** —
```diff
-    const built = await runScript('build-set', ['grace', 'goodness', '--pad', '1', '--date', DATE, ...buildPaths(workspace)]);
+    const built = await run(['grace', 'goodness', '--pad', '1', '--date', DATE, ...buildPaths(workspace)]);
```

**Remediation brief**
- **Design intent:** `test/set-builder-edit.test.ts` defines a single local `run(args, env)` helper over `runScript('build-set', args, { env })` so every CLI invocation in the file goes through one entry point.
- **Full surface:** `test/set-builder-edit.test.ts:193` (checked with `git grep -n "runScript" test/`; every other converted file calls `runScript` only inside its own `run` helper).
- **Must preserve:** the test `'saves set-recipe.json on CLI builds with paths, resolved songs, transitions, and manifest path'` in `test/set-builder-edit.test.ts` continues to invoke `build-set` via `runScript` with default `cwd` (`REPO_ROOT`) and default `env` (`{}`). `run()` passes `{ env: {} }`, which is identical to `runScript('build-set', args)` (`test/package-script.ts:25,30`).
- **Do not touch:** `test/package-script.ts` (Reviewed and Dismissed).
- **Proof:** `git grep -n "runScript" test/set-builder-edit.test.ts` currently returns 3 lines (`:52`, `:65`, `:193`) and after the fix returns 2 lines (`:52`, `:65`); `pnpm exec vitest run test/set-builder-edit.test.ts -t "saves set-recipe.json on CLI builds"` passes.

### 2. `test/set-builder-plan-folders.test.ts` keeps two inline `{ code: number | null; stdout: string; stderr: string }` annotations beside its `ScriptResult` import — LOW
- **Location:** `test/set-builder-plan-folders.test.ts:91` (`expectStopped`) and `:99` (`expectBuilt`).
- **Attribution:** pre-existing, untouched at `f2a608e` (`git show f2a608e:test/set-builder-plan-folders.test.ts | grep -n -A2 "function expectStopped\|function expectBuilt"` shows both at lines 98 and 106), walked past by `d05e47e` (`setlist-controller#227 Code review 2 fixes`), which imported `ScriptResult` into this file (`:6`) and replaced the same inline type on helper signatures in the other converted files (`test/set-builder-plan-list.test.ts:715`, `test/set-builder-lights-harness.ts:200`, `test/set-builder-lights-pictures.test.ts:498`).
- **Real-world trigger:** none (test-file type consistency; no runtime or user path). Capped at LOW under `whole-surface-of-a-change` and `leave-the-code-better`; no upgrade condition.

**Evidence** — `test/set-builder-plan-folders.test.ts:6`, `:39`, `:91`, `:99`:
```ts
import { runScript, type ScriptResult } from './package-script.ts';
```
```ts
async function expectStopped(workspace: Workspace, result: { code: number | null; stdout: string; stderr: string }, problems: string[]) {
```
```ts
function expectBuilt(result: { code: number | null; stdout: string; stderr: string }, first: string) {
```

**Failure mode** — Two local assertion helpers in a file that already imports `ScriptResult` duplicate its structural definition inline, leaving the `ScriptResult` unification from `d05e47e` and `a1e29f0` incomplete.

**Recommended fix** —
```diff
-async function expectStopped(workspace: Workspace, result: { code: number | null; stdout: string; stderr: string }, problems: string[]) {
+async function expectStopped(workspace: Workspace, result: ScriptResult, problems: string[]) {
```
```diff
-function expectBuilt(result: { code: number | null; stdout: string; stderr: string }, first: string) {
+function expectBuilt(result: ScriptResult, first: string) {
```

**Remediation brief**
- **Design intent:** `ScriptResult` in `test/package-script.ts:11` is the single result type for the converted `build-set` and `lateness` test helpers (`d05e47e`, `a1e29f0`).
- **Full surface:** `test/set-builder-plan-folders.test.ts:91` and `:99` (`git grep -n "code: number | null" test/` finds no other occurrences in any file touched by this branch).
- **Must preserve:** `pnpm typecheck`, `pnpm lint`, and `test/set-builder-plan-folders.test.ts`. `ScriptResult` is `{ code: number | null; stdout: string; stderr: string }`, so the type is unchanged.
- **Do not touch:** unrelated test files not touched by this branch (`test/eos-recording-scripts.test.ts`, `test/launcher.test.ts`, `test/readme.test.ts`, `test/scrub-pco-fixtures.test.ts`, `test/server-scripts.test.ts`).
- **Proof:** `git grep -n "code: number | null" test/set-builder-plan-folders.test.ts` currently returns 2 matches (`:91`, `:99`) and after the fix returns 0; `pnpm typecheck && pnpm lint` passes.

### 3. Comment hygiene — LOW (aggregated)
- `test/shard-plan.test.ts:36` — `// The new file weighs 20, so it goes beside b (10), not beside a (30).` → `// The new file weighs 20, so it goes beside c (20) and b (10) beside a (30), rather than new beside a (30).` (Introduced by `0dd47b2`: lines 38–39 assert `['test/a.test.ts', 'test/b.test.ts']` and `['test/c.test.ts', 'test/new.test.ts']`, so `new` goes beside `c`, not `b`.)
- `test/set-builder-lights-harness.ts:232-235` — delete lines 232–235 (`// The command reads config/lights.json beside its own source, so each case runs a copy of src/ in the workspace with its` / `// own config/ beside it: the repo's stem map, and the lights config of the case, as the lights config cases of` / `// set-builder-weekly-show.test.ts do.` and the blank line after it) → keep only `appWith`'s own comment at `:236-237` (or move `:232-234` back above the `describe` at `test/set-builder-lights-config.test.ts:44` where it lived before `6c4648e` moved `appWith` to the harness). (Introduced by `6c4648e`; `comments-must-be-load-bearing`.)

## Needs Further Investigation
None. (All network- and sandbox-blocked checks are recorded in "What was verified and how" and "Before opening the PR".)

## Reviewed and Dismissed
- `test/shard-plan.ts:24` floating-point sum (`lightest.seconds += weight(file)` with tenths) — deterministic across every shard because `order` is sorted deterministically (`weight(b) - weight(a) || byPath(a, b)`), so every shard computes the identical partition.
- `test/shard-plan.ts:11` stale entries in `test/shard-timings.json` — iterates `files`, not `Object.keys(seconds)`, so removed test files cannot skew the median or enter any shard.
- `test/shard-sequencer.ts:12` throwing when `test/shard-timings.json` is missing or unreadable — deliberate fail-loud behaviour; a silent fallback in one shard would risk inconsistent splits.
- `test/package-script.ts:18` refusing scripts with extra arguments (`/^node (\S+\.ts)$/`) — deliberate guard so scripts with baked-in flags (such as `start` or `dev:server`) fail loudly rather than dropping flags.
- `test/package-script.ts:26` overriding `npm_lifecycle_event` and `INIT_CWD` after `...env` — no caller passes either key through `runScript`; `test/set-builder-command.test.ts:651` intentionally spawns `node` directly to test non-pnpm `INIT_CWD` behaviour.
- `test/set-builder-lights-first-run.test.ts:116-134` passing against `$BASE` — added in `9e4fb3f` to guard the real 500 ms `EOS_LIMITS.keyGapMs` default after `ee43018` set `EOS_KEY_GAP_MS=0` in every other lights test; mirrors `test/set-builder-lights-pictures.test.ts:235-250` (`PROPRESENTER_AGAIN_MS: ''`, `arrivals`, `>= 990`) and fails if the default gap is 0 or removed.
- `test/contract-harness.ts:12` and `test/set-builder-lights-harness.ts:38-40,270` module-level state — Vitest isolates module graphs per test file, every `contract-*.test.ts` file calls `afterEach(closeLive)`, and every `set-builder-lights-*.test.ts` file calls `useLightsWorkspace()`.
- `.github/workflows/ci.yml:84-99` `check` gate job using `always()` — keeps the exact repo/event `if:` guard of `test` and `static`, preserves the required ruleset check name `Lint, type check, test and build` (`docs/merge-rules.md:7`), and fails on any non-`success` result including cancellation.
- Remaining `pnpm` spawns in `test/check-config.test.ts`, `test/package-script.test.ts`, `test/server-job.test.ts`, and `test/server-scripts.test.ts` — intentional (`ab40b72`): those tests cover the pnpm scripts, release build, and `runScript` equivalence themselves.

## Minor / nits
- `test/set-builder-lights-config.test.ts:94-95` — missing blank line between two `describe` blocks where `appWith` sat before `6c4648e`.
- `test/set-builder-edit-key.test.ts:252` — pre-existing double blank line (present at `f2a608e`, untouched by this branch).
- `test/package-script.ts:25` — `spawnScript` is exported though only `runScript` inside the same file calls it.
- `scripts/shard-timings.mjs:33` — `usage()` is called without a `problem` message for invalid argument combinations (such as `--merge` with `--out`), whereas `parseArgs` errors on line 30 print the reason.
- `test/shard-plan.test.ts:34-41` — `{ a: 30, b: 10, c: 20 }` has equal mean and median (`20`), so the test kills `0`, min (`10`), and max (`30`) fallbacks but would not distinguish a mean fallback from a median fallback.

## Test quality
tests added: 11 (7 in `test/shard-plan.test.ts`, 3 in `test/package-script.test.ts`, 1 in `test/set-builder-lights-first-run.test.ts`) · green against `$BASE`: oracle not run (non-Claude rule forbids `git worktree add`; by inspection, 10 of 11 target new modules `test/shard-plan.ts` and `test/package-script.ts` that do not exist at `$BASE`, and the 1 remaining test in `test/set-builder-lights-first-run.test.ts:116-134` passes at `$BASE` by design as `9e4fb3f`'s regression guard for the 500 ms `EOS_LIMITS.keyGapMs` default) · removal tests: 0 · tautology shapes found: 0.
- `test/shard-plan.test.ts`: all 7 tests can go red on broken sorting, missing tie-breaks, wrong fallback weights, wrong rounding, or wrong merge order; fix the inaccurate comment on line 36 (Finding 3) and optionally skew `{ a: 30, b: 10, c: 20 }` if you want to distinguish median from mean.
- `test/package-script.test.ts`: all 3 tests state real rules (`runScript` parity with `pnpm --silent` including `INIT_CWD`/`npm_lifecycle_event`, and `scriptEntry` refusing non-`node <file>.ts` scripts).
- `test/set-builder-lights-first-run.test.ts:116-134`: asserts all four key messages and arrival gaps `>= 490` ms via `eos.arrivals` with `EOS_KEY_GAP_MS: ''`, killing any regression that drops or zeroes the default key gap.

## Before opening the PR
- **CI readiness:** `pnpm lint`, `pnpm typecheck`, `pnpm check:config`, and `pnpm build` pass at `1cad780`. Because this sandbox blocks localhost sockets and `~/.config/setlist-controller/private-terms.txt`, run `pnpm test` (or push to confirm green CI at `1cad780`, since the handoff's last recorded green CI run was at `9e4fb3f`) and `pnpm check:private --range origin/main..1cad780` outside the sandbox before merge.
- **Commit hygiene:** working tree was clean at `1cad780`; all 15 commits carry the GitHub noreply address. If you commit this review doc, commit only `docs/reviews/setlist-controller-227/pre-pr-review-1.md`.
- **Likely reviewer asks:** confirming a green CI run at the final head SHA (`1cad780` or post-remediation) showing all 6 shards + `static` + `Lint, type check, test and build` within the 2–3 minute target, and running `pnpm check:private` on the range and PR body.

## Verdict
**Ready to open a PR as-is** (with optional LOW follow-ups). No CRITICAL, HIGH, or MEDIUM findings block the PR. Gate before merge: confirm green `pnpm test` / CI and `pnpm check:private --range origin/main..<head>` outside the sandbox on the final commit.

## Remediation, 2026-12-04
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | deferred | none | 0 | not worked: LOW tail, not opted in |
| 2 (LOW) | deferred | none | 0 | not worked: LOW tail, not opted in |
| 3 (LOW) | deferred | none | 0 | not worked: LOW tail, not opted in |

No CRITICAL, HIGH or MEDIUM finding was confirmed, so the round made no fix. The three LOW findings stay open for a later pass.

### Known regressions, deferred
None.

### Rework briefs
None.
