# Pre-PR review: setlist-controller lights outage logging (adversarial)

**Branch:** `lights-log-once` vs `origin/main` (merge-base `9c2e4cb1f313abb57c23cec2154bb9041ca597c7`, Merge pull request #288, fix/jump-grid-across-audio-tail-122)
**Reviewed at:** HEAD `c4eaac13b08ae2d6c4dc0ac827c0b79ca2205610` (Say the measured log lines are two hours of a longer outage), clean tree, 0 uncommitted, 0 untracked, 4 files total, +207 / -10
**Files:** `docs/install.md` (+1 / -1), `docs/reviews/lights-log-once/brief.md` (+33 / -0), `src/server/eos.ts` (+14 / -9), `test/eos-outage-log.test.ts` (+159 / -0)
**Reviewed against:** `docs/reviews/lights-log-once/brief.md` (no issue), `AGENTS.md`, `public-repository`, `testing` and the review rules
**Date:** 2026-12-31
**Reviewer:** GPT-6.3 Astra (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Checkout and scope | Checked origin, instructions, review source, merge-base, status, commit objects and diff | Correct repo and brief. Existing tests unchanged. |
| Default suite | `pnpm test` | 3,595 passed and 6 skipped across 156 files. |
| Lights suites | `pnpm exec vitest run test/eos-outage-log.test.ts test/eos.test.ts` | 252 passed across both files, including real loopback, arm, pause and fire checks. |
| Static checks | TypeScript with its build info in scratch, ESLint on both changed TypeScript files and `git diff --check origin/main...HEAD` | Passed |
| Hostname with several addresses | Real loopback refusal on both families, then simulated changes of cause on a manual clock. Ran both against HEAD and the merge-base. | Broke, finding 1. The last failure disappears from the log on HEAD. |
| Switch during a pending connection | Arm, fail, retry, switch, then deliver the old connect, data, error and close | Held. No old write or row change, and the move still paused the lights. |
| Timeout race | Partial frame, 2,999 ms then 1 ms, remaining bytes and error before close, then another timeout | Held. One timeout line and no recovery. |
| Repeated replies and silence | Two packets in one chunk, another reply, three unanswered pings, drop, retry with original failure | Held. One recovery, three timed pings, offline at four seconds and a fresh failure line. |
| Producer row changes | Drive the six tries in the brief through the real target and `startConnections`, recording rows on change | Held. Three log lines and five row changes in order, with no local endpoint. |
| Retry during a move | Same and unknown picks, then A to B one millisecond before retry, then back to A | Held. One connection to B, and A logged its reason again on return. |
| Shutdown | Stop between error and close, deliver close and advance one minute | Held. No failure, row update or reconnect. |
| Long outage | Alternate three codes over 1,200 failed tries with changing local IPv4 and IPv6 endpoints, a Unicode Mac label containing ` - Local (A)` and remote port 65535 | Held. Three log lines, 1,200 changes, intact Mac and remote address. |
| Failure without a local suffix | Alternate plain refusal and clean close, repeat with a local suffix | Held. Two log lines and four changes. |
| Independent targets | Fail two targets at the same address and recover only one | Held. Each logged the failure once and only one reported recovery. |
| New test sensitivity | Run the new file in scratch with the merge-base Eos module and unchanged dependencies | Held. All three failed on assertions at the base and passed at HEAD. |

**Overall:** The six tries from the brief give the right log and row updates for single-address errors. A supported hostname can produce an empty reason, and the new outage history then hides a different failure. Fix that formatting before merge.

## Confirmed Issues

### 1. A hostname with several addresses can lose the reason and hide a later refusal — MEDIUM

- **Location:** `src/server/eos.ts:836` and `src/server/eos.ts:729-733`
- **Attribution:** Pre-existing, exposed. At the merge-base, `git show` places the same call to `sentence(error)` at `src/server/eos.ts:831` and the previous-line comparison at lines 726-728. The formatter at `src/server/atem.ts:712-715` reads only the outer message. `git log --oneline --reverse -S'outage.has(problem)' origin/main..HEAD` points to `0c632fd8` (Log each reason once while the lights cannot reach Eos). The blank reason existed already. Suppressing the third line across an intervening timeout is new.
- **Real-world trigger:** The operator enters a hostname as supported by `docs/install.md:504,526`. It resolves to more than one address. When every attempt fails, [Node groups the failures](https://nodejs.org/api/net.html#socketconnectoptions-connectlistener). An operator trying to tell whether the network came back but Eos is still refusing connections can miss that change. The impact is diagnostic. The lights still show offline and retry.

**Evidence**

```ts
const message = error instanceof Error ? error.message : String(error);
return /[.!?]$/.test(message) ? message : `${message}.`;
```

```ts
report.problem(problem);
if (outage.has(problem)) return;
outage.add(problem);
```

**Failure mode**

On Node v26.3.0, both real loopback attempts returned `ECONNREFUSED`. The outer `AggregateError` had an empty message. Both the reported problem and the log ended in `: .` on the base and HEAD. The second repro simulates a multi-address `ENETUNREACH`, a timeout and a multi-address `ECONNREFUSED`. The base wrote three lines, with blank first and last reasons. HEAD wrote only the blank first reason and timeout. The refusal matched the first blank string. The change of network state is simulated, while the empty aggregate was observed on real sockets.

**Recommended fix**

Format failed connects in the Eos adapter before passing the problem to the row and outage history. For an aggregate, collect distinct child error codes in stable order, using cleaned child messages where codes are absent. Keep the configured destination in the existing prefix. When no usable child remains, use a nonempty cleaned outer message or code, then a readable connection failure as the last resort. Keep the current single-error formatting and remove the local endpoint from every message used. Add tests for changing and repeated causes, reversed child order, mixed codes, changing local ports and an empty aggregate.

**Remediation brief**

- **Design intent:** The target owns one outage per selected Mac. The full problem string feeds both surfaces and acts as the log key. Distinct causes must remain distinguishable even when the outer message is empty. A return to an earlier cause updates the row on every change.
- **Full surface:** Change the Eos-only formatter by `src/server/eos.ts:141` and its use at line 836. Extend `test/eos-outage-log.test.ts:60-109` and its cases from line 111. The single caller of `fail` feeds lines 729-733. The server registers Eos at `src/server/target-kinds.ts:17`. The row goes through `src/server/connections.ts:274-278,847` and `src/server/server.ts:295-303,375` to `web/src/ConnectionsPanel.tsx:84` and `web/src/ConnectionsSetup.tsx:46`. No view changes are needed. The builder at `src/set-builder/lights.ts:562` only validates this target.
- **Must preserve:** Keep `report.problem` before suppression, ordinary single-address messages and punctuation, timeout precedence, named and unnamed Mac wording, online close wording, and the recovery and move resets at `src/server/eos.ts:784-786,879-880`. Keep a meaningful failure on the row and in the log even if every child lacks detail. Preserve the unchanged `test/eos.test.ts` and all three new cases.
- **Do not touch:** Leave shared `sentence`, connection sequencing, retry and liveness timers, OSC handling, arm, pause and fire alone. See the timeout, repeated replies and move checks below.
- **Proof:** From the repo root run `node docs/reviews/lights-log-once/repro/hostname.mjs` on a dual-stack localhost, then `node docs/reviews/lights-log-once/repro/alternating.mjs`. The first requires a refusal on the row and in the log. The second requires all three reasons in order on both surfaces. Both failed at HEAD and must pass after remediation.

## Reviewed and Dismissed

- held: Late connect, data, error and close events after a move did not affect the new Mac or undo its pause.
- held: A partial reply at the timeout boundary and a later error left the timeout in place.
- held: Repeated replies logged one recovery, and the next outage logged the original reason again after the usual ping sequence.
- held: The six attempts reached the connection rows in the expected order, including earlier reasons returning without a new log line.
- held: Invalid and unchanged picks kept the outage, while a move canceled the old retry and a return started fresh.
- held: Shutdown before close canceled the retry and suppressed the pending failure.
- held: The 1,200-try simulation retained distinct codes and the configured destination while dropping changing local endpoints.
- held: The same refusal with and without a local suffix counted once alongside a clean close.
- held: Two targets with the same destination kept separate histories.
- held: All three new tests caught the old behavior through failing assertions.

## Verdict

One MEDIUM merge blocker, zero CRITICAL, HIGH or LOW findings. Fix finding 1 and rerun both proofs and the suites before merge.

## Remediation — 2026-12-31

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `e31544d4` pre-PR review 1 finding 1: say why a host name with several addresses failed | red→green: `node docs/reviews/lights-log-once/repro/hostname.mjs`, `node docs/reviews/lights-log-once/repro/alternating.mjs` and `pnpm exec vitest run test/eos-outage-log.test.ts` (5 of the 6 new tests failed before the fix; the sixth, an outer message kept when no address gives a cause, already passed) | 1 (why the reason comes from each address's error, and why sorted) | proved by execution |

Each of eight single changes to the formatter, such as leaving out the sort, a fallback or the removal of the local end, made at least one test in `test/eos-outage-log.test.ts` fail.

Preserve suites after the fix: `test/eos-outage-log.test.ts` and `test/eos.test.ts` (258 passed, the three earlier outage cases and `test/eos.test.ts` unchanged), `pnpm typecheck`, and ESLint on both changed files. The default suite ran in two halves (`--shard`) on a Mac loaded by other sessions, and no single pass had both halves green: 3 tests failed in the first pass and 1 other in the second, each on the harness's 8-second wait. The first half was green in the second pass (1,690 passed), and the second half in a third run of that half alone, all on the same code.

### Known regressions, deferred
- None.

### Rework briefs
- None.

## Approach decisions
- A connect that failed at every address of a host name gives its reason as the distinct codes of the addresses' errors, sorted, inside the Eos adapter. The shared `sentence` in `src/server/atem.ts` stays as it is and still ends the text.
