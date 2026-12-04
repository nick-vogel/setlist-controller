# Pre-PR review: setlist-controller#59 A scrolling song timeline for rehearsal

**Branch:** `setlist-controller-59-scrolling-song-timeline` vs `origin/main` (merge-base `66dc412`, "Merge pull request #223 from nick-vogel/setlist-controller-62-guide-and-cues")
**Reviewed at:** HEAD `ecb3525` (setlist-controller#59 Merge main (setlist-controller#62 PR #223, and PRs #196 to #198) into the epic branch), with no uncommitted changes and no untracked files at the start. Against the merge-base the working surface is 60 files, +4451 / −109; excluding `docs/reviews/`, 42 files, +3273 / −109. Fresh full-branch review (`--fresh`).
**Reviewed against:** issue not read: no network; judged against commit messages (`66dc412..ecb3525`), `docs/HANDOFF-setlist-controller-59.md`, `README.md`, `docs/install.md`, `AGENTS.md`, `.claude/rules/public-repository.md`, `~/.claude/rules/`, and prior review docs `pre-pr-review-7.md`, `pre-pr-review-8.md` and `pre-pr-review-9.md`.
**Date:** 2026-12-04
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Working surface & recent merges | `git diff 66dc412` across all 42 non-review files; `git show --cc ecb3525` and `fd0230a`; full reads of `playback-controller.ts`, `TimelineView.tsx`, `timeline-model.ts`, `cues.ts`, `server.ts`, `set-parser.ts`, `fake-live.ts`, `contract/run.ts`, `contract/report.ts` | Complete coverage of #60 (bar seek), #53 (Timeline step), #61 (Edit mode), `4a40b96` (stopped step park), `fd0230a` (#195 merge), and `ecb3525` (main merge) |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Lint | `pnpm lint` and `pnpm exec eslint docs/reviews/setlist-controller-59/repro/review-10-parked-and-skip.test.ts` | Pass (exit 0) |
| Config check | `pnpm check:config` | Pass (`connections-production.json`, `connections-dev.json`, `pedal.json`) |
| Production web build | `pnpm build` | Pass (`dist/web` built in 67 ms) |
| Pure in-process unit tests | `pnpm exec vitest run test/bar-grid.test.ts test/locator-flags.test.ts test/section-skip.test.ts test/section-step.test.ts test/timeline.test.ts test/play-from-start-window.test.ts`, plus non-rig describe blocks of `test/safe-mode.test.ts` and `test/timeline-step.test.ts` | 78 of 78 passed |
| Socket/rig unit tests & Playwright e2e | Not run: CLI sandbox blocks loopback TCP/UDP (`connect EPERM 127.0.0.1`) | Not run (`bar-seek`, `skip-edit`, `contract`, `fake-live-*`, `propresenter`, rig blocks of `timeline-step` / `safe-mode` / `count-in-cues` / `cue-lateness`, and `e2e/*.spec.ts` must run outside the sandbox) |
| Private-terms check | `pnpm check:private --range origin/main..HEAD` blocked by sandbox (`EPERM` reading `~/.config/setlist-controller/private-terms.txt`); manual scan of all commit authors/committers and diff | Not run (automated list); manual scan clean (every commit uses GitHub noreply email; no private names, home paths or hostnames found in diff) |
| Differential harness (no scope leak) | `git show 66dc412` into `mktemp -d` comparing base vs HEAD of `web/src/timeline-model.ts` (4 sets × layout/`beatToX`/`xToBeat`) and `web/src/section-state.ts` (8 Setlist-mode cases without `across`) | 20 of 20 cells byte-identical (0 divergences) |
| In-process controller & cues repros | `repro/review-10-parked-and-skip.test.ts` run in vitest against HEAD (zero sockets) | 5 of 5 red at HEAD (findings 1–5 proved); all 5 green plus Play-from-parked preserved when recommended fixes applied to a temp copy of `src/` |
| Tautology audit against `$BASE` checkout | Not run: non-Claude reviewer does not run `git worktree add`; static audit performed over all 20 added/modified test files instead | Static audit complete (findings 6, 8 and 9; see Test quality) |
| Real Live | Not run: no network or Live instance in sandbox | Real-Live quirks remain under Needs Further Investigation |

**Overall:** The epic's core features — stopped bar-level seeking and Play from a parked bar (#60), Timeline Previous/Next crossing and stopped parking (#53, `4a40b96`), and Edit mode `+SKIP` renaming (#61) — are cleanly integrated with `origin/main` (`ecb3525`) and `#195` (`fd0230a`), with zero regressions in the differential check of `timeline-model.ts` and `section-state.ts`, clean typecheck/lint/build, and zero CRITICAL, HIGH, or MEDIUM findings. Ten LOW findings remain (one newly surfaced sibling bug: `Loop` after a bar seek reads `now(position)` instead of `now(shown())`, plus newly proved cue-engine impact on Finding 1, and open LOWs carried from reviews 7–9); review 8's same-tick parked Play finding moves to Needs Further Investigation because `#195` removed the one-tick model from fake Live. The branch is ready to open a PR with follow-ups once the full socket test suite, e2e suite and `pnpm check:private` pass outside the sandbox.

## Approach decisions
- **A rename targets the locator Live holds now, not the last read's index (review 7 finding 1, `1e8cb6b`).** Carried forward.
- **Live starting by any path ends a parked bar (review 7 finding 2; finding 1 below).** Carried forward: clear `parked = null` in `case 'playing'` when `event.playing` is true, as `play`, `count-in` and `play-from-start` already do before starting Live.
- **Every stopped command that reads the current section uses `shown()`, not `position` (review 9 finding 2, extended by finding 2 below).** Both `step()` and `case 'loop'` read `shown()`, which equals `position` whenever nothing is parked, so every playing and unparked command is unchanged.
- **The held skip is aimed only when the tap's guards still hold (review 8 finding 1; finding 3 below).** Carried forward: the aiming read renames only while `!playing && !startSent && !countIn && !stopWait`, and `event.playing` drops `askedSkip`.
- **Every stopped Timeline step parks where the page shows it, End included, and its park guard asks only whether Live is stopped and staying stopped (review 7 NFI B `4a40b96`, review 9 findings 1 & 3; findings 4 & 5 below).** Carried forward: `!playing && !startSent && !countIn`, parking on `song.end` in the End branch as well; `seek`'s guard keeps `stopWait`.
- **The one-rename-at-a-time test covers both windows (review 7 finding 1 remediation).** Carried forward.
- **Same-tick parked Play (review 8 finding 2) overturned from Confirmed to Needs Further Investigation after `#195` (`fd0230a`).** Real Live 12.4.16 on the contract test set plays a stopped jump + `start_playing` + `set/current_song_time` in one tick from the set beat, and `#195` removed the one-tick model from `fake-live.ts`; archive#619's 2/4-bar set anomaly remains unconfirmed on real Live (NFI A).

## Confirmed Issues

### 1. A laptop start while a bar is parked shows Live playing at the parked bar and causes the cue engine to miss the section's start cue — LOW
- **Location:** `src/server/playback-controller.ts:1364-1367` (`case 'playing'`) against `:1321` (`case 'position'`)
- **Attribution:** introduced by `28b9d90` (setlist-controller#60 Stopped bar-level seeking and Play from a parked bar, landed as `a923f62`). `git show 66dc412:src/server/playback-controller.ts | grep -n 'parked\|shown('` finds nothing.
- **Real-world trigger:** the leader parks bar 3 of the Verse from the iPad, then the operator presses Spacebar at the Live laptop instead of the leader pressing Play. AbletonOSC reports `is_playing` before its first playing `current_song_time` report. LOW: rare mixed-operator path; the wrong position lasts one tick (~110 ms), but `startCues` sees Live start mid-section at the parked bar (`onMove`) instead of at the section's locator (`onCue`), and the next report at bar 1 is treated as an in-section drag (`onMove`), so armed lighting/ATEM/ProPresenter section cues never fire for that start. Upgrade to MEDIUM if rehearsals routinely combine iPad bar seeking with laptop Spacebar starts; check by observing `onCue` on a laptop start in `test/propresenter.test.ts`.

**Evidence**
```ts
        case 'playing': {
          if (event.playing && !playing && position !== null) anchor = { position, at: clock.now(), tempo };
          if (event.playing) {
            cancelStartWait();
            forgetStart();
          }
```
**Failure mode** — Executed (`repro/review-10-parked-and-skip.test.ts`, "finding 1"): stopped at 8, `seek` to beat 32 (Verse bar 3, Verse starts at 24), Live reports jump landing at 24, then Live sends `playing: true` followed by `position: 24.1`. Snapshots publish positions `[32, 24.1]`, `startCues` raises `[]` (no `Verse:played-into` cue), and emits two bogus moves (`Verse[8->8]` then `Verse[8->0.1]`).
**Recommended fix**
```diff
           if (event.playing) {
             cancelStartWait();
             forgetStart();
+            parked = null;
           }
```
**Remediation brief**
- **Design intent:** `parked` is a stopped-only overlay so pages show the sought bar while Live sits on the section's locator. Once Live starts playing by any path, the snapshot's position must be Live's own so pages and `startCues` see where Live actually started.
- **Full surface:** `src/server/playback-controller.ts:1364-1367` (`case 'playing'`). The controller's own `play` (`:1513`), `count-in` (`:1572`) and `play-from-start` (`:960`) already clear `parked` before starting Live, so clearing it on `event.playing` affects only starts the controller did not send.
- **Must preserve:** Play from a parked bar (`test/bar-seek.test.ts` "Play from a parked bar", `test/skip-edit.test.ts` "keeps the end toggles and the parked bar, and Play then starts from the parked bar", `test/propresenter.test.ts` "sends nothing on bar seeks while stopped, and Verse 3's first slide at once on Play from a bar parked inside it"); the `position` case's clearing rule at `:1321`.
- **Do not touch:** `parked.landings` (Reviewed and Dismissed).
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-10-parked-and-skip.test.ts test/ && pnpm exec vitest run test/review-10-parked-and-skip.test.ts -t "finding 1"; rm test/review-10-parked-and-skip.test.ts` (red now: `[32, 24.1]` and `[]`; green after: `[24, 24.1]` and `['Verse:played-into']`). Also `cp docs/reviews/setlist-controller-59/repro/review-7-laptop-start-parked.test.ts test/ && pnpm exec vitest run test/review-7-laptop-start-parked.test.ts; rm test/review-7-laptop-start-parked.test.ts`. Move the case into `test/bar-seek.test.ts`.

### 2. `Loop` after a bar seek, and a second Timeline step before landing, read Live's old `position` instead of the parked playhead `shown()` — LOW
- **Location:** `src/server/playback-controller.ts:1610` (`case 'loop'`) and `src/server/playback-controller.ts:481-482` (`step()`)
- **Attribution:** pre-existing, exposed by `28b9d90` (setlist-controller#60, landed as `a923f62`) and `4a40b96` (stopped Timeline step parking). At `66dc412`, `case 'loop'` (`:1472`) read `waitingJump ?? now(position)` and `next`/`previous` read `now(position)`, which always matched the snapshot before `shown()` (`parked?.beat ?? position`) existed.
- **Real-world trigger:** (a) While stopped in Intro (or the gap after an End), the leader seeks to Chorus on Timeline and taps `Loop` before Live's landing report arrives (~110 ms), or makes two quick seeks (Verse then Chorus) whose earlier Verse landing report arrives after Chorus's (kept in `parked.landings`, setting `position` to Verse while `parked` stays Chorus) and taps `Loop` even minutes later: Live braces Intro or Verse (or ignores `Loop` from a gap) while every page shows Chorus with Loop enabled. (b) Two Timeline steps within ~110 ms (e.g. Next then Previous to undo a slip), or a Timeline step straight after a seek: the step aims from Live's old `position` instead of the parked section the page shows. LOW: wrong brace or one section off, immediately visible on every page.

**Evidence**
```ts
// src/server/playback-controller.ts:480-482
  const step = (direction: 'next' | 'previous', across: boolean) => {
    const current = now(position);
    const target = set ? stepTarget(set, current, position, direction, across) : null;
```
```ts
// src/server/playback-controller.ts:1609-1613
          const current = waitingJump ?? now(position);
          const section = current && sectionAt(set, current);
          if (!section || section.end === null) return;
          loopOn(section.time, section.end - section.time);
```
**Failure mode** — Executed (`repro/review-10-parked-and-skip.test.ts`, "finding 2"):
- Stopped at 8 (Song 1 Intro), `seek` 92 (Song 2 Chorus, 88..104), then `loop`: sends `loopOn(8, 16)` (Intro) instead of `loopOn(88, 16)` (Chorus).
- Stopped at 8, `seek` 28 (Verse, 24..40), `seek` 92 (Chorus), Live reports 88 then late 24, then `loop`: sends `loopOn(24, 16)` (Verse) while every page shows Chorus (92).
- Stopped in gap at 60 (`now === null`), `seek` 92 (Chorus), then `loop`: sends nothing.
- Stopped at 26 (Verse), Timeline `next` (parks at Ending 40), then Timeline `previous` before 40 lands: jumps to cue 1 (Intro) instead of cue 2 (Verse).

**Recommended fix**
```diff
@@ const step = (direction: 'next' | 'previous', across: boolean) => {
-    const current = now(position);
-    const target = set ? stepTarget(set, current, position, direction, across) : null;
+    const from = shown();
+    const current = now(from);
+    const target = set ? stepTarget(set, current, from, direction, across) : null;
@@ case 'loop': {
-          const current = waitingJump ?? now(position);
+          const current = waitingJump ?? now(shown());
```
**Remediation brief**
- **Design intent:** `web/src/section-state.ts` enables Loop, Previous and Next from `snapshot.now` and `snapshot.position`, both built from `shown()`. While stopped with a parked bar, `seek` clears `waitingJump`, so `case 'loop'` and `step()` must read `shown()` so every stopped command acts on the section the page shows. Whenever nothing is parked, `shown() === position`, leaving every playing and unparked command unchanged.
- **Full surface:** `src/server/playback-controller.ts:481-482` (`step()`) and `:1610` (`case 'loop'`). Every other `position` read in `playback-controller.ts` was audited: `refuses()` (`:460, :464`) runs only while playing; `jumpTo` (`:751`) checks Live's real playhead to know whether Live will send a landing report; `takeMeter`/`settleMeter` track Live's real position.
- **Must preserve:** `test/timeline-step.test.ts`, `test/section-step.test.ts`, `test/bar-seek.test.ts`, and `test/loop.test.ts` (if present) / `test/transport.test.ts` whole (playing steps, Safe Mode refusals, held count-in steps, manual and planned loops, Loop with a waiting jump).
- **The fix's own failure:** if a seek's `cue_point/jump` datagram was lost over UDP, `loop` still braces the parked section while Live's start marker stays on the old section, matching the existing lost-seek behaviour. While finding 1 is unfixed, a laptop start leaves `parked` set for one tick; fixing finding 1 first removes that window.
- **Do not touch:** `jumpTo`'s `position` check at `:751` (Reviewed and Dismissed); `refuses()` at `:460, :464`.
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-10-parked-and-skip.test.ts test/ && pnpm exec vitest run test/review-10-parked-and-skip.test.ts -t "finding 2"; rm test/review-10-parked-and-skip.test.ts` (red now, green after). Also `cp docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts test/ && pnpm exec vitest run test/review-9-stopped-step-park.test.ts -t "finding 2"; rm test/review-9-stopped-step-park.test.ts`. Move the Loop cases into `test/bar-seek.test.ts` and the step case into `test/timeline-step.test.ts`.

### 3. A skip's rename can reach Live after a Play or Count in pressed while its aiming read is out — LOW
- **Location:** `src/server/playback-controller.ts:1278` (`case 'cue-points'`) and `:1364-1367` (`case 'playing'`), against the tap guard at `:1688`
- **Attribution:** introduced by `1e8cb6b` (setlist-controller#59 pre-PR review 7 finding 1). `git show 66dc412:src/server/playback-controller.ts | grep -n 'askedSkip'` finds nothing.
- **Real-world trigger:** in Edit mode Play stays enabled (`web/src/TimelineView.tsx:618`), so the leader taps Skip and then Play (or Count in) before the aiming `get/cue_points` reply returns (~110 ms), or the aiming read is lost and the 5-second set poll fires it later. LOW: the rename reaches Live after the start/count-in command, and the post-rename read is dropped while Live plays so pages show the section unskipped while Live holds `+SKIP`. Upgrade to MEDIUM if real Live's start is disturbed by `cue_point/set/name` arriving in the same tick; check with a contract step sending both together.

**Evidence**
```ts
// src/server/playback-controller.ts:1276-1282
          const asked = askedSkip;
          askedSkip = null;
          const at = asked && !playing ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
          if (asked && at >= 0) {
            renameCuePoint(at, withSkip(asked.name, asked.skip));
            requestCuePoints();
          }
```
**Failure mode** — Executed (`repro/review-10-parked-and-skip.test.ts`, "finding 3"): stopped at 24, `set-skip` (1, 2, true), then `play` (or `count-in`), then the aiming `cue-points` reply arrives while `playing` is still false (`startSent` or `countIn` is active): controller sends `renameCuePoint(2, '1 - Verse +SKIP')` after `continue_playing` (or after the count-in's `jump`).
**Recommended fix**
```diff
@@ case 'cue-points': {
-          const at = asked && !playing ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
+          const at = asked && !playing && !startSent && !countIn && !stopWait ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
@@ case 'playing': {
           if (event.playing) {
             cancelStartWait();
             forgetStart();
+            askedSkip = null;
           }
```
**Remediation brief**
- **Design intent:** Live's locator list is learnt only from `get/cue_points`; a rename is aimed from a fresh read taken after the tap and sent only while Live is stopped with nothing on its way (`!playing && !startSent && !countIn && !stopWait`), matching the tap guard at `:1688`. A held skip that can no longer land under those conditions is dropped, never sent later.
- **Full surface:** `src/server/playback-controller.ts:1278` (aim condition) and `:1364-1367` (`case 'playing'`, alongside finding 1's `parked = null`).
- **Must preserve:** `renameWaiting = at >= 0` at `:1285` (a dropped skip clears the wait on that read so the next tap works); the read straight after a rename; `test/skip-edit.test.ts` whole; `test/contract.test.ts`; the disconnect reset at `:1266-1267`.
- **The fix's own failure:** when a skip is dropped because a start was on its way and that start is later lost (start wait expires), nothing renames and the leader's next `set-skip` must succeed; add a test for that fallback path (`test-every-fallback-path`) plus a Count in case.
- **Do not touch:** the name-and-beat match and `near` tolerance; `skipChange` judged against the held set at the tap.
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-10-parked-and-skip.test.ts test/ && pnpm exec vitest run test/review-10-parked-and-skip.test.ts -t "finding 3"; rm test/review-10-parked-and-skip.test.ts` (red now, green after). Also `cp docs/reviews/setlist-controller-59/repro/review-8-rename-after-start.test.ts test/ && pnpm exec vitest run test/review-8-rename-after-start.test.ts; rm test/review-8-rename-after-start.test.ts`. Move the cases into `test/skip-edit.test.ts`.

### 4. A stopped Timeline Next to a song's End does not park, so Play resumes from the stop point while every page shows the End — LOW
- **Location:** `src/server/playback-controller.ts:500-505` (the End branch of `step()`), against `:494-497`
- **Attribution:** pre-existing, untouched by `4a40b96` (which parked section targets only, while `README.md:59` claims every stopped Timeline Previous/Next parks).
- **Real-world trigger:** stopped in a song's last section, the leader taps Timeline Next (which moves to the song's End) and then Play. LOW: Play sends `continue_playing` and starts mid-section from the stop point while every page showed the End; immediately visible, and stepping one more time into the next song parks correctly.

**Evidence**
```ts
// src/server/playback-controller.ts:500-505
    // The jump to End, where the end toggle decides, waits as a jump to a section does, and replaces
    // any that waited, as in Live.
    const song = set?.songs.find((candidate) => candidate.number === target.song);
    if (!song || song.endCue === null || song.end === null) return false;
    jumpTo(target, { cue: song.endCue, time: song.end });
    return true;
```
**Failure mode** — Executed (`repro/review-10-parked-and-skip.test.ts`, "finding 4"): stopped at 42 (Song 1 Ending), Timeline `next` (`across: true`) jumps to End (cue 4, beat 56), Live reports 56, then `play`: controller sends `continue_playing` instead of `start_playing`.
**Recommended fix**
```diff
@@ const step = (direction: 'next' | 'previous', across: boolean) => {
     const target = set ? stepTarget(set, current, from, direction, across) : null;
     if (!target) return false;
+    const parks = across && !playing && !startSent && !countIn;
+    const landings = parked?.landings ?? [];
     if (target.section !== 'end') {
@@
       if (cueJump(address, section, null, spendOnLanding)) return true;
-      const parks = across && !playing && !stopWait && !startSent && !countIn;
-      const landings = parked?.landings ?? [];
       jumpTo(address, section, waitingJump, leavesFileOrder(address), spendOnLanding);
       if (parks) parked = { beat: section.time, start: section.time, landings: [...landings, section.time] };
       return true;
     }
     const song = set?.songs.find((candidate) => candidate.number === target.song);
     if (!song || song.endCue === null || song.end === null) return false;
     jumpTo(target, { cue: song.endCue, time: song.end });
+    if (parks) parked = { beat: song.end, start: song.end, landings: [...landings, song.end] };
     return true;
```
(Note: the diff above combines finding 5's drop of `!stopWait`; if fixed independently, keep `!stopWait` until finding 5 lands.) Also update the comment at `:477-479` and `README.md:59` ("on the start of the section it goes to" → "on the start of the section it goes to, or on the song's End").
**Remediation brief**
- **Design intent:** after any stopped Timeline step, the playhead the page shows (`shown()`) and the place Play starts must agree. Parking End with `beat: song.end, start: song.end` sends `start_playing` (and no `setSongTime`, since `beat === start`), playing from Live's start marker on End. Hoisting `parks` and `landings` above `cueJump` changes nothing because `cueJump` returns `false` whenever `!playing`.
- **Full surface:** `src/server/playback-controller.ts:477-506` (`step()` and its comment); `README.md:59`.
- **Must preserve:** `test/timeline-step.test.ts`, `test/section-step.test.ts`, `test/transport.test.ts` (bare Setlist/producer/pedal steps to End still do not park), `test/bar-seek.test.ts`, `e2e/timeline-step.spec.ts`.
- **The fix's own failure:** Play from a parked End plays forward from the End locator into the gap/next song (or past the last song's End); a lost End jump leaves `parked` on End while Live's start marker did not move (same as any lost seek/step jump). Add a test in `test/timeline-step.test.ts` verifying Play from End starts at or after End rather than resuming the previous section.
- **Do not touch:** the `cueJump` early return before `jumpTo` (Reviewed and Dismissed).
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-10-parked-and-skip.test.ts test/ && pnpm exec vitest run test/review-10-parked-and-skip.test.ts -t "finding 4"; rm test/review-10-parked-and-skip.test.ts` (red now, green after). Also `cp docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts test/ && pnpm exec vitest run test/review-9-stopped-step-park.test.ts -t "finding 1"; rm test/review-9-stopped-step-park.test.ts`.

### 5. A Stop pressed while Live is already stopped keeps the next Timeline step from parking for a second — LOW
- **Location:** `src/server/playback-controller.ts:494` (`!stopWait` in `parks`)
- **Attribution:** introduced by `4a40b96` (copied `seek`'s guard from `:1526`).
- **Real-world trigger:** the leader presses Stop on an already stopped Live, then taps Timeline Previous or Next within `LOOP_REPORT_MS` (1 s): a stopped Live sends no report for Stop so `stopWait` stays set for a full second, the step still jumps Live and moves the page, but skips parking so Play resumes from the old stop point. LOW: narrow 1 s window after a redundant Stop.

**Evidence**
```ts
// src/server/playback-controller.ts:494
      const parks = across && !playing && !stopWait && !startSent && !countIn;
```
**Failure mode** — Executed (`repro/review-10-parked-and-skip.test.ts`, "finding 5"): stopped at 26, `stop`, then Timeline `next` (`across: true`), Live lands at 40, then `play`: controller sends `continue_playing` instead of `start_playing`.
**Recommended fix**
```diff
-      const parks = across && !playing && !stopWait && !startSent && !countIn;
+      const parks = across && !playing && !startSent && !countIn;
```
**Remediation brief**
- **Design intent:** a stopped Timeline step should park whenever Live is stopped and no start is on its way (`!playing && !startSent && !countIn`). While `!playing`, `stopWait` is only set by a Stop sent to an already stopped Live (or a Stop cancelling an unstarted count-in), both of which leave Live stopped.
- **Full surface:** `src/server/playback-controller.ts:494` (or hoisted line after finding 4) and comment at `:478` ("with nothing on its way" → "with no start on its way").
- **Must preserve:** `seek`'s `stopWait` clause at `:1526` (refusing the whole seek keeps page and Play agreeing); `test/timeline-step.test.ts` and `test/transport.test.ts` whole.
- **Do not touch:** `src/server/playback-controller.ts:1526` (Reviewed and Dismissed).
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-10-parked-and-skip.test.ts test/ && pnpm exec vitest run test/review-10-parked-and-skip.test.ts -t "finding 5"; rm test/review-10-parked-and-skip.test.ts` (red now, green after). Also `cp docs/reviews/setlist-controller-59/repro/review-9-stopped-step-park.test.ts test/ && pnpm exec vitest run test/review-9-stopped-step-park.test.ts -t "finding 3"; rm test/review-9-stopped-step-park.test.ts`.

### 6. Debug `console.log` and a 200 ms sleep are left in a ProPresenter test — LOW
- **Location:** `test/propresenter.test.ts:6321-6322`
- **Attribution:** introduced by `28b9d90` (setlist-controller#60, landed as `a923f62`). `git show 66dc412:test/propresenter.test.ts | grep -n 'DBG played'` finds nothing.
- **Real-world trigger:** none (test hygiene; violates `tests-state-a-rule` and `leave-the-code-better`, prints `DBG played` noise and adds 200 ms on every test run in a public repository).

**Evidence**
```ts
// test/propresenter.test.ts:6321-6322
      await new Promise((r) => setTimeout(r, 200));
      console.log('DBG played', JSON.stringify((await triggers()).slice(before)), JSON.stringify(rig!.live.received.filter((m) => !m.address.includes('version')).map((m) => [m.address, ...m.args]).slice(-8)), JSON.stringify(rig!.server && 0));
```
**Failure mode** — Unnecessary sleep and debug logging left in the suite; `vi.waitFor` on line 6324 already waits for the trigger.
**Recommended fix**
```diff
       const started = next((snapshot) => snapshot.playing);
       rig!.live.setPlaying(true);
       await started;
-      await new Promise((r) => setTimeout(r, 200));
-      console.log('DBG played', JSON.stringify((await triggers()).slice(before)), JSON.stringify(rig!.live.received.filter((m) => !m.address.includes('version')).map((m) => [m.address, ...m.args]).slice(-8)), JSON.stringify(rig!.server && 0));
 
       await vi.waitFor(async () => expect((await triggers()).slice(before)).toEqual([trigger(ANCIENT_GATES, 7)]));
```
**Remediation brief**
- **Design intent:** tests observe real outputs and assert on rules; development scaffolding must not ship (`tests-state-a-rule`).
- **Full surface:** `test/propresenter.test.ts:6321-6322` only (`git diff 66dc412 -- . ':!docs/reviews'` shows no other `DBG`).
- **Must preserve:** the `vi.waitFor` assertion at `test/propresenter.test.ts:6324`.
- **Proof:** `pnpm exec vitest run test/propresenter.test.ts -t "start mid-section"` passes outside the sandbox with no `DBG played` output.

### 7. The contract check duplicates Play from a parked bar's message sequence — LOW
- **Location:** `src/contract/run.ts:854-876` (`parkedSeekStep`, `PARKED_PLAYS_FROM_BAR`) against `:674-697` (`jumpThenStartAndSetStep`, `PLAYS_FROM_SET_TIME_AFTER_JUMP`), `src/contract/report.ts:70-74` against `:57-61`, `docs/install.md:229`, `test/contract.test.ts:255-282`
- **Attribution:** introduced by `28b9d90` (setlist-controller#60, landed as `a923f62`); `jumpThenStartAndSetStep` already exists on `origin/main` (`66dc412`).
- **Real-world trigger:** none (duplicate step in the manual hardware check and duplicate row in its report; violates `leave-the-code-better` and `nearest-in-repo-precedent`, and adds ~2.5 s to `test/contract.test.ts`).

**Evidence**
```ts
// src/contract/report.ts:57-61 vs :70-74
  {
    label: 'A jump while stopped, then start_playing and set current_song_time together once Live reports the jump, plays from that beat',
    ...PLAYS_FROM_SET_TIME_AFTER_JUMP,
    fake: 'yes',
  },
  ...
  {
    label: 'A jump while stopped, then in a later tick start_playing and set current_song_time together, plays from the sought bar',
    ...PARKED_PLAYS_FROM_BAR,
    fake: 'yes',
  },
```
**Failure mode** — Both steps stop Live, jump to `CUE.verse`, wait for Live to settle/report, then send `startPlaying()` and `setSongTime(beat)` back to back and assert every report is in that bar (differing only in beat 20 vs 24).
**Recommended fix** — Remove `PARKED_PLAYS_FROM_BAR`, `parkedSeekStep`, its `STEPS` entry (`:290`), and its row in `src/contract/report.ts:70-74`. Update `PLAYS_FROM_SET_TIME_AFTER_JUMP`'s label (`report.ts:58`) to name both Count in and Play from a parked bar. Move `parkedSeekStep`'s trailing Chorus handoff (stop, wait `SETTLE_MS`, jump to `CUE.chorus`, `startPlaying`) onto the end of `startAfterSetStep` (`run.ts:852`), because `startAfterSetStep` plays from `CUE.verse` (where `setWhileStoppedStep` left Live's start marker) while `jumpWhilePlayingStep` next expects Live playing in Chorus. Update `docs/install.md:229` ("fifteen" → "fourteen", "the bar seek's five" → "the bar seek's four", dropping the duplicated clause) and `test/contract.test.ts:246-282` (stop after `startAfterSetStep`'s Chorus restart, drop the `parked-seek` assertion).
**Remediation brief**
- **Design intent:** each contract step verifies one distinct AbletonOSC/Live behaviour, and each step leaves Live in the transport state the next step expects (`jumpWhilePlayingStep` expects Live playing in Chorus).
- **Full surface:** `src/contract/run.ts:80` (`PARKED_PLAYS_FROM_BAR`), `:290` (`STEPS`), `:836-876` (`startAfterSetStep` and `parkedSeekStep`); `src/contract/report.ts:5, 57-61, 70-74`; `test/contract.test.ts:246-282`; `docs/install.md:229`.
- **Must preserve:** `jumpWhilePlayingStep` receives Live playing in Chorus (verified by running `test/contract.test.ts` end to end); `startAfterSetStep` itself stays (it settles between `set` and `start`, unlike `setTimeThenStartStep`).
- **The fix's own failure:** omitting the Chorus handoff at the end of `startAfterSetStep` leaves Live playing in Verse so `jumpWhilePlayingStep` times out waiting for Chorus; `test/contract.test.ts` catches that immediately.
- **Proof:** `pnpm exec vitest run test/contract.test.ts` passes outside the sandbox, and `grep -n "PARKED_PLAYS_FROM_BAR\|parkedSeekStep" src/ test/` returns nothing.

### 8. Nine guard and fallback rules have no pinning test — LOW
- **Location:**
  1. `src/shared/bar-grid.ts:20` (`songBeatsPerBar` fallback to 4 beats/bar when `songMeters[song]` is missing or invalid)
  2. `src/shared/bar-grid.ts:32` (`runsTo = next?.sections[0]?.time ?? null` for a non-last song with no End)
  3. `src/server/playback-controller.ts:1526` (`seek` refused during a held `countIn`)
  4. `src/server/playback-controller.ts:1688` (`set-skip` refused while `stopWait` is set)
  5. `src/server/playback-controller.ts:1267` (`askedSkip = null` when Live disconnects)
  6. `src/server/playback-controller.ts:1277` (`askedSkip = null` once a read consumes it)
  7. `src/server/playback-controller.ts:494` (`!playing` in `step()`'s `parks` guard)
  8. `src/server/playback-controller.ts:494` (`!startSent` in `step()`'s `parks` guard)
  9. `src/server/playback-controller.ts:495` (carried `parked?.landings ?? []` in `step()`)
- **Attribution:** introduced by `28b9d90` (1–3), `e9447ff` (4), `1e8cb6b` (5–6), and `4a40b96` (7–9). None exists at `66dc412`.
- **Real-world trigger:** none today; a later edit deleting any of these nine clauses passes the existing suite (`test-every-fallback-path`, `tests-can-go-red`).

**Evidence** — Verified statically in `test/bar-grid.test.ts` (every test passes explicit `{ 1: 4, 2: 3 }` or `{ 1: 4 }` and never constructs a non-last song with `end: null`), `test/bar-seek.test.ts` (never tests `seek` during `countIn`), `test/skip-edit.test.ts` (never tests `set-skip` during `stopWait` or `askedSkip` reset on disconnect/reuse), and `test/timeline-step.test.ts` (never tests `!playing`, `!startSent`, or carried `landings` on the step park); earlier reviews proved all 9 mutations survive via `docs/reviews/setlist-controller-59/repro/review-{7,8,9}-mutation-*.diff`.
**Failure mode** — Regressions in any of the nine guards or fallbacks go undetected by CI.
**Recommended fix** — Add focused unit tests naming each rule:
- `test/bar-grid.test.ts`: a song omitted from `songMeters` (and one with invalid meter `0`) snaps to 4-beat bars; a non-last song with `end: null` runs to the next song's first locator.
- `test/bar-seek.test.ts`: a seek while a count-in is held sends no jump and parks nothing.
- `test/skip-edit.test.ts`: a `set-skip` while `stopWait` is active does nothing (or drop `stopWait` from both `set-skip` and `seek` guards together if deemed unnecessary); plus the three probes from `repro/review-8-asked-skip-rules.test.ts` (forgets `askedSkip` on Live disconnect; renames once so a laptop undo stays undone; a skip dropped while playing stays dropped after stop).
- `test/timeline-step.test.ts`: move probes 4 A, 4 B and 4 C from `repro/review-9-stopped-step-park.test.ts` (once finding 2 lands, update 4 C's target from bar 84 to Chorus 96, cue 8).
**Remediation brief**
- **Design intent:** every guard clause and fallback path in `bar-grid.ts` and `playback-controller.ts` must fail a named test if removed (`test-every-fallback-path`, `tests-can-go-red`).
- **Full surface:** `test/bar-grid.test.ts`, `test/bar-seek.test.ts`, `test/skip-edit.test.ts`, `test/timeline-step.test.ts`. No production code changes (unless intentionally deleting `stopWait` from both `seek` and `set-skip`, which is a separate decision).
- **Must preserve:** every existing test in those four files.
- **Proof:** apply each preserved diff under `docs/reviews/setlist-controller-59/repro/review-{7,8,9}-mutation-*.diff` one at a time (or make the equivalent edit after finding 4's hoist) and confirm its target test file goes red, then revert (`git apply -R`) and confirm green.

### 9. Two Timeline transport tests assert exact HTML, class names and copy — LOW
- **Location:** `test/timeline.test.ts:304-337`
- **Attribution:** introduced by `28b9d90` (Play/Pause test, `:304-318`) and `e9447ff` (Edit button test, `:321-335`). Absent at `66dc412`.
- **Real-world trigger:** none (test fragility; breaks on benign class/copy edits while never verifying CSS applies; violates `tests-state-a-rule` and `tests-can-go-red`).

**Evidence**
```ts
// test/timeline.test.ts:307-315, 326
    expect(stopped).toMatch(/^<button type="button" class="timeline-play">Play<\/button>$/);
    expect(starting).toContain('class="timeline-play unavailable"');
    ...
    expect(playing).toContain('Hold to pause');
    ...
    expect(editButton(stopped)).toBe('<button type="button" class="timeline-edit" aria-pressed="false">Edit</button>');
```
**Failure mode** — Exact HTML string and class/copy assertions violate `tests-state-a-rule` ("an exact class or HTML string", copy tests) and `tests-can-go-red` (markup instead of effect).
**Recommended fix** — Assert only the behavioural rules: whether the first transport button is Play or Pause (from its text branch), whether it carries `disabled`, and for Edit its `aria-pressed` state, `disabled` state, and placement after the Click toggle (matched semantically rather than by exact HTML or `class=` strings); drop `'Hold to pause'`.
**Remediation brief**
- **Design intent:** the Timeline transport's enable rules mirror the server: Play when connected, stopped, not starting and not counting in; Pause while playing; Edit when connected and stopped, placed after Click.
- **Full surface:** `test/timeline.test.ts:304-337` only.
- **Must preserve:** coverage of every disabled/enabled state (stopped, starting, playing, not-connected) and Edit's position after Click.
- **Proof:** `pnpm exec vitest run test/timeline.test.ts` green, and `grep -n "toBe('<button\|toMatch(/\^<button\|class=\"timeline-play\|class=\"timeline-edit\|Hold to pause" test/timeline.test.ts` finds nothing.

### 10. Comment hygiene — LOW (aggregated)
- `src/server/playback-controller.ts:326` — "The next read, or a lost Live, ends the wait; the set poll reads again while Live is stopped." → "A read with no asked skip, a read that drops it, or a lost Live ends the wait; a read that aims a rename keeps it until the read after the rename; the set poll reads again while Live is stopped." (and document `askedSkip` on `:329` as held until the next stopped read aims it by name and beat).
- `src/server/playback-controller.ts:1271-1275` — add a sentence noting that a held `set-skip` is aimed by this read or dropped when Live plays or the locator is gone.
- `src/server/playback-controller.ts:1502-1503` — "A stopped jump still waiting on its report clears too, since Live plays from the stop point instead." → "A stopped jump still waiting on its report clears too: Live plays from the stop point instead, or, from a step's park, from that jump's target."
- `src/server/playback-controller.ts:1532` — "Live's set leaves the loop on, so a bar outside the brace turns it off." → "A loop left on would wrap Play back into the brace, so a bar outside it turns the loop off." (a seek sends no `set/current_song_time` while stopped).
- `src/contract/run.ts:99` — "bar 3 of the Verse, as a bar seek parks there." → "bar 3 of the Verse, a bar the seek steps set the playhead to while stopped."
- `src/contract/run.ts:791` — "A bar seek while stopped, which setlist-controller-archive#619 found on Live 12.4.16:" → "A set current_song_time while stopped, which setlist-controller-archive#619 found on Live 12.4.16 and the bar seek avoids:".
- `src/contract/run.ts:855-857` (if kept, otherwise deleted by finding 7) — "start_playing and set current_song_time to the bar back to back, in one tick" → clarify that the step sleeps `SETTLE_MS` between the jump and the start+set, while Play from a parked bar does not wait for a landing report.
- `docs/install.md:229` — distinguish the first four seek behaviours as reasons the bar seek jumps instead of setting while stopped (and remove the duplicated fifth clause under finding 7; if kept, do not claim Play from a parked bar enforces a later tick).
- `README.md:59` — "on release parks Live's playhead on the nearest bar line … a tap on a section parks it on the start of the bar tapped" → clarify that Live moves to the section's locator while every page shows the parked bar and Play starts from it.
- `README.md:59` — "each parks Live's playhead on the start of the section it goes to, as a tap on that section does" → "…or on the song's End, as a song tab does on a song's first locator" (paired with finding 4).
- `README.md:59` — "After it sit Previous song and Next song." (now separated from Play by the Timeline paragraph) → "After Play sit Previous song and Next song."
- `test/skip-edit.test.ts:75-76` — "so any rename the commands before it sent has reached Live by then." → "so any rename sent before it has reached Live by then; a set-skip's rename waits for its aiming read, which the fake Live answers within that wait."
- `test/timeline-step.test.ts:294` — "parks at its target's start, as a tap or a song tab does" → "parks at its target's start, as a seek or a song tab does".

## Needs Further Investigation
### A. Play pressed straight after a bar seek on a real-Live set with a 2/4 bar — confirm on real Live
Previously review 8 finding 2 (`src/server/playback-controller.ts:1506-1520`). `#195` (`fd0230a`) removed the one-tick model from `fake-live.ts` after the 2026-12-03 real-Live 12.4.16 contract run showed a stopped jump, `start_playing` and `set/current_song_time` in one tick play from the set beat on the contract test set; however, `setlist-controller-archive#619` observed Live ignore the set on a three-song set with a 2/4 bar for an unknown reason. Confirm on real Live with a mixed-meter/2/4 set; if it reproduces, reuse Count in's `landingWait` on parked Play as recorded in review 8.

### B. Count in pressed right after a seek can take the seek's landing report as its own — confirm on real Live
`src/server/playback-controller.ts:1353` starts the count on any stopped report near `countIn.landing` (review 8 NFI A). Confirm with a real-Live contract step sending two jumps 50 ms apart to the same locator, starting and setting on the first report.

### C. A seek into a song whose meter is still a fallback parks off the grid once Live reports the song's meter — confirm with a set lacking a manifest meter
`src/server/server.ts:343-359` snaps with `songMeters`, which falls back to Live's current signature for an unvisited song with no manifest meter (review 7 NFI A). Confirm in a rig test whose manifest omits song 2's meter; dismiss if every built set carries a meter.

### D. Releasing a stopped mouse or pen drag snaps the strip back to the old playhead until the seek's snapshot arrives — confirm in a browser
`web/src/TimelineView.tsx:167-170` re-runs `useLayoutEffect` when `setDragging(false)` commits, while `position` is still the old value and `settleTimerRef.current` is null, overwriting `seekTo`'s `scrollToX` (review 7 NFI C). Confirm with a Playwright mouse drag sampling `scrollLeft` immediately after `mouse.up()`.

### E. Keyboard focus that scrolls the stopped strip sends a seek — confirm in a browser
`web/src/TimelineView.tsx:349-353` schedules a settle seek on any scroll while stopped, so Tabbing to an off-screen section would seek (review 7 NFI D). Confirm with `page.keyboard.press('Tab')` in `e2e/timeline-seek.spec.ts`.

### F. Edit mode exited because Live disconnected leaves the strip detached — confirm in a browser
`web/src/TimelineView.tsx:59` calls `setEditMode(false)` without `updateFollowing(true)` (unlike `onEditing` at `:653`). After Live reconnects stopped, `Follow` stays visible and `useLayoutEffect` at `:168` skips tracking `position` (review 7 NFI E). Confirm in Playwright by disconnecting Live while scrolled away in Edit mode.

### G. A scroll preview can outlive a settle that sends nothing — confirm in a browser
`web/src/TimelineView.tsx:350` sets `preview` with no timer during a stopped scroll; if `seeking` turns false (Edit toggled on, Live disconnects, or Live starts before `position` changes) before the 150 ms settle fires, `:219` / `:230` skip `seekUnderPlayhead()` and `preview` stays stuck (review 7 NFI F). Confirm in Playwright.

## Reviewed and Dismissed
- `ecb3525` merge of `7cb6e54` (`spendOnLanding` in `step()`, `playback-controller.ts:487-496`) — passes `spendOnLanding` into `cueJump` and `jumpTo` matching `origin/main`'s `next` path; `previous` keeps `spendOnLanding = null`, and `leavesFileOrder(address)` matches `jumpTo`'s default.
- `fd0230a` merge of `#195` (`fake-live.ts`, `test/fake-live-transport.test.ts`, `docs/install.md`, `test/contract.test.ts`) — cleanly keeps `#195`'s tick-free fake Live while keeping Edit mode's `cue_point/set/name` and `cuePoints()`.
- `web/src/timeline-model.ts` and `web/src/section-state.ts` (Setlist mode) refactors — differential harness against `66dc412` confirmed 0 divergences across 20 cells (4 sets × layout/`beatToX`/`xToBeat` and 8 Setlist-mode control states).
- `cueJump` early return before `parks` in `step()` (`playback-controller.ts:493`) — `cueJump` returns `false` whenever `!playing` (`:997`), so no stopped step returns early there.
- `!countIn` in `step()`'s `parks` guard (`:494`) — unreachable because held count-in is handled before `step()`, harmless and mirrors `seek`'s guard.
- `seek`'s `stopWait` clause (`:1526`) — refuses the whole seek so page and Play stay in agreement.
- `jumpTo`'s `position` check (`:751`) — must read Live's real `position`, not `shown()`, to tell whether Live will emit a landing report.
- `sameButSkips` (`:1291-1295, :1755-1761`) and `connections.checkAll()` on skip edit (`server.ts:200-204`) — keeps end toggles, parked bar, song meters and `cuesTrack`, and refreshes target checks cleanly while stopped.
- `'seek'` absent from `KEEPS_PLANNED_CALL` (`playback-controller.ts:1767`) and `CANCELS_SCHEDULE` (`server.ts:117`) — stopped-only command, mirrors `'play'`.
- `parked.landings` non-expiry and `beat > start + EPSILON` guard in parked Play (`:1516`) — deliberate per `setlist-controller-archive#619`.
- View-only socket refusal of `seek`, `set-skip` and `across` — `hub.ts` gates every `Command` via `controls(role)`.
- An aiming read answered while playing leaving `renameWaiting` true until the next stopped read (`:1283-1285`) — `set-skip` is refused while playing anyway and the 5-second poll clears it after stop (review 8).

## Minor / nits
- `src/shared/locator-flags.ts:67-82` (`withSkip`): trailing whitespace after `+SKIP` (e.g. `"1 - Verse +SKIP "`) is trimmed by `set-parser.ts:8` so Edit mode offers Restore, while `PLUS_FLAG` has no trailing `\s*` so `withSkip(..., false)` returns the string unchanged (#61 F2.7).
- `src/shared/section-skip.ts:9` uses `namesMatch` for `COUNT_OFF` while `count-in.ts` and `isPad` use `===`.
- `src/shared/section-step.ts:73`: if a song has no landable section at all (`first === null`), `Previous` with `across` stays on section 0 instead of crossing back.
- `src/server/playback-controller.ts:1512-1519`: if Play from a parked bar's UDP `start_playing` is lost, `parked` was already cleared and `position` set to `beat`, so a second Play after the 1-second timeout sends `continue_playing` instead of retrying `start_playing` + `setSongTime`.
- `src/server/playback-controller.ts:1278`: a stale poll read answered after a `set-skip` tap can aim the rename while the tap's own read clears `renameWaiting` early (#61 F2.1, review 8); two locators with identical name and beat match the first.
- `src/server/playback-controller.ts:495, 1536`: `parked.landings` keeps earlier targets until the park ends, so a hand move at the laptop onto an earlier seek/step target goes unnoticed; a lost jump leaves `parked` while Live's start marker did not move.
- `src/contract/run.ts:808` (`SET_REPORTED`) records `no` instead of `unobserved` when no position report arrives; `START_IGNORES_SET` (`:851`) checks "not in sought bar" rather than "at start marker".
- `web/src/TimelineView.tsx:61, 266, 381`: `seeking` does not exclude `starting`/`countIn` (#60 F1.8); a peek begun while playing and released after Live stops seeks; preview shows `bar N of M` on an open last section where live readout shows `bar N`.
- `web/src/styles.css:2073-2076`: `.timeline-section.edit-target` sets `outline`, masking default focus rings with no `:focus-visible` rule.
- `test/fake-live-cue-point-name.test.ts` does not send a negative index; `test/contract.test.ts:246` has a 25 s inner timeout that ran close (22.3 s) in review 8.

## Test quality
Tests added or modified across 20 files (`16` unit test files, `4` e2e spec files). Base-checkout tautology runs (`git worktree add`) were not run per the non-Claude reviewer rules (and socket tests cannot run in the CLI sandbox). Static audit of all 20 files against `tautology-audit.md`, `tests-can-go-red`, `tests-state-a-rule`, and `test-every-fallback-path`:
- **No self-fulfilling expectations, no mocked units under test, no unread snapshots, no assertion-free tests** across the new unit and e2e specs (`bar-grid`, `bar-seek`, `section-skip`, `section-step`, `skip-edit`, `timeline-step`, `fake-live-cue-point-name`, `locator-flags`, `contract`, `timeline-seek`, `timeline-step`, `timeline-edit`).
- **Scaffolding left in a test:** `test/propresenter.test.ts:6321-6322` (`setTimeout(200)` and `console.log('DBG played', ...)`) — finding 6.
- **Exact HTML/class/copy assertions:** `test/timeline.test.ts:304-337` — finding 9.
- **Unpinned guards and fallback paths (9 rules):** `bar-grid.ts` (2), `playback-controller.ts` (7) — finding 8.
- **Prior review 7–9 base-checkout audit record:** reviews 7, 8 and 9 previously confirmed all new unit and e2e tests went red against their bases (with the Setlist `#13` preservation test intentionally green at base).

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm check:config`, `pnpm build`, and all 78 pure in-process unit tests pass here. Outside the sandbox, run full `pnpm test` and `pnpm test:e2e` (under the `#36` gate rule) before opening the PR.
- **Commit hygiene:** run `pnpm check:private --range origin/main..HEAD` outside the sandbox (sandbox cannot read `~/.config/setlist-controller/private-terms.txt`). Commit or exclude `docs/reviews/setlist-controller-59/pre-pr-review-10.md` and `docs/reviews/setlist-controller-59/repro/review-10-parked-and-skip.test.ts` cleanly.
- **Likely reviewer asks:** whether to fix findings 1–6 & 9 before opening (all small, especially finding 6's `DBG played` log and findings 1–5 in `playback-controller.ts`) vs filing follow-up tickets; real-Live confirmation of the new contract steps and NFI A/B; Playwright confirmation of NFI D–G.

## Verdict
**Ready to open the PR with follow-ups** (once full `pnpm test`, `pnpm test:e2e` and `pnpm check:private --range origin/main..HEAD` pass outside the sandbox). Zero CRITICAL, zero HIGH, and zero MEDIUM confirmed findings. All 10 confirmed findings are LOW; findings 1–6 and 9 are small, low-risk fixes worth taking before merge if a short remediation pass runs, while findings 7, 8 and 10 (and NFI A–G) can ship as follow-up tickets.

## Prior-review closure
Fresh review against `origin/main` (`66dc412`) covering all prior open items from reviews 7, 8 and 9 plus post-review-9 merges `fd0230a` (#195) and `ecb3525` (`origin/main` PR #223):

| Prior item | Status | Disposition in this review |
| --- | --- | --- |
| Review 7 finding 1 (MEDIUM, stale rename index) | Fixed (`1e8cb6b`) | Verified closed; its aiming-read edge case stays open as finding 3 |
| Review 7 findings 2–7 (LOW) | Untouched | Re-verified open as findings 1 (with new `startCues` proof), 6, 7, 8, 9, 10 |
| Review 7 NFI B (stopped Timeline step parks) | Partially answered (`4a40b96`) | Sections park; End half remains open as finding 4 |
| Review 8 finding 1, 3, 4 (LOW) | Untouched | Re-verified open as findings 3, 8, 10 |
| Review 8 finding 2 (LOW, same-tick parked Play) | Premise changed by `fd0230a` (#195) | Reclassified to Needs Further Investigation A |
| Review 9 findings 1–5 (LOW) | Untouched | Re-verified open as findings 4, 2 (expanded to include `case 'loop'`), 5, 8, 10 |
| Review 7 NFI A, C–F & Review 8 NFI A | Untouched | Carried forward as Needs Further Investigation B–G |
