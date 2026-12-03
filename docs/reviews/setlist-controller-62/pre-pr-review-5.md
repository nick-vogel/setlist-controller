# Pre-PR review: setlist-controller#62 Guide and cues

**Branch:** `setlist-controller-62-guide-and-cues` vs `origin/main` (merge-base `8ab9d51`, "Merge pull request #110 from nick-vogel/setlist-controller-54-release-copy")
**Reviewed at:** HEAD `99b7562` (setlist-controller#97 Count in starts from the count's first bar on real Live (round 2: the start waits for the jump)) + 0 files with uncommitted changes, 0 untracked files, 111 files total, +8964 / −751
**Delta under review:** since `286f504` (setlist-controller#97 Count in starts from the count's first bar on real Live), the HEAD that `pre-pr-review-4.md` reviewed. Since then: `0ae31f2` (pre-PR review 4, the doc and its repro only), `4767a25` (a merge of `origin/main` at `8ab9d51`, setlist-controller#54's release copy, which reached `main` through its own reviewed PR; only its hand-resolved `README.md` paragraph and the auto-merged `docs/install.md` were reviewed here), `e59fd7d` (setlist-controller#97 round 2, "Count in sends the start and the set a tick after its jump": 13 files, +502 / −116), and `99b7562` (the #97 lane's merge, with no change to the tree: `git diff e59fd7d 99b7562` is empty). The delta is 30 files, +1352 / −255, of which the branch's own code is `e59fd7d`.
**Reviewed against:** `nick-vogel/setlist-controller#97` reopened (decision 23: Live ignores a `set/current_song_time` in the tick of a stopped `cue_point/jump` and a `start_playing`, setlist-controller-archive#619) and its round-2 plan and recorded decisions; epic `#62`; `pre-pr-review-4.md` and its Approach decisions; the #97 lane's own review of `e59fd7d` (12 LOWs, listed under "Carried from the lane review" below); `AGENTS.md`, `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`. Delta-scoped (no `--fresh`).
**Date:** 2026-12-03
**Reviewer:** 2 code-review agents + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Install | `pnpm install --frozen-lockfile` | up to date |
| Lint | `pnpm lint`; `pnpm exec eslint` on the new repro file | pass (exit 0) both |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Private terms | `node scripts/check-private-terms.mjs --range origin/main..HEAD` | pass (exit 0) |
| The delta's suites and their neighbours | `pnpm exec vitest run test/count-in.test.ts test/count-in-cues.test.ts test/count-in-change.test.ts test/count-in-loop.test.ts test/fake-live-transport.test.ts test/contract.test.ts test/eos.test.ts test/guide-mute.test.ts test/pre-service-check.test.ts test/spoken-cues.test.ts test/metronome.test.ts test/safe-mode.test.ts test/server-job.test.ts test/start-up.test.ts` | 563 of 563 pass (5-minute load 18.5 to 17.1 on 14 cores) |
| Whole unit suite, build, e2e | not re-run here (5-minute load above the 14 cores). The #97 lane's implement and merge workers ran all five full checks green at `e59fd7d`, whose tree equals HEAD | green by record |
| Merge `4767a25` resolution | finder B split the conflicted README paragraph ("The URL sets the role, with no login") at base, branch, `main` and merge into sentences and diffed them; `git show --cc 4767a25 -- docs/install.md` | clean: branch-to-merge is exactly base-to-main (the Dev and Production sentence), main-to-merge is exactly base-to-branch; `docs/install.md`'s two edits are 150 lines apart |
| Em-dashes in shipped copy | `git diff 286f504 HEAD -- README.md docs src e2e \| grep '^+' \| grep -c '—'` | 0 |
| Every path that ends or replaces a waiting start | finder A traced `clearJump`, `jumpTo`, `startFromTop`, a changed set, a disconnect, `retarget`, Stop, a playing report, a second press | `landingWait` is cancelled on each, and its callback re-checks `!countIn \|\| countIn.started`; gap: finding 1 |
| The report ordering on the stopped landing report | finder A traced `lost`, `countLost`, `landed`, `enteredCountOff`, `startCount`, `sendCountIn` in the position case | each reads the landing correctly; gap: finding 2 (a stale report inside the count before the start) |
| Findings 1 and 2 by execution | controller-input repro `docs/reviews/setlist-controller-62/repro/review-5-count-in-landing-wait.test.ts` | red at HEAD (`expected [ 'jump 2' ] to deeply equal []`; `countIn` false where true is expected). Both recommended fixes applied together in a scratch worktree: the repro green, and the 13 count-in, cue, guide, metronome, transport, jump, safe-mode and pre-service suites 563 of 563 green, typecheck green |
| Finding 3 by mutation | scratch worktree, the start's trigger at `playback-controller.ts:1242` with `near(event.beats, countIn.landing)` dropped | every count-in suite stays green (106 of 106); only the repro's third case goes red |
| Finding 4 by mutation | scratch worktree, `fake-live.ts:418` `if (startedInJumpTick) return;` disabled | `test/fake-live-transport.test.ts` goes red, `test/contract.test.ts` stays green; with the recommended fix the contract test goes red under the mutant and is green without it (29 of 29) |
| Fake Live tick model edges | finder B scratch tests: a jump, a set, then a start in one tick; a set a tick later; `continue_playing` in the tick; a jump to where the playhead sits; a jump while playing; two jumps in one tick | all as the model and its comment state, except a stop in the same tick (a nit, below) |
| Contract count-in step and report rows | finder B read `jumpThenStartAndSetStep`, `interruptedRun`, `report.ts` and `docs/install.md` | the step sends the controller's sequence and wait; eight rows match eight behaviours |
| Tautology audit of the delta's tests | the #97 lane's audit of `e59fd7d`; finder A's mutants of the early Stop branch, the playing report's `clearJump` and the second-press refusal | each turns a changed test red; gaps: findings 3 and 4 |
| Real Live, AbletonOSC, Eos, ProPresenter | not run | guardrails. The real-Live contract run for #97 is a filed proposal for Nick |

**Overall:** The round-2 change does what #97's reopen asked: Count in from stopped now jumps to the landing and holds `start_playing` and the set until Live reports the landing or 250 ms pass, the fake Live ignores a set in a stopped jump's tick, and the contract's count-in step sends the controller's own sequence. Four new LOWs: a Count in pressed before Play's start is reported is accepted and then dropped by that report, leaving its jump in Live; a stale stopped report inside the count before the start can end the count-in later (pre-existing in this branch); the landing check that triggers the start has no test that goes red; and the new one-tick contract row reads "no" whatever Live does. Nothing blocks the PR; finding 1 is a one-token guard and can ride along.

## Approach decisions
- Carried forward from round 4, unchanged: the order's path check judges only the sections the built set holds; a view's current highlight sets its own text colour over a skipped section's grey; the path warning names the first entry the built song cannot play; a called-back skipped section is tested as "the same as any current section"; the overlap wiring is pinned in `test/set-builder-plan-order.test.ts`; the WebKit display-asleep hang is avoided with the launch wrapper; the wrapper steps aside when WebKit is not installed; before the count is reached, a playing report on the landing is no proof of a lost move (`countLost`); a lost stopped jump ends the count-in.
- Superseded by #97 round 2 (`e59fd7d`): Count in from a stopped Live jumps to the landing, then holds `start_playing` and the set until Live reports the playhead on the landing while stopped, or `COUNT_IN_LANDING_MS` (250 ms) passes; a count that starts on the landing sends its jump and start at once with no set. The count's word and the lost-start timer run from the start, not the press.
- #97 round 2's recorded decisions for the wait: Stop ends the count-in at once and sends the stop; a tap in another song, Play from start, a changed set or Live lost ends it and drops the start; a tap in the target's song, Previous or Next retargets and keeps the waiting start; a playing report (started at the laptop) ends it with no start; a second Count in is refused while a count-in is held and Live has not reported playing.
- The fake Live's tick is one turn of its event loop: a stopped jump opens it, `setImmediate` closes it, and a set after a `start_playing` inside it is ignored.
- This round, finding 1: Count in also refuses while Play's start is unreported, mirroring Play's own guard (`if (playing || countIn || startSent) return;` at `:1393`).
- This round, finding 2: `reached` counts only reports after the count-in's start has gone; a stopped report before it is a move Live made before the press.
- This round, finding 4: the one-tick contract row is judged on the reports after the jump's own report on the Verse's locator.
- Round 4's finding 1 recommended a `heldEnd` guard while a count-in has not reached its count; #97 round 2 left it in collector #113 (`heldEnd` untouched). It stands as recorded there.

## Prior-review closure
Round 4 (`pre-pr-review-4.md`, at `286f504`) confirmed 3 findings, all LOW. No `/pr-review-remediate` ran on it; #97 round 2 fixed what fell on lines it replaced, and filed the rest in collector #113.
- **Fully fixed: 1.** Finding 3 (comment hygiene): both entries, the fake Live's "nor whether a set while playing does; here neither does" (`src/fake-live/fake-live.ts:195`) and the semicolon-separated behaviours list in `docs/install.md:226`.
- **Partially fixed: 1.** Finding 2 (a fake test's name claims the jump is required): the contract half is fixed, as `jumpThenStartAndSetStep` now parks on the Chorus first (`parkOnChorus`, `src/contract/run.ts:567`). The fake test's rename is left by decision, since it is #59's text verbatim, and is filed in #113.
- **Untouched: 1.** Finding 1 (a lost count-in set can stop Live at the End of the song before): `heldEnd` at `src/server/playback-controller.ts:1229` is unchanged, filed in #113. With the start now waiting for a stopped landing report, a playing report on the landing is rarer still.
- Needs Further Investigation A (a second Count in before Live reports the first start): the server half is closed by `if (playing || countIn) return;`, and finding 1 below is the one gap in it. The button half (`web/src/CountInButton.tsx`) is in #113. Round 3's Needs Further Investigation A and the earlier rounds' open LOWs stand; the delta touches none of their files.
- No prior MEDIUM or higher finding is open. No prior finding was resolved only by editing a comment or a doc.

## Confirmed Issues
### 1. A Count in pressed before Play's start is reported is accepted, then dropped by that report, and its jump stays in Live — LOW
- **Location:** `src/server/playback-controller.ts:1404` (the `count-in` guard), with `:1259` (the playing report ending a waiting count-in)
- **Attribution:** introduced by `e59fd7d`. `git log -S'if (playing || countIn) return;'` and `git log -S'if (event.playing && countIn && !countIn.started) clearJump();'` both name only `e59fd7d`. At `4767a25` the same presses kept the count-in held (finder A's scratch test on both commits).
- **Real-world trigger:** Live stopped; the leader presses Play (or Play from start), then Count in before Live reports playing, about one AbletonOSC tick, up to `LOOP_REPORT_MS` when the report is late. The button is enabled on `!playing` alone (`web/src/CountInButton.tsx`), so the press is accepted. No observed user path: two different presses within a tick. Capped at LOW: raise to MEDIUM if the real-Live contract run shows a `cue_point/jump` straight after `continue_playing` or `start_playing` moves a playing Live at the next bar line.

**Evidence**
```ts
case 'play':
  if (playing || countIn || startSent) return;          // :1393
...
case 'count-in': {
  if (playing || countIn) return;                       // :1404
...
// case 'playing':
if (event.playing && countIn && !countIn.started) clearJump();   // :1259
```
**Failure mode** — Stopped at 14, Play sends `continue`; Count in to song 2's Verse is accepted (no `startSent` check) and sends `jump 2`, then waits for the landing. Play's own `playing: true` report reaches `:1259`, reads it as "started at the laptop", and clears the count-in: no start, no set, `countIn` and `jump` null. Live plays on from Play's resume point with a `cue_point/jump` to song 2's Count Off it received after `continue_playing`, which the server no longer tracks. The new comment at `:1400` says the refusal works "as Play waits for a start too", and Play's guard checks `startSent`, which this one does not. Proved by the repro's first case: `expected [ 'jump 2' ] to deeply equal []`.
**Recommended fix**
```diff
-          if (playing || countIn) return;
+          if (playing || countIn || startSent) return;
```
**Remediation brief**
- **Design intent:** a start sent to a stopped Live is not real until Live reports playing. Play refuses while a count-in is held or its own or a count-in's start is unreported (`startSent`, armed by `startFromStopped`'s `askStart` for `LOOP_REPORT_MS`). Count in has to refuse the same window, or its waiting start meets the other start's report, which `:1259` treats as Live started by hand. The two guards are a symmetric pair.
- **Full surface:** `src/server/playback-controller.ts:1404` and its comment at `:1399-1403` ("as Play waits for a start too" then holds). Add the repro's first case as a test in `test/count-in-cues.test.ts` beside the other controller-stub count-in tests, or as a rig test in `test/count-in.test.ts` beside "a second Count in is refused, and the first start goes once" (`:315`), named for the rule: "Count in is refused while the start Play sent is unreported".
- **Must preserve:** a second Count in refused while one is held (`test/count-in.test.ts:315`); Count in refused while Live plays (`:631`); Play from start then a quick Count in also refused (`startFromTop` arms `startSent` through `startFromStopped`); a count-in accepted once Live has reported stopped and no start waits. Run `pnpm exec vitest run test/count-in.test.ts test/count-in-cues.test.ts test/count-in-change.test.ts test/count-in-loop.test.ts test/transport.test.ts test/metronome.test.ts`.
- **The fix's own failure:** when Live never reports Play's start (a lost start), Count in is refused until `askStart`'s `LOOP_REPORT_MS` timer clears `startSent`, one second, then accepted. That is the same window Play itself has.
- **Do not touch:** the playing report's `clearJump` at `:1259` (a recorded decision: Live started at the laptop ends a waiting count-in).
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-5` from the repo root (`--root` because `vitest.config.ts` includes only `test/**`). At HEAD the first case fails; with the fix it passes (executed in this review).

### 2. A stale stopped report inside the count, before the start has gone, marks the count reached, and the start's report on the landing then ends the count-in — LOW
- **Location:** `src/server/playback-controller.ts:546-555` (`countLost`, `countIn.reached = true` at `:550`)
- **Attribution:** pre-existing in this branch, not on `$BASE`. The landing exemption that this defeats (`!countIn.reached` then `!near(after, countIn.landing)`) is from `5e81ef5` (`git log -S'near(after, countIn.landing)'`); `countIn.reached = true` is on `main` already. At `286f504` and `4767a25` the same inputs fail the same way (finder A's scratch test at `4767a25`), so `e59fd7d` neither introduced nor widened it: the stale report must still arrive after the press.
- **Real-world trigger:** Live stopped; the leader taps a section that lies inside a count, such as song 2's Intro, then presses Count in to the section after it within one AbletonOSC tick, so the tap's stopped report arrives after the press; then real Live reports playing and the landing while playing before the set's move. The fake never reports the landing while playing, and real Live's order is unconfirmed. Capped at LOW: raise to MEDIUM if the real-Live contract run's count-in step shows a playing report on the landing before the set's beat (its `positions`).

**Evidence**
```ts
const countLost = (after: number) => {
  if (!countIn || countIn.sent) return false;
  const { time, end } = countIn.count;
  if (after >= time - EPSILON && after < end - EPSILON) {
    countIn.reached = true;
    return false;
  }
  if (!playing) return false;
  if (!countIn.reached) return !near(after, countIn.landing);
```
**Failure mode** — Stopped at 14, tap song 2's Intro (32), Count in to the Verse (count 28 to 36, landing 16): sends `jump 2` and waits. The tap's stale stopped report at 32 is inside the count, so `reached` becomes true though nothing sent could have put Live there. The landing report at 16 starts the count (`start`, `set 28`). Live reports playing, then 16 while playing, the report the landing exemption exists for; with `reached` true, `countLost` returns true and `clearJump` ends the count-in. Proved by the repro's second case (`countIn` false); its control without the stale report holds.
**Recommended fix**
```diff
     if (after >= time - EPSILON && after < end - EPSILON) {
-      countIn.reached = true;
+      if (countIn.started) countIn.reached = true;
       return false;
     }
```
**Remediation brief**
- **Design intent:** `reached` is proof that the count-in's own move put Live in the count, after which a report outside the count and target is Live playing out of it. Before the count-in's start has gone, no report can be that proof: a stopped report then is the jump's move or a move Live made before the press. After the start, a report in the count, stopped or playing, is the set's move and counts.
- **Full surface:** `src/server/playback-controller.ts:550`; the comments that state the rule, `:244-245` ("reached is whether a report has put the playhead inside the count, which proves the move to its start was made") and `:539-540` ("Once a report has put the playhead in the count, the move was made"), each to say "since its start went". Add the repro's second case as a controller-stub test in `test/count-in-cues.test.ts`, beside "the start's report on the locator the count-in jumped to".
- **Must preserve:** a count that starts on the landing (`started` true at the press) marks `reached` on its first report in the count; a count-in that has reached its count and plays out of it holds and sends its jump late (`test/count-in.test.ts`, `test/count-in-change.test.ts`); "holds a count-in whose target is the section a stale tap report moves the playhead forward into" and "... back into from later" (`test/count-in.test.ts:1058`, `:1082`). Run the suites named in finding 1's Must preserve plus `test/eos.test.ts test/spoken-cues.test.ts`.
- **The fix's own failure:** a stopped in-count report that is really the set's move but arrives after `startCount` still counts, which is right. A stale report inside the count before the start is now ignored for `reached`, so a later real lost set still ends the count-in on its first playing report off the landing.
- **Do not touch:** the landing exemption itself and the stale-landing-report trigger (the lane's F2.2, deferred to real Live); both are recorded.
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-5`. At HEAD the second case fails; with the fix it passes, and with both fixes 563 of 563 tests in the delta's suites pass (executed in this review).

### 3. The landing check that triggers the waiting start has no test that goes red — LOW
- **Location:** `src/server/playback-controller.ts:1242`
- **Attribution:** introduced by `e59fd7d`.
- **Real-world trigger:** none on its own; a later edit that loosens the check would send the start and set on any stopped report, a stale tap's included, which can share the jump's tick on real Live (the trap #97 fixes), and no test would catch it. Test-quality gap (`tests-can-go-red`, `test-every-fallback-path`), LOW.

**Evidence**
```ts
if (countIn && !countIn.started && !playing && near(event.beats, countIn.landing)) startCount();
```
**Failure mode** — With `near(event.beats, countIn.landing)` dropped, every count-in suite stays green (106 of 106). The tap-in-flight tests (`test/count-in.test.ts:1058`, `:1082`) hold replies and then advance `COUNT_IN_LANDING_MS`, so their start goes on the timer and their stale report comes after it; no test feeds a stopped report off the landing during the wait.
**Recommended fix** — Add the repro's third case as a test: Count in from stopped at 14, a stopped report at 40 sends nothing, then the report at 16 sends `start` and `set 28`.
**Remediation brief**
- **Design intent:** a stopped report on the landing proves Live made the count-in's jump on an earlier tick, so the start cannot share it; a stopped report anywhere else during the wait is a move Live made before the press and must not start anything.
- **Full surface:** a new test in `test/count-in-cues.test.ts` (controller stub) or `test/count-in.test.ts` (rig, with a held reply), named for the rule: "a count-in's waiting start ignores a stopped report off its landing". No production change.
- **Must preserve:** the existing wait tests (`test/count-in.test.ts:191`, `:226`, `:315`).
- **Proof:** the repro's third case is green at HEAD and red with the check dropped. In a scratch worktree: `sed -i '' 's/ \&\& near(event.beats, countIn.landing)) startCount/) startCount/' src/server/playback-controller.ts`, then run the new test; it must fail.

### 4. The new one-tick contract row reads "no" whether or not Live ignores the set — LOW
- **Location:** `src/contract/run.ts:582-588` (`jumpStartAndSetInOneTickStep`, `sentAt` taken before the jump) and `:554-562` (`observePlaysFromSetTime`, `after.every(...)`); `test/contract.test.ts:144` and `:147`
- **Attribution:** introduced by `e59fd7d` (the step is new in it).
- **Real-world trigger:** Nick runs the contract on real Live after a Live upgrade that honours a set in the jump's tick: the row still reads `| no | no |`, agreeing with the fake, so the fake's trap model is never questioned. The controller is safe either way (waiting for the landing works on both Lives), so the cost is a blind check, LOW.

**Evidence**
```ts
await parkOnChorus(run);
const sentAt = run.now();
run.send(abletonosc.jump(CUE.verse));
run.send(abletonosc.startPlaying());
run.send(abletonosc.setSongTime(SET_TIME_BEATS));
...
: yesNo(run.latestPlaying() === 'yes' && after.every(({ beats }) => beats >= SET_TIME_BEATS && beats < SET_TIME_BEATS + BEATS_PER_BAR));
```
**Failure mode** — `parkOnChorus` makes the jump a move Live reports, and `sentAt` is before it, so `run.positions(sentAt)` always holds the jump's own report at 16, below 20, and `every` is false. With the fake's `if (startedInJumpTick) return;` disabled (the set applied), `test/fake-live-transport.test.ts` goes red and `test/contract.test.ts` stays green with `'plays from the beat set': 'no'`.
**Recommended fix**
```diff
-function observePlaysFromSetTime(run: Session, current: StepRecord, sentAt: number, observation: string) {
-  const after = run.positions(sentAt);
+function observePlaysFromSetTime(run: Session, current: StepRecord, sentAt: number, observation: string, jumpedTo?: number) {
+  const after = run.positions(sentAt).filter(({ beats }) => jumpedTo === undefined || Math.abs(beats - jumpedTo) >= LANDING_TOLERANCE_BEATS);
```
```diff
-  observePlaysFromSetTime(run, current, sentAt, PLAYS_FROM_SET_TIME_IN_JUMP_TICK.observation);
+  observePlaysFromSetTime(run, current, sentAt, PLAYS_FROM_SET_TIME_IN_JUMP_TICK.observation, cueTime(CUE.verse));
```
**Remediation brief**
- **Design intent:** the one-tick row exists to tell whether real Live still ignores a set sent in a stopped jump's tick after `start_playing`, the trap the fake models and the controller's wait avoids. Its judgement must turn on where playback runs after the start, so the jump's own report on the Verse's locator is set aside; a Live that ignores the set then reports 16 and on (no), a Live that applies it reports 20 and on (yes).
- **Full surface:** `src/contract/run.ts:554-555` (the helper) and `:588` (the one-tick step's call); the helper's comment at `:551-553` ("whether every playhead report since sentAt is in the bar from the beat set") to name the jump's report it sets aside. The other two callers, `setTimeThenStartStep` and `jumpThenStartAndSetStep` (`:620`), pass nothing and keep today's judgement.
- **Must preserve:** `test/contract.test.ts`'s `| no | no |` rows and `'plays from the beat set': 'no'` for both the stopped-set and one-tick steps, and the count-in step's `yes` with `landing reported: yes`; `src/contract/report.ts` rows and `fake:` values unchanged. Run `pnpm exec vitest run test/contract.test.ts test/fake-live-transport.test.ts`.
- **The fix's own failure:** a real Live that ignores the set and reports only the locator once and nothing after during the second leaves `after` empty, which reads `unobserved`, not a false `yes`; AbletonOSC's listener reports a playing Live's position continuously, so this needs a silent listener, which the listen step already flags.
- **Proof:** in a scratch worktree, apply the fix and disable the fake's `if (startedInJumpTick) return;` (`src/fake-live/fake-live.ts:418`): `test/contract.test.ts` "records that neither a set current_song_time while stopped then start_playing, nor ..." fails (`"plays from the beat set": "yes"`); restore the fake and both files pass, 29 of 29 (executed in this review, with typecheck and eslint green).

## Needs Further Investigation
### A. Round 3's Needs Further Investigation A stands
The hundred-page e2e test under heavy load; untouched by this delta.

## Reviewed and Dismissed
- `landingWait` outliving the count-in: cancelled in `clearJump`, `jumpTo` and `startCount`, which covers Play from start, a changed set, Live lost, a tap in another song, `lost`/`countLost` and a new count-in; the callback also re-checks `!countIn || countIn.started`. The only other place `countIn` is nulled (`landed`, `:1227`) needs `playing`, so the start has gone.
- Retarget during the wait: `waitingJump` moves, `sendCountIn` does nothing while stopped, and the count and landing stay, so `startCount` computes the count's music from the unchanged `countIn.count`.
- `ms` computed at `startCount` rather than the press: from `countIn.count`, which retarget never changes, at the tempo Live counts at.
- The stopped landing report misread: `lost` needs `barLine`, `countLost` returns false while stopped, `landed` needs `playing`, `enteredCountOff` is suppressed while the count-in is held, `startCount` runs before `sendCountIn`, which needs `playing`.
- The playing report branch order (`cancelStartWait`/`forgetStart`, then `clearJump`): `clearJump` cancels the same timers.
- The early Stop branch's snapshot: `break` publishes it, and the new test goes red without the branch. A Count in within the Stop's `stopWait` calls `forgetStop`, so `sendTarget` is not blocked.
- `starting: startSent !== null` false during the wait: Play is refused by `countIn`; the button half is in #113.
- A count that starts on the landing: `startCount` runs synchronously after the jump (jump, metronome, start, no set), as at base.
- The fake's tick staying open across turns: a set on the next turn applies (finder B's scratch test); both flags clear in one `setImmediate`, which runs after the poll phase that read the burst.
- Fake timers freezing `setImmediate`: only `hold-to-stop.test.ts` and `server-connection.test.ts` use them, and neither starts the fake Live.
- Tests sending jump, start and set in one turn and passing for the wrong reason: the count-in tests assert the controller's send log, not the fake applying the set.
- `interruptedRun` and the contract step order: `afterSet(2)` and `afterSet(3)` map to the three set-time steps; the raised timeouts pass.
- The merge's README paragraph and `docs/install.md`: clean, see the table.
- The `count_in_duration` assertion moved: still asserted, and the None case is covered by `record.warnings` being `[]` at `test/contract.test.ts:240`.

## Carried from the lane review
The #97 lane reviewed `e59fd7d` once and recorded 12 LOWs, none fixed and none repeated above except where noted: F2.1 the commit does not say a second Count in is refused until Live reports the first start; F2.2 a stale stopped report on the landing can start the count early (deferred to real Live; finding 2 is a different stale report, inside the count); F2.3 the real-Live contract run not done (filed proposal); F2.4 the Live set fact restated in about six comments; F2.5 `countIn && !countIn.started` written out at each site; F2.6 `LANDING_TOLERANCE_BEATS` repeats `EPSILON`; F2.7 `src/contract` imports from `src/server`; F2.8 one fake transport test states two rules (`test/fake-live-transport.test.ts:228`); F2.9 the contract's stopped-set test states two rules (`test/contract.test.ts:125`); F2.10 three contract steps repeat the start, observe, stop and settle tail; F2.11 a comment in `test/count-in-cues.test.ts:574` past the column width; F2.12 no test for the metronome before a start that waited.

## Minor / nits
- `src/server/playback-controller.ts:1242`: `!playing` can never be false there (Count in is refused while playing, and a playing report clears a waiting count-in); removing it passes every count-in and contract test.
- `src/fake-live/fake-live.ts:418`: a stopped jump, `start_playing`, `stop_playing` and a set in one tick drops the set while stopped, since `stop_playing` does not clear `startedInJumpTick`. No controller path sends that; either gate on `transport.playing` or add "a stop in that tick" to the comment's unmodelled list.
- `src/contract/run.ts:615-617`: the count-in step omits the `set/metronome` the controller sends before `start_playing` on a session's first start (`startFromStopped`); it goes before the start, not between start and set, so it likely does not matter.
- Stop during the wait clears the count-in at once, so the jump's later stopped report into song 2's Count Off is no longer suppressed by `enteredCountOff` and sends the music word to a stopped Live, as a stopped tap into another song's Count Off already does.

## Test quality
Tests changed in the delta: the #97 lane audited them at `e59fd7d`; finder A's mutants of the early Stop branch, the playing report's `clearJump` and the second-press refusal each turn a changed test red; finder B's fake mutant turns the new transport test red · tautology shapes found: 0 · cannot go red: the contract's one-tick assertions (finding 4) · missing coverage: the landing check (finding 3), Count in during Play's unreported start (finding 1), a stale in-count report before the start (finding 2), all three in the repro.

## Before opening the PR
- **CI readiness:** lint, typecheck and private terms pass at HEAD; the delta's 14 suites pass (563 of 563); the full five checks are green by the #97 lane's record at a tree equal to HEAD. Run `node scripts/check-private-terms.mjs --range origin/main..HEAD` again after any further commit, and `--stdin` on the PR title and body.
- **Commit hygiene:** commit this doc and its repro; nothing to drop. The branch is behind `origin/main` (`a58fa45`, setlist-controller#189 among others); merge it before the PR.
- **Likely reviewer asks:** the real-Live contract run for #97 (the `jump-start-and-set-in-one-tick` and `jump-then-start-and-set` rows), which also settles the caps on findings 1 and 2; round 1's notes stand (the AbletonOSC local patch and the CUES track as manual steps in `docs/install.md`, the deferred proposals and the open LOWs in the PR body).

## Verdict
Ready with follow-ups. The delta has zero CRITICAL, HIGH or MEDIUM findings: four new LOWs, beside the lane's twelve LOWs on the same commit. Finding 1 is a one-token guard mirroring Play's and can ride along; findings 2 to 4 are a one-line guard, a test and a contract judgement, and can ship as follow-ups in collector #113. The branch stays converged: rounds 2 to 5 confirmed 2, 1, 3 and 4 LOWs. The count-in start sequence has now been reworked twice by #97 itself (rounds 1 and 2, both ticket work, not review responses), so no split ticket is recommended.
