# Pre-PR review: test-purge-ci-floor Cut tests that guard nothing and rebalance CI shards (adversarial)

**Branch:** `test-purge-ci-floor` vs `origin/main` (merge-base `1e795c96cd18d1532984d3daf84e0ff8fcb67e41`, Merge pull request #462 from nick-vogel/compute-wins-merge-same-tree)
**Reviewed at:** HEAD `8e9b401b48cdd4d993639339c6dbe370c4e76af7` (test-purge-ci-floor pre-PR review 1), working tree clean at start, 25 files total, +525 / -192
**Reviewed against:** `docs/reviews/test-purge-ci-floor/brief.md`, `AGENTS.md`, `.claude/rules/testing.md`, `.claude/rules/public-repository.md`
**Date:** 2027-01-01
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Static checks | `pnpm typecheck`, `pnpm lint`, `pnpm check:private --range origin/main..HEAD` | Passed |
| Touched unit, shard, and deleted-test files | `pnpm exec vitest run test/shard-plan.test.ts test/set-manifest.test.ts test/contract-imports.test.ts test/stage-status.test.ts` | Passed (77/77 tests) |
| Touched contract test files | `pnpm exec vitest run test/contract-playback.test.ts test/contract-renames-and-clean-up.test.ts test/contract-set-time.test.ts test/contract-tracks.test.ts` | Passed (23/23 tests) |
| Touched non-contract test files | `pnpm exec vitest run test/atem.test.ts test/cue-lateness.test.ts test/eos.test.ts test/pick-before-save.test.ts test/propresenter-adapter.test.ts test/propresenter.test.ts test/reconnect.test.ts test/start-up.test.ts` | 476/477 passed in parallel run (1 busy-Mac rename stall on `test/eos.test.ts:3732`, which passed in 3126 ms standalone) |
| Attack 1: `vi.waitFor` with `{ timeout: undefined }` (edge input & brief criterion 3) | Preserved Vitest repro `docs/reviews/test-purge-ci-floor/repro/wait-for-undef-timeout.test.ts` comparing `vi.waitFor(..., { timeout: undefined, interval: 20 })` against `expect.poll(..., { timeout: undefined, interval: 20 })` for a 1.3 s condition | **Broke** (`vi.waitFor` timed out at 1005 ms while `expect.poll` passed at 1311 ms) |
| Attack 2: `test/contract-imports.test.ts` deleted test (brief criterion 5 & "What must stay true") | Temporary Vite `load` hook mutating `src/server/playback-controller.ts` to replace imported `COUNT_IN_LANDING_MS` with local `300`, and imported `LANDING_TOLERANCE_BEATS` with local `1e-3` and `1e-5`, run across all 69 test files transitively importing it | Held (`300` killed 12 tests; `1e-3` killed 2 tests; `1e-5` killed 6 tests) |
| Attack 3: `vi.waitFor` and `expect.poll` 8 s default & explicit limit preservation (brief criterion 3) | Temporary Vitest probes testing omitted options, `{ interval: 20 }`, explicit number (`150`, `0`), explicit `{ timeout: 150 }`, and full ~8000 ms timeout expiry for both APIs | Held (all assertions passed; both timed out at 8005 ms) |
| Attack 4: `test/wait-for.ts` durability under mock resets, destructuring, concurrency, fake timers, and `--no-isolate` | Temporary Vitest probes across 2 files with `--no-isolate`, `vi.restoreAllMocks()`, `vi.resetAllMocks()`, `vi.resetModules()`, destructured `const { waitFor } = vi`, `Promise.all`, and `vi.useFakeTimers()` | Held (all assertions passed) |
| Attack 5: `test/wait-for.ts` options immutability and `null` options edge input | Temporary Vitest probe checking caller `{ interval: 10 }` object is unmutated and `null` options still wait past 1.15 s | Held (all assertions passed) |
| Attack 6: `test/shard-plan.ts` `weigh` and `planShards` boundary inputs (brief criterion 2) | Direct Node probe over `n = 0, 1, 2, 5, 9, 10, 11, 19, 20` and 159-file timings, `Math.floor(n * 0.9)` precision up to `n = 10000`, `0`-second files, and +1/+2/+6 unrecorded files across 6 shards | Held (14.7 s fallback on 159 files; 6 shards balanced within 0.1 s) |
| Attack 7: `test/shard-timings.json` coverage and `ShardSequencer` split/order consistency (brief criteria 1 & 2) | `vitest list --filesOnly` with `pnpm test` excludes vs `test/shard-timings.json`, plus direct `ShardSequencer.shard` + `ShardSequencer.sort` run across 6 shards with an added unrecorded file | Held (159/159 exact match; 160/160 disjoint with new file placed at sort index 2 of shard 1 between 18.2 s and 10.3 s) |
| Attack 8: `test/set-manifest.test.ts` deleted test (brief criterion 5) | Temporary Vite `load` hook mutating `parseBeatsPerBar` in `src/shared/set-manifest.ts` for `'6/8'`, `undefined`, unreadable strings, and `'0/4'` against `test/set-manifest.test.ts` | Held (4/4 mutants killed by remaining `it.each` table) |
| Attack 9: `test/harness.ts` `LOG_WAIT` removal and plain-Node import contract | `git grep LOG_WAIT` across repo and `node -e 'import("./test/harness.ts")'` without Vitest | Held (0 active references; `test/harness.ts` loads cleanly in plain Node) |
| Attack 10: Custom test and hook timeouts across `test/` (brief criterion 4) | TypeScript AST scan of all `it`/`test`/`describe`/`before*`/`after*` timeout arguments and hook bodies across `test/` | Held (minimum custom timeout is `15_000` ms in 2 pre-existing tests that call neither `vi.waitFor` nor `expect.poll`; no hook calls either) |
| Attack 11: Branch scope and "What must stay true" constraints | `git diff --name-status 1e795c96` and inspection of `.github/workflows/ci.yml` and `test/shard-plan.ts` | Held (0 changes in `src/`, `web/`, or `.github/`; 6-shard matrix and lightest-shard rule intact) |
| Cleared 1: `test/stage-status.test.ts` deleted stylesheet colour test | Code inspection of diff, `.claude/rules/testing.md` rule 2, and `e2e/stage-status.spec.ts:104-121` | Cleared |
| Cleared 2: `test/shard-plan.ts:33` prototype-key lookup on `seconds[file]` | Code inspection and `git show 1e795c96:test/shard-plan.ts` | Cleared (pre-existing and unreachable under `test/**/*.test.ts`) |
| Cleared 3: `test/contract-harness.ts:73` `{ timeout }` forwarding | Code inspection of `test/contract-harness.ts:64-74` | Cleared (`timeout = 5000` default prevents `undefined`) |

**Overall:** One executed attack broke the branch: `test/wait-for.ts:7` spreads `options` after `{ timeout: WAIT_TIMEOUT_MS }`, so passing `{ timeout: undefined }` (for instance from a helper forwarding an optional `timeout?: number`) overwrites the 8 s default with `undefined` and silently drops `vi.waitFor` back to Vitest's 1 s default, disagreeing with `expect.poll`. Because no existing caller in `test/` passes `{ timeout: undefined }` today and the failure is test-only, it rates LOW (follow-up, not a merge blocker). All other 10 executed attacks and all static checks held.

## Confirmed Issues

### 1. `vi.waitFor` drops back to Vitest's 1 s timeout when `options` carries `{ timeout: undefined }` — LOW
- **Location:** `test/wait-for.ts:7`
- **Attribution:** Introduced by `cf6e5635` (Give every vi.waitFor in the tests the suite's 8 second limit); `git show 1e795c96:test/wait-for.ts` confirms the file did not exist on `$BASE`.
- **Real-world trigger:** Any test helper that forwards an optional `timeout?: number` parameter as `vi.waitFor(cb, { interval: 5, timeout })` or `vi.waitFor(cb, { timeout: opts?.timeout })` (valid under Vitest's `WaitForOptions = { timeout?: number; interval?: number }`). No existing caller in `test/` passes `{ timeout: undefined }` today (`test/contract-harness.ts:73` defaults `timeout = 5000`), and the impact is limited to test flakiness at 1 s on a slow runner, so severity is LOW (upgrade to MEDIUM if a shared test helper begins forwarding optional `timeout` without stripping `undefined`).

**Evidence** — `test/wait-for.ts:6-7`:
```ts
const waitFor = vi.waitFor;
vi.waitFor = (callback, options) => waitFor(callback, typeof options === 'number' ? options : { timeout: WAIT_TIMEOUT_MS, ...options });
```

**Failure mode** — `vi.waitFor(callback, { timeout: undefined, interval: 20 })` builds `{ timeout: undefined, interval: 20 }` because object spread copies own keys with value `undefined`. Inside Vitest's `waitFor`, `const { interval = 50, timeout = 1e3 } = options` then applies Vitest's 1000 ms default instead of `WAIT_TIMEOUT_MS` (8000 ms). In the preserved repro, `vi.waitFor(..., { timeout: undefined, interval: 20 })` fails at 1005 ms (`AssertionError: expected 984 to be greater than or equal to 1300`) while `expect.poll(..., { timeout: undefined, interval: 20 })` passes at 1311 ms because Vitest's `createExpectPoll` applies `defaults.timeout` via destructuring default.

**Recommended fix** —
```diff
--- a/test/wait-for.ts
+++ b/test/wait-for.ts
@@ -4,4 +4,5 @@
 // Gives every vi.waitFor the limit the rest of the suite waits by. Vitest gives up after 1 s and has no setting for it, and
 // a busy Mac or CI runner can hold up a file rename or a reply for longer. A call that names its own timeout keeps it.
 const waitFor = vi.waitFor;
-vi.waitFor = (callback, options) => waitFor(callback, typeof options === 'number' ? options : { timeout: WAIT_TIMEOUT_MS, ...options });
+vi.waitFor = (callback, options) =>
+  waitFor(callback, typeof options === 'number' ? options : { ...options, timeout: options?.timeout ?? WAIT_TIMEOUT_MS });
```

**Remediation brief**
- **Design intent:** `test/wait-for.ts` is loaded via `vitest.config.ts` `setupFiles` so every `vi.waitFor` call with no timeout of its own waits `WAIT_TIMEOUT_MS` (8000 ms), matching `expect: { poll: { timeout: WAIT_TIMEOUT_MS } }` in `vitest.config.ts:15` and `until()` in `test/harness.ts:310`. Any caller that explicitly specifies a numeric timeout (as a number argument or as a defined `options.timeout`, including `0`) keeps its own timeout, while omitted or `undefined` `options.timeout` falls back to `WAIT_TIMEOUT_MS`.
- **Full surface:** `test/wait-for.ts:7`. No other file wraps `vi.waitFor`; `vitest.config.ts:15` configures `expect.poll` natively and already falls back to `WAIT_TIMEOUT_MS` for `{ timeout: undefined }`.
- **Must preserve:** Numeric `options` (including `0`) passed unchanged; omitted/`undefined` `options` and `{ interval: ... }` wait `WAIT_TIMEOUT_MS`; explicit `{ timeout: 0 }` keeps `0` (`??` does not override `0`); caller `options` object is not mutated; `test/wait-for.ts` continues to load cleanly via `vitest.config.ts` `setupFiles` across all Vitest suites (`pnpm test`, `pnpm test:contract`, `pnpm test:skill`, `pnpm test:scripts`) and `pnpm typecheck` / `pnpm lint`.
- **Do not touch:** `vitest.config.ts:15` (`expect.poll` already handles `{ timeout: undefined }` correctly, verified in the repro); `test/contract-harness.ts:64-74` (keeps its explicit `timeout = 5000` default, see Cleared 3).
- **Proof:** Run `pnpm exec vitest run --config docs/reviews/test-purge-ci-floor/repro/vitest.wait-for-undef.config.ts --root .` from the repo root. It fails today on test 1 (`vi.waitFor` times out at ~1005 ms) and passes both tests after the fix (both resolving at ~1300 ms).

## Reviewed and Dismissed

- held: Attack 2 (`test/contract-imports.test.ts`, brief criterion 5 and "What must stay true"): mutating `src/server/playback-controller.ts` to drop its `src/shared/abletonosc.ts` imports and define local `COUNT_IN_LANDING_MS = 300`, `EPSILON = 1e-3`, or `EPSILON = 1e-5` killed 12, 2, and 6 tests respectively across the 69 reaching test files (`bar-seek`, `count-in`, `count-in-cues`, `end-toggle-default`, `fade-brace-end`, `pause-rules`, `propresenter-lead`, `propresenter-timing`).
- held: Attack 3 (`test/wait-for.ts` and `vitest.config.ts`, brief criterion 3): Vitest execution verified `vi.waitFor` with no options or `{ interval: 20 }` and `expect.poll` with `{ interval: 20 }` wait past 1.3 s and expire at ~8000 ms (8005 ms), while explicit limits (`150`, `0`, `{ timeout: 150 }`) keep their shorter timeouts.
- held: Attack 4 (`test/wait-for.ts`, failure paths and concurrency): Vitest execution confirmed `vi.waitFor` retains its 8 s default after `vi.restoreAllMocks()`, `vi.resetAllMocks()`, `vi.resetModules()`, destructuring (`const { waitFor } = vi`), concurrent `Promise.all`, `vi.useFakeTimers()`, and multi-file `--no-isolate`.
- held: Attack 5 (`test/wait-for.ts`, options immutability and `null` options): Vitest execution confirmed `{ interval: 10 }` passed to `vi.waitFor` is never mutated with a `timeout` key, and `null` passed via untyped JS still uses the 8 s default.
- held: Attack 6 (`test/shard-plan.ts`, edge inputs and brief criterion 2): Node probe confirmed `weigh` handles `n = 0, 1, 2, 5, 9, 10, 11, 19, 20` and 159-file timings (14.7 s fallback), preserves `0`-second recorded files, has zero IEEE 754 `Math.floor(n * 0.9)` mismatches for multiples of 10 up to 10,000, and balances 6 shards within 0.1 s with +1, +2, and +6 unrecorded files.
- held: Attack 7 (`test/shard-timings.json` and `test/shard-sequencer.ts`, brief criteria 1 & 2): `vitest list --filesOnly` with `pnpm test` excludes matched `test/shard-timings.json` 159/159 with no missing, extra, or invalid values, and `ShardSequencer` partitioned 159 real files plus 1 unrecorded file disjointly across 6 shards with the unrecorded file placed at sort index 2 of shard 1 (between 18.2 s and 10.3 s).
- held: Attack 8 (`test/set-manifest.test.ts`, brief criterion 5): mutating `parseBeatsPerBar` in `src/shared/set-manifest.ts` for `'6/8'`, `undefined`, unreadable input, and `'0/4'` killed all 4 mutants on the remaining `it.each` table in `test/set-manifest.test.ts:147-159`.
- held: Attack 9 (`test/harness.ts`, caller contract): `git grep LOG_WAIT` found zero remaining references outside historical `docs/reviews/` archives, and `node -e 'import("./test/harness.ts")'` succeeded without Vitest, confirming Playwright e2e imports stay intact after extracting `test/wait-timeout.ts`.
- held: Attack 10 (custom test and hook timeouts across `test/`, brief criterion 4): TypeScript AST scan over `test/` confirmed no test or hook sets a timeout under `15_000` ms, no hook calls `vi.waitFor` or `expect.poll`, and the only two custom timeouts under `vitest.config.ts`'s `20_000` ms (`test/hub-coalescing.test.ts:205` and `test/contract-renames-and-clean-up.test.ts:138`, both `15_000` ms) are pre-existing and call neither `vi.waitFor` nor `expect.poll`.
- held: Attack 11 (branch scope and "What must stay true"): `git diff --name-status 1e795c96` confirmed 0 files changed under `src/`, `web/`, or `.github/`, the 6-shard CI matrix and greedy lightest-shard algorithm stay unchanged, and `pnpm check:private --range origin/main..HEAD` passed.
- cleared: `test/stage-status.test.ts:199-205` (deleted stylesheet colour test, brief criterion 5): reading the diff confirms it asserted `stylesheet.value(...)`, which `.claude/rules/testing.md` rule 2 explicitly forbids, while `e2e/stage-status.spec.ts:104-121` retains browser colour checks.
- cleared: `test/shard-plan.ts:33` (`seconds[file]` prototype-key lookup returns `NaN` for `'toString'`/`'constructor'`/`'__proto__'`): pre-existing untouched line on `1e795c96` and unreachable from any real test file because `vitest.config.ts:12` scopes discovery to `test/**/*.test.ts`.
- cleared: `test/contract-harness.ts:73` (`vi.waitFor(..., { timeout })`): lines 64-74 assign default `timeout = 5000`, so `undefined` never reaches `vi.waitFor`.

## Verdict

**1 proven break (0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW).** No merge blockers; Finding 1 is a LOW follow-up (`test/wait-for.ts:7` handling `{ timeout: undefined }`).
