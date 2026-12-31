# Pre-PR review: pick-before-save Read a picked playlist without waiting for the save (adversarial)

**Branch:** `pick-before-save` vs `origin/main` (merge-base `df732424c6c147823889d5e1fa838f56c7022f00`, Merge pull request #459 from nick-vogel/edit-leaves-lights)
**Reviewed at:** HEAD `1fed9cd354cdff4d419e158680e2b1bc6f502b16` (Merge main), working tree clean, 10 files total (`docs/reviews/pick-before-save/brief.md`, `src/server/connections.ts`, `src/server/propresenter.ts`, `test/pick-before-save.test.ts`, `test/picks-in-memory.ts`, `test/propresenter-adapter.test.ts`, `test/propresenter-buttons-move.test.ts`, `test/propresenter-buttons.test.ts`, `test/propresenter-harness.ts`, `test/propresenter.test.ts`), +338 / −20
**Reviewed against:** `docs/reviews/pick-before-save/brief.md`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-31
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck on branch HEAD | `pnpm typecheck` | Pass |
| Lint on branch HEAD | `pnpm lint` | Pass |
| Stage config check on branch HEAD | `pnpm check:config` | Pass |
| Public-repo private terms and IP check | `pnpm check:private --range origin/main..HEAD` | Pass |
| Targeted branch and caller test suites on branch HEAD | `pnpm exec vitest run test/pick-before-save.test.ts test/propresenter.test.ts test/connections.test.ts test/start-up.test.ts test/propresenter-adapter.test.ts test/propresenter-buttons.test.ts test/propresenter-buttons-move.test.ts test/eos.test.ts` | Pass (8 files, 435/435 tests; `test/pick-before-save.test.ts` 9/9, `test/propresenter.test.ts` 43/43, `test/eos.test.ts` 249/249) |
| Attack 1: Real server process (`node src/server/main.ts`) sent `SIGTERM` 2 ms after the row shows a pick (brief criterion 11) | Standalone Node script in `mktemp -d` spawning 15 real `src/server/main.ts` processes against fake Live and fake ProPresenter, sending `pick`, waiting for the row to show the pick, waiting 2 ms, sending `SIGTERM`, and reading `propresenter-picks.json` | Held (15/15 kept the pick, all exited with code 0, max shutdown time 73 ms) |
| Attack 2: Non-pick commands (`fire-again`, `run-button`, `disarm`) sent from a still-connected producer during the up-to-1 s `connections.stop()` wait | Vitest repro `docs/reviews/pick-before-save/repro/commands-during-stop.test.ts` holding `propresenter-picks.json` rename, calling `server.close()`, and sending `pick`, `refresh`, `fire-again`, `run-button`, and `disarm` while `connections.stop()` awaits `propresenter.stop()` | Broke (`pick` and `refresh` were ignored and 0 HTTP requests reached ProPresenter, but `connections.command()` still ran `disarm` mutating the row, `run-button` logging a spurious `ProPresenter gave no answer to Next slide ... after 0 ms.` error, and `fire-again` writing a phantom `unmeasured: "fire-again"` line to `cue-lateness.log`; see Finding 1, LOW) |
| Attack 3: Two-pick race where Pick 1's presentation read (not only playlist read) ends last, plus chained saves under `stop()` (brief criteria 2 and 4) | Temporary Vitest test answering Pick 1's `/v1/playlist/...` 200 immediately while returning 500 twice on Pick 1's `/v1/presentation/...` so it resolves after Pick 2 completes, then releasing Save 1 (150 ms) and Save 2 (150 ms) during `server.close()` | Held (cue sent Pick 2's slide, row stayed on Pick 2, and `server.close()` waited for both chained saves so the file held Pick 2) |
| Attack 4: Save stall exceeding `STOP_SAVE_MS` (1 s) boundary, late rename settlement after folder removal, and unref'd timer exit speed (brief criterion 5) | Temporary Vitest test holding rename past 1 s (`server.close()` timing + `rm` before late `settle()`) plus standalone Node script calling `target.stop()` with no `process.exit()` | Held (`server.close()` returned in 1003 ms, late `settle()` after `rm` logged `ENOENT` with no unhandled rejection, and standalone Node process exited in 572 ms total without waiting 1 s for the unref'd timer) |
| Attack 5: Cue between `pick` and end of playlist read, both from unpicked and when switching from an already-read playlist (brief "What must stay true") | Temporary Vitest test hanging ProPresenter reads on pick A and on switching from read A to pick B, advancing Live across a cue before releasing reads | Held (0 triggers sent while read was pending in both cases; stale playlist A was never triggered after picking B) |
| Attack 6: Save failure paths (`writeFile` `EACCES`) and recovery on a subsequent pick (brief criteria 3 and 10) | Temporary Vitest test failing `writeFile` with `EACCES` on Pick 1, checking cue firing and log count, then picking Pick 2 | Held (Pick 1 stayed in use, cue fired, failure logged once with no unhandled rejection, and Pick 2's subsequent save succeeded cleanly) |
| Attack 7: Edge inputs directly on `proPresenterTarget.pick()` and double `stop()` | Temporary Vitest test calling `target.pick('', emptySet)`, `target.pick('does-not-exist', emptySet)`, `target.pick(valid, emptySet)`, `target.stop()` twice, and `target.pick(...)` after `stop()` | Held (empty/unknown choices ignored with 0 saves, empty set saved cleanly, double `stop()` was idempotent, post-stop `pick()` ignored) |
| Attack 8: `connections.ts` `stopped` guard across all check triggers and late-resolving `pick()` / `check()` (brief criterion 7) | Temporary Vitest test on `startConnections` with a target whose `stop()` and `pick()` are held pending; triggered `checkAll()`, `fileChanged()`, `status('offline'/'online')`, resolved pre-stop `pick()` and failing `check()` after `stop()` began | Held (no new `check()` started after `stop()`, and the pre-stop check resolving with `{ problems: ['could not be read'] }` left the row at `{ kind: 'not-checked' }`) |
| Attack 9: 1.5 s `rename` stall (> `STOP_SAVE_MS`) on `test/propresenter.test.ts` pick and restart tests and `closeAfterEach` cleanup (brief "What must stay true") | Temporary Vitest config with a setup file delaying `propresenter-picks.json` `rename` by 1.5 s on `shows the picked playlist` and `keeps the pick for the same set` | Held (both tests passed in 5459 ms and 2033 ms; late rename after `rm` logged `ENOENT` with no unhandled rejection) |
| Attack 10: `$BASE` red-check ("Before, nothing goes out") | Extracted `$BASE`'s `src/server/propresenter.ts` into `mktemp -d` and ran `pick()` with `rename` held | Held (`pick()` remained pending while `rename` was held at `$BASE`, confirming playlist read/check never started before this branch) |
| Attack 11: Lights' pick untouched and existing suites intact (brief "What must stay true") | `git diff $BASE -- src/server/eos.ts src/server/lights-picks.ts` and ran `test/eos.test.ts`, `test/start-up.test.ts`, `test/connections.test.ts`, and all ProPresenter suites | Held (zero diff in `eos.ts` and `lights-picks.ts`; all suites passed) |
| Attack 12: `slideTiming` outside title during `stop()` (`titleProblems` -> `/v1/libraries`) | Temporary Vitest test configuring a `slideTiming` file with an unmatched song title, hanging playlist read, and calling `server.close()` | Held (0 `/v1/libraries` requests sent after `stop()` began, and row check stayed unchanged) |
| Static clearances (Vitest `afterEach` LIFO order in `test/pick-before-save.test.ts`, `controller.close()` blocking `fromLive` before `connections.stop()`, `target.ts` caller contract, comment hygiene) | Executed Vitest hook-order check, read `src/server/playback-controller.ts:2292-2312`, `src/server/server.ts:436-455`, `src/server/target.ts:104`, and `git grep` across `src/` | Cleared (all 4 static checks cleared) |

**Overall:** Every acceptance criterion in `docs/reviews/pick-before-save/brief.md` held under execution, including the real `src/server/main.ts` `SIGTERM` test (15/15 kept), presentation-read-late races, save stalls beyond 1 s, save failure recovery, and the `$BASE` red-check. One LOW break was proven: `connections.command()` in `src/server/connections.ts` does not check `stopped`, so non-pick producer commands (`fire-again`, `run-button`, `arm`, `disarm`) still execute during the up-to-1 s `connections.stop()` wait while pages stay connected. Zero MEDIUM-or-higher blockers were found.

## Confirmed Issues

### 1. `connections.command()` still runs non-pick commands during the up-to-1 s `connections.stop()` wait — LOW

- **Location:** `src/server/connections.ts:866`
- **Attribution:** Pre-existing, exposed (widened). `git show df732424c6c147823889d5e1fa838f56c7022f00:src/server/connections.ts` shows `command(command)` at line 862 had no `stopped` guard at `$BASE`, while commit `f9de3a70` (`Ignore a pick while the server stops`) added `let stopped = false` to `src/server/connections.ts:281` and commit `712c6970` (`Read a picked playlist without waiting for the save`) widened ProPresenter's `stop()` from synchronous to up to 1000 ms (`STOP_SAVE_MS`) while `hub` keeps pages connected.
- **Real-world trigger:** An operator stops the server (`SIGTERM` / `launchctl bootout` or Ctrl-C) right after a ProPresenter playlist pick while the disk rename stalls (holding `connections.stop()` open for up to 1 s with the producer's page still connected), and the producer taps `Fire again`, a slide/ATEM button, or `Arm`/`Disarm` during that window. Consequence is limited: ProPresenter's `stopping.signal` is already aborted and Eos's socket is already destroyed, so no stage cue or slide change is sent; however, `fire-again` writes a phantom `unmeasured: "fire-again"` entry to `cue-lateness.log`, `run-button` logs a spurious `ProPresenter gave no answer to Next slide ... after 0 ms.` error (and on ATEM invokes `record()`/`cut()` on a closing switcher and starts an uncancelled `startCheck` timer in `src/server/atem.ts:435`), and `arm`/`disarm` mutates and broadcasts row state during shutdown.

**Evidence** — `src/server/connections.ts:860-873`
```ts
    async stop() {
      stopped = true;
      cancel();
      for (const entry of entries) settle(entry);
      await Promise.all(entries.map((entry) => entry.target.stop()));
    },
    command(command) {
      const entry = entries.find((entry) => entry.target.name === command.target);
      if (!entry) return;
      switch (command.kind) {
        case 'arm':
```

**Failure mode** — Producer picks `OCTOBER_25` while its `rename` is held, `server.close()` starts (`connections.stop()` sets `stopped = true`, calls `cancel()` and `settle()`, and waits on `propresenter.stop()`), and while waiting the producer sends `fire-again`, `run-button` (`next`), and `disarm`. `connections.command()` executes all three: the row changes from `arm: "armed"` to `arm: "disarmed"`, stderr logs `Setlist server: ProPresenter gave no answer to Next slide (/v1/presentation/active/next/trigger) after 0 ms.`, and `cue-lateness.log` records `{"target":"propresenter","song":1,"title":"There Is Freedom","section":"Verse 1","cause":"fire-again","slide":2,"lateMs":null,"actedMs":null,"unmeasured":"fire-again"}` even though 0 requests reached ProPresenter. Proved by `docs/reviews/pick-before-save/repro/commands-during-stop.test.ts` (exit 1 on HEAD `1fed9cd3`).

**Recommended fix**
```diff
--- a/src/server/connections.ts
+++ b/src/server/connections.ts
@@ -864,6 +864,7 @@ export function startConnections({
       await Promise.all(entries.map((entry) => entry.target.stop()));
     },
     command(command) {
+      if (stopped) return;
       const entry = entries.find((entry) => entry.target.name === command.target);
       if (!entry) return;
       switch (command.kind) {
```

**Remediation brief**
- **Design intent:** Once `connections.stop()` begins in `src/server/server.ts:446`, every target's `stop()` has been called, pending slide schedules are cancelled, and handed cues are settled before `log?.close()` and `hub.close()`. Because `hub` stays open during `connections.stop()` (up to `STOP_SAVE_MS = 1000` ms while ProPresenter waits on a stalled pick save), `connections` uses `stopped` to reject further work after shutdown begins; `command()` must honour `stopped` just as `runCheck()` already does so no target command mutates rows, writes phantom lateness-log lines, or invokes stopped targets.
- **Full surface:**
  - `src/server/connections.ts:866` — guard `command(command)` with `if (stopped) return;`.
  - Sole caller in `src/`: `src/server/server.ts:392` (`startHub` command callback) — no change needed.
  - Symmetric paths verified already guarded: `src/server/connections.ts:285,290` (`runCheck` checks `stopped`), `src/server/playback-controller.ts:2293,2308` (`controller.close()` sets `closed = true` before `connections.stop()`, so `deliver` and `moved` receive no Live events during stop), `src/server/propresenter.ts:1531` and `src/server/eos.ts:981` (keep their own post-stop `pick` guards for direct callers).
- **Must preserve:** All target commands (`arm`, `disarm`, `fire-again`, `run-button`, `pick`) while the server is running (`stopped === false`), and all existing shutdown/pick tests in `test/connections.test.ts`, `test/pick-before-save.test.ts`, `test/propresenter.test.ts`, `test/eos.test.ts`, `test/atem.test.ts`, and `test/start-up.test.ts`.
- **Do not touch:** `src/server/propresenter.ts:1207` (`Promise.race([saving, wait(STOP_SAVE_MS, undefined, { ref: false })])`), `src/server/propresenter.ts:1529-1535` (synchronous `pick` with `stopping.signal.aborted`), `src/server/connections.ts:281-298` (`runCheck` `stopped` check), `test/propresenter-harness.ts:31`, and `test/propresenter.test.ts:633` (all verified under Reviewed and Dismissed below).
- **Proof:** `pnpm exec vitest run --config docs/reviews/pick-before-save/repro/vitest.config.ts --root .` running `docs/reviews/pick-before-save/repro/commands-during-stop.test.ts` (currently fails with `arm` mutated to `"disarmed"`, spurious `ProPresenter gave no answer to Next slide` error logged, and a phantom `fire-again` line written to `cue-lateness.log`; must pass after the fix).

## Reviewed and Dismissed

- held: Attack 1 (real `node src/server/main.ts` process sent `SIGTERM` 2 ms after the row showed the pick, brief criterion 11): 15/15 runs kept the pick in `propresenter-picks.json`, exited with code 0, and completed shutdown in at most 73 ms.
- held: Attack 3 (two-pick presentation-read-late race and chained saves under `stop()`, brief criteria 2 and 4): delaying Pick 1's `/v1/presentation/E7B9D242-CF4D-40B2-A570-BA1AB638C967` with two 500s so it finished after Pick 2 kept Pick 2 in use for cues and row checks, and `server.close()` waited for both chained saves (150 ms + 150 ms) so the file ended with Pick 2.
- held: Attack 4 (`STOP_SAVE_MS` 1 s boundary, late rename after folder removal, and unref'd timer exit, brief criterion 5): with `rename` held indefinitely, `server.close()` returned in 1003 ms, releasing `rename` after `rm` logged `ENOENT` with no unhandled rejection, and a standalone Node process calling `target.stop()` without `process.exit()` exited in 572 ms total without waiting 1 s for `wait(STOP_SAVE_MS, undefined, { ref: false })`.
- held: Attack 5 (cue between `pick` and end of playlist read, brief "What must stay true"): 0 triggers went to ProPresenter while the playlist read was hung, both from unpicked to `OCTOBER_25` and when switching from already-read `OCTOBER_25` to `OCTOBER_11` (never firing stale `OCTOBER_25` slides).
- held: Attack 6 (save failure paths and recovery, brief criteria 3 and 10): failing `writeFile` with `EACCES` kept the pick in use for cues, logged the failure once with no unhandled rejection, and did not poison a subsequent pick's save to disk.
- held: Attack 7 (edge inputs directly on `proPresenterTarget.pick()` and double `stop()`): `pick('', emptySet)` and `pick('does-not-exist', emptySet)` triggered 0 saves, `pick(OCTOBER_25.id, emptySet)` saved cleanly, calling `stop()` twice was idempotent, and `pick()` after `stop()` was ignored.
- held: Attack 8 (`connections.ts` `stopped` guard across check triggers, brief criterion 7): once `connections.stop()` started, resolving a pre-stop async `pick()`, calling `checkAll()`, `report.fileChanged()`, and `report.status('offline'/'online')` started 0 new checks, and a pre-stop check resolving with `{ problems: ['could not be read'] }` left the row at `{ kind: 'not-checked' }`.
- held: Attack 9 (1.5 s `rename` stall on `test/propresenter.test.ts` and `test/propresenter-harness.ts:31` cleanup): both `shows the picked playlist` (5459 ms) and `keeps the pick for the same set` (2033 ms) passed under a 1.5 s `rename` stall, with late rename `ENOENT` handled cleanly after `rm`.
- held: Attack 10 (`$BASE` red-check): extracting `$BASE`'s `src/server/propresenter.ts` confirmed `pick()` stayed pending while `rename` was held, blocking the playlist read and check before this branch.
- held: Attack 11 (lights' pick untouched and existing suites): `git diff df732424c6c147823889d5e1fa838f56c7022f00 -- src/server/eos.ts src/server/lights-picks.ts` is empty, and all 8 suites (435/435 tests) pass.
- held: Attack 12 (`slideTiming` outside title during `stop()`): when `server.close()` aborted a playlist read with an unmatched song in `slideTiming`, `titleProblems` sent 0 `/v1/libraries` requests and the row check stayed unchanged.
- cleared: `test/pick-before-save.test.ts:27-29` (`afterEach` registration order): Vitest 5 runs `afterEach` hooks in LIFO stack order (verified by execution), so line 29 settles held saves before `closeAfterEach()` closes the rig.
- cleared: `src/server/server.ts:440-446` (`live` still open during `connections.stop()`): `controller.close()` at line 440 sets `closed = true` synchronously (`src/server/playback-controller.ts:2293,2308`), so `fromLive` drops all incoming OSC events before `connections.stop()` runs.
- cleared: `src/server/target.ts:104` and `src/server/connections.ts:928` (synchronous `pick` return type): `Target.pick` already allows `void | Promise<void>`, `connections.ts` awaits it before `runCheck`, and `connections.ts:922-926` guarantees non-null `list` for targets without `anyTime: true`.
- cleared: Comment hygiene and `.claude/rules/public-repository.md` / `.claude/rules/testing.md` across all changed files: every updated comment explains a non-obvious constraint matching the code beside it, `pnpm check:private --range origin/main..HEAD` passes, and no new sleeps were introduced in the default suite.

## Verdict

1 LOW break (follow-up); 0 MEDIUM-or-higher merge blockers. The branch satisfies every acceptance criterion and constraint in `docs/reviews/pick-before-save/brief.md`. Finding 1 (`connections.command()` accepting non-pick commands during `connections.stop()`) is a LOW follow-up with a one-line fix and preserved repro in `docs/reviews/pick-before-save/repro/commands-during-stop.test.ts`.
