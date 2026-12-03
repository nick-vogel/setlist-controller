# Pre-PR review: setlist-controller#59 A scrolling song timeline for rehearsal

**Branch:** `setlist-controller-59-scrolling-song-timeline` vs `origin/setlist-controller-62-guide-and-cues` (merge-base `0ae31f2`, setlist-controller#62 pre-PR review 4)
**Reviewed at:** HEAD `ffe5086` (setlist-controller#61 Edit mode on the timeline: skip and restore sections via +SKIP), with no uncommitted changes and no untracked files. Against the merge-base the branch is 56 files, +3729 / −247. Of those, 14 files carry only main's PR #110 (setlist-controller#54, release copy), merged in by `1d1e0a9` and reviewed in `docs/reviews/setlist-controller-54/`; they are identical to `origin/main`'s versions or to a merge of the base with `8ab9d51`, and are out of scope here. The epic's own surface is the diff from tree `5db483e8` (the base merged with `8ab9d51` by `git merge-tree --write-tree 0ae31f2 8ab9d51`) to HEAD: 42 files, +3097 / −115, the three tickets #60 (`28b9d90`, landed as `a923f62`), #53 (`b5083d5`) and #61 (`e9447ff` and its four review fixes, landed as `ffe5086`).
**Delta under review:** none. This round is `--fresh`, so it reviews the whole epic surface. The six earlier docs in this folder reviewed an older epic under the same number (song transitions, merged by PR #94), so no prior finding is in scope.
**Reviewed against:** setlist-controller#59 (the epic body), its sub-issues #60, #53 and #61 (#45 is closed and not on this branch), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, and each ticket's recorded assumptions. The ticket-level review findings still open as LOW are listed in Minor / nits and not re-litigated.
**Date:** 2026-12-03
**Reviewer:** 3 code-review agents + a tautology audit agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Working surface | `git merge-tree --write-tree 0ae31f2 8ab9d51` (README conflicts in the role URL paragraph only), then `git diff 5db483e8 HEAD` | 42 epic files. The 14 main-only files (`scripts/*launcher*`, `src/install/*`, `src/server/slide-timing.ts`, `test/start-up.test.ts`, `docs/merge-rules.md` and the #54 review doc among them) match main and were not reviewed |
| Lint | `pnpm lint` at HEAD | pass |
| Typecheck | `pnpm typecheck` at HEAD | pass |
| Unit suite | `pnpm test` at HEAD, three runs (5-minute load 10.77, 13.79 and 13.84 on 14 cores) | run 3 green (4141 passed, 6 skipped). Runs 1 and 2 were red on timing tests the branch does not touch, under load from this review's own mutation runs: run 1 8 failures in `test/propresenter.test.ts` "the pickup start" (`:5567`, `:6616`, `:6645` among them), run 2 1 failure in `test/set-manifest.test.ts` "serves no songs once the file is deleted" (a 2 s snapshot wait). A flake by the retry rule |
| End-to-end suite | not run here | the #61 merge worker ran `pnpm test:e2e` 276/276 at `03aa031`, whose tree is identical to HEAD's (`git diff 03aa031 ffe5086` is empty) |
| Finders | 3 `pr-review-finder` agents: server and shared core; bridge, fake Live, contract check and docs; Timeline page and its tests | 30 candidates, deduplicated below |
| Tautology audit | the 7 new and 9 modified vitest files copied onto a `0ae31f2` checkout, then 53 single mutations of HEAD's code, each run against its own test file, and the survivors against the whole suite | 2 tests green at base, 6 surviving mutations (findings 3, 5, 6 and Test quality) |
| Stale locator index | `repro/review-7-stale-rename.test.ts`, copied into `test/` of a scratch worktree at HEAD | red: the new locator at beat 2 is renamed `1 - Verse +SKIP`, and the Verse keeps its name (finding 1) |
| Laptop start while parked | `repro/review-7-laptop-start-parked.test.ts`, the same way | red: a snapshot with `playing: true` and `position: 12`, the parked bar (finding 2) |
| Bar grid rewrite in `web/src/timeline-model.ts` | differential harness, base against HEAD, 5 sets × 4 meter maps × 6 playheads | 120 of 120 cells identical: the move into `src/shared/bar-grid.ts` changes no tick, bar or section |
| Contract steps against real Live's timings | the new steps walked against `.epic-loop/contract/live.md` (real Live 12.4, 2026-12-03, from an older #62 commit without these steps) | each later step finds Live where it expects it; the clean-up flags cover an abort in every new step |
| The new contract steps on real Live | not run: the guardrails forbid controlling Live | still owed, as the #60 and #61 proposals record |

**Overall:** The three tickets do what their issues ask, the seek and skip guards hold under mutation, and the bar grid move is behaviour-identical. One MEDIUM blocks the PR: Edit mode renames a locator by the index of the last read, so after a locator edit at the laptop a Skip can rename a different locator in the saved set. The rest is LOW: a laptop start while a bar is parked, a debug leftover in a test, a duplicated contract step from merging #62, four unpinned guards, two markup tests, and docs drift. Fix finding 1, then open the PR; the LOWs can ride with it or follow.

## Approach decisions
- **A rename targets the locator Live holds now, not the last read's index (finding 1).** The skip is held, a cue-points read is requested, and the rename goes to the index in that fresh read whose name and beat match the section's locator; no match drops the skip. This mirrors the controller's existing rule that a cue-points read is the only source of the set (the read after the rename, and the one-rename-at-a-time wait).
- **Live starting by any path ends a parked bar (finding 2),** as the controller's own Play already does by clearing `parked` before it starts.
- **The one-rename-at-a-time test covers both windows (finding 1, remediation).** With the rename behind the aiming read, `test/skip-edit.test.ts` "ignores a second set-skip before the first one's read comes back" sends its second tap while the aiming read is held, and a new test, "ignores a set-skip after the rename until the read after it comes back", covers the window between the rename and its read by losing that read with `rig.live.loseNext` and letting the 5-second set poll end the wait.

## Confirmed Issues
### 1. Edit mode can rename the wrong locator when Live's locators changed since the last read — MEDIUM
- **Location:** `src/server/playback-controller.ts:1597-1604` (the `set-skip` case), with the `cue-points` case at `:1199-1207`
- **Attribution:** introduced by `e9447ff` (setlist-controller#61 Edit mode on the timeline). `git show 0ae31f2:src/server/playback-controller.ts | grep -c renameCuePoint` is 0, and `git log -S'renameCuePoint(section.cue' 0ae31f2..HEAD` names only `e9447ff`. Jumps have always gone by the last read's index, but a wrong jump is transient; a wrong rename is written into the set.
- **Real-world trigger:** in rehearsal the operator adds, moves or deletes a locator at the laptop, for example a new locator to mark a part the band wants to drill, and the leader taps Skip before the server's next read. The window is up to the 5-second poll while stopped, and longer after playback: reads are dropped while Live plays, so an edit made during a run stays unseen until the first poll after the stop, and Edit mode is only available once stopped. MEDIUM under the data-corruption cap; it is not HIGH because the page shows the damage from the read straight after, and it can be undone at the laptop before the set is saved.

**Evidence**
```ts
const name = section && locatorNames[section.cue];
if (!song || !section || name === undefined) return;
if (skipChange(song, command.section) !== (command.skip ? 'skip' : 'restore')) return;
renameCuePoint(section.cue, withSkip(name, command.skip));
renameWaiting = true;
requestCuePoints();
```
**Failure mode** — Stopped, with the set `Count Off (Alpha)` 0, `Verse` 4, `Chorus` 20, `End` 36 read. The operator adds `1 - Intro` at beat 2, then the leader sends `{ kind: 'set-skip', song: 1, section: 1, skip: true }`. The server sends `cue_point/set/name 1 "1 - Verse +SKIP"`, and Live's index 1 is now the Intro. Executed: Live's locators become `0 Count Off`, `2 1 - Verse +SKIP`, `4 1 - Verse`, `20 Chorus`, `36 End`. The Intro is gone, a duplicate skipped Verse sits in its place, and saving Live carries that into Sunday, where the skip engine passes over the Intro's beats.

**Recommended fix**
```diff
   let renameWaiting = false;
+  let askedSkip: { name: string; time: number; skip: boolean } | null = null;
@@ case 'cue-points': {
+          const asked = askedSkip;
+          askedSkip = null;
+          const at = asked && !playing ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
+          if (asked && at >= 0) {
+            renameCuePoint(at, withSkip(asked.name, asked.skip));
+            requestCuePoints();
+          }
           if (set && playing) return unchanged();
           locatorNames = event.cuePoints.map((cuePoint) => cuePoint.name);
-          renameWaiting = false;
+          renameWaiting = at >= 0;
@@ Live lost
             parked = null;
             renameWaiting = false;
+            askedSkip = null;
@@ case 'set-skip': {
-          renameCuePoint(section.cue, withSkip(name, command.skip));
+          askedSkip = { name, time: section.time, skip: command.skip };
           renameWaiting = true;
           requestCuePoints();
           return;
```
**Remediation brief**
- **Design intent:** Live's locator list is the only truth, and the server learns it only from `get/cue_points` (AbletonOSC has no cue point listener). `locatorNames` and every `section.cue` are a snapshot of the last accepted read. A rename persists in the set, so it must be aimed with a read taken after the leader's tap, never before it. Locator names never change while Live plays (epic user story 31).
- **Full surface:** `src/server/playback-controller.ts:308` (state beside `renameWaiting`), `:1195-1196` (the reset in the `connection` case when Live is lost), `:1199-1207` (the `cue-points` case: the asked skip is resolved before the playing drop, so a read answered while playing drops it instead of renaming mid-playback), `:1597-1604` (the `set-skip` case). `near` is at `:129`. No change in `src/contract/run.ts`: the contract step checks the rename-then-read sequence, which the fix keeps.
- **Must preserve:** the guards of `set-skip` (`playing || stopWait || startSent || countIn || renameWaiting`), `skipChange`'s protection and the asked-state check, both still judged against the held set at the tap; one rename at a time (`renameWaiting` stays true from the tap through the read after the rename, and a read with no asked skip clears it as today); the read straight after the rename (`test/skip-edit.test.ts` "renames the locator with +SKIP, reads the cue points at once" checks the message after `set/name` is `get/cue_points`); the skip-only branch that keeps the end toggles and the parked bar. Every test in `test/skip-edit.test.ts`, `test/contract.test.ts` and `test/fake-live-cue-point-name.test.ts` stays green.
- **The fix's own failure:** when no locator in the fresh read has the asked name and beat (the operator renamed or moved the section's locator too), the skip is dropped and `renameWaiting` clears, so the next tap works; nothing is renamed. That path needs its own test: rename the Verse at the laptop with `rig.live.setCuePoints`, send `set-skip`, and assert no `set/name` arrives and a second `set-skip` on another section does rename (test-every-fallback-path). A read answered while Live plays drops the asked skip, and that also needs a test: send `set-skip`, hold the replies with `rig.live.holdReplies()`, start Live, release, and assert no `set/name`.
- **Do not touch:** the stale-poll clearing of the wait (Minor / nits, known LOW F2.1 of #61) is a separate issue; do not fold it in here.
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-7-stale-rename.test.ts test/ && pnpm exec vitest run test/review-7-stale-rename.test.ts; rm test/review-7-stale-rename.test.ts`. Red now, green after. Then move the case into `test/skip-edit.test.ts` beside the two new fallback cases above, and run `pnpm exec vitest run test/skip-edit.test.ts test/contract.test.ts`.

### 2. A laptop start while a bar is parked shows Live playing at the parked bar — LOW
- **Location:** `src/server/playback-controller.ts:1277-1281` (the `playing` case) and `:1243` (the only place a report clears `parked`)
- **Attribution:** introduced by `28b9d90` (setlist-controller#60 Stopped bar-level seeking and Play from a parked bar), landed as `a923f62`; `parked` and `shown()` do not exist at `0ae31f2`.
- **Real-world trigger:** the leader parks bar 3 of the Verse from the iPad, and the operator presses the space bar at the laptop instead of the leader pressing Play. AbletonOSC reports `is_playing` as soon as Live starts and the playhead on its next change, so the playing report can come first. LOW: the wrong state lasts until the first playhead report, but it reaches the cue engine (`src/server/cues.ts` `started()` reads the snapshot's position), which treats the start as mid-section at the parked bar: the section's first slide and its lighting cue can be passed over while Live actually plays from the section's start. Upgrade to MEDIUM if a rehearsal shows the screen on the wrong slide after a laptop start; check by running the repro's sequence against the ProPresenter rig in `test/propresenter.test.ts`.

**Evidence**
```ts
case 'playing': {
  if (event.playing && !playing && position !== null) anchor = { position, at: clock.now(), tempo };
  if (event.playing) {
    cancelStartWait();
    forgetStart();
  }
```
**Failure mode** — Stopped at beat 30, the leader seeks to beat 12 (the snapshot shows 12), then `rig.live.setPlaying(true)`. Executed: the viewer receives snapshots with `playing: true` at positions `[12, 30.2]`. The first one says Live plays at the parked bar, which Live never played.

**Recommended fix**
```diff
           if (event.playing) {
             cancelStartWait();
             forgetStart();
+            parked = null;
           }
```
**Remediation brief**
- **Design intent:** `parked` is a stopped-only overlay: the pages show the bar the leader chose while Live sits at the section's locator (the seek sends only a `cue_point/jump`; `set/current_song_time` goes only straight after `start_playing`). Once Live plays, the snapshot's position must be Live's own.
- **Full surface:** `src/server/playback-controller.ts:1277-1281`. The controller's Play (`:1418-1429`), Count in (`:1482`) and Play from start already clear `parked` before they start Live, so this line only changes a start the controller did not send.
- **Must preserve:** Play from a parked bar (`test/bar-seek.test.ts` "Play from a parked bar" > "sends start_playing then set current_song_time to the sought bar, and Live plays from that exact bar", `test/skip-edit.test.ts` "keeps the end toggles and the parked bar, and Play then starts from the parked bar", and the ProPresenter case "sends nothing on bar seeks while stopped, and Verse 3's first slide at once on Play from a bar parked inside it"); the `position` case's clearing rule at `:1243`.
- **Do not touch:** `parked.landings` (Reviewed and Dismissed).
- **Proof:** `cp docs/reviews/setlist-controller-59/repro/review-7-laptop-start-parked.test.ts test/ && pnpm exec vitest run test/review-7-laptop-start-parked.test.ts; rm test/review-7-laptop-start-parked.test.ts`. Red now, green after; then move the case into `test/bar-seek.test.ts`.

### 3. Debug output and a 200 ms sleep are left in a ProPresenter test — LOW
- **Location:** `test/propresenter.test.ts:6321-6322`, in "sends Verse 3's first slide at once on a start mid-section"
- **Attribution:** introduced by `28b9d90` (`git log -S'DBG played' 0ae31f2..HEAD`). #60's own review found it (its F1.1) and it was not removed.
- **Real-world trigger:** every `pnpm test` run prints a `DBG played` line and waits 200 ms more; the repository is public, so the line ships. No user path.

**Evidence**
```ts
await new Promise((r) => setTimeout(r, 200));
console.log('DBG played', JSON.stringify((await triggers()).slice(before)), JSON.stringify(rig!.live.received.filter(...)...), JSON.stringify(rig!.server && 0));
```
**Failure mode** — The test passes unchanged at `0ae31f2` (tautology audit), so the two lines assert nothing; the `vi.waitFor` below them already waits for the trigger.

**Recommended fix** — delete lines 6321 and 6322.
**Remediation brief**
- **Design intent:** a test observes real output and asserts on it; scaffolding goes before the commit (tests-state-a-rule).
- **Full surface:** `test/propresenter.test.ts:6321-6322` only. `grep -rn "DBG" test src web e2e` finds no other.
- **Must preserve:** the test's `vi.waitFor(... toEqual([trigger(ANCIENT_GATES, 7)]))` assertion.
- **Proof:** `pnpm exec vitest run test/propresenter.test.ts -t "start mid-section"` is green and prints no `DBG` line.

### 4. The contract check runs Play from a parked bar's message sequence twice — LOW
- **Location:** `src/contract/run.ts:799-821` (`parkedSeekStep`, `PARKED_PLAYS_FROM_BAR`) against `:618-642` (`jumpThenStartAndSetStep`, `PLAYS_FROM_SET_TIME_AFTER_JUMP`, from the base); `src/contract/report.ts:52` and `:64`; `docs/install.md:226`
- **Attribution:** introduced by `28b9d90`; the base step came from epic #62's Count in, developed in parallel, and the two met in the merge `bce76cb`. `git log -S'async function parkedSeekStep' 0ae31f2..HEAD` names `28b9d90`.
- **Real-world trigger:** every hand run of the contract check against real Live plays the same sequence twice and reports two rows for one behaviour; `docs/install.md` counts it twice in "fourteen behaviours". No user path.

**Evidence** — both steps send `jump(CUE.verse)` while stopped, wait `SETTLE_MS`, then `startPlaying()` and `setSongTime(beat)` back to back, and judge "every report after the sends is in the bar from that beat". They differ only in the beat (20 against 24) and in a stop sent first.
**Failure mode** — duplicated code and a duplicated report row (leave-the-code-better, nearest-in-repo-precedent). The other new step that looks similar, `startAfterSetStep`, is not a duplicate of the base's `setTimeThenStartStep`: it settles between the set and the start, where the base sends them in one tick.

**Recommended fix** — remove `parkedSeekStep`, `PARKED_PLAYS_FROM_BAR` and its row in `report.ts`, and name both callers in the base row's label: "A jump while stopped, then start_playing and set current_song_time together, plays from that beat (Count in, and Play from a parked bar)". Update `docs/install.md:226` to thirteen behaviours and drop "and a jump while stopped then `start_playing` and `set/current_song_time` in one tick plays from the sought bar, as Play from a parked bar does" from the bar seek's list, so it reads "the bar seek's four".
**Remediation brief**
- **Design intent:** each contract step pins one real-Live behaviour the controller relies on; its row says which controller paths rely on it. Steps run in a fixed order, and each leaves Live where the next one expects it.
- **Full surface:** `src/contract/run.ts` (the `PARKED_PLAYS_FROM_BAR` export near `:78`, the `STEPS` entry at `:287`, the function at `:799`), `src/contract/report.ts` (import and row `:64`, label of row `:52`), `test/contract.test.ts:236` (the `observed('parked-seek', 'plays from the sought bar')` assertion, which moves to the base row's step and observation), `docs/install.md:226`.
- **Must preserve:** the state the next step, `jumpWhilePlayingStep`, needs: Live playing in the Chorus. `parkedSeekStep` ends by stopping, jumping to the Chorus and starting; after the removal, `startAfterSetStep` must leave Live playing in the Chorus, or the next step must be checked against `live.md`'s timings. `test/contract.test.ts` stays green.
- **Proof:** `pnpm exec vitest run test/contract.test.ts` green, and `grep -c "plays from that beat" src/contract/report.ts` shows one row for the jump-then-start-and-set behaviour.

### 5. Four guard and fallback rules no test pins — LOW
- **Location:** `src/server/playback-controller.ts:1438` (a seek ignored during a held count-in), `:1596` (a `set-skip` ignored while a stop waits), `src/shared/bar-grid.ts:38` (a section with no end runs to the next song's first locator), `src/shared/bar-grid.ts:23` (4 beats a bar for a song with no meter)
- **Attribution:** introduced by `28b9d90` (seek, bar grid) and `e9447ff` (set-skip).
- **Real-world trigger:** none today; a later change that drops one of these rules passes the whole suite (test-every-fallback-path, tests-can-go-red).

**Evidence** — each mutation, saved as a diff, leaves its own test file and the whole suite green (the full-suite reds under two of them were unrelated tests that pass alone):
- `repro/review-7-mutation-bs-seek-during-countin.diff` drops `countIn` from the seek guard.
- `repro/review-7-mutation-se-skip-ignores-stopwait.diff` drops `stopWait` from the set-skip guard. `stopWait` is only set while Live is stopped when Stop is pressed on a stopped Live, so this clause is nearly unreachable.
- `repro/review-7-mutation-bg-runs-to-null.diff` makes an end-less section's end `null`.
- `repro/review-7-mutation-bg-default-meter-3.diff` makes the no-meter default 3.

**Failure mode** — the rules hold today; nothing would report their loss.
**Recommended fix** — four tests: in `test/bar-seek.test.ts`, a seek while a count-in is held (lose the start with `rig.live.loseNext(START)`, press Count in, advance past `LOOP_REPORT_MS`, seek, and expect no `cue_point/jump` and no parked position, as `test/skip-edit.test.ts` already does for set-skip); in `test/bar-grid.test.ts`, a middle song with no End whose last section has no `end` (assert its last bar line and that a beat in the gap after it snaps to a line on either side), and a `nearestBarLine` call whose `songMeters` lacks the song (assert 4-beat bars). For `stopWait` in the set-skip guard, add the test (stopped, press Stop, set-skip, expect no rename until `LOOP_REPORT_MS`) or delete the clause; the same choice applies to the seek guard's `stopWait`.
**Remediation brief**
- **Design intent:** the seek and set-skip guards list every state in which Live is playing or about to; the bar grid is the one rule the page's ticks, its preview and the server's snap share.
- **Full surface:** `test/bar-seek.test.ts` ("a bar seek that is ignored", `:163`), `test/skip-edit.test.ts` ("a set-skip that is refused", `:174`), `test/bar-grid.test.ts`.
- **Must preserve:** no production change, unless the `stopWait` clause is deleted; then both guards change together (whole-surface-of-a-change).
- **Proof:** for each diff, `git apply docs/reviews/setlist-controller-59/repro/review-7-mutation-<name>.diff && pnpm exec vitest run <its test file>; git apply -R docs/reviews/setlist-controller-59/repro/review-7-mutation-<name>.diff`, run in a scratch worktree. Each file goes red after the new test lands, and was green before.

### 6. Two Timeline transport tests assert exact HTML, class names and copy — LOW
- **Location:** `test/timeline.test.ts:304-318` ("shows one Play and Pause button…") and `:321-335` ("holds an Edit toggle after Click…")
- **Attribution:** introduced by `28b9d90` and `e9447ff`. The same shape was reported by #60's review (F1.2) and #61's (F2.10) and left open.
- **Real-world trigger:** a class rename or a copy edit turns them red with no behaviour change; a style that never applies keeps them green. No user path.

**Evidence**
```ts
expect(stopped).toMatch(/^<button type="button" class="timeline-play">Play<\/button>$/);
expect(starting).toContain('class="timeline-play unavailable"');
expect(editButton(stopped)).toBe('<button type="button" class="timeline-edit" aria-pressed="false">Edit</button>');
```
**Failure mode** — markup instead of effect, and fixed copy (tests-state-a-rule, tests-can-go-red).
**Recommended fix** — keep each test's rule and assert only what states it: which button renders (Play or Pause, read from its text, which shows the branch), whether it is `disabled`, and `aria-pressed` for Edit. Drop the exact-string `toMatch`/`toBe`, the `class=` checks and `'Hold to pause'`; the Edit button's position after Click may stay, matched by `aria-pressed` rather than the class name.
**Remediation brief**
- **Design intent:** the page's enable rules mirror the server: Play while connected, stopped, not starting and not counting in; Edit while connected and stopped.
- **Full surface:** `test/timeline.test.ts:304-335` only.
- **Must preserve:** each disabled case the two tests cover (starting; playing; not connected).
- **Proof:** `pnpm exec vitest run test/timeline.test.ts` green, and `grep -n "toBe('<button\|toMatch(/^<button\|class=\"timeline-play\|class=\"timeline-edit" test/timeline.test.ts` finds nothing.

### 7. Comment hygiene — LOW (aggregated)
- `README.md:59` — "and on release parks Live's playhead on the nearest bar line … a tap on a section parks it on the start of the bar tapped" → "and on release parks the nearest bar line: Live moves to the locator of the section that holds it, every page shows the bar, and Play starts from it … a tap on a section parks the start of the bar tapped".
- `README.md:59` — "After it sit Previous song and Next song." (now follows 17 Timeline sentences, so "it" reads as the Edit button) → "After Play sit Previous song and Next song."
- `docs/install.md:226` — "and the bar seek's five (setlist-controller-archive#619): a `set/current_song_time` while stopped is reported at once …" → name the first four as the reasons the bar seek jumps instead of setting the playhead while stopped, and only the last as a sequence the controller sends (finding 4 removes that one).
- `src/contract/run.ts:95` — "bar 3 of the Verse, as a bar seek parks there." → "bar 3 of the Verse, a bar the seek steps set the playhead to while stopped."
- `src/contract/run.ts:736` — "A bar seek while stopped, which setlist-controller-archive#619 found on Live 12.4.16:" → "A set current_song_time while stopped, which setlist-controller-archive#619 found on Live 12.4.16 and the bar seek avoids:".
- `src/server/playback-controller.ts:1444` — "Live's set leaves the loop on, so a bar outside the brace turns it off." → "A loop left on would wrap Play back into the brace, so a bar outside it turns the loop off." (the seek sends no set while stopped).

## Needs Further Investigation
### A. A seek into a song whose meter is still a fallback parks off the grid once Live reports the song's meter — confirm with a set that has no manifest meter
`src/server/server.ts:343-358` snaps with `songMeters`, which for a song with no manifest meter that Live has not visited falls back to Live's current signature. Seeking from a 6/8 song into an unvisited 4/4 song snaps to 3-beat bars; the seek's jump then makes Live report 4/4, and nothing snaps the parked beat again, so Play may start mid-bar. Confirm in a rig test with a manifest that omits the second song's meter and the fake Live's signature at 3/4; kill it if every set the builder writes carries a meter.

### B. Timeline Previous and Next while stopped move the playhead the page shows, but Play resumes at the stop point — a decision for the maintainer
A stopped step, crossing or not, sends `cue_point/jump`, and Play then sends `continue_playing`, which resumes at the stop point (the #13 rule, `test/transport.test.ts` "rehearsal stop mid-song, talk, carry on"). In Timeline view a stopped tap and a song tab instead park (assumption of #60: "a seek to a section start then Play uses start_playing"). So after Next across into song 2, the strip shows song 2 and Play plays song 1. Either keep the #13 rule for steps (and say so in README), or have a stopped step in Timeline view park at the target's start.

### C. Releasing a stopped mouse or pen drag scrolls the strip back to the old playhead until the seek's snapshot arrives — confirm in a browser
`web/src/TimelineView.tsx:167-170`: the follow effect re-runs when `dragging` turns false, while `position` is still Live's old one. Touch scrolling (the iPad) is not affected. Confirm with a Playwright mouse drag that samples `scrollLeft` straight after `mouse.up()`.

### D. Keyboard focus that scrolls the stopped strip sends a seek — confirm with a keyboard e2e
`web/src/TimelineView.tsx:349-353` schedules a settle for any scroll while stopped. Tabbing to a section partly off screen scrolls it into view, which would seek to the bar under the playhead. Confirm with `page.keyboard.press('Tab')` in `e2e/timeline-seek.spec.ts` and a check for a `seek` command.

### E. Edit mode left because Live went away leaves the strip detached — confirm in a browser
`web/src/TimelineView.tsx:59` exits Edit mode without re-attaching, unlike the Edit button (`:650-655`). After Live comes back stopped, Follow may show and the strip may not follow the playhead.

### F. A scroll preview can outlive a settle that sends nothing — confirm in a browser
A stopped scroll sets the readout preview with no timer (`web/src/TimelineView.tsx:219`, `:230`); if Edit turns on, or a start begins, within the 150 ms settle, no seek is sent and nothing clears the preview.

## Reviewed and Dismissed
- `'seek'` missing from `KEEPS_PLANNED_CALL` (`playback-controller.ts:1675`) — mirrors `'play'`, which is also absent and also ignored while playing; only a seek racing a start can reach it.
- `parked.landings` never expire — a click at the laptop on the locator the seek already moved Live to produces no new report, so expiry could not see it; any other move clears the bar.
- Always sending `set/current_song_time` after `start_playing` — the `beat > start + EPSILON` guard is deliberate: #619 found a set to the beat Live already sits on right after `start_playing` is a no-op quirk.
- Contradictory "fake assumes" columns between base and branch rows — none: `PLAYS_FROM_SET_TIME` 'no' and `START_IGNORES_SET` 'yes' agree.
- Contract step order and abort clean-up — walked against real Live's timings; each step finds the state it expects, and `braceMoved`, `started` and `cueRenamed` cover every new step.
- Follow showing on a stopped strip in Edit mode — intended by #61's assumption ("a drag in Edit mode scrolls the strip away and detaches it").
- A seek sent twice by `scrollend` and the idle timer — they share one timer, and each clears it.
- Previous/Next enable rule on the page — calls the shared `stepTarget` with the same Safe Mode and held count-in rules as the server.
- Safe Mode refusing Previous from the gap after a song's End while playing — matches the existing refusal of any jump from the gap (#53 assumption).
- View-only refusal of `seek` and `set-skip` — `hub.ts` `controls(role)` covers every control command.
- Killed mutations (43 of 53): every seek, Play-from-parked, set-skip protection, rename wait, skip-only read, crossing, Safe Mode, count-in and bar-grid rule the audit mutated was caught by its own test file, the skip-only "always same" mutant by `refresh.test.ts` and `propresenter.test.ts`.

## Minor / nits
- Open LOWs from the ticket reviews, unchanged and not re-litigated: #61 F2.1 (a stale poll read clears the one-rename wait), F2.2, F2.3, F2.5, F2.6, F2.7 (restore is a no-op on `+SKIP` followed by white space), F2.8, F2.9, F2.11 to F2.24 (including set-skip accepted from the producer socket, a dropped second tap, a parked bar inside a newly skipped section); #60 F1.4 (`TimelinePauseButton` repeats `PlayButton`'s enable rule), F1.8 (the page treats the strip as seekable while a start waits or a count-in holds), F1.9 to F1.14. Their text is in each ticket's review in `.epic-loop/tickets/`.
- Proposals already filed for the orchestrator: Previous/Next pass over `+SKIP` sections; a skip of a section a planned `>>>` jump targets; the fake Live's same-tick seek quirks; running the new contract steps on real Live.
- `src/shared/section-skip.ts:9` matches Count Off with `namesMatch`, while `count-in.ts` and `isPad` use `===`; a locator named `count off` is protected in Edit mode but is a normal first section for a crossing step.
- `src/contract/run.ts:753` (`SET_REPORTED`) records `no` when no position report came, where the siblings record `unobserved`; `START_IGNORES_SET` checks "not in the sought bar" rather than "at the start marker".
- `test/fake-live-cue-point-name.test.ts` does not send a negative index, the divergence #61's assumption names.
- `test/contract.test.ts:213-244` stops the run on "the third `START` after the first `SET_TIME` 24" and slices the last messages: tied to step order.
- `web/src/TimelineView.tsx:266` reads `seeking` at release, so a peek begun while playing and released after Live stops seeks.
- `web/src/styles.css` `.timeline-section.edit-target` sets `outline`, hiding the default focus ring in Edit mode; no `:focus-visible` rule exists.
- The preview readout says "bar N of M" where the live readout says "bar N" for an open last section.
- Single-tap Pause and Play share one spot, so a slow double tap with Safe Mode off can stop and restart Live.

## Test quality
Tests judged: 89 (73 in 7 new files, 16 added or edited in 9 modified files). Green at `0ae31f2`: 2, both edited existing tests: the ProPresenter debug leftover (finding 3) and the Safe Mode Pause-chrome test, which only gained props and stays. The six `withSkip` tests fail at base on the missing export; against an identity stub five fail on an assertion, and "gives a name already in the asked state back unchanged" (`test/locator-flags.test.ts:142`) passes, which is acceptable since its siblings catch the stub. Mutations: 53, 6 survivors: four in finding 5, plus a tie between two equally near bar lines (no rule is stated for it) and the fake Live's `cuePoints()` returning its own array (test infrastructure). Shapes: no test computes its expectation with production helpers, mocks its unit, asserts only on calls, or uses a snapshot; the markup and copy assertions are finding 6. The Playwright specs were not audited.

## Before opening the PR
- **CI readiness:** lint and typecheck pass; `pnpm test` is green on its third run (two load-timed flakes before it, listed in the table); e2e 276/276 on the identical tree at `03aa031`. CI (`.github/workflows/ci.yml`) runs lint, typecheck, test and build; the repro `.ts` files in `repro/` pass `eslint`.
- **Commit hygiene:** the debug leftover (finding 3) is the only stray; run `pnpm check:private --range origin/main..HEAD` before the push, since the repository is public.
- **Likely reviewer asks:** the real-Live contract run of the new seek and rename steps (proposals of #60 and #61); a decision on NFI B; the 14 main files in the diff, which disappear once `origin/setlist-controller-62-guide-and-cues` merges main.

## Verdict
**Not ready.** Gate: fix finding 1 (MEDIUM) before the PR opens. Findings 2 to 7 are LOW and can be fixed in the same remediation round or filed as follow-ups. NFI A to F need a test or a decision, none of them a gate.

## Remediation — 2026-12-03
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `1e8cb6b` setlist-controller#59 pre-PR review 7 finding 1: Edit mode renamed a locator by the last read's index, so a locator edit at the laptop sent the rename to another locator | red→green: `cp docs/reviews/setlist-controller-59/repro/review-7-stale-rename.test.ts test/ && pnpm exec vitest run test/review-7-stale-rename.test.ts` (red: the Intro renamed `1 - Verse +SKIP`; green after). The case moved into `test/skip-edit.test.ts` "a set-skip aimed at the locators Live holds now" with the two fallback cases the brief names (a moved or renamed locator, a read answered after Live started), each red before the fix; `pnpm exec vitest run test/skip-edit.test.ts test/contract.test.ts test/fake-live-cue-point-name.test.ts` 41 passed | 0 new; 8 lines are the two existing comments on the rename wait and the `set-skip` case, rewritten because the rename now waits for a fresh read (comments-must-be-load-bearing) | proved by execution (MEDIUM, proof executed, preserve suites green) |
| 2 (LOW) | — deferred | — | — | LOW tail, not worked this round (eng-pipeline#34) |
| 3 (LOW) | — deferred | — | — | LOW tail, not worked this round |
| 4 (LOW) | — deferred | — | — | LOW tail, not worked this round |
| 5 (LOW) | — deferred | — | — | LOW tail, not worked this round |
| 6 (LOW) | — deferred | — | — | LOW tail, not worked this round |
| 7 (LOW, comment hygiene) | — deferred | — | — | LOW tail, not worked this round |

Full checks at `1e8cb6b`: `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm check:private` and `pnpm check:private --range origin/main..HEAD` pass. `pnpm test` red on run 1 (`test/propresenter.test.ts:1991` "moves one slide on with Next slide while armed and playing between two planned changes…", expected `[]` to equal one trigger, under load 15.97) and green on run 2 (4145 passed, 6 skipped): a flake by the retry rule. `pnpm test:e2e` red on run 1 (`[chromium-android] e2e/setup.spec.ts:80` QR code test, 30 s test timeout, at load 36) and 276/276 on run 2: a flake by the retry rule.

### Known regressions, deferred
None.

### Rework briefs
None: no verify agent ran, so no rework pass.

