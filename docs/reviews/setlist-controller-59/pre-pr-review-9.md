# Pre-PR review: setlist-controller#59 A scrolling song timeline for rehearsal

**Branch:** `setlist-controller-59-scrolling-song-timeline` vs `origin/setlist-controller-62-guide-and-cues` (merge-base `be29ebe`, "Merge remote-tracking branch 'origin/main' into setlist-controller-62-guide-and-cues")
**Reviewed at:** HEAD `4a40b96` (setlist-controller#59 pre-PR review 7 investigation B: a stopped Timeline Previous or Next parks at its target, so Play starts there), with no uncommitted changes and no untracked files at the start. Against the merge-base the branch is 55 files, +4076 / −109; without the review docs and repros, 42 files, +3272 / −109.
**Delta under review:** since `54faf8c` (setlist-controller#59 Merge the epic #62 branch (setlist-controller#97 Count in round 2) into the epic branch), the HEAD of pre-PR review 8. Two commits: `5de9535` (review 8's doc and repros, not reviewed) and `4a40b96`, which changes 4 files, +104 / −17: `src/server/playback-controller.ts`, `test/timeline-step.test.ts`, `e2e/timeline-step.spec.ts` and `README.md`.
**Reviewed against:** pre-PR review 7's investigation B (`docs/reviews/setlist-controller-59/pre-pr-review-7.md`) and the maintainer's decision on it, carried by `4a40b96`'s subject: a stopped Timeline Previous or Next parks at its target; pre-PR review 8 (`pre-pr-review-8.md`, its Approach decisions and deferred findings); `AGENTS.md`, `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`.
**Date:** 2026-12-03
**Reviewer:** 1 code-review agent + a tautology audit agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Working surface | `git diff 54faf8c 4a40b96`, README by `--word-diff` | 4 files; the park in `step()`, its comments, 3 unit tests, 1 extended e2e test, 2 README sentences |
| Finder over the delta | 1 `pr-review-finder` agent, with probes in a scratch worktree at HEAD | 7 candidates: findings 1 to 5 below, two dismissed or kept as nits |
| Repros | `repro/review-9-stopped-step-park.test.ts` in a scratch worktree at `4a40b96` | 3 red (findings 1, 2, 3), 3 green (finding 4's probes) |
| Unpinned rules | the same file under each `repro/review-9-mutation-*.diff` | `no-playing` turns probe 4 A red, `no-startsent` 4 B, `landings-dropped` 4 C; each mutation leaves `test/timeline-step.test.ts`, `test/section-step.test.ts`, `test/bar-seek.test.ts` and `test/transport.test.ts` green |
| Recommended fixes of findings 1, 2 and 3 | applied together in the scratch worktree, then the repro, `test/timeline-step.test.ts`, `test/section-step.test.ts`, `test/bar-seek.test.ts`, `test/transport.test.ts`, `test/skip-edit.test.ts`, `test/count-in.test.ts`, `test/propresenter.test.ts`, `test/spoken-cues.test.ts`, and `pnpm typecheck` | 587 of 587 green; typecheck clean |
| Tautology audit | HEAD's `test/timeline-step.test.ts` on a `5de9535` checkout; HEAD's `e2e/timeline-step.spec.ts` there after `pnpm build`; 8 mutations of the park at HEAD | both Timeline tests red on their assertions, the Setlist test green as intended; the e2e red at base on the Play assertion, 6 of 6 green at HEAD; 3 mutations killed, 4 reachable survivors, 1 equivalent (Test quality) |
| Lint of this round's repro | `pnpm exec eslint docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts` | pass |
| Full checks (lint, typecheck, test, build, e2e) at HEAD | not run by this review: the stage's checks worker runs them on this HEAD | not run |
| Real Live | not run: the guardrails forbid controlling Live | the End locator's behaviour on a Play from it is inferred from archive#619 (a stopped jump moves Live's start marker), not measured |

Load averages read (5-minute, 14 cores): 11.43 at the start, 14.22 before the repro runs and 14.07 before the fix's runs (targeted suites only, no full check); the audit agent read 6.64, 6.56, 6.42, 6.45 and 6.56.

**Overall:** The decision holds for every step to a section: a stopped Timeline Previous or Next parks at the section's start, Play sends `start_playing` and no `continue_playing`, the bare step keeps the #13 rule, and each new test goes red without the change. Four LOW gaps remain: Next to a song's End does not park, a second step before the first one lands steps from Live's old position rather than the page's, a Stop pressed on a stopped Live keeps the next step from parking for a second, and three of the park's rules are unpinned. Nothing is MEDIUM or higher. The PR can open; findings 1 to 4 are one small commit each.

## Approach decisions
- **A rename targets the locator Live holds now, not the last read's index (review 7 finding 1).** Carried forward.
- **Live starting by any path ends a parked bar (review 7 finding 2).** Carried forward, still deferred.
- **The held skip is aimed only when the tap's guards still hold (review 8 finding 1).** Carried forward, still open.
- **Play from a parked bar waits for the seek's landing as Count in does (review 8 finding 2).** Carried forward, a follow-up ticket. A step's park needs none of it: its bar is its section's start, so Play sends no set.
- **A stopped Timeline step parks as a seek does (review 7 investigation B, `4a40b96`).** The step's park mirrors the seek's: `parked = { beat, start, landings: [...old landings, start] }`, so a late report of an earlier landing keeps it. Bare steps (Setlist view, producer page, pedal) never park.
- **Every stopped Timeline step parks where the page shows it, End included (finding 1).** The End is parked as a section start is, `beat` and `start` both the song's End, so Play starts Live from the End locator. The alternative, keeping Play on the stop point after a step to End, needs a README exception and leaves the page and Play disagreeing, which investigation B rejected.
- **A step is aimed from the playhead the page shows (finding 2).** `step()` reads `shown()`, which is Live's position whenever nothing is parked, so every playing step is unchanged.
- **The step's park guard asks only whether Live is stopped and staying stopped (finding 3).** `!playing && !startSent && !countIn`; a Stop sent to a stopped Live leaves it stopped. The seek's guard keeps `stopWait`: there it refuses the whole command, so the page and Play still agree.

## Confirmed Issues
### 1. A stopped Timeline Next to a song's End does not park, so Play resumes from the stop point while every page shows the End — LOW
- **Location:** `src/server/playback-controller.ts:496-501` (the End branch of `step()`), against the park at `:490-493`
- **Attribution:** pre-existing, untouched: before `4a40b96` no stopped step parked (review 7 investigation B), and `4a40b96` closes it for steps to a section only. The End branch is unchanged (`git show 54faf8c:src/server/playback-controller.ts | grep -n -A3 'The jump to End, where the end toggle'`). `4a40b96`'s README sentence "After a bar seek, or a Previous or Next, on the leader's Timeline view while Live is stopped, Play on either view starts Live from the bar it parked on instead" now claims it for every step.
- **Real-world trigger:** stopped in a song's last section (the Ending, say), the leader taps Next on the Timeline view, which goes to the song's End (`src/shared/section-step.ts:67-68`, "Next on the last section of a song with an End still goes to that End" in README), then taps Play. LOW: the band starts mid-Ending from the stop point, and every page shows it at once; the leader stepping on to the next song first, the common path, parks correctly.

**Evidence**
```ts
// The jump to End, where the end toggle decides, waits as a jump to a section does, and replaces
// any that waited, as in Live.
const song = set?.songs.find((candidate) => candidate.number === target.song);
if (!song || song.endCue === null || song.end === null) return false;
jumpTo(target, { cue: song.endCue, time: song.end });
return true;
```
`jumpTo` nulls `parked` (`:742`), so a park from an earlier step or seek is dropped too.

**Failure mode** — Executed (`repro/review-9-stopped-step-park.test.ts`, "finding 1"): Live plays from 138 and stops at 140 in song 3's Verse; `{ kind: 'next', across: true }` jumps to the End cue (12) and the page shows 152; Play sends `continue_playing` (1) and no `start_playing`, and Live's next report is 141, in the Verse.

**Recommended fix**
```diff
@@ const step = (direction: 'next' | 'previous', across: boolean) => {
     const target = set ? stepTarget(set, current, position, direction, across) : null;
     if (!target) return false;
+    const parks = across && !playing && !stopWait && !startSent && !countIn;
+    const landings = parked?.landings ?? [];
     if (target.section !== 'end') {
@@
       if (cueJump(address, section)) return true;
-      const parks = across && !playing && !stopWait && !startSent && !countIn;
-      const landings = parked?.landings ?? [];
       jumpTo(address, section);
       if (parks) parked = { beat: section.time, start: section.time, landings: [...landings, section.time] };
@@
     jumpTo(target, { cue: song.endCue, time: song.end });
+    if (parks) parked = { beat: song.end, start: song.end, landings: [...landings, song.end] };
     return true;
```
Then reword the step comment at `:473-476` ("parks at the start of its target section") to "parks at its target, a section's start or the song's End", and README line 59 "each parks Live's playhead on the start of the section it goes to" to "each parks Live's playhead on the start of the section it goes to, or on the song's End".
**Remediation brief**
- **Design intent:** while Live is stopped the page shows `shown()`, the parked bar or Live's position; Play from a park sends `start_playing`, which plays from Live's start marker, the last stopped jump's target (archive#619). Investigation B's rule is that after a stopped Timeline step the page's playhead and the place Play starts agree. Hoisting `parks` and `landings` above `cueJump` changes nothing: `cueJump` returns false whenever Live is stopped (`:989`), and `spend()` touches no state the guard reads.
- **Full surface:** `src/server/playback-controller.ts:477-502` (`step()`), the comment at `:470-476`; `README.md:59` (the Timeline paragraph's "each parks" sentence). The README's other sentence (line 59, "After a bar seek, or a Previous or Next…") becomes true and needs no change.
- **Must preserve:** `test/timeline-step.test.ts` whole, in particular "a stopped step, then Play" (all three) and "stopped at a song's End…"; `test/section-step.test.ts`; `test/transport.test.ts` "rehearsal stop mid-song, talk, carry on" (the bare step's #13 rule); `test/bar-seek.test.ts` "Play from a parked bar"; `e2e/timeline-step.spec.ts`. A bare step to End still parks nothing.
- **The fix's own failure:** Play from a parked End plays on from the End locator: into the gap and the next song's Count Off, or past the last song's End. A lost End jump leaves the park while Live's start marker has not moved, the same as a lost seek or step jump (Minor / nits). Add a test that Play from the End of song 1 reports a position at or after 64 and not in song 1's sections.
- **Do not touch:** the `cueJump` early return before the park (Reviewed and Dismissed).
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts test/ && pnpm exec vitest run test/review-9-stopped-step-park.test.ts -t "finding 1"; rm test/review-9-stopped-step-park.test.ts`. Red now, green after (checked with this fix and findings 2 and 3 applied: 587 of 587 in the nine files named in the table). Then move the case into `test/timeline-step.test.ts` "a stopped step, then Play" and run `pnpm exec vitest run test/timeline-step.test.ts`.

### 2. A second Timeline step before the first one lands is aimed from Live's old position, not the section the page now shows — LOW
- **Location:** `src/server/playback-controller.ts:478-479`
- **Attribution:** pre-existing, exposed. A step has always been aimed from `position`, which moves only on Live's report (`git show 54faf8c:src/server/playback-controller.ts | grep -n 'const current = now(position)'`), and a seek's park already showed a bar before its landing (setlist-controller#60). Before `4a40b96` the page showed Live's old position until a step landed, so the page and the next step agreed; `4a40b96` makes the page show the step's target at once (`shown()`, `:337`) while the next step is still aimed from the old position.
- **Real-world trigger:** two Timeline taps within one landing report, about one AbletonOSC tick (110 ms) on real Live: Next then Previous to undo a slip, or a step straight after a seek or a song tab. LOW: the step lands one section off from where the leader aimed, and the page shows where it went.

**Evidence**
```ts
const step = (direction: 'next' | 'previous', across: boolean) => {
  const current = now(position);
  const target = set ? stepTarget(set, current, position, direction, across) : null;
```

**Failure mode** — Executed ("finding 2"): stopped at 100 in song 2's Chorus, Live's replies held; Timeline Next parks at 120 and the page shows song 3's Intro; Timeline Previous then jumps to cue 7 (song 2's Intro) where the page's Previous means song 2's last section, the Chorus (cue 8).

**Recommended fix**
```diff
@@ const step = (direction: 'next' | 'previous', across: boolean) => {
-    const current = now(position);
-    const target = set ? stepTarget(set, current, position, direction, across) : null;
+    const from = shown();
+    const current = now(from);
+    const target = set ? stepTarget(set, current, from, direction, across) : null;
```
**Remediation brief**
- **Design intent:** the page enables and labels Previous and Next from the snapshot's playhead (`web/src/section-state.ts:52`), which is `shown()`; the server aims a step from the same playhead, so a tap goes where the page says. `shown()` is Live's position whenever nothing is parked, so every step while playing, and every stopped step with no park, is unchanged.
- **Full surface:** `src/server/playback-controller.ts:478-479` only. `refuses()` at `:455-463` keeps `now(position)`: it runs only while Live plays, when nothing is parked.
- **Must preserve:** `test/timeline-step.test.ts` and `test/section-step.test.ts` whole (playing steps, Safe Mode refusals, the held count-in's steps); `test/bar-seek.test.ts`.
- **The fix's own failure:** a park can outlive Live's start by one report when Live is started at the laptop (review 7 finding 2, deferred); a step in that window is aimed from the parked bar, which is also what the page shows then. No new test.
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts test/ && pnpm exec vitest run test/review-9-stopped-step-park.test.ts -t "finding 2"; rm test/review-9-stopped-step-park.test.ts`. Red now (`[10, 7]`), green after (`[10, 8]`); then move the case into `test/timeline-step.test.ts` "a stopped step, then Play".

### 3. A Stop pressed while Live is already stopped keeps the next Timeline step from parking for a second — LOW
- **Location:** `src/server/playback-controller.ts:490` (`!stopWait` in the park's guard)
- **Attribution:** introduced by `4a40b96`, which copied the seek's guard (`:1511`). In the seek the clause refuses the whole command, so the page does not move; in a step the jump still goes and only the park is skipped.
- **Real-world trigger:** the leader holds Stop on an already stopped Live (the button stays available while stopped, `web/src/App.tsx:446`), then taps Timeline Next or Previous within `LOOP_REPORT_MS` (1 s): a stopped Live sends no report for the Stop, so `stopWait` stays set for the whole second (`:555-558`). LOW: Play then resumes from the stop point while the page shows the step's target; the pages show the jump back at once.

**Evidence**
```ts
const parks = across && !playing && !stopWait && !startSent && !countIn;
```
While `!playing`, `stopWait` is set only by a Stop sent to a stopped Live, or by the Stop that ends a count-in still waiting for its landing (`:1572-1575`); in both Live is stopped and stays so. A Stop while playing leaves `playing` true until its report, which clears `stopWait` (`:1359-1361`).

**Failure mode** — Executed ("finding 3"): stopped at 100, `stop`, then Timeline Next at once: the jump goes to 120 and the page shows 120; Play sends `continue_playing`, and Live plays from 100.

**Recommended fix** — after finding 1's hoist:
```diff
-    const parks = across && !playing && !stopWait && !startSent && !countIn;
+    const parks = across && !playing && !startSent && !countIn;
```
**Remediation brief**
- **Design intent:** a step parks when Live is stopped and nothing will start it before Play: no start on its way (`startSent`) and no count-in held (`countIn`). A stop on its way to a stopped Live changes neither.
- **Full surface:** `src/server/playback-controller.ts:490` (`:481` after finding 1). The step comment at `:474` says "with nothing on its way"; reword to "with no start on its way".
- **Must preserve:** the seek's guard at `:1511` as it is (Do not touch); `test/timeline-step.test.ts` whole; `test/transport.test.ts` (Stop and its press-and-hold).
- **Do not touch:** the seek's `stopWait` clause (`:1511`): refusing a seek keeps the page and Play agreeing.
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts test/ && pnpm exec vitest run test/review-9-stopped-step-park.test.ts -t "finding 3"; rm test/review-9-stopped-step-park.test.ts`. Red now, green after; then move the case into `test/timeline-step.test.ts` "a stopped step, then Play".

### 4. Three rules of the step's park no test pins — LOW
- **Location:** `src/server/playback-controller.ts:490-491` (`!playing`, `!startSent`, and the carried `landings`)
- **Attribution:** introduced by `4a40b96`.
- **Real-world trigger:** none today; a later edit that drops any of them passes the whole suite (tests-can-go-red, test-every-fallback-path). The finder ran the whole `pnpm test` with `!playing` dropped: 4189 passed.

**Evidence** — each mutation in `repro/` leaves `test/timeline-step.test.ts`, `test/section-step.test.ts`, `test/bar-seek.test.ts` and `test/transport.test.ts` green (76 of 76).
**Failure mode** — without `!playing` (`review-9-mutation-no-playing.diff`), a Timeline step while Live plays shows the target's start as the playhead until the next report (probe 4 A). Without `!startSent` (`review-9-mutation-no-startsent.diff`), a step while a Play is on its way does the same (probe 4 B). Without the carried landings (`review-9-mutation-landings-dropped.diff`), a seek's landing reported after a later step's park is taken for a move by hand, the park is dropped, and Play resumes from the stop point (probe 4 C). Each probe is green at HEAD and red under its mutation.
**Recommended fix** — move probes 4 A, 4 B and 4 C of `repro/review-9-stopped-step-park.test.ts` into `test/timeline-step.test.ts`, each named for its rule: "a Timeline step while Live plays parks nothing" (beside "across, while playing"), and "a Timeline step while a Play is on its way parks nothing" and "a late report of a seek's landing keeps a later step's park" under "a stopped step, then Play". Once finding 2 is in, 4 C's step goes from the shown bar 84 to the Chorus (96, cue 8): write that target, and drop the probe's `parkedOn` branch. No production change.
**Remediation brief**
- **Design intent:** a park exists only while Live is stopped with no start on its way; it keeps every landing a seek or step since it began jumped to, so a late report of any of them is not a move by hand.
- **Full surface:** `test/timeline-step.test.ts` only.
- **Must preserve:** every test in `test/timeline-step.test.ts`.
- **Proof:** in a scratch worktree, `cp docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts test/ && pnpm exec vitest run test/review-9-stopped-step-park.test.ts -t "finding 4"` is green; then each of `git apply docs/reviews/setlist-controller-59/repro/review-9-mutation-no-playing.diff`, `…-no-startsent.diff` and `…-landings-dropped.diff`, one at a time with `git apply -R` between, turns probe 4 A, 4 B and 4 C red. After finding 1's hoist the diffs no longer apply as written; make each by hand at the moved lines. After the move, the same three mutations turn `test/timeline-step.test.ts` red.

### 5. Comment hygiene — LOW (aggregated)
- `src/server/playback-controller.ts:1487-1488` — "A stopped jump still waiting on its report clears too, since Live plays from the stop point instead." → "A stopped jump still waiting on its report clears too: Live plays from the stop point instead, or, from a step's park, from that jump's target."
- `README.md:59` — "each parks Live's playhead on the start of the section it goes to, as a tap on that section does" → "…as a song tab does on a song's first locator" (a tap on a section parks on the bar tapped, as the paragraph says earlier). Finding 1 changes the same sentence.
- `test/timeline-step.test.ts:294` — "parks at its target's start, as a tap or a song tab does" → "parks at its target's start, as a seek or a song tab does".

## Needs Further Investigation
None new. Review 8's NFI A (Count in right after a seek takes the seek's landing as its own) and review 7's NFI A and C to F are unchanged by this delta and stay open; review 7's NFI B is answered by `4a40b96` and finding 1.

## Reviewed and Dismissed
- The step's park widens review 8 finding 2 (Play sharing the jump's tick) — a step parks on its section's start, so `beat > start + EPSILON` is false and Play sends no `set current_song_time`; `start_playing` in the jump's tick is what Play from start and a count-in on its landing already send (archive#619).
- The `cueJump` early return before the park — `cueJump` returns false whenever Live is stopped (`:989`), so no stopped step leaves through it.
- `!countIn` in the park's guard — unreachable (a held count-in sends Previous and Next to `retarget` before `step()`), so it can never wrongly refuse a park; harmless, and it mirrors the seek's guard.
- Play from a step's park skips `comesBack` and `forgetStop`, which `startFromTop` calls — the same as Play from a seek's park; the stopped landing report already ran `enteredCountOff` as a bare step's does, and a Count Off is never a step's target (`firstSection`).
- A park kept with a jump still waiting — the step keeps `waitingJump` until its landing, where the seek clears it; the page marks the target as waiting until Live reports it, which is accurate, and Play's `clearJump()` ends it.
- The three new unit tests and the e2e change — red at `5de9535` on their assertions (Test quality); the Setlist test is green there by design.

## Minor / nits
- Every stopped Timeline step adds its target to the park's landings until the park ends, so a hand move at the laptop onto an earlier step's target goes unnoticed: Next parks at 120, Previous at 80, a click at 120 keeps the park at 80, and Play starts from Live's marker at 120. The seek's recorded design has the same reach; a fix keeps only landings whose report has not come.
- A lost step jump leaves its park while Live's start marker has not moved, so Play starts from wherever the marker was; the same as a lost seek jump.
- The seek's `stopWait` clause refuses a seek for a second after a Stop on a stopped Live; harmless, since nothing moves.
- `e2e/timeline-step.spec.ts:75` waits for `snapshot.position === 80` after Play, which the controller sets itself (`position = beat`, `:1503`); the `START` count on `:74` and the empty `CONTINUE` on `:76` are what prove it.
- Review 8 findings 1 to 4 (LOW) are untouched (Prior-review closure).

## Test quality
Tests judged: 4 (the 3 added to `test/timeline-step.test.ts` and the extended e2e test). Run from HEAD on a `5de9535` checkout: "from Timeline view, Next into the next song parks…" and "…Previous inside the song parks…" are red on `expect(started.position)` (100, not 120 and 80); "from Setlist view, the bare Previous jumps…" is green there, as it pins the preserved #13 rule and kills the `no-across` mutation; the e2e is red at base on `rig.received(START).length` (0) in both projects and green at HEAD (6 of 6). Mutations: 8 (`no-across`, `no-park`, `park-before-jump` killed; `no-playing`, `no-stopwait`, `no-startsent`, `landings-dropped` survive, finding 4 and finding 3; `no-countin` equivalent, unreachable). Shapes: no expectation computed with production helpers, no mocked unit, no call-only assertion (the OSC counts are what Live receives, beside position and section checks), no snapshot, no assertion-free test.

## Before opening the PR
- **CI readiness:** the stage's checks worker runs lint, typecheck, test, build and e2e at this HEAD. The new repro passes `eslint`.
- **Commit hygiene:** run `pnpm check:private --range origin/main..HEAD` before the push.
- **Likely reviewer asks:** what Play from a song's End plays on real Live (finding 1's fix); the real-Live contract run of the seek and rename steps, carried from review 8.

## Verdict
**Ready to open the PR with follow-ups.** No confirmed finding is MEDIUM or higher. Review 7's investigation B is answered for every step to a section; finding 1 is its End half. Findings 1 to 3 are a few lines each in `step()` and belong in this round if one runs; finding 4 is three tests; finding 5 is comments. The confirmed list is small and all LOW, as a delta of one commit should leave it.

## Prior-review closure
| Review 8 finding | Status | Note |
| --- | --- | --- |
| 1 (LOW) | untouched | no remediation ran after review 8; the held skip's rename can still follow a start |
| 2 (LOW) | untouched | a follow-up ticket by its Escalation; a step's park does not widen it (Reviewed and Dismissed) |
| 3 (LOW) | untouched | the two held-skip rules are still unpinned |
| 4 (LOW) | untouched | its comment entries stand |
| Review 7 NFI B | answered, partly | `4a40b96` parks a stopped Timeline step to a section; a step to a song's End does not (finding 1) |
