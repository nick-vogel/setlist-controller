# Pre-PR review: setlist-controller lights outage logging (adversarial)

**Branch:** `lights-log-once` vs `origin/main` (merge-base `9c2e4cb1f313abb57c23cec2154bb9041ca597c7`, Merge pull request #288 from Aschenbath/fix/jump-grid-across-audio-tail-122)
**Reviewed at:** HEAD `4877287d62a3081c4e6647d03dca2092d3f7d12a` (Record the fix of finding 1 on the lights log), 0 uncommitted, 1 untracked (`docs/reviews/lights-log-once/fix-brief-1.md`), 7 files total vs merge-base, +482 / -10
**Re-checked doc:** `docs/reviews/lights-log-once/pre-pr-review-1.md`, added in `25f1b0f620621b791aa2ae38e0dec13a3fce8915` (Record the attack pass on the lights log: one medium), closure appended in `4877287d62a3081c4e6647d03dca2092d3f7d12a` (Record the fix of finding 1 on the lights log)
**Scope (fix commits):** 1 commit matching `--grep "pre-PR review 1 finding"` after `25f1b0f6` (2 files, +85 / -8; matches the closure table):
- `e31544d4197c49bb41ec930eaa4bc200553bc0a2` (pre-PR review 1 finding 1: say why a host name with several addresses failed): `src/server/eos.ts` (+13 / -1), `test/eos-outage-log.test.ts` (+72 / -7)

**Reviewed against:** `docs/reviews/lights-log-once/pre-pr-review-1.md`, `docs/reviews/lights-log-once/brief.md` (no issue), `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-31
**Reviewer:** Gemini Neon (high), adversarial pass (re-check)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Checkout, scope and SHAs | Checked `git remote -v`, `review-source`, `git merge-base`, `git status --porcelain`, `git log --diff-filter=A` on review 1, `git log --grep "pre-PR review 1 finding"`, `git show e31544d4` and `git cat-file -t` on all cited SHAs | Correct repo (`origin` is `setlist-controller`), brief source confirmed, 1 fix commit (`e31544d4`) matches the closure table, all cited SHAs verified as commits, `src/server/atem.ts` and `test/eos.test.ts` untouched. |
| Finding 1 repro: real dual-stack localhost | `node docs/reviews/lights-log-once/repro/hostname.mjs` | Held (exit 0). Both loopback addresses returned `ECONNREFUSED`; both the row and the single log line reported `The lights could not connect to Eos at localhost:<port>: ECONNREFUSED.`. |
| Finding 1 repro: changing causes across timeout | `node docs/reviews/lights-log-once/repro/alternating.mjs` | Held (exit 0). All three reasons (`ENETUNREACH.`, `no answer within 3 seconds`, `ECONNREFUSED.`) appeared in order on both the row and the log. |
| Differential regression check (parent `e31544d4^` vs HEAD) | Imported `git show e31544d4^:src/server/eos.ts` in a `mktemp -d` folder beside HEAD and ran the same single-address, IPv6 local-end, plain/punctuated/non-Error, named Mac with ` - Local (A)` label, timeout-precedence, clean-close and Mac-move sequences on both, plus the alternating multi-address sequence | Held. All six non-aggregate sequences matched identically between parent and HEAD; on the alternating multi-address sequence, parent dropped the third log line (2 lines, blank reason) while HEAD logged all three reasons. |
| Lights test suites | `pnpm exec vitest run test/eos-outage-log.test.ts test/eos.test.ts` | Passed: 258 passed across 2 files (`test/eos-outage-log.test.ts` 9/9 including all 6 new multi-address and fallback tests; `test/eos.test.ts` 249/249 unchanged). |
| Direct and indirect caller suites | `pnpm exec vitest run test/connections.test.ts test/set-builder-lights-config.test.ts` | Passed: 91 passed across 2 files (31 in `test/connections.test.ts`, 60 in `test/set-builder-lights-config.test.ts`). |
| Static and repo checks | `tsc --noEmit` (with buildinfo in `mktemp -d`), `eslint --no-cache src/server/eos.ts test/eos-outage-log.test.ts`, `pnpm check:private --range origin/main..HEAD` and `git diff --check origin/main...HEAD` | Passed (exit 0 on all four). |

**Overall:** Finding 1 (MEDIUM) from pre-PR review 1 is closed. `connectFailure` in `src/server/eos.ts` formats multi-address `AggregateError` connect failures from distinct sorted child error codes (or cleaned child messages when codes are absent) with clean fallbacks to the outer message, outer code and `'the connection failed'`, while keeping `report.problem` ahead of outage suppression and leaving `src/server/atem.ts` and `test/eos.test.ts` untouched. Both preserved repros pass, all 349 tests across the lights and caller suites pass, and differential execution against `e31544d4^` shows zero regressions on preserved single-address, timeout, close and move paths.

## Prior-review closure

- **Fully fixed (1 of 1):**
  - **Finding 1 (MEDIUM):** Fixed in `e31544d4197c49bb41ec930eaa4bc200553bc0a2`. `src/server/eos.ts:146-153` and `src/server/eos.ts:848` format connect errors inside the Eos adapter before passing the problem text to `fail`, preserving the destination prefix, stripping `LOCAL_END` from every message used, deduplicating and sorting per-address causes, and falling back to cleaned outer message, outer code, then `'the connection failed'`. `test/eos-outage-log.test.ts:170-223` covers changing and repeated causes across a timeout, reversed child order with mixed codes, uncoded child messages with changing local ports, outer message, outer code and empty aggregates. Both preserved repros (`hostname.mjs` and `alternating.mjs`) pass.
- **Partially fixed:** 0.
- **Untouched:** 0.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: Finding 1 dual-stack refusal (`node docs/reviews/lights-log-once/repro/hostname.mjs`) reported `ECONNREFUSED.` on both the connection row and the single error log line on real loopback sockets.
- held: Finding 1 alternating multi-address outage (`node docs/reviews/lights-log-once/repro/alternating.mjs`) logged and reported `ENETUNREACH.`, timeout and `ECONNREFUSED.` in order on HEAD while failing on `e31544d4^`.
- held: Differential check against `e31544d4^` confirmed identical row and log output for single-address IPv4/IPv6 errors with changing local endpoints, plain/punctuated/non-Error causes, a Mac label containing ` - Local (A)`, timeout precedence over a late error, named and unnamed clean closes, and Mac move resets.
- cleared: `src/server/eos.ts:146-153,848` and `git show e31544d4` leave shared `sentence` in `src/server/atem.ts`, connection sequencing, retry and liveness timers, OSC handling, arm/pause/fire logic, recovery/move resets, and `test/eos.test.ts` untouched.

## Verdict

No proven break. 0 CRITICAL, 0 HIGH, 0 MEDIUM and 0 LOW in this re-check. Finding 1 (MEDIUM) from pre-PR review 1 is closed, and no merge blocker remains.
