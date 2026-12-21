# Pre-PR review: setlist-controller#309 ATEM recording log (adversarial)

**Branch:** `setlist-controller-309-recording-log` vs `origin/main` (merge-base `e067887818944bcfd158845e8f59b368283093ac`, "Merge pull request #308 from nick-vogel/setlist-controller-305-atem-recording")
**Reviewed at:** HEAD `da3fb1528554a72dfb1d534f5e603b382e651a09` (`setlist-controller#309 Attack fix: a report or a drop that comes while the server stops logs nothing and starts no timer`) + 0 files with uncommitted changes, 0 untracked files at start, 11 files total, +916 / −10
**Re-check scope:** Re-checking `docs/reviews/setlist-controller-309/pre-pr-review-2.md` against fix commit `da3fb1528554a72dfb1d534f5e603b382e651a09` (`src/server/atem.ts` +4, `test/atem.test.ts` +23). Note: `git log --diff-filter=A --format=%H -1 -- docs/reviews/setlist-controller-309/pre-pr-review-2.md` resolves to `da3fb1528554a72dfb1d534f5e603b382e651a09` itself because the review doc and the fix landed in the same commit (`git log "$DOC_AT"..HEAD --grep "pre-PR review 2 finding"` is therefore empty); the re-check inspects `da3fb15` directly as the named fix commit matching `pre-pr-review-2.md`'s Remediation section.
**Reviewed against:** `docs/reviews/setlist-controller-309/pre-pr-review-2.md`, `nick-vogel/setlist-controller#309`, `AGENTS.md`, `.claude/rules/public-repository.md`
**Date:** 2026-12-20
**Reviewer:** Gemini Neon (High), adversarial re-check

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Preserved repro on parent `da3fb15^` (`49be7e224ef8043124cce7e8f510c1f7d687f598`) | `git show da3fb15^:src/server/atem.ts` copied into `mktemp -d` mirror and executed `node <tmp>/repo/docs/reviews/setlist-controller-309/repros/stop-inflight-recording-packet.mjs` | **Failed as expected** (`exit 1`: `timersMidShutdown: 2` and bogus `"as it connects"` + `"lost the ATEM while it was recording"` log lines) |
| Preserved repro on HEAD `da3fb15` | `node docs/reviews/setlist-controller-309/repros/stop-inflight-recording-packet.mjs` | **Held** (`exit 0`: 0 mid-shutdown timers, 0 post-stop log lines, 0 leaked timers) |
| New regression test on HEAD `da3fb15` | `pnpm -s vitest run test/atem.test.ts -t "logs nothing for a report or a drop that comes while the server stops, and logs no minute line after"` | **Held** (1 passed) |
| Differential pre-stop & clean-stop parity (`da3fb15^` vs `da3fb15`) | Node parity probe in `mktemp -d` running connect, start, minute tick, drop while recording, reconnect with `elapsed`, clean stop, and `target.stop()` on both versions | **Held** (5 log lines and 166 report events strictly identical) |
| Full ATEM and connections test suites | `pnpm -s vitest run test/atem.test.ts test/atem-switcher.test.ts test/atem-switcher-restart.test.ts test/atem-switcher-signals.test.ts test/connections.test.ts` | **Pass** (5 files, 234 tests passed) |
| Typecheck, lint, private-terms guard | `pnpm -s typecheck && pnpm -s lint && pnpm -s check:private --range origin/main..HEAD` | **Pass** |
| Direct-caller and shutdown surface trace | Inspected `src/server/atem.ts:240-585` (`stopped`, `stop()`, `onConnection`, `onRecording`, `onGaveUp`, `connectOnce`, `retryLater`, `forgetRecording`, `record`) and `src/server/connections.ts:988-992` (`stop()`) | **Cleared** (no remaining post-stop path can log recording/drop lines or restart recording timers; no caller relies on `onConnection`/`onRecording` firing after `stop()`) |

**Overall:** `da3fb15` cleanly closes Confirmed Issue 1 (MEDIUM) from `docs/reviews/setlist-controller-309/pre-pr-review-2.md` and introduces no regressions. The preserved repro fails against `da3fb15^` (`49be7e2`) with the exact bogus log lines and restarted timers, and passes against HEAD `da3fb15`; the new regression test, all 234 ATEM and connections tests, typecheck, lint, and the parent-vs-HEAD parity probe all pass. No proven breaks remain in the re-check scope.

## Prior-review closure

- **Fully fixed (1 of 3):** Confirmed Issue 1 (MEDIUM — in-flight recording packet during `stop()` logs a bogus reconnect and drop and restarts recording timers), fixed in `da3fb1528554a72dfb1d534f5e603b382e651a09`. Both `switcher.onConnection` (`src/server/atem.ts:508-509`) and `switcher.onRecording` (`src/server/atem.ts:534-535`) now return immediately once `stopped` is `true`, matching `onGaveUp`, `connectOnce`, and `retryLater`. Verified red on `da3fb15^` and green on HEAD `da3fb15` via `docs/reviews/setlist-controller-309/repros/stop-inflight-recording-packet.mjs` and the new regression test in `test/atem.test.ts:2025-2044`.
- **Partially fixed (0):** None.
- **Untouched (2 of 3, deferred by decision):** Confirmed Issues 2 and 3 (both LOW — `logReport` overwriting `lastName` on mid-recording/stop name change, and coalesced `RecordingStatusUpdateCommand`s in one UDP packet) were intentionally not fixed in this pass per `pre-pr-review-2.md`'s Remediation section and go to the branch's end report.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Re-check Q1 — Finding 1 closure (`src/server/atem.ts:508-509, 534-535`): `node docs/reviews/setlist-controller-309/repros/stop-inflight-recording-packet.mjs` fails on `da3fb15^` (`49be7e2`) with `timersMidShutdown: 2` and the two bogus log lines, and exits 0 on HEAD `da3fb15`; the new regression test in `test/atem.test.ts:2025-2044` passes, and code inspection of `src/server/atem.ts:240-585` confirms no other callback or timer path can restart `stopTicking`/`stopLogging` or log recording/drop lines after `stop()` sets `stopped = true` and runs `forgetRecording()`.
- held: Re-check Q2 — Regression check on `da3fb15` (`src/server/atem.ts`, `src/server/connections.ts`): `stopped` starts `false` and is only set in `stop()`, which `connections.stop()` (`src/server/connections.ts:988-992`) calls once during shutdown (`src/server/server.ts:444`); the differential parity probe confirmed identical logs (5) and report events (166) between `da3fb15^` and `da3fb15` across connect, record, minute tick, drop, reconnect, clean stop, and shutdown, and all 234 tests across `test/atem.test.ts`, `test/atem-switcher.test.ts`, `test/atem-switcher-restart.test.ts`, `test/atem-switcher-signals.test.ts`, and `test/connections.test.ts` pass.

## Verdict

**No proven break — 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW.** Confirmed Issue 1 (MEDIUM) from `docs/reviews/setlist-controller-309/pre-pr-review-2.md` is closed with no regressions; the two deferred LOWs from `pre-pr-review-2.md` remain follow-ups for the branch's end report.
