# Pre-PR review: setlist-controller#62 Guide and cues

**Branch:** `setlist-controller-62-guide-and-cues` vs `origin/main` (merge-base `d1f266b`, "Merge pull request #194 from nick-vogel/merge-rules-epic-thread-flow")
**Reviewed at:** HEAD `13b03a2` (setlist-controller#195 The fake Live and the contract check read Count in's start the way real Live does) + 0 files with uncommitted changes, 0 untracked files, 113 files total, +9309 / −751
**Delta under review:** since `99b7562` (setlist-controller#97 Count in starts from the count's first bar on real Live (round 2: the start waits for the jump)), the HEAD that `pre-pr-review-5.md` reviewed. Since then: `cab53e7` (pre-PR review 5, the doc and its repro only), `be29ebe` and `c88542d` (two clean merges of `origin/main` at `a58fa45` and `d1f266b`: setlist-controller#189 config in the repo, #99 the lights failover release flag, and the merge-rules docs, each through its own reviewed PR; neither merge has a hand-resolved hunk, `git show --cc` is empty for both), `6aa17b0` (setlist-controller#195: 10 files, +120 / −75) and `13b03a2` (the #195 lane's merge, with no change to the tree: `git diff 6aa17b0 13b03a2` is empty). The delta is 40 files, +1592 / −124, of which the branch's own code is `6aa17b0`. Of main's files, only `README.md`, `docs/install.md` and `e2e/setup.spec.ts` were also edited on this branch, and those three auto-merged results were reviewed here.
**Reviewed against:** `nick-vogel/setlist-controller#195` (its "Done when" list and the real-Live run of 2026-12-03 it records); epic `#62`; `pre-pr-review-5.md` and its Approach decisions; `AGENTS.md`, `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`. Delta-scoped (no `--fresh`).
**Date:** 2026-12-03
**Reviewer:** 1 code-review agent + 1 mutation-audit agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Install | `pnpm install --frozen-lockfile` | up to date |
| Lint | `pnpm lint` | pass (exit 0) |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Unit suite | `pnpm test` (5-minute load 8.94 on 14 cores at start) | 139 files, 4106 passed, 6 skipped, exit 0 |
| Build | `pnpm build` (5-minute load 11.43) | pass (exit 0) |
| E2E | `pnpm test:e2e` (5-minute load 11.43) | 250 passed, exit 0 |
| Private terms | `node scripts/check-private-terms.mjs --range origin/main..HEAD` | pass (exit 0) |
| Merges `be29ebe`, `c88542d` | `git show --cc` on each; the overlap of main's files and the branch's; finder read `git diff d1f266b HEAD` for `README.md`, `docs/install.md`, `e2e/setup.spec.ts`; checked whether anything the branch adds needs a connections config field or flag that main's `config/connections-*.json`, `check:config`, `target-kinds.ts` or `flags.ts` lacks | clean: no hand-resolved hunk; the branch adds no config field or flag; main's `release_lights_failover` e2e test runs a rig with no CUES track and reads only the Flags section, so the branch's no-CUES warning does not touch it |
| #195 "both steps judge only the reports after the sends, leaving out the landing" | finder over `playsFromSetTime` with report sequences (an ignored set reporting 16.0 then 16.0x; only the landing; nothing after the landing; reports from the Chorus) | no false yes or false no; `cueTime(CUE.verse)` (`run.ts:604`) and `verse` (`:624`) are the same value. Gap: finding 1 |
| #195 "the fake Live honours the set in a stopped jump's tick" | mutation audit: the removed tick model restored in a scratch worktree | `test/contract.test.ts:149` (`"no"` for `"yes"`) and `test/fake-live-transport.test.ts:238` (16 for 24) go red; the 79 count-in and cue tests stay green, as Count in still waits |
| #195 "a test still fails if Count in sends the start before the landing" | mutation audit: `if (from > holder.time + EPSILON) waitForLanding();` (`playback-controller.ts:1440`) made to start at once | exactly 14 red (12 in `test/count-in.test.ts`, 2 in `test/count-in-cues.test.ts`), as the commit claims; with the old fake as well, 37 red, a superset of the 14 |
| `playsFromSetTime` unit tests | mutation audit: no landing filter; `playing === 'yes'` dropped; tolerance 0.05 | 3 red, 1 red, 0 red respectively. Gap: finding 3 |
| The count-in step's landing argument | mutation audit, then this review: `, verse` dropped from `run.ts:636` | 24 of 24 contract tests green: finding 1. The preserved repro `repro/review-6-count-in-step-landing.sh` exits 1 at HEAD; with the recommended fix applied in a scratch worktree the same mutant turns `test/contract.test.ts` "records that the count-in's jump, then its start and set once Live reports the jump, plays from that beat" red, and the fixed tree passes 24 of 24, eslint and typecheck |
| Recommended test fixes for findings 2 and 3 | applied in a scratch worktree | 35 of 35 green in `test/contract.test.ts` and `test/fake-live-transport.test.ts`, eslint clean; tolerance 0.05 then turns the 16.004 test red |
| Stale "the fake ignores the set" text | finder grep over `src`, `test`, `e2e` and the markdown outside `docs/reviews` | none left; `test/count-in.test.ts:550` "the set is lost" is a lost datagram (`loseNext(SET_TIME)`) |
| Base oracle for the changed tests | mutation audit: `test/contract.test.ts` and `test/fake-live-transport.test.ts` from HEAD run at `c88542d` | 8 red of 35: the 6 new unit tests (import) and the two tests asserting the honoured set |
| Em-dashes and private terms in the delta's shipped copy | finder read every added line in `src`, `docs`, `test` | none |
| #195 "a real-Live contract run reads the same as the fake on both rows, recorded as a comment" | `gh api repos/nick-vogel/setlist-controller/issues/195/comments` | not done: the issue has no comments. Not run here (guardrail: never open or control Ableton Live) |
| Real Live, AbletonOSC, Eos, ProPresenter | not run | guardrails |

**Overall:** #195 does what it set out to do: the fake Live now plays from a set sent in a stopped jump's tick, as Live 12.4.16 did on the contract test set; both jump steps of the contract check set the landing report aside, so the one-tick row now reads what the fake does with the set (round 5's finding 4, closed); and Count in keeps its wait, with 14 sequence tests that go red if it stops waiting. Full checks are green at HEAD. Three new LOWs, all about tests that cannot catch a regression in the new judgement, plus comment hygiene. Nothing blocks the PR; #195's real-Live run, recorded on the issue, is still owed.

## Approach decisions
- Carried forward from round 5, unchanged: the order's path check judges only the sections the built set holds; a view's current highlight sets its own text colour over a skipped section's grey; the path warning names the first entry the built song cannot play; a called-back skipped section is tested as "the same as any current section"; the overlap wiring is pinned in `test/set-builder-plan-order.test.ts`; the WebKit display-asleep hang is avoided with the launch wrapper; the wrapper steps aside when WebKit is not installed; before the count is reached, a playing report on the landing is no proof of a lost move (`countLost`); a lost stopped jump ends the count-in; Count in from a stopped Live jumps to the landing, then holds `start_playing` and the set until Live reports the landing while stopped or `COUNT_IN_LANDING_MS` (250 ms) passes; #97 round 2's recorded decisions for the wait.
- Superseded by #195 (`6aa17b0`): the fake Live's tick model is gone. A set after a `start_playing` in a stopped jump's tick is honoured, as Live 12.4.16 did on the contract test set; setlist-controller-archive#619's ignored set is named and not modelled. The controller's wait stands, guarded by the sequence tests, not by the fake's outcome.
- #195: a set-time contract step that jumps first names its landing, and `playsFromSetTime` leaves the reports on that landing (within `LANDING_TOLERANCE_BEATS`, 1e-4) out of the judgement. Round 5's finding 4 recommended the same mechanism.
- This round, finding 1: each jump step judges from its jump (`jumpedAt` in the count-in step, `sentAt` taken before the jump in the one-tick step), so the landing report is always in the judged window and the landing argument is exercised on the fake.

## Prior-review closure
Round 5 (`pre-pr-review-5.md`, at `99b7562`) confirmed 4 findings, all LOW. No `/pr-review-remediate` ran on it; #195 took finding 4.
- **Fully fixed: 1.** Finding 4 (the one-tick contract row reads "no" whatever Live does): `playsFromSetTime` sets the landing report aside (`src/contract/run.ts:574`), the one-tick step names `cueTime(CUE.verse)` (`:604`), and the row now goes red when the fake ignores the set (`test/contract.test.ts:149`, mutation audit).
- **Untouched: 3.** Finding 1 (a Count in pressed before Play's start is reported): `if (playing || countIn) return;` at `src/server/playback-controller.ts:1406` is unchanged. Finding 2 (a stale stopped report inside the count before the start marks `reached`): `countLost` at `:548-557` is unchanged. Finding 3 (the landing check that triggers the waiting start has no red test): no test added. Their briefs and repro (`repro/review-5-count-in-landing-wait.test.ts`) stand as written in `pre-pr-review-5.md`.
- No prior MEDIUM or higher finding is open. No prior finding was resolved only by editing a comment or a doc.

## Confirmed Issues
### 1. The count-in contract step's landing, the half of #195 that makes Live's count-in row read right, has no test that goes red — LOW
- **Location:** `src/contract/run.ts:631` and `:636`
- **Attribution:** introduced by `6aa17b0` (`git log --oneline -S'PLAYS_FROM_SET_TIME_AFTER_JUMP.observation, verse' 99b7562..HEAD` gives `6aa17b0`).
- **Real-world trigger:** a later edit drops or miscomputes the landing the count-in step names, or moves the judged window. The next hand-run contract check against real Live then reads "no" on the count-in row where Live played from the beat, the exact false "no" #195 fixed (Live reported the landing at +9720 ms, the same millisecond as the sends), and `pnpm test` stays green. No user path: the contract check is a hand-run diagnostic, so LOW.
**Evidence** —
```ts
  const sentAt = run.now();
  run.send(abletonosc.startPlaying());
  run.send(abletonosc.setSongTime(SET_TIME_BEATS));
  run.started = true;
  await run.sleep(1000);
  observePlaysFromSetTime(run, current, sentAt, PLAYS_FROM_SET_TIME_AFTER_JUMP.observation, verse);
```
On the fake Live the landing report comes back before the step's `waitFor` returns, so it is always before `sentAt` and never in `run.positions(sentAt)`: the filter has nothing to drop there.
**Failure mode** — With `, verse` removed from `:636`, all 24 tests in `test/contract.test.ts` pass (mutation audit, and `repro/review-6-count-in-step-landing.sh`, which exits 1 at HEAD with `Tests 24 passed (24)`). Only the `playsFromSetTime` unit test fed the be29ebe reports covers the rule, and it calls the helper directly, not through the step.
**Recommended fix**
```diff
   // Whether the start went on Live's report of the jump, or on the bound with none.
   current.observations['landing reported'] = yesNo(reported);
-  const sentAt = run.now();
   run.send(abletonosc.startPlaying());
   run.send(abletonosc.setSongTime(SET_TIME_BEATS));
   run.started = true;
   await run.sleep(1000);
-  observePlaysFromSetTime(run, current, sentAt, PLAYS_FROM_SET_TIME_AFTER_JUMP.observation, verse);
+  observePlaysFromSetTime(run, current, jumpedAt, PLAYS_FROM_SET_TIME_AFTER_JUMP.observation, verse);
```
**Remediation brief**
- **Design intent:** a set-time contract step that jumps first judges every playhead report from its jump on, and leaves out the reports on the jump's landing by value (`playsFromSetTime`, `LANDING_TOLERANCE_BEATS`). The one-tick step already does this, since its `sentAt` is taken before its jump (`:598`). Judging the count-in step from `jumpedAt` puts the landing report in the window on the fake as well as on real Live, so the landing argument is what keeps the row at "yes", and a test sees it. A stopped Live sends nothing between the jump and the sends but the landing report, so the judgement on real Live does not change.
- **Full surface:** `src/contract/run.ts:631` (remove `const sentAt`, else eslint fails on an unused variable) and `:636` (judge from `jumpedAt`); the comment on `observePlaysFromSetTime` at `:551-553` ("its last playhead report since sentAt": the parameter is now the step's start of judgement, so rename it `since` and say so); the comment on `playsFromSetTime` at `:561-568` ("on Live it can share the sends' millisecond (the count-in step at be29ebe), and on the fake Live it comes after the sends (the one-tick step)": each jump step now judges from its jump, so the landing is always in the window); comment hygiene entry 2 below sits in the same comment. `setTimeThenStartStep` (`:541`, `:546`) names no landing and keeps `sentAt`.
- **Must preserve:** `test/contract.test.ts` "records that the count-in's jump, then its start and set once Live reports the jump, plays from that beat" (`'landing reported': 'yes'`, `'plays from the beat set': 'yes'`, the sent order, and the landing report at or before the start), the one-tick and stopped-set rows at `:149-153`, and the report rows in `src/contract/report.ts`. Run `pnpm exec vitest run test/contract.test.ts test/fake-live-transport.test.ts`.
- **Do not touch:** `LANDING_TOLERANCE_BEATS` and the filter by value (Reviewed and Dismissed: dropping every landing-valued report, not only the first, cannot make a false yes, since the landing is never in the bar from the set beat).
- **The fix's own failure:** a late report of `parkOnChorus`'s move to the Chorus that arrives after `jumpedAt` would now be judged and read "no". `parkOnChorus` sleeps `SETTLE_MS` after its jump, the one-tick step has carried the same window since #97, and the result is a visible "no" on a hand-run row, never a false "yes". When the landing goes unreported (the 250 ms bound), the window holds the same reports as before.
- **Proof:** `bash docs/reviews/setlist-controller-62/repro/review-6-count-in-step-landing.sh` exits 1 now ("every contract test still passes") and exits 0 once the fix is committed (the script mutates HEAD in a scratch worktree, so commit first). Executed in this review with the fix in a scratch worktree: the mutant then fails the count-in step test, and the fixed tree passes 24 of 24, eslint and typecheck.

### 2. The rewritten fake transport test states two rules, its second half repeats the test above it, and the fake's report order the contract filter leans on is no longer pinned — LOW
- **Location:** `test/fake-live-transport.test.ts:227-247`
- **Attribution:** introduced by `6aa17b0`, which renamed the test, dropped `expect(live.positions(messages)).toEqual([16])` and kept its second half.
- **Real-world trigger:** a maintainer changes the fake's report order for a jump, start and set in one tick (`src/fake-live/fake-live.ts:394-395` says it reports the jump's locator first) and no transport test notices. No user path, LOW.
**Evidence** — The name joins two rules ("…in one tick, as it does when the start and the set come a tick after the jump"). Its second half (`:240-246`: jump to the Verse, barrier, start, set, plays from 24) is the second half of the test at `:209-225` (`:218-224`). The one-tick half asserts only `playing` and `playsFrom`.
**Failure mode** — The test fails for two reasons with one name (global rule `tests-state-a-rule`), and the report order the fake's comment states is pinned by no test of the fake.
**Recommended fix**
```diff
-  it('plays from the set beat on a jump while stopped, then start_playing and a set current_song_time in one tick, as it does when the start and the set come a tick after the jump', async () => {
+  it('plays from the set beat on a jump while stopped, then start_playing and a set current_song_time in one tick, and reports the jump before the set', async () => {
     const live = await start();
     // The start marker away from the Verse, so the jump to it is a move.
     live.jump(CUE.chorus);
     await live.barrier();
 
     live.jump(CUE.verse);
     live.startPlaying();
     live.setSongTime(24);
     const messages = await live.barrier();
+    expect(live.positions(messages)).toEqual([16, 24]);
     expect(live.playing(messages)).toEqual([true]);
     expect(await live.playsFrom()).toBeCloseTo(24, 3);
-    live.stopPlaying();
-    live.jump(CUE.chorus);
-    await live.barrier();
-
-    // The count-in's sequence: the jump, a tick, then the start and the set back to back.
-    live.jump(CUE.verse);
-    expect(live.positions(await live.barrier())).toEqual([16]);
-    live.startPlaying();
-    live.setSongTime(24);
-    expect(await live.playsFrom()).toBeCloseTo(24, 3);
   });
```
**Remediation brief**
- **Design intent:** the fake Live reports each move at once, so a jump, start and set in one turn report the jump's locator, then the set's beat. Real Live reports once per tick (only the set's beat); the contract check's landing filter exists for that difference (`src/contract/run.ts:561-568`). The test pins what the fake does, one rule per test.
- **Full surface:** `test/fake-live-transport.test.ts:227-247` only. The file's header comment (`:9-15`) already describes the honoured set and needs no change.
- **Must preserve:** the "a tick after the jump" sequence stays covered by `:209-225`'s second half (`:218-224`, plays from 24); the old-tick-model mutant must still turn this test red (it now does twice: `[16]` for `[16, 24]`, and 16 for 24). Run `pnpm exec vitest run test/fake-live-transport.test.ts test/bar-seek.test.ts`.
- **Do not touch:** `:209-225`.
- **The fix's own failure:** none beyond the test; the fake is unchanged. setlist-controller#59 takes this file from #62's branch, so the change rides with it.
- **Proof:** executed in this review in a scratch worktree: the diff above passes `test/fake-live-transport.test.ts` and eslint. Red check: restore the tick model from `git show 6aa17b0 -- src/fake-live/fake-live.ts` in a scratch worktree and the test fails on `[16]` against `[16, 24]`.

### 3. The unit test that states the landing tolerance's rule cannot catch a wider tolerance — LOW
- **Location:** `test/contract.test.ts:449-451`
- **Attribution:** introduced by `6aa17b0`.
- **Real-world trigger:** `LANDING_TOLERANCE_BEATS` widened to, say, 0.05 would set aside a Live's first playing report off the landing (16.004 on the be29ebe run's timing), and the test that names exactly that rule stays green. No user path, LOW.
**Evidence** —
```ts
  it('reads no when Live ignores the set and plays on from the landing, since 16.004 is not the landing', () => {
    expect(playsFromSetTime(at(16, 16.004, 16.024, 16.064), 'yes', { beat: 20, landing: verse })).toBe('no');
```
**Failure mode** — 16.024 and 16.064 keep the answer at "no" for any tolerance up to about 0.064, so the test's "since 16.004 is not the landing" is never what decides it. With `LANDING_TOLERANCE_BEATS = 0.05` all six unit tests pass (mutation audit).
**Recommended fix**
```diff
-    expect(playsFromSetTime(at(16, 16.004, 16.024, 16.064), 'yes', { beat: 20, landing: verse })).toBe('no');
+    expect(playsFromSetTime(at(16, 16.004), 'yes', { beat: 20, landing: verse })).toBe('no');
```
**Remediation brief**
- **Design intent:** the landing filter must drop only reports on the landing itself, so a Live that ignores the set and plays on from the locator still reads "no" from its first report past it. A tolerance wide enough to swallow 16.004 would turn a short ignored-set run into "unobserved".
- **Full surface:** `test/contract.test.ts:450` only.
- **Must preserve:** the other five `playsFromSetTime` tests and `LANDING_TOLERANCE_BEATS = 1e-4` (`src/contract/run.ts:84`), which the count-in step's `waitFor` (`:626`) shares.
- **Do not touch:** the tolerance's value.
- **The fix's own failure:** none; test data only.
- **Proof:** executed in this review in a scratch worktree: with the diff, `pnpm exec vitest run test/contract.test.ts` passes; with `LANDING_TOLERANCE_BEATS = 0.05` it fails on this test ("reads no when Live ignores the set…").

### 4. Comment hygiene — LOW (aggregated)
- `test/contract.test.ts:433-436` — "The judgement of the set-time steps, fed the playhead reports real Live sent after the sends in the contract run of 2026-12-03" → "The judgement of the set-time steps. The two yes cases are fed the playhead reports real Live sent after the sends in the contract run of 2026-12-03 (Live 12.4.16, the contract test set, at be29ebe); the no and unobserved cases are built to show one rule each, since Live honoured the set in that run."
- `src/contract/run.ts:566-568` — "A playing Live reports a hair past the locator, 16.004 and on, never the locator itself, so a Live that ignores the set still reads no." (no run on file shows Live playing from the landing in a jump step) → "A Live that ignores the set reports from past the locator on, 16.004 and later, which the landing does not cover, so it still reads no."
- `docs/install.md:229` — "so the controller still sends its jump a tick before the start" → "so the controller still holds the start until Live reports the jump, or 250 ms pass" (the wait is `COUNT_IN_LANDING_MS`, more than two ticks, `src/server/playback-controller.ts:143-148`).

## Needs Further Investigation
### A. #195's real-Live contract run after the change — run the contract check against real AbletonOSC and record it on #195
The issue's "Done when" asks for a real-Live run that reads the same as the fake on both rows (`jump-start-and-set-in-one-tick` yes, `jump-then-start-and-set` yes), recorded as a comment; #195 has no comments. Only Nick can run it (guardrails). It also settles the caps on round 5's findings 1 and 2.

### B. Round 3's Needs Further Investigation A stands
The hundred-page e2e test under heavy load; untouched by this delta (250 of 250 green here at a 5-minute load of 11.43).

## Reviewed and Dismissed
- The landing filter dropping every landing-valued report, not only the first: harmless, since the landing is never in the bar from the set beat, so it cannot produce a false yes.
- A Live that ignores the set and reports exactly 16.0 once while playing: filtered, and its next report (16.0x) reads "no".
- Only the landing, or nothing after it: the judged list is empty and reads "unobserved", never "yes".
- `cueTime(CUE.verse)` in the one-tick step against `verse` in the count-in step: the same expression.
- The fake's report order (16, then 20) against real Live's single report: the controller never sends jump, start and set in one tick (Count in waits; the start-at-once mutant turns 14 tests red), so no controller test leans on the order.
- A lost `is_playing` report making `latestPlaying()` read the earlier stop's "no": pre-existing contract behaviour, untouched, and a visible "no".
- `test/count-in.test.ts:550` "the set is lost": a lost datagram (`loseNext(SET_TIME)`), not the removed tick model.
- The merges' overlap files: `README.md` (main reworded the connections paragraph; the branch's view-only and GUIDE paragraphs are separate), `docs/install.md` (main's sections 4, 5 and 7 on the config in the repo; the branch's "5. Restart Live." at `:17` is about Live), `e2e/setup.spec.ts` (main's flags test uses `RigOptions.connectionsConfig`, `test/harness.ts:129`); full e2e green.
- Guide mute, spoken cues and the rest not behind a `release_` flag: the epic predates the per-ticket flow (`AGENTS.md`: an epic in flight keeps the epic-branch flow, and production runs with every flag off until its flip ticket).

## Minor / nits
- `test/contract.test.ts:127`: the integration test states two rules ("…does not…, but … does"); the shape predates #195 and its comment gives the reason (one run covers both steps, which run in order).
- `src/server/playback-controller.ts:143-148`: `COUNT_IN_LANDING_MS = 0` passes all 106 count-in tests, since the tests advance the clock by the production constant; its "more than two ticks" is pinned nowhere. Pre-existing, and only a value test (a change detector) would pin it.
- The commit's claim that setlist-controller#59 can take the fake as is (checked on `8e4f59e`) was not re-run here.

## Test quality
Tests changed in the delta: 6 new `playsFromSetTime` unit tests, 2 rewritten integration tests, 1 comment. Base oracle: 8 of 35 red at `c88542d` (the 6 unit tests on import, the 2 tests that assert the honoured set) · tautology shapes found: 0 (literal expectations, nothing mocked, no snapshots, no call-shape-only asserts) · mutants killed: the old tick model (2 red), no landing filter (3 red), `playing` dropped (1 red), start sent with the jump (14 red) · mutants that survive: the count-in step's landing argument (finding 1), a 0.05 tolerance (finding 3), `COUNT_IN_LANDING_MS = 0` (nit) · two rules in one test: finding 2, and the nit at `test/contract.test.ts:127`.

## Before opening the PR
- **CI readiness:** lint, typecheck, `pnpm test` (4106 passed), build, `pnpm test:e2e` (250 passed) and private terms all green at HEAD. Run `node scripts/check-private-terms.mjs --range origin/main..HEAD` again after any further commit, and `--stdin` on the PR title and body.
- **Commit hygiene:** commit this doc and `repro/review-6-count-in-step-landing.sh`; nothing to drop. The branch is level with `origin/main` (`d1f266b`).
- **Likely reviewer asks:** #195's real-Live contract run (Needs Further Investigation A); round 1's notes stand (the AbletonOSC local patch and the CUES track as manual steps in `docs/install.md`, the deferred proposals and the open LOWs, round 5's findings 1 to 3 among them, in the PR body).

## Verdict
Ready with follow-ups. The delta has zero CRITICAL, HIGH or MEDIUM findings: three new LOWs, each a test that cannot catch a regression in #195's new contract judgement or fake (finding 1 is a two-line change to the count-in step's judged window), plus comment hygiene. Round 5's finding 4 is fully fixed; its findings 1 to 3 (all LOW) are untouched. The branch stays converged: rounds 2 to 6 confirmed 2, 1, 3, 4 and 3 LOWs, and this round's are test strength and comments, not behaviour. The contract judgement has changed twice (#97 round 2, then #195), both as ticket work, so no split ticket is recommended. The open gate outside the code is #195's real-Live run.
