# Pre-PR review: setlist-controller#59 A scrolling song timeline for rehearsal

**Branch:** `setlist-controller-59-scrolling-song-timeline` vs `origin/setlist-controller-62-guide-and-cues` (merge-base `be29ebe`, "Merge remote-tracking branch 'origin/main' into setlist-controller-62-guide-and-cues", which holds `origin/main` a58fa45)
**Reviewed at:** HEAD `54faf8c` (setlist-controller#59 Merge the epic #62 branch (setlist-controller#97 Count in round 2) into the epic branch), with no uncommitted changes and no untracked files. Against the merge-base the branch is 49 files, +3586 / −109; without review 7's doc and repros, 42 files, +3185 / −109. The 14 main-only files review 7 set aside are gone from the diff now that the base holds main.
**Delta under review:** since `ffe5086` (setlist-controller#61 Edit mode on the timeline), the HEAD of pre-PR review 7. Three commits: `1e8cb6b` (review 7 finding 1's fix), `19b8356` (its closure table) and the merge `54faf8c` of `be29ebe`, whose relevant new work is `e59fd7d` (setlist-controller#97 Count in sends the start and the set a tick after its jump). An interdiff of the epic's own patch (`5db483e8..ffe5086` against `be29ebe..HEAD`) changes 6 files: `src/server/playback-controller.ts` and `test/skip-edit.test.ts` (the fix), and the five merge conflicts, `README.md`, `docs/install.md`, `src/contract/report.ts`, `src/server/playback-controller.ts` and `test/contract.test.ts`. The finders also read the files both sides touch for semantic conflicts: `src/contract/run.ts`, `src/fake-live/fake-live.ts`, `src/server/live-bridge.ts`, `src/shared/abletonosc.ts`, `test/bar-seek.test.ts`, `e2e/timeline-seek.spec.ts`.
**Reviewed against:** pre-PR review 7 (`docs/reviews/setlist-controller-59/pre-pr-review-7.md`, its finding 1 brief, Approach decisions and remediation table), setlist-controller#97's commit message, `AGENTS.md`, `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`.
**Date:** 2026-12-03
**Reviewer:** 2 code-review agents + a tautology audit agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Working surface | `git diff be29ebe HEAD`, then the interdiff above, then `git show --remerge-diff 54faf8c` | 6 files changed in the epic's patch; every conflict resolution read |
| Lint, typecheck, unit, build, e2e | the checks worker at `54faf8c` (this HEAD), recorded in `.epic-loop/stage2/round-1.md` | all green on the first run. The merge worker's own runs before it: `pnpm test` red 3 of 4 on `test/propresenter.test.ts` and `test/spoken-cues.test.ts` timing tests (different tests each run, each green alone), e2e 276/276 |
| Lint of this round's repros | `pnpm exec eslint` on the three `repro/review-8-*.test.ts` files | pass |
| Targeted suites at HEAD | `test/skip-edit.test.ts`, `test/contract.test.ts`, `test/bar-seek.test.ts`, `test/fake-live-transport.test.ts`, `test/count-in.test.ts`, `test/fake-live-cue-point-name.test.ts` | green |
| Finder: review 7 finding 1's fix against its intent | 1 `pr-review-finder` agent, with probes in a scratch copy | the aim by name and beat holds; the deferred rename skips the tap's start and count-in guards (finding 1); the known LOW #61 F2.1 is a little wider (Minor / nits) |
| Finder: the merge's semantic conflicts | 1 `pr-review-finder` agent | Play from a parked bar does not wait for the seek's landing as Count in now does (finding 2); conflict resolutions drop no line from either side; contract step order holds |
| Rename after a start | `repro/review-8-rename-after-start.test.ts` in a scratch worktree at HEAD; and at HEAD with `1e8cb6b`'s `src` diff reversed | red at HEAD (a `cue_point/set/name` after `continue_playing`); green with the fix reversed, so the remediation introduced it |
| Play straight after a seek | `repro/review-8-parked-play-same-tick.test.ts` at HEAD | red: Live plays from 16 (the Verse locator) and reaches 17, not 24 |
| Finding 1's recommended fix | applied in the scratch worktree, then `test/review-8-rename-after-start.test.ts`, `test/review-8-asked-skip-rules.test.ts`, `test/skip-edit.test.ts`, `test/contract.test.ts`, `test/fake-live-cue-point-name.test.ts`, `test/bar-seek.test.ts`, `test/count-in.test.ts` | 116 of 116 green |
| Tautology audit | `test/skip-edit.test.ts` from `19b8356` run on a `ffe5086` checkout; 7 mutations of the fix at HEAD | 3 of the 4 new tests red at `ffe5086`; the fourth is green there for a stated reason (Test quality). 5 mutations killed, 2 survive (finding 3) |
| Unpinned rules | `repro/review-8-asked-skip-rules.test.ts` at HEAD, then under each `repro/review-8-mutation-*.diff` | 3 of 3 green at HEAD; `lost-keeps-asked` turns probe A red, `asked-not-cleared` turns probes B and C red |
| Real Live | not run: the guardrails forbid controlling Live | finding 2's tick window on real Live is inferred from setlist-controller-archive#619 and #97, not measured |

Load averages read (5-minute, 14 cores): 16.04 at the start (no full check was run by this review), 7.90 before the repro runs; the audit agent read 11.33, 12.31 and 8.47.

**Overall:** Review 7's MEDIUM is fixed: a rename now goes to the locator with the section's name and beat in a read taken after the tap, and each new test goes red without its rule. The merge kept every line from both sides. Nothing MEDIUM or higher is open. Three new LOWs: the fix's deferred rename does not re-check a start or count-in sent while its read was out, Play from a parked bar can share the seek's jump tick (which #97's fake Live now models), and two of the fix's rules are unpinned. The PR can open; fix finding 1 and 3 in this round if cheap, and file finding 2.

## Approach decisions
- **A rename targets the locator Live holds now, not the last read's index (review 7 finding 1).** Carried forward; implemented in `1e8cb6b`.
- **Live starting by any path ends a parked bar (review 7 finding 2).** Carried forward, still deferred.
- **The one-rename-at-a-time test covers both windows (review 7 finding 1, remediation).** Carried forward.
- **The held skip is aimed only when the tap's guards still hold (finding 1).** The aiming read renames only while Live is stopped with no start, stop or count-in on its way, the same clauses `set-skip` checks at the tap; any other case drops the skip, as a read answered while playing already does. Live starting drops a held skip. Mirrors the tap guard in the `set-skip` case.
- **Play from a parked bar waits for the seek's landing as Count in does (finding 2).** When the parked beat needs a set, the start is held until Live reports the seek's jump or `COUNT_IN_LANDING_MS` passes, reusing Count in's `landingWait` (setlist-controller#97). A follow-up ticket, not this round.

## Confirmed Issues
### 1. A skip's rename can reach Live after a Play or Count in pressed while its aiming read is out — LOW
- **Location:** `src/server/playback-controller.ts:1261` (the aim in the `cue-points` case), against the tap guard at `:1667`; `:1341-1346` (the `playing` case)
- **Attribution:** introduced by `1e8cb6b` (review 7 finding 1's fix). Proved: `repro/review-8-rename-after-start.test.ts` is green with `1e8cb6b`'s `src` diff reversed (the old code renamed at the tap, ahead of any later start) and red at HEAD.
- **Real-world trigger:** in Edit mode the Play button stays available (`web/src/TimelineView.tsx:618`), so the leader taps Skip on a section and then Play before the aiming read is back, which takes up to one AbletonOSC tick (about 110 ms). Wider when the aiming read is lost: the 5-second set poll then aims it, after any Play or Count in pressed meanwhile. LOW: the rename lands as Live starts (epic user story 31 says locator names never change while Live plays), the read after it is dropped while Live plays, so the pages show the section unskipped for the run while Live's locator has `+SKIP`, and a set-skip stays refused until the first poll after the stop. Nothing plays wrong and the page matches what plays. Upgrade to MEDIUM if a `cue_point/set/name` received in the tick of `start_playing` disturbs real Live's start; check by a contract step that sends them together.

**Evidence**
```ts
const at = asked && !playing ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
if (asked && at >= 0) {
  renameCuePoint(at, withSkip(asked.name, asked.skip));
  requestCuePoints();
}
```
The tap guard is `if (playing || stopWait || startSent || countIn || renameWaiting) return;`, but `play` (`:1483`, `playing || countIn || startSent`) and `count-in` (`:1524`, `playing || countIn`) do not check `renameWaiting`.

**Failure mode** — Stopped, replies held: `set-skip` (1, 1), then `play`, then the replies released. Executed: Live receives `get/cue_points`, `continue_playing`, then `cue_point/set/name 1 "1 - Verse +SKIP"`. With Count in instead (finder probe), the rename goes between the count-in's jump and its start, while `countIn` is held, which the tap guard refuses on purpose. With the aiming read lost and a whole song played, the poll after the stop renames, so a skip tapped before the song lands after it.

**Recommended fix**
```diff
@@ case 'playing'
           if (event.playing) {
             cancelStartWait();
             forgetStart();
+            askedSkip = null;
           }
@@ case 'cue-points'
-          const at = asked && !playing ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
+          const at = asked && !playing && !startSent && !countIn && !stopWait ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
```
**Remediation brief**
- **Design intent:** Live's locator list is learnt only from `get/cue_points`; a rename is aimed with a read taken after the tap and lands only while Live is stopped with nothing on its way, the conditions the tap guard names. A held skip that can no longer land under those conditions is dropped, never sent later: the leader taps again.
- **Full surface:** `src/server/playback-controller.ts:1261` (the aim condition), `:1343-1346` (the `playing` case, beside `cancelStartWait(); forgetStart();`). The set-skip comment at `:1661-1662` becomes true once this lands; the `renameWaiting` comment at `:321-324` is in finding 4.
- **Must preserve:** `renameWaiting = at >= 0` (a dropped skip clears the wait on that same read, so the next tap works); the read straight after the rename; `test/skip-edit.test.ts` whole (in particular "renames nothing when Live has started before the read after the tap comes back", "does nothing while a start sent from stopped waits…", "does nothing while a count-in is held, and renames once it ends"); `test/contract.test.ts`; the Live-lost reset at `:1249-1250`.
- **The fix's own failure:** a skip dropped because a start was on its way leaves Live's locators untouched and clears the wait; if the start is then lost (the start wait expires), nothing renames, and the leader's next tap works. That needs its own test: lose the start with `rig.live.loseNext(START)`, `set-skip` with replies held, `play`, release, advance past `LOOP_REPORT_MS`, assert no `set/name`, then a second `set-skip` renames (test-every-fallback-path). Also a Count in variant of the repro.
- **Do not touch:** the name-and-beat match and its `near` tolerance (Reviewed and Dismissed); `skipChange` judged on the held set at the tap (Reviewed and Dismissed).
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-8-rename-after-start.test.ts test/ && pnpm exec vitest run test/review-8-rename-after-start.test.ts; rm test/review-8-rename-after-start.test.ts`. Red now, green after (checked with this diff: 116 of 116 in the seven files named in the table). Then move the case into `test/skip-edit.test.ts` "a set-skip aimed at the locators Live holds now", adding `expect(rig.live.cuePoints()).toEqual(SET)`, and run `pnpm exec vitest run test/skip-edit.test.ts`.

### 2. Play straight after a bar seek can share the seek's jump tick, and Live then plays from the section's locator — LOW
- **Location:** `src/server/playback-controller.ts:1478-1499` (the `play` case's parked branch), `:1501-1516` (the `seek` case), against Count in's landing wait at `:1332`, `:1558-1560`
- **Attribution:** introduced by `28b9d90` (setlist-controller#60, landed as `a923f62`) against `$BASE`. Against `ffe5086` it is pre-existing and exposed by the merge: `e59fd7d` (#97) established that Live ignores a `set/current_song_time` sharing a tick with a stopped `cue_point/jump` and a `start_playing`, and made the fake Live model it, which is what makes it provable now. #97's commit says "Its controller needs no change", because #59's tests wait for the seek's jump before Play.
- **Real-world trigger:** a Play that reaches Live within one AbletonOSC tick (about 110 ms) of the seek's jump: a tap on a section (which parks the bar tapped) and Play tapped almost together, or Play tapped just as a scrolled strip settles. Human taps that close are rare. LOW, capped: the band starts at the section's start instead of the bar, and every page shows it (24, then 16). Upgrade to MEDIUM if real Live drops the set when Play follows the jump by a human interval (150 to 250 ms); check by a contract step that sends the jump, waits 150 ms, then `start_playing` and the set together.

**Evidence**
```ts
if (parked) {
  const { beat, start } = parked;
  parked = null;
  startFromStopped(() => {
    startPlaying();
    if (beat > start + EPSILON) setSongTime(beat);
  });
```
Nothing records whether Live has reported the seek's jump. Every seek-then-Play test waits first: `test/bar-seek.test.ts` "sends start_playing then set current_song_time to the sought bar…" waits for the jump in `transport()` before `play`; `e2e/timeline-seek.spec.ts:127-134` likewise.

**Failure mode** — Stopped at 20, `seek` 24 and `play` sent back to back. Executed (`repro/review-8-parked-play-same-tick.test.ts`): Live receives the jump to the Verse (16), `start_playing` and `set/current_song_time 24` in one turn, ignores the set, and plays from 16; one beat later the pages show 17. With a gap of one event-loop turn the fake plays from 24, which is why the existing tests pass. Three texts state what the controller does not enforce: `src/contract/run.ts:838` ("The controller's Play from a parked bar", a step that sleeps `SETTLE_MS` between the jump and the start), the report label at `src/contract/report.ts:70-74` ("then in a later tick start_playing and set current_song_time together"), and `docs/install.md:229` ("in a later tick … as Play from a parked bar does").

**Recommended fix** — mirror Count in's landing wait. Record on `parked` whether Live has reported the seek's jump (a stopped `position` report near `parked.start`, where `:1304` already looks at landings) and when the jump went. In `play`, when the parked beat needs a set (`beat > start + EPSILON`) and the landing is unreported and less than `COUNT_IN_LANDING_MS` old, hold the start: a held state that the `play`, `seek`, `count-in` and `set-skip` guards refuse, ended by the landing report or a `landingWait` timer, which then sends `startPlaying()` and `setSongTime(beat)` together as today. A parked beat on the locator needs no set, so its start goes at once. Then reword the three texts above.
**Remediation brief**
- **Design intent:** while stopped a seek moves only Live's start marker (the jump); Play from a parked bar relies on Live having made that jump on an earlier tick, so the set straight after `start_playing` moves the start into the bar (setlist-controller-archive#619, #97). Count in already enforces "a set never shares the jump's tick" with `waitForLanding`/`startCount`.
- **Full surface:** `src/server/playback-controller.ts` `parked` (`:335`), the `position` case (`:1304`, `:1332`), the `play` case (`:1478-1499`), the `seek` case (`:1501-1516`), the guards of `count-in` (`:1524`) and `set-skip` (`:1667`), `cancelLandingWait` callers (`:737`, `clearJump`, the Live-lost reset); `src/contract/run.ts:838-840`; `src/contract/report.ts:70-74`; `docs/install.md:229`; `test/bar-seek.test.ts`.
- **Must preserve:** `test/bar-seek.test.ts` "Play from a parked bar" (all), `test/skip-edit.test.ts` "keeps the end toggles and the parked bar, and Play then starts from the parked bar", the ProPresenter case "sends nothing on bar seeks while stopped, and Verse 3's first slide at once on Play from a bar parked inside it", `test/count-in.test.ts` whole (the landing wait it shares), `e2e/timeline-seek.spec.ts`.
- **The fix's own failure:** a landing report that never comes (Live already sat on the locator, or the report was lost) must still start Live, by the timer; a Stop or a lost Live during the hold must end it with nothing sent, as Count in's hold does (`:1564-1570`). Each needs a test.
- **Escalation:** a new held state across four guards is larger than a one-line fix; file it as a follow-up ticket under the epic with its own test matrix, rather than an in-place rewrite in this round.
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-8-parked-play-same-tick.test.ts test/ && pnpm exec vitest run test/review-8-parked-play-same-tick.test.ts; rm test/review-8-parked-play-same-tick.test.ts`. Red now, green after; then move the case into `test/bar-seek.test.ts` "Play from a parked bar".

### 3. Two rules of the held skip no test pins — LOW
- **Location:** `src/server/playback-controller.ts:1250` (`askedSkip = null` when Live is lost) and `:1260` (`askedSkip = null` once a read has taken the asked skip)
- **Attribution:** introduced by `1e8cb6b`.
- **Real-world trigger:** none today; a later edit that drops either line passes the whole suite (test-every-fallback-path, tests-can-go-red).

**Evidence** — both mutations leave `test/skip-edit.test.ts` and the 438 tests of `test/skip-edit.test.ts`, `test/contract.test.ts`, `test/fake-live-cue-point-name.test.ts`, `test/refresh.test.ts` and `test/propresenter.test.ts` green. Only `test/skip-edit.test.ts` sends `set-skip`, so no other file can kill them.
**Failure mode** — without `:1250`, a skip tapped before Live was lost renames on the reconnect read (probe A). Without `:1260`, every later read re-aims the old skip: a skip undone at the laptop is redone by the next poll (probe B), and a skip dropped by a read while Live played renames once Live stops (probe C).
**Recommended fix** — move the three probes of `repro/review-8-asked-skip-rules.test.ts` into `test/skip-edit.test.ts` under "a set-skip aimed at the locators Live holds now", each named for its rule: "forgets the asked skip when Live is lost", "renames once, and a +SKIP removed at the laptop stays removed", "a skip dropped while Live plays stays dropped once Live stops". No production change.
**Remediation brief**
- **Design intent:** a held skip lives for one read: the read that aims it renames or drops it, and a lost Live forgets it.
- **Full surface:** `test/skip-edit.test.ts` only.
- **Must preserve:** every test in `test/skip-edit.test.ts`.
- **Proof:** in a scratch worktree, `cp docs/reviews/setlist-controller-59/repro/review-8-asked-skip-rules.test.ts test/ && pnpm exec vitest run test/review-8-asked-skip-rules.test.ts` is green; then `git apply docs/reviews/setlist-controller-59/repro/review-8-mutation-lost-keeps-asked.diff` turns probe A red, and after `git apply -R` of it, `git apply docs/reviews/setlist-controller-59/repro/review-8-mutation-asked-not-cleared.diff` turns probes B and C red. After the move, the same two diffs turn `test/skip-edit.test.ts` red.

### 4. Comment hygiene — LOW (aggregated)
- `src/server/playback-controller.ts:323-324` — "The next read, or a lost Live, ends the wait" → "A read with no asked skip, a read that drops it, or a lost Live ends the wait; a read that aims a rename keeps it until the read after the rename." Add for `askedSkip` (`:326`): "The skip a set-skip asked for, held until the next stopped read aims its rename by the locator's name and beat."
- `src/server/playback-controller.ts:1254-1258` (the `cue-points` case comment) → add: "A held set-skip is aimed by this read, or dropped when Live plays or the locator is gone."
- `test/skip-edit.test.ts:76-77` — "so any rename the commands before it sent has reached Live by then" → "so any rename sent before it has reached Live by then; a set-skip's rename waits for its aiming read, which the fake Live answers within that wait."
- `src/contract/run.ts:838-840` — "start_playing and set current_song_time to the bar back to back, in one tick" → "then, a tick after the jump, start_playing and set current_song_time to the bar back to back" (and finding 2 for the claim that the controller does this).

## Needs Further Investigation
### A. Count in pressed right after a seek can take the seek's landing report as its own — confirm on real Live
`src/server/playback-controller.ts:1332` starts the count on any stopped report near `countIn.landing`. A seek to a bar in the Verse, then Count in to a section whose count starts in the Verse, sends two jumps to the same locator; if Live reports the seek's in tick T and makes the count-in's jump in T+1, the start and set go into T+1. The fake cannot reproduce it (its reports and jumps fall in separate turns), and the base has the same hazard for a stopped section tap then Count in. Confirm with a contract step: jump, then 50 ms later jump again, start and set on the first report.

Review 7's NFI A to F are unchanged by this delta and stay open.

## Reviewed and Dismissed
- The aim's name and beat match — `section.time` is the locator's `time` as parsed (`src/server/set-parser.ts:105`) and `near` uses the controller's `EPSILON`, so units and tolerance agree; a `+SKIP` typed at the laptop changes the name, so the skip is dropped, as intended.
- `skipChange` judged on the held set, not the aiming read — the recorded approach ("both still judged against the held set at the tap"); the old code behaved the same.
- An aiming read answered while playing leaves `renameWaiting` true until the next stopped read — `set-skip` is refused while playing anyway, and the poll clears it after the stop.
- `?? first` dropped from the count-in holder at `:1550` by the merge — the count never starts before the song's first locator, so `findLast` always finds one; the base made the same change.
- `parked = null;` beside `cancelLandingWait();` in `jumpTo` (`:736-737`) and in the count-in case (`:1551`) — both sides' lines kept, and both are needed.
- A seek or set-skip during Count in's landing wait — refused: `countIn` is non-null then, and the skip-only read keeps `countIn` and `landingWait`.
- Contract step order after the merge — each step leaves Live where the next expects it; `parkedSeekStep` still ends playing in the Chorus for `jumpWhilePlayingStep`.
- README and `docs/install.md` resolutions — no word of either side lost; `docs/install.md`'s "fifteen" matches the 15 rows of `BEHAVIOURS`.
- The merged report label for `PARKED_PLAYS_FROM_BAR` — true to what the step sends (jump, `SETTLE_MS`, then start and set); only its claim about the controller is wrong (finding 2).

## Minor / nits
- The known LOW #61 F2.1 (a stale poll read clears the one-rename wait) is slightly wider: a poll read sent before the tap and answered after it now also aims the rename, and the tap's own read then clears the wait before the read after the rename, so a second set-skip is judged against the old set. Executed by the finder (the second skip renamed `1 - Chorus +LOOP:2 +SKIP`). The window is still about one round trip against a 5-second poll; a fix tags reads with a sequence number. Keep it with F2.1.
- Two locators with the same name at the same beat: `findIndex` takes the first, which may not be the section's own.
- A held skip from a lost aiming read could match a locator of a newly loaded set with the same name and beat (unverified; finding 1's fix narrows it to a load while stopped within the 5-second poll).
- `test/contract.test.ts:246` gives "records how a set current_song_time while stopped behaves" 25 s; the merge put the base's new steps ahead of the seek steps and the run took 22.3 s here. Sleep-bound, so load stretches it little; raise it if it flakes.
- Review 7 findings 2 to 7 are still deferred (its remediation table); NFI A to F still open.

## Test quality
Tests judged: 5 (the 4 added and 1 edited in `test/skip-edit.test.ts` by `1e8cb6b`). Run from `19b8356` on a `ffe5086` checkout: the three "a set-skip aimed at the locators Live holds now" tests are red on their assertions (the rename went to index 1, not 2; the laptop's renamed Chorus overwritten; a rename while Live had started). "ignores a set-skip after the rename until the read after it comes back" is green there, because that window existed before the fix; it is not vacuous: only it kills the `renameWaiting = false` mutation. The edited "ignores a second set-skip before the first one's read comes back" is green there as expected. Mutations: 7 (`no-playing-check`, `name-only`, `time-only`, `wait-clears`, `no-read-after-rename` killed; `lost-keeps-asked`, `asked-not-cleared` survive, finding 3). Shapes: no expectation computed with production helpers, no mocked unit, no call-only assertion, no snapshot, no assertion-free test.

## Before opening the PR
- **CI readiness:** lint, typecheck, test, build and e2e green at this HEAD on the checks worker's first run. The three new repro files pass `eslint`.
- **Commit hygiene:** run `pnpm check:private --range origin/main..HEAD` before the push.
- **Likely reviewer asks:** the real-Live contract run of the seek and rename steps (proposals of #60 and #61), now with finding 2's tick question; review 7's NFI B decision.

## Verdict
**Ready to open the PR with follow-ups.** Prior-review closure: review 7's one MEDIUM (finding 1) is fully fixed, proved against its intent; findings 2 to 7 (LOW) are untouched by decision (deferred in its remediation table). No confirmed finding is MEDIUM or higher. Findings 1 and 3 are small and belong in this round if one runs; finding 2 is a follow-up ticket (a new held state, see its Escalation); finding 4 is comments.

## Prior-review closure
| Review 7 finding | Status | Note |
| --- | --- | --- |
| 1 (MEDIUM) | fully fixed | `1e8cb6b`: aimed by name and beat in a fresh read; its new tests go red without it. Its deferred rename lost the tap's start and count-in guards: finding 1 here (LOW) |
| 2 (LOW) | untouched | deferred, LOW tail |
| 3 (LOW) | untouched | deferred, LOW tail |
| 4 (LOW) | untouched | deferred, LOW tail; the merge did not add a third row |
| 5 (LOW) | untouched | deferred, LOW tail |
| 6 (LOW) | untouched | deferred, LOW tail |
| 7 (LOW) | untouched | deferred, LOW tail |
