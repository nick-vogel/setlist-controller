# Pre-PR review: test-purge-ci-floor Cut tests that guard nothing and balance CI shards

**Branch:** `test-purge-ci-floor` vs `origin/main` (merge-base `1e795c96cd18d1532984d3daf84e0ff8fcb67e41`, Merge pull request #462 from nick-vogel/compute-wins-merge-same-tree)
**Reviewed at:** HEAD `6c7420717e8806c8c57fcf25ab1c4a52ec3a0102` (Scope the brief's figures, and record four CI runs of this branch), clean working tree at start, 23 files total, +309 / -192
**Reviewed against:** `docs/reviews/test-purge-ci-floor/brief.md` (no issue), `AGENTS.md`, `.claude/rules/testing.md`, `.claude/rules/public-repository.md`, and the global review rules (`measured-claims`, `tests-can-go-red`, `comments-must-be-load-bearing`, `leave-the-code-better`, `nearest-in-repo-precedent`, `test-every-fallback-path`, `tests-state-a-rule`, `whole-surface-of-a-change`)
**Date:** 2027-01-01
**Reviewer:** Gemini through Antigravity (Gemini Neon, high) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass |
| Lint | `pnpm lint` | Pass |
| Stage config check | `pnpm check:config` | Pass |
| Public-repo private terms and IP check | `pnpm check:private --range origin/main..HEAD` | Pass |
| Web build | `pnpm build` | Pass (`dist/web` built in 440 ms) |
| Scope boundaries | `git diff --name-status 1e795c96cd18d1532984d3daf84e0ff8fcb67e41` | Pass (0 files changed under `src/`, `web/`, or `.github/workflows/`; 6-shard greedy split intact) |
| `test/shard-timings.json` coverage and provenance | Downloaded all 6 `shard-timings-*` artifacts from CI run `53104720278` into `mktemp -d`, ran `mergeTimings`, compared byte-for-byte with `test/shard-timings.json`, and checked against all default suite files | Pass (exact byte match; 159/159 default test files covered, 0 missing, 0 stale/extra; median 0.6 s, p90 14.7 s) |
| `test/shard-plan.ts` differential and edge checks (`$BASE` vs HEAD) | Loaded `git show 1e795c96:test/shard-plan.ts` in `mktemp -d` beside HEAD `test/shard-plan.ts`; compared `planShards` over all 159 recorded files and tested `weigh()` on 0, 1, 2, 10, and 20 files | Pass (159 recorded files produce byte-identical 6-shard plans; unrecorded weights: empty 0, 1-file 5000, 2-file 10000, 10-file 10000, 20-file 19000 vs `$BASE` 11000, 3-file 30000 vs `$BASE` 10000) |
| Runtime wait limits (`test/wait-for.ts` and `vitest.config.ts`) | Ran a 9-case concurrent Vitest probe in `mktemp -d` importing the repo's `vitest.config.ts`, testing `vi.waitFor` and `expect.poll` defaults, `{ interval: 50 }`, explicit object/numeric `200` ms, and `{ timeout: undefined, interval: 50 }`, plus `vitest run --no-isolate` on 2 files | Partial: default and `{ interval: 50 }` waited 8002 to 8007 ms and explicit `200` ms rejected in 201 to 214 ms for both APIs, and `--no-isolate` passed (15/15); `{ timeout: undefined, interval: 50 }` waited 8000 ms in `expect.poll` but fell back to 1000 ms in `vi.waitFor` (Finding 2) |
| AST scan of all `test/*.ts` timeouts and waits | Parsed every `test/*.ts` with TypeScript AST for `it`/`test`/`describe`/hook timeouts, `vi.waitFor` (652 calls), `vi.waitUntil` (0 calls), and `expect.poll` (43 calls) | Found two tests still setting `15_000` below `vitest.config.ts`'s `20_000` default (Finding 1); all other per-test/describe timeouts are `>= 20_000` |
| Modified test suites | `pnpm test` on `shard-plan`, `set-manifest`, `stage-status`, `atem`, `cue-lateness`, `pick-before-save`, `propresenter-adapter`, `reconnect`, `start-up`, `eos`, `propresenter`, plus `pnpm test:contract` | All modified suites pass on clean runs: `contract` 7/7 files (28/28), `pick-before-save` 9/9, `cue-lateness` 22/22, `propresenter` 43/43, `shard-plan` 12/12, `set-manifest` 48/48, `stage-status` 14/14, `atem` 115/115, `propresenter-adapter` 16/16, `reconnect` 10/10, `start-up` 13/13, and `hub-coalescing` targeted 1/1. During an initial local disk stall, `cue-lateness` and `pick-before-save` failed on slow `rename`/`rm`, and `eos.test.ts:173` flaked once on its untouched `{ timeout: 2000 }` wait before passing on rerun (`154 ms`). |
| Full `$BASE` checkout test run | Not run (non-Claude review rule forbids `git worktree add`; pure-module base comparison for `test/shard-plan.ts` ran via `git show "$BASE":test/shard-plan.ts` in `mktemp -d`) | N/A |
| Brief CI figures (`measured-claims`) | Fetched GitHub Actions runs `53222887176`, `53222972558`, `53223192177`, and `53225398935` via `gh run view`, checked test/e2e file counts (`171` and `29`), and audited `docs/reviews/test-purge-ci-floor/brief.md` against `measured-claims` | Pass (all 4 CI runs green; slowest shard test steps 42 s, 38 s, 41 s, 37 s, median 39.5 s; wall times match; estimates, ceilings, and inferred causes are explicitly scoped) |
| Removed tests check (3 cuts) | Checked `src/shared/set-manifest.ts`, `test/set-manifest.test.ts`, `test/contract-imports.test.ts`, `src/server/playback-controller.ts`, `test/stage-status.test.ts`, and `e2e/stage-status.spec.ts` | Pass (all 3 cuts meet the brief's criterion) |

**Overall:** The core goals of the branch hold: `test/shard-timings.json` matches CI run `53104720278` byte-for-byte across all 159 default test files, `weigh()` gives unrecorded files the 90th-percentile weight cleanly in both shard assignment and intra-shard ordering, `vi.waitFor` and `expect.poll` both wait 8 s by default while preserving explicit limits, and all three removed tests are backed by remaining behavioral checks or `.claude/rules/testing.md` rule 2. Two LOW issues remain: two tests still override Vitest's 20 s timeout downward to 15 s, and `test/wait-for.ts` falls back to 1 s when given `{ timeout: undefined }`. No CRITICAL, HIGH, or MEDIUM blockers were found; the branch is ready to open a PR, with the two LOW items optional before merge or as follow-ups.

## Confirmed Issues

### 1. Two tests still set a 15 s timeout shorter than `vitest.config.ts`'s 20 s default — LOW
- **Location:** `test/hub-coalescing.test.ts:205-238`, `test/contract-renames-and-clean-up.test.ts:138-156`
- **Attribution:** Pre-existing, exposed (incomplete sweep under `whole-surface-of-a-change` and `leave-the-code-better`). `git log -S '15_000' --oneline -- test/hub-coalescing.test.ts test/contract-renames-and-clean-up.test.ts` traces both to `fcc69f06` / `9610bb21` and `524f69fe`, written when Vitest's default timeout was 5 s. Commit `c7d32465` (Give expect.poll the same limit, and drop the timeouts and options it makes wrong) dropped all 18 `, 10_000` timeouts across five files, including the 9 tests immediately above line 138 in `test/contract-renames-and-clean-up.test.ts`, while leaving these two `, 15_000` downward overrides below `vitest.config.ts:19`'s `testTimeout: 20_000`.
- **Real-world trigger:** On a busy Mac or slow CI runner, `test/hub-coalescing.test.ts:205` starts a rig and proxy and awaits 250+ `snapshot()` waits (`WAIT_TIMEOUT_MS = 8000` each). If earlier work takes more than 7 s and a subsequent 8 s `snapshot()` wait fails, the 15 s test timeout ends the test with `Test timed out in 15000ms` before the 8 s wait finishes and reports what it waited for, breaking the invariant documented at `vitest.config.ts:17-19` and `test/wait-timeout.ts:2-3`. `test/contract-renames-and-clean-up.test.ts:138` has no 8 s wait and simply cuts 5 s off the suite default.

**Evidence**

```ts
// test/hub-coalescing.test.ts:205,235-238
  it('delivers significant state changes immediately to healthy siblings while a slow socket is paused', async () => {
    ...
      proxy.resume();
      await slow.snapshot((snapshot) => !snapshot.playing && at(250)(snapshot));
    } finally {
      slow.close();
    }
  }, 15_000);
```

```ts
// test/contract-renames-and-clean-up.test.ts:138,153-156
  it('leaves the last complete report as it was when Ctrl-C stops a run, and writes the partial one beside it', async () => {
    ...
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);
```

**Failure mode**

AST scan of every `test/*.ts` file confirmed these are the only two tests in the repository whose explicit timeout is shorter than `vitest.config.ts`'s `testTimeout: 20_000`. In `test/hub-coalescing.test.ts:205`, any slow setup or iteration sequence exceeding 7 s followed by a failing 8 s `snapshot()` wait hits Vitest's 15 s test timeout instead of `test/harness.ts`'s `Waited 8000ms for a snapshot matching ...` diagnostic.

**Recommended fix**

```diff
--- a/test/hub-coalescing.test.ts
+++ b/test/hub-coalescing.test.ts
@@ -235,7 +235,7 @@ describe('per-socket slow-link coalescing', () => {
     } finally {
       slow.close();
     }
-  }, 15_000);
+  });
 });
 
 describe('20 Hz position-only broadcast cap and immediate state flush', () => {
--- a/test/contract-renames-and-clean-up.test.ts
+++ b/test/contract-renames-and-clean-up.test.ts
@@ -153,5 +153,5 @@ describe('the contract check, the renames, the metronome and the clean-up', () =
     } finally {
       await rm(dir, { recursive: true, force: true });
     }
-  }, 15_000);
+  });
 });
```

**Remediation brief**
- **Design intent:** `vitest.config.ts:19` sets `testTimeout: 20_000` ("More than twice the longest wait (`test/wait-timeout.ts`), so a wait that fails after a slow one still says what it waited for"). Individual tests only override the timeout upward when they need more than 20 s; shorter explicit timeouts override the suite default downward and can cut off a failing 8 s wait before it reports its cause.
- **Full surface:** `test/hub-coalescing.test.ts:238` and `test/contract-renames-and-clean-up.test.ts:156`. Every other per-test or describe timeout across `test/*.ts` is `>= 20_000`.
- **Must preserve:** Both tests' assertions and cleanup (`slow.close()`, `rm(dir, ...)`), and the `30_000` timeouts on the sibling tests in `test/hub-coalescing.test.ts:109,148,176`.
- **Do not touch:** Per-test timeouts of `20_000` or higher, and explicit `vi.waitFor` / `expect.poll` timeout options that intentionally bound a single wait (see Reviewed and Dismissed).
- **Proof:** Confirm zero per-test timeouts under `20_000` remain in `test/` (`git grep -nE ',\s*15_000\s*\)' test/` exits 1 with no matches), then run `pnpm test test/hub-coalescing.test.ts` and `pnpm exec vitest run test/contract-renames-and-clean-up.test.ts`.

### 2. `test/wait-for.ts` reverts to Vitest's 1 s timeout when `options` carries `{ timeout: undefined }` — LOW
- **Location:** `test/wait-for.ts:7`
- **Attribution:** Introduced by `cf6e5635` (Give every vi.waitFor in the tests the suite's 8 second limit). `git show 1e795c96:test/wait-for.ts` does not exist.
- **Real-world trigger:** No current caller triggers this: an AST scan of all 652 `vi.waitFor` calls in `test/` found 448 with no options, 181 with `{ interval: 5 }`, and 23 with explicit numeric or expression timeouts (including `test/contract-harness.ts:73`, whose `timeout = 5000` parameter default prevents `undefined`). A future test helper forwarding `{ timeout: opts?.timeout, interval: 5 }` into `vi.waitFor` would silently drop back to 1000 ms while `expect.poll(fn, { timeout: undefined, interval: 5 })` waits 8000 ms. Capped at LOW because no current caller passes `{ timeout: undefined }`; upgrade to MEDIUM if any helper forwards an optional `timeout` field into `vi.waitFor` (check via `git grep -n 'vi\.waitFor' test/`).

**Evidence**

```ts
// test/wait-for.ts:6-7
const waitFor = vi.waitFor;
vi.waitFor = (callback, options) => waitFor(callback, typeof options === 'number' ? options : { timeout: WAIT_TIMEOUT_MS, ...options });
```

**Failure mode**

Spreading `...options` after `timeout: WAIT_TIMEOUT_MS` overwrites `timeout` with `undefined` whenever `options` has an own `timeout: undefined` key. Vitest's `waitFor` (`node_modules/vitest/dist/chunks/index.uwTEEBsB.js:7160`) destructures `const { interval = 50, timeout = 1e3 } = ...` and falls back to `1000` ms. Executed via `node docs/reviews/test-purge-ci-floor/repro/wait-for-undefined-timeout.mjs`: the test fails in `1006ms` on HEAD (while `expect.poll(() => 1, { timeout: undefined, interval: 50 }).toBe(2)` in the runtime probe waited `8000ms`).

**Recommended fix**

```diff
--- a/test/wait-for.ts
+++ b/test/wait-for.ts
@@ -4,4 +4,5 @@ import { WAIT_TIMEOUT_MS } from './wait-timeout.ts';
 // Gives every vi.waitFor the limit the rest of the suite waits by. Vitest gives up after 1 s and has no setting for it, and
 // a busy Mac or CI runner can hold up a file rename or a reply for longer. A call that names its own timeout keeps it.
 const waitFor = vi.waitFor;
-vi.waitFor = (callback, options) => waitFor(callback, typeof options === 'number' ? options : { timeout: WAIT_TIMEOUT_MS, ...options });
+vi.waitFor = (callback, options) =>
+  waitFor(callback, typeof options === 'number' ? options : { ...options, timeout: options?.timeout ?? WAIT_TIMEOUT_MS });
```

**Remediation brief**
- **Design intent:** `test/wait-for.ts` makes `vi.waitFor` match `vitest.config.ts`'s `expect: { poll: { timeout: WAIT_TIMEOUT_MS } }`: any call that does not name a timeout waits `WAIT_TIMEOUT_MS` (8000 ms), and any call that names a timeout (numeric or object, including `0`) keeps it.
- **Full surface:** `test/wait-for.ts:7` only. `vitest.config.ts:15` (`expect.poll`) already treats `{ timeout: undefined }` as `WAIT_TIMEOUT_MS` (proved at `8000ms` in the runtime probe).
- **Must preserve:** Passing a numeric timeout (`vi.waitFor(cb, 200)`), an object with an explicit numeric timeout (`{ timeout: 200, interval: 20 }`, including `{ timeout: 0 }` via `??`), an object with only `{ interval: 5 }`, or no options (`undefined`). All modified `vi.waitFor` suites (`test/atem.test.ts`, `test/cue-lateness.test.ts`, `test/eos.test.ts`, `test/pick-before-save.test.ts`, `test/propresenter-adapter.test.ts`, `test/propresenter.test.ts`, `test/reconnect.test.ts`, `test/start-up.test.ts`).
- **Do not touch:** `vitest.config.ts:15` (`expect.poll` already handles `undefined`), `test/wait-timeout.ts`, or `test/harness.ts`.
- **Proof:** Run `node docs/reviews/test-purge-ci-floor/repro/wait-for-undefined-timeout.mjs` from the repository root. On HEAD it exits 1 after `1006ms`; after the fix it passes in ~1.4 s and exits 0. Then run `pnpm typecheck && pnpm lint && pnpm test test/start-up.test.ts`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **Removed test in `test/set-manifest.test.ts` (`parseBeatsPerBar` returns null):** cleared. `src/shared/set-manifest.ts:88-93` parses `/^(\d+)\/(\d+)$/` and checks `numerator > 0 && denominator > 0`; the remaining `it.each` table directly above (`test/set-manifest.test.ts:148-159`) already exercises `'6/8'`, `undefined`, `'x'` (same regex non-match branch as `'invalid'`), `'0/4'`, and `'4/0'`.
- **Removed test in `test/contract-imports.test.ts` (playback controller imports `LANDING_TOLERANCE_BEATS` and `COUNT_IN_LANDING_MS`):** cleared. `test/contract-imports.test.ts:47-53` still pins both exported values in `src/shared/abletonosc.ts` (`1e-4` and `250`), `test/count-in.test.ts`, `test/count-in-cues.test.ts`, and `test/bar-seek.test.ts` pin `COUNT_IN_LANDING_MS` behaviorally (including `COUNT_IN_LANDING_MS - 1`), and `test/cue-causes.test.ts:115,125`, `test/cue-lateness.test.ts:268`, `test/fade-brace-end.test.ts:73,121,134,187`, `test/pause-rules.test.ts:258,280,299,319`, and `test/transport.test.ts:360` pin `LANDING_TOLERANCE_BEATS` behaviorally with `*.99995` boundary positions.
- **Removed test in `test/stage-status.test.ts` (Reconnecting banner stylesheet colours):** cleared. The removed test asserted `stylesheet.value(...)`, which `.claude/rules/testing.md` rule 2 explicitly bars, and `e2e/stage-status.spec.ts:121-123` checks the computed CSS colours of `.stage-status` in a real browser.
- **No unit test file added for `test/wait-for.ts` or `expect.poll` default timeout:** cleared. `vi.waitFor` uses Vitest's `getSafeTimers()` (real timers captured before `setupFiles`), so asserting an 8 s (or > 1 s) default requires a real wall-clock sleep, which `.claude/rules/testing.md` rule 4 bars in the default suite (matching the repo's precedent in `docs/reviews/tool-call-wins-wait-limit/pre-pr-review-1.md`). All 9 runtime cases were verified directly in our external probe.
- **Pre-existing explicit `{ timeout: 2000 }` / `{ timeout: 3000 }` `vi.waitFor` calls in `test/eos.test.ts`, `test/hub-coalescing.test.ts:104`, `test/propresenter-check.test.ts:434`, and `test/reconnect.test.ts`:** cleared as outside this branch's contract ("One that names a limit keeps it"). Note that `test/propresenter-check.test.ts:434` (`timeout: 500`) intentionally bounds slide latency while another request hangs, and `test/eos.test.ts:175` (`comesOnline`, `{ timeout: 2000, interval: 20 }`) is pre-existing and untouched though it flaked once locally under load.
- **Stale `LOG_WAIT` import in `docs/reviews/pick-before-save/repro/commands-during-stop.test.ts:4`:** cleared. Historical preserved repro from an already-landed review, excluded from `tsconfig.json`, `vitest.config.ts`, and CI; leaving past review archives untouched matches the repo's convention.
- **Obsolete rows in `weigh(seconds)` (`test/shard-plan.ts:27`):** cleared as pre-existing (`docs/reviews/shards-longest-first/pre-pr-review-1.md` finding 1) and unreachable on current `test/shard-timings.json`, which has 0 stale entries across all 159 default test files.
- **Transient local failures in `test/cue-lateness.test.ts:430` and `test/pick-before-save.test.ts` during an early parallel run:** cleared. Local `rename` and `rm` latency returned to 0 to 9 ms and 2 ms afterward, and both suites passed cleanly on rerun (`22/22` and `9/9`).
- **Comment hygiene and `public-repository.md` on touched files:** cleared. Comments in `test/shard-plan.ts:28-31`, `test/wait-for.ts:4-5`, `test/wait-timeout.ts:1-3`, and `vitest.config.ts:17-18` each state a non-obvious constraint or dated measurement, and `pnpm check:private --range origin/main..HEAD` passes with zero matches.

## Minor / nits

- `docs/reviews/test-purge-ci-floor/brief.md:12` still says "About 600 of the 652 `vi.waitFor` calls name no limit" (which was 603 before commit `c7d32465` dropped `LOG_WAIT` from 26 calls; it is now 629 of 652).
- `docs/reviews/test-purge-ci-floor/brief.md:115` includes CI run `53222887176` among "this branch's 4 runs"; it ran on the branch's earlier name `t3/kill-useless-unit-tests-setlist` (`7182d9d4`) before the rename to `test-purge-ci-floor`. All 4 runs are green and match the reported figures.

## Test quality

Tests added: 1 (`test/shard-plan.test.ts:56`, `weigh`), plus 3 updated tests in `test/shard-plan.test.ts:115-144` (`ShardSequencer`), and 3 tests removed (`test/set-manifest.test.ts`, `test/contract-imports.test.ts`, `test/stage-status.test.ts`).

- **Base-checkout oracle (pure module via `git show "$BASE":test/shard-plan.ts` in `mktemp -d`):** the new `weigh` test and all 3 updated `ShardSequencer` tests fail against `$BASE`'s `test/shard-plan.ts` (`weigh` returns `11_000` instead of `19_000` on the 20-file fixture, and `10_000` instead of `30_000` on the 3-file fixture). Full base-checkout test execution via `git worktree add` was not run per the non-Claude review rule.
- **Removal tests:** 0 found.
- **Tautology shapes:** 0 found. Each assertion in `test/shard-plan.test.ts` checks a literal expected value or concrete file order against real `weigh` / `ShardSequencer` output.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm check:config`, `pnpm check:private --range origin/main..HEAD`, `pnpm build`, all 11 modified test files, and `pnpm test:contract` pass locally; the 4 CI runs on this branch are all green.
- **Commit hygiene:** Commit `9236ad40` ("Say what the weight of an unrecorded test file rests on") also carries the restoration of the 3 tests in `test/eos-recording-scripts.test.ts`, `test/stage-status.test.ts`, and `test/timeline.test.ts`, while commit `654463a3` ("Put back three tests that alone hold something") deletes the 8 lines in `test/stage-status.test.ts`. The combined branch diff is clean, though squashing or tidying those two commit subjects before merging will keep git history accurate.
- **Likely reviewer asks:** Whether to drop the two remaining `, 15_000` per-test timeouts (Finding 1) and harden `test/wait-for.ts` against `{ timeout: undefined }` (Finding 2) now or as follow-ups.

## Verdict

**Ready to open PR** (with two LOW follow-ups). Zero CRITICAL, HIGH, or MEDIUM blockers.
