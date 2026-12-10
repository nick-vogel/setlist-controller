# Pre-PR review: setlist-controller#220 Name the count-in start-waits check (adversarial)

**Branch:** `setlist-controller-220-name-count-in-check` vs `origin/main` (merge-base `8a21aeb`, "Merge pull request #264 from nick-vogel/setlist-controller-247-drop-lights-row-mac-line")
**Reviewed at:** HEAD `8eade00` (Merge remote-tracking branch 'origin/main' into setlist-controller-220-name-count-in-check) + 0 files with uncommitted changes, 0 untracked files, 1 file total, +8 / -8. Two commits: `85ef117` (setlist-controller#220 Name the "count-in whose start waits" check the controller writes out at each site), `8eade00`. The file: `src/server/playback-controller.ts` (+8 / -8).
**Reviewed against:** issue `nick-vogel/setlist-controller#220` ("Done when: One named predicate replaces the written-out check, the callback no longer repeats `startCount`'s own cancel and guard, and the count-in suites (`test/count-in.test.ts`, `test/count-in-cues.test.ts`, `test/count-in-change.test.ts`, `test/count-in-loop.test.ts`) stay green with no behaviour change"), `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/`. Prior review docs were not read, as the adversarial pass asks (and none exist for #220).
**Date:** 2026-12-09
**Reviewer:** Gemini 4 Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: the four count-in suites named in #220 | `pnpm exec vitest run test/count-in.test.ts test/count-in-cues.test.ts test/count-in-change.test.ts test/count-in-loop.test.ts` | 4 files, 106 tests passed |
| Setup: other direct `startPlaybackController` suites | `pnpm exec vitest run test/play-from-start-window.test.ts test/cue-lateness.test.ts` | 2 files, 30 tests passed |
| Setup: static and config checks | `pnpm typecheck`, `pnpm lint`, `pnpm check:config` | all pass |
| Setup: public repository rule | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, `git log --format='%h %ae %ce' 8a21aeb..HEAD` | all pass; both commits use GitHub noreply addresses |
| Attack 1: `startCount` when the count starts on the landing (`from === holder.time`), followed by a duplicate landing report and clock advance | `node` differential script comparing `$BASE` (`8a21aeb`) and HEAD `startPlaybackController` | held |
| Attack 2: `fromLive` `case 'position'` near-landing boundary (`landing ± EPSILON/2` vs `landing ± 2 * EPSILON`) and duplicate landing report after `countIn.started` becomes `true` | `node` differential script comparing `$BASE` and HEAD `startPlaybackController` | held |
| Attack 3: `waitForLanding` timeout boundary (`COUNT_IN_LANDING_MS - 1`, `COUNT_IN_LANDING_MS`, `2 * COUNT_IN_LANDING_MS`) | `node` differential script comparing `$BASE` and HEAD `startPlaybackController` | held |
| Attack 4: `fromLive` `case 'playing'` (`playing: false` while waiting, `playing: true` while waiting clears and cancels `landingWait`, `playing: true` after `startCount` preserves count-in) | `node` differential script comparing `$BASE` and HEAD `startPlaybackController` | held |
| Attack 5: `command` `case 'stop'` (`!playing && startWaits` clears immediately + double stop, `!playing && countIn.started` waits `LOOP_REPORT_MS` with no immediate `onChange`, `playing && countIn` waits for Live stop) | `node` differential script comparing `$BASE` and HEAD `startPlaybackController` | held |
| Attack 6: concurrent commands while `startWaits` is true (retarget via `previous`/`next` then landing report, `jump` to another song, `play-from-start`, and `connection: false`) | `node` differential script comparing `$BASE` and HEAD `startPlaybackController` | held |
| Attack 7: `waitForLanding` callback firing during `manualClock().stall()` (and on a clock delivering a late tick after cancel) after an earlier timer cleared or started the count-in | `node docs/reviews/setlist-controller-220/repro/wait-for-landing-stale-onchange.ts` and `$BASE` vs HEAD differential run | broke (LOW) |
| Attack 8: end-to-end `startRig` stall where `live-bridge`'s probe disconnects Live alongside a due `landingWait`, plus Node `setInterval`/`clearInterval` same-tick cancellation probe | `node` scripts against `test/harness.ts` (`startRig`) and Node `setInterval` | held |
| Attack 9: re-entrant `command({ kind: 'stop' })` inside `startPlaying` during `waitForLanding` timeout | `node` differential script comparing `$BASE` and HEAD `startPlaybackController` | held |
| Attack 10: failure path where `startPlaying` throws inside `waitForLanding` timeout, verifying `landingWait` stays cancelled on later ticks | `node` differential script comparing `$BASE` and HEAD `startPlaybackController` | held |
| Attack 11: TypeScript type-predicate false-branch narrowing of `startWaits` (`(held: CountIn | null): held is CountIn`) across all call sites | `tsc --strict` probe + code inspection of `src/server/playback-controller.ts:262`, `:846`, `:1353`, `:1370`, `:1587` | cleared |
| Attack 12: `if (landing)` clearing `countIn = null` at `:1337` without calling `cancelLandingWait()` while `landingWait` is active | code inspection of `landed()` (`:646-658`) and all writers of `playing`, `countIn`, and `waitingJump` | cleared |
| Attack 13: missed written-out `countIn && !countIn.started` or `!countIn || countIn.started` sites anywhere in `src/` | `git grep -n "started" src/server/playback-controller.ts` and `git grep -n "countIn" src/` | cleared |

**Overall:** One LOW behaviour change was proved by execution; ten attacks executed in total (below the twelve-attack cap), nine held, and three were cleared by reading. Removing the guard from `waitForLanding`'s callback without gating `onChange(snapshot())` on whether `startCount()` actually started causes a spurious duplicate `onChange(snapshot())` call whenever the callback fires after `countIn` was already cleared or started (reproduced with the repo's own `manualClock().stall()`). Because Node's `realClock` (`setInterval`/`clearInterval`) suppresses a cleared interval on the same tick and `server.ts`'s downstream consumers deduplicate identical snapshots, there is no production user path and the finding is capped at LOW as a follow-up rather than a merge blocker.

Angles with no separate attack, and why: `startWaits` is a pure synchronous local boolean predicate with no failure path or concurrency of its own beyond the four call sites exercised in Attacks 1 to 6.

## Confirmed Issues

### 1. `waitForLanding` publishes `onChange(snapshot())` unconditionally even when `startCount()` bails out — LOW
- **Location:** `src/server/playback-controller.ts:861-867` (and `startCount` at `src/server/playback-controller.ts:844-857`)
- **Attribution:** introduced — `git show 8a21aeb:src/server/playback-controller.ts | grep -n -A8 'const waitForLanding'` shows `$BASE` guarded `onChange(snapshot())` with `if (!countIn || countIn.started) return;`; `git log --oneline --reverse -S'startWaits' 8a21aeb..HEAD` identifies commit `85ef117` (`setlist-controller#220 Name the "count-in whose start waits" check the controller writes out at each site`) as the commit that removed the guard while leaving `onChange(snapshot())` unconditional.
- **Real-world trigger:** No plausible production user path is known under `realClock` (Node's `setInterval`/`clearInterval` skips a timer cleared by an earlier overdue timer on the same tick, confirmed in Attack 8, and `server.ts`'s `onChange` consumers deduplicate identical snapshots). LOW, capped: upgrade to MEDIUM if any production `Clock` implementation can deliver a due tick after its cancel function runs or if a direct `startPlaybackController` caller attaches non-idempotent side effects to `onChange` — check via `git grep -n "startPlaybackController\|every(" src/`.
**Evidence** — `src/server/playback-controller.ts:844-847` and `:861-867`:
```ts
  const startCount = () => {
    cancelLandingWait();
    if (!startWaits(countIn)) return;
    countIn.started = true;
```
```ts
  const waitForLanding = () => {
    cancelLandingWait();
    landingWait = clock.every(COUNT_IN_LANDING_MS, () => {
      startCount();
      onChange(snapshot());
    });
  };
```
**Failure mode** — When `startPlaybackController` runs on `manualClock()` (`src/server/clock.ts:27-58`) and `clock.stall(ms)` fires an earlier timer (such as `live-bridge.ts:215`'s probe timer) that clears or starts the waiting count-in (`connection: false`, `playing: true`, `stop`, or landing `position`), `manualClock.stall()` iterates over its pre-loop snapshot `[...timers]` (`src/server/clock.ts:52`) and still invokes `landingWait`'s callback. `startCount()` returns early on `!startWaits(countIn)` without mutating state or sending transport messages, and `waitForLanding` then calls `onChange(snapshot())` a second time with the unchanged snapshot (2 `onChange` calls vs 1 on `$BASE`). This contradicts #220's "no behaviour change" requirement and breaks the pattern used by the file's other guarded timer callbacks (`settleMeter` at `:409` `if (commitMeter()) onChange(snapshot());`, `startLostTimer` at `:799`, `waitForStart` at `:832`).
**Recommended fix** — Have `startCount` return whether it actually started the count-in, matching `commitMeter` at `src/server/playback-controller.ts:413-417`, and gate `onChange(snapshot())` on that return value:
```diff
   const startCount = () => {
     cancelLandingWait();
-    if (!startWaits(countIn)) return;
+    if (!startWaits(countIn)) return false;
     countIn.started = true;
     const { landing } = countIn;
     const { time: from, end } = countIn.count;
     startFromStopped(() => {
       startPlaying();
       if (from > landing + EPSILON) setSongTime(from);
     });
     const ms = ((end - from) * 60_000) / tempo;
     countOff(ms, true);
     waitForStart(ms);
+    return true;
   };
 
   const waitForLanding = () => {
     cancelLandingWait();
     landingWait = clock.every(COUNT_IN_LANDING_MS, () => {
-      startCount();
-      onChange(snapshot());
+      if (startCount()) onChange(snapshot());
     });
   };
```
**Remediation brief**
- **Design intent:** Timer callbacks inside `startPlaybackController` run outside `fromLive` and `command`, so they publish `onChange(snapshot())` only when their state transition actually occurred (as `settleMeter` does via `if (commitMeter()) onChange(snapshot());` at `:409`). `waitForLanding` delegates cancelling `landingWait` and checking `startWaits(countIn)` to `startCount()` so it does not repeat either check; returning a `boolean` from `startCount()` keeps that delegation while preventing a no-op tick from publishing a duplicate snapshot.
- **Full surface:** `src/server/playback-controller.ts:844-857` (`startCount`), `src/server/playback-controller.ts:861-867` (`waitForLanding`). Other callers of `startCount` (`src/server/playback-controller.ts:1353` in `fromLive` `case 'position'` and `src/server/playback-controller.ts:1581` in `command` `case 'count-in'`) ignore its return value and require no change.
- **Must preserve:** When `startWaits(countIn)` is true, `startCount()` still cancels `landingWait`, sets `countIn.started = true`, calls `startFromStopped`, `countOff(ms, true)`, and `waitForStart(ms)`, and `waitForLanding` still calls `onChange(snapshot())` once. When `startWaits(countIn)` is false, `startCount()` still calls `cancelLandingWait()` before returning `false`. If `startPlaying`, `setSongTime`, or `countOff` throws, `cancelLandingWait()` has already run and `onChange(snapshot())` is not called (unchanged). Pinned by `test/count-in.test.ts`, `test/count-in-cues.test.ts`, `test/count-in-change.test.ts`, `test/count-in-loop.test.ts`, `test/play-from-start-window.test.ts`, and `test/cue-lateness.test.ts`.
- **Do not touch:** `startWaits` at `src/server/playback-controller.ts:262` and its other three call sites (`:1353`, `:1370`, `:1587`), and `if (landing)` at `:1333-1339` (see Reviewed and Dismissed).
- **Proof:** `node docs/reviews/setlist-controller-220/repro/wait-for-landing-stale-onchange.ts` (exits 1 on HEAD `8eade00` with `Expected 1 onChange call during stall (connection lost), got 2`; exits 0 once fixed), followed by `pnpm exec vitest run test/count-in.test.ts test/count-in-cues.test.ts test/count-in-change.test.ts test/count-in-loop.test.ts`.

## Reviewed and Dismissed

- held: attack 1, count starting on the landing (`from === holder.time`) followed by a duplicate landing position report and `2 * COUNT_IN_LANDING_MS` advance; `node` differential run produced byte-identical output events between `$BASE` and HEAD (6 events).
- held: attack 2, `fromLive` `case 'position'` boundary (`landing + 2e-4` ignored, `landing + 0.5e-4` starts once, second report at `landing` ignored); `node` differential run matched `$BASE` identically (9 events).
- held: attack 3, `waitForLanding` timeout boundary (`COUNT_IN_LANDING_MS - 1` does not start, `+1` starts once, `+2 * COUNT_IN_LANDING_MS` does not repeat); `node` differential run matched `$BASE` identically (7 events).
- held: attack 4, `fromLive` `case 'playing'` (`playing: false` while waiting keeps count-in, `playing: true` while waiting clears and cancels `landingWait`, `playing: true` after `startCount` keeps count-in through landing); `node` differential run matched `$BASE` identically (4 and 10 events).
- held: attack 5, `command` `case 'stop'` (`!playing && startWaits` clears immediately and double stop does not re-publish, `!playing && countIn.started` waits `LOOP_REPORT_MS`, `playing && countIn` waits for Live stop); `node` differential run matched `$BASE` identically (5, 10, and 10 events).
- held: attack 6, concurrent commands while `startWaits` is true (retarget via `previous`/`next` then landing report, `jump` to another song, `play-from-start`, `connection: false`); `node` differential run matched `$BASE` identically (9 and 15 events).
- held: attack 8, end-to-end `startRig` stall where `live-bridge` disconnects Live alongside a due `landingWait` (`viewer.received` saw 1 `not-connected` snapshot because `hub.publish` deduplicates identical payloads), and Node `setInterval`/`clearInterval` test (`realClock bFired: false`).
- held: attack 9, re-entrant `command({ kind: 'stop' })` inside `startPlaying` during `waitForLanding` timeout; `node` differential run matched `$BASE` identically (8 events).
- held: attack 10, `startPlaying` throwing inside `waitForLanding` timeout; `cancelLandingWait()` already ran at `:845` so subsequent clock advances do not re-trigger `startCount`, matching `$BASE` identically (2 events).
- cleared: attack 11, TypeScript type-predicate false-branch narrowing of `startWaits` (`src/server/playback-controller.ts:262`, `(held: CountIn | null): held is CountIn` narrows a false branch to `null` even when `held` is a started `CountIn`). `startWaits` is local to `startPlaybackController` (not exported), and all four call sites (`:846`, `:1353`, `:1370`, `:1587`) either return immediately on `!startWaits(countIn)` or combine `startWaits(countIn)` with another boolean in `&&` with no `else`, so no code path on HEAD narrows a started `CountIn` to `null`.
- cleared: attack 12, `if (landing)` setting `countIn = null` at `src/server/playback-controller.ts:1333-1339` without calling `cancelLandingWait()`. While `landingWait` is active, `countIn` is non-null with `sent: false`, `waitingJump.section` is a `number`, and `playing` is `false` (`case 'playing'` at `:1370` clears the jump before setting `playing = true`), so `landed()` at `:652` always returns `false`.
- cleared: attack 13, missed written-out checks in `src/`. `git grep -n "started" src/server/playback-controller.ts` and `git grep -n "countIn" src/` show every `countIn && !countIn.started` and `!countIn || countIn.started` site was replaced by `startWaits`.

## Verdict

1 LOW break proved by execution (0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW); no merge blockers. Finding 1 (`waitForLanding` calling `onChange(snapshot())` unconditionally after `startCount()` returns early) is a LOW follow-up, capped because `realClock` suppresses cancelled same-tick intervals and `server.ts` deduplicates identical snapshots.

## Remediation, 2026-12-09
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | `5119177` setlist-controller#220 pre-PR review 1 finding 1: the landing wait publishes a change only when its tick starts the count | red→green: `pnpm exec vitest run test/count-in.test.ts -t "landing wait's tick"` (4 cases red on `5fa9370`, expected 2 to be 1; 5 passed on `5119177`), and the repro `node docs/reviews/setlist-controller-220/repro/wait-for-landing-stale-onchange.ts` exits 0; the four count-in suites, `test/play-from-start-window.test.ts` and `test/cue-lateness.test.ts` pass (141 tests) | 1 (the new describe's limit: the real clock skips a cleared interval, the manual clock's stall does not) | fixed, proved by execution: LOW tail opted in by Nick for finding 1; the control case "publishes the start it sends, once" went red on a scratch mutant that drops the tick's publish |

No CRITICAL, HIGH or MEDIUM finding was confirmed. Nick opted finding 1, the LOW, into a second pass, which turned the committed repro into tests in `test/count-in.test.ts` and closed it. No agent verify ran: the proof was executed red then green and the preserve suites pass, which is enough for a LOW.

### Known regressions, deferred
None.

### Rework briefs
None.

## Approach decisions
- A timer callback in `startPlaybackController` publishes `onChange(snapshot())` only when the transition it delegates reports that it ran: `startCount()` returns whether it sent the start, and the landing wait's tick gates its publish on it, mirroring `settleMeter`'s `if (commitMeter()) onChange(snapshot());`.
