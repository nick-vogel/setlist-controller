# Pre-PR review: setlist-controller#62 Guide and cues

**Branch:** `setlist-controller-62-guide-and-cues` vs `origin/main` (merge-base `186080d`, "Merge pull request #197 from nick-vogel/setlist-controller-101-eos-hosts-list")
**Reviewed at:** HEAD `2e2fcb3` (Merge remote-tracking branch 'origin/main' into setlist-controller-62-guide-and-cues) + 0 files with uncommitted changes, 0 untracked files, 115 files total, +9532 / −751
**Reviewed against:** issue not read: no network; judged against commit messages (`186080d..2e2fcb3`), `docs/HANDOFF-setlist-controller-62.md`, `README.md`, `docs/install.md`, `pre-pr-review-1.md` through `pre-pr-review-6.md` and their Approach decisions, `AGENTS.md`, `.claude/rules/public-repository.md`, and global rules in `~/.claude/rules/`. Full surface (`--fresh`).
**Date:** 2026-12-03
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Lint | `pnpm lint` | pass (exit 0) |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Stage config | `pnpm check:config` | pass (`connections-production.json`, `connections-dev.json`, `pedal.json`) |
| Build | `pnpm build` | pass (exit 0) |
| Pure unit suites (branch diff) | `pnpm exec vitest run` on 39 changed/added test files | 19 non-socket files passed (593/593 tests); 20 socket/sandbox-blocked files failed with `EPERM` on `127.0.0.1` binds/connects (plus `sayVoice` returning 0 samples inside the sandbox) |
| Full `pnpm test` and `pnpm test:e2e` | not run | blocked by sandbox (`127.0.0.1` socket `EPERM`, macOS speech synthesis blocked); full green last verified at `13b03a2` in `pre-pr-review-6.md` |
| Private terms | `node scripts/check-private-terms.mjs --range origin/main..HEAD` | not run: sandbox blocked read of `~/.config/setlist-controller/private-terms.txt` (`EPERM`); commit author/committer noreply addresses checked across all commits in `186080d..2e2fcb3` (all `139508085+nick-vogel@users.noreply.github.com`) |
| Latest merge `2e2fcb3` | `git show --cc 2e2fcb3` | clean: empty combined diff (no hand-resolved hunks from `origin/main` `186080d`) |
| Base oracle (Phase 4.5 tautology audit) | not run | no scratch `git worktree add` permitted in Antigravity run; new test files audited by static reading for tautology shapes, `tests-can-go-red`, `tests-state-a-rule`, and `test-every-fallback-path` |
| Findings 1–5 by execution | `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-7` | 7 of 7 tests failed red at HEAD `2e2fcb3`, proving findings 1–5 |
| Open prior findings 8–9 by execution | `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-5` | 2 of 3 tests failed red at HEAD `2e2fcb3` (round 5 findings 1 and 2 remain open; round 4 repro's setup now predates `#97` round 2's landing wait) |
| Open prior findings 10–11 by execution | direct controller repro against `startPlaybackController` | reproduced: spoken cue fired after Stop in flight (`fires = [[1, 2]]`), and ignored `play` cleared `plannedCued` (`fires = [[1, 2], [1, 2]]`) |
| Open prior finding 13 by execution | direct call to `plannedFlags` | reproduced: `loop Chorus` fails on numbered order `['Intro', 'Chorus 1', 'Verse', 'Chorus 2']` while succeeding in file order, and `loop Ending` with `dropped: new Set([2])` emits no warning |
| Real Live, AbletonOSC, Eos, ProPresenter | not run | no live hardware / sandbox |

**Overall:** A fresh full-branch pass over all 115 changed files confirms the core architecture holds together cleanly (spoken cues, guide mute, planned loops, skips, planned jumps, and count-in from Live's setting), with zero CRITICAL or HIGH defects. One new **MEDIUM** behavioural defect was found and proved by execution: a planned jump (`>>>`) is marked spent on send rather than on landing, so double-pressing `Next`, pressing `Next` in a section's last bar after the planned jump went out, or cancelling `Next` with a section restart skips the planned target and sends Live to the wrong section. Six new **LOW** findings (stale `cueWait.wraps` when Live's loop turns on before the bar line, slide look-ahead skipping a planned self-jump, `buildSet` `EEXIST` on colliding cue WAV paths, early-end slide look-ahead using file End, `README.md` misstating `Next` spoken-cue behaviour, and a literal constant test in `test/spoken-cue-slots.test.ts`), eight carried-over open **LOW** findings from rounds 1–6 still present at HEAD, and comment hygiene complete the list. Fix finding 1 before opening the PR; the LOWs can ride along or ship as follow-ups.

## Approach decisions
- Carried forward from rounds 1–6, unchanged: the order's path check judges only the sections the built set holds; a view's current highlight sets its own text colour over a skipped section's grey; the path warning names the first entry the built song cannot play; a called-back skipped section is tested as "the same as any current section"; the overlap wiring is pinned in `test/set-builder-plan-order.test.ts`; the WebKit display-asleep hang is avoided with the launch wrapper; the wrapper steps aside when WebKit is not installed; before the count is reached, a playing report on the landing is no proof of a lost move (`countLost`); a lost stopped jump ends the count-in; Count in from a stopped Live jumps to the landing, then holds `start_playing` and the set until Live reports the landing while stopped or `COUNT_IN_LANDING_MS` (250 ms) passes; `#97` round 2's recorded decisions for the wait; `#195`'s removal of the fake Live's tick model and `playsFromSetTime`'s landing filter; round 6 finding 1's judgement from `jumpedAt`.
- This round, finding 1: a planned jump (`>>>`) is carried in `waitingSpend` on the waiting jump (and `cueWait` while held for its spoken cue) and marked spent only when that jump lands, mirroring how `waitingLeaves` carries the press-time file-order decision across `cueWait` and `jumpTo`.
- This round, finding 2: `followCue` checks `wrapsAt(at)` live on each position report rather than caching `wraps` on `cueWait` at tap time.
- This round, finding 4: cue WAV path collisions (case-insensitive or `/`, `:` → `-`) are disambiguated on `CueFile` before both `placeCues` and `copyCues` run so Live's XML `FileRef` and the written file under `Songs/_cues/` always agree, keeping `<n> - <section>.wav` unchanged when there is no collision.
- Remediation of round 7, finding 1 (`7cb6e54`): the section to spend rides beside the waiting jump in `waitingSpend` and is spent on the landing report, after `spentSong` and before `followPlannedJump`. It is passed through held cues as `waitingLeaves` is, with no field on `cueWait`. A report that proves a jump lost sends no bar-after planned jump, as one that lands a jump sends none.

## Confirmed Issues

### 1. A planned jump is marked spent on send rather than landing, so a second `Next`, a last-bar `Next`, or a cancelled jump skips the planned target — MEDIUM
- **Location:** `src/server/playback-controller.ts:1127` and `:1504`
- **Attribution:** introduced by `753a7e4` ("setlist-controller#63 Port the skips and transitions work, without the early slide"; `git show 186080d:src/server/playback-controller.ts | grep spend` is empty; `git log --oneline --reverse -S'spend(song.number, current.section)' 186080d..HEAD` gives `753a7e4`).
- **Real-world trigger:** any song built by `pnpm build-set --plan` whose Planning Center arrangement order steps back to an earlier section (e.g. `1 - Bridge >>> Chorus`, followed in file order by `1 - Tag`). While playing in `Bridge`: (1) the leader double-taps `Next` (or a foot pedal bounces) before the downbeat; (2) the leader presses `Next` in `Bridge`'s last bar after `followPlannedJump` has already sent the jump to `Chorus` and Live is playing `"Chorus, 2, 3, 4"` in the band's in-ears; or (3) the leader presses `Next` (or `followPlannedJump` fires in the last bar) and then taps `Bridge` to restart `Bridge` before the downbeat. In (1) and (2) Live jumps to `Tag` instead of `Chorus` (contradicting the spoken cue already playing); in (3) `Bridge >>> Chorus` is permanently spent without ever landing, so the restarted `Bridge` plays into `Tag` instead of `Chorus`.
**Evidence** —
```ts
// src/server/playback-controller.ts:1125-1127 (followPlannedJump)
      if (next === 'end') jumpTo({ song: song.number, section: 'end' }, { cue: song.endCue!, time: song.end! });
      else jumpTo({ song: song.number, section: next }, song.sections[next]!);
      if (section.jump !== undefined) spend(song.number, address.section);
```
```ts
// src/server/playback-controller.ts:1502-1507 (case 'next')
          if (following && current.next !== 'end') {
            const address = { song: song.number, section: current.next };
            if (song.sections[current.section]?.jump === current.next) spend(song.number, current.section);
            if (cueJump(address, following)) break;
            jumpTo(address, following);
            break;
          }
```
**Failure mode** — `spend()` mutates `spent` before the jump lands, immediately changing `now(position).next` from `Chorus` to `Tag` while the playhead is still in `Bridge`, violating `:1484-1485` ("Both count from the section playing, not from a waiting jump, so a second press before the downbeat asks for the same section again"). Proved by execution in `docs/reviews/setlist-controller-62/repro/review-7-fresh-findings.test.ts`: all 3 cases under `finding 1` fail at HEAD (`jump` becomes `{ song: 1, section: 4 }` Tag instead of `{ song: 1, section: 2 }` Chorus; `following(1, 3)` becomes `4` instead of `2`).
**Recommended fix**
```diff
--- a/src/server/playback-controller.ts
+++ b/src/server/playback-controller.ts
@@ -183,6 +183,7 @@ export function startPlaybackController(
   let waitingJump: PlaybackState['jump'] = null;
   let barLine: number | null = null;
   let waitingLeaves = false;
+  let waitingSpend: SectionAddress | null = null;
@@ -271,7 +272,7 @@ export function startPlaybackController(
-  let cueWait: { target: SectionAddress; section: Section; slot: number; track: number; at: number; wraps: boolean; fired: boolean } | null = null;
+  let cueWait: { target: SectionAddress; section: Section; slot: number; track: number; at: number; wraps: boolean; fired: boolean; spend: SectionAddress | null } | null = null;
@@ -664,17 +665,20 @@ export function startPlaybackController(
   const jumpTo = (
     address: JumpTarget,
     target: { cue: number; time: number },
     old: JumpTarget | null = waitingJump,
     leaves = leavesFileOrder(address),
+    spendFrom: SectionAddress | null = null,
   ) => {
     cueWait = null;
     const oldBarLine = barLine;
     startedSong = null;
     countIn = null;
     cancelLandingWait();
     leaveLoopFor(address);
     jump(target.cue);
     if (!playing && position !== null && Math.abs(position - target.time) < EPSILON) {
+      if (spendFrom) spend(spendFrom.song, spendFrom.section);
       clearJump();
       return;
     }
     cancelLostTimer();
     heldEnd = null;
     waitingJump = address;
     waitingLeaves = leaves;
+    waitingSpend = spendFrom;
@@ -739,6 +743,7 @@ export function startPlaybackController(
     waitingJump = null;
     waitingLeaves = false;
+    waitingSpend = null;
@@ -915,7 +920,7 @@ export function startPlaybackController(
-  const cueJump = (address: SectionAddress, section: Section, planCalled: SectionAddress | null = null) => {
+  const cueJump = (address: SectionAddress, section: Section, planCalled: SectionAddress | null = null, spendFrom: SectionAddress | null = null) => {
@@ -948,10 +953,11 @@ export function startPlaybackController(
     waitingLeaves = leavesFileOrder(address);
     waitingJump = { song: address.song, section: address.section };
+    waitingSpend = spendFrom;
     const late = at - position <= lateWindow();
-    cueWait = { target: address, section, slot, track: cuesTrack, at, wraps: wrapsAt(at), fired: !late };
+    cueWait = { target: address, section, slot, track: cuesTrack, at, wraps: wrapsAt(at), fired: !late, spend: spendFrom };
@@ -972,7 +978,7 @@ export function startPlaybackController(
-    jumpTo(cueWait.target, cueWait.section, waitingJump, waitingLeaves);
+    jumpTo(cueWait.target, cueWait.section, waitingJump, waitingLeaves, cueWait.spend);
@@ -1122,9 +1128,9 @@ export function startPlaybackController(
     if (after >= end - bar - EPSILON) {
       if (next === 'end' && (song.endCue === null || song.end === null)) return;
       call();
       if (next === 'end') jumpTo({ song: song.number, section: 'end' }, { cue: song.endCue!, time: song.end! });
-      else jumpTo({ song: song.number, section: next }, song.sections[next]!);
-      if (section.jump !== undefined) spend(song.number, address.section);
+      else jumpTo({ song: song.number, section: next }, song.sections[next]!, waitingJump, leavesFileOrder({ song: song.number, section: next }), section.jump === next ? address : null);
       return;
     }
@@ -1222,12 +1228,15 @@ export function startPlaybackController(
           const landing = landed(position, event.beats);
+          const landedSpend = waitingSpend;
           if (landing) {
             waitingJump = null;
+            waitingSpend = null;
             heldEnd = null;
             countIn = null;
             replaced = null;
           } else if (waitingJump && playing && end) heldEnd = end;
           const before = wrapFrom ? wrapFrom.from : now(position);
           const previous = position;
           position = event.beats;
           anchor = { position, at: clock.now(), tempo };
           const song = now(position)?.song;
           if (song !== undefined && song !== spentSong) forgetSpent();
           if (song !== undefined) spentSong = song;
+          if (landing && landedSpend) spend(landedSpend.song, landedSpend.section);
@@ -1478,7 +1487,7 @@ export function startPlaybackController(
           if (cueWait && sameSection(cueWait.target, current) && wrapsAt(cueWait.at)) {
             if (!cueWait.fired) fireCue(cueWait.track, cueWait.slot);
-            jumpTo(cueWait.target, cueWait.section, waitingJump, waitingLeaves);
+            jumpTo(cueWait.target, cueWait.section, waitingJump, waitingLeaves, cueWait.spend);
           }
@@ -1501,9 +1510,9 @@ export function startPlaybackController(
           const following = current.next === 'end' ? undefined : song.sections[current.next];
           if (following && current.next !== 'end') {
             const address = { song: song.number, section: current.next };
-            if (song.sections[current.section]?.jump === current.next) spend(song.number, current.section);
-            if (cueJump(address, following)) break;
-            jumpTo(address, following);
+            const spendFrom = song.sections[current.section]?.jump === current.next ? { song: song.number, section: current.section } : null;
+            if (cueJump(address, following, null, spendFrom)) break;
+            jumpTo(address, following, waitingJump, leavesFileOrder(address), spendFrom);
             break;
           }
```
**Remediation brief**
- **Design intent:** A planned jump (`>>>`) runs at most once per play of a song, tracked in `spent` for `spentSong`. Spending must commit only when the jump actually lands (never merely when queued or sent), so `now.next` stays accurate while the jump waits, a second `Next` press before the downbeat asks for the same section again, and a cancelled or lost planned jump remains unspent for the next pass.
- **Full surface:** `src/server/playback-controller.ts` — `waitingSpend` beside `waitingLeaves` (`:185`), `cueWait` type (`:274`), `jumpTo` (`:664-685`), `clearJump` (`:733-745`), `cueJump` (`:918-955`), `followCue` (`:974`), `followPlannedJump` (`:1122-1130`), `fromLive` `case 'position'` (`:1224-1241`), `case 'loop'` (`:1480`), `case 'next'` (`:1501-1508`). Also update the comments at `:1103` ("a planned jump is spent once sent" → "once it lands") and `:1497` ("Next to a planned jump's target makes that jump, so it is spent" → "spends that jump once it lands").
- **Must preserve:** All existing tests in `test/planned-jump.test.ts` (normal jump back spent on second visit, `Next` after spent jump goes to file next, `Next` on skipped section, tap replacing planned jump before last bar, early end, planned loop + planned jump), `test/spoken-cues.test.ts`, `test/guide-mute.test.ts`, and `test/propresenter.test.ts`. Note that a stopped `Next` to a self-jump already at `target.time` still commits `spendFrom` on `:677`'s early return, and `spend(landedSpend)` runs after `spentSong` updates and before `followPlannedJump` so a self-jump (`Bridge >>> Bridge`) is spent before `followPlannedJump` sees the landing pass.
- **Do not touch:** Manual section taps (`case 'jump'`), which never spend a planned jump, and `forgetSpent()` on song change, Play from start, new set, and lost Live.
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-7` (3 tests under `finding 1` fail red at HEAD `2e2fcb3` and must pass green after the fix, alongside `pnpm exec vitest run test/planned-jump.test.ts test/spoken-cues.test.ts test/guide-mute.test.ts`).

### 2. A spoken-cue jump held across a bar line misses a loop wrap when Live's loop turns on before that bar line, leaving the jump stuck and `GUIDE` muted — LOW
- **Location:** `src/server/playback-controller.ts:274`, `:953`, `:963-974`
- **Attribution:** introduced by `1d7c9c2` ("setlist-controller#62 Port the guide and cues work: spoken cues, the guide mute, planned loops, and Count in from Live"; `git show 186080d:src/server/playback-controller.ts | grep cueWait` is empty).
- **Real-world trigger:** While playing in a section's last bar with the loop off, the leader taps another section (holding the jump in `cueWait` for the bar line at the section's end), and Live's loop turns on over that section (e.g. toggled at the laptop or a delayed loop report) before the bar line. Because `cueWait.wraps` was snapshotted as `false` at tap time, `followCue` checks `after >= at - EPSILON` instead of detecting the wrap `after < before - EPSILON`; Live wraps back to the section's start without reaching `at`, `landed()` returns `false` while `cueWait` is set, and `waitingJump` and `GUIDE` mute stay stuck across every wrap. Narrow real-world trigger (requires Live's loop toggling during the <1 bar cue-wait window), so LOW.
**Evidence** —
```ts
// src/server/playback-controller.ts:953, 963-973
    cueWait = { target: address, section, slot, track: cuesTrack, at, wraps: wrapsAt(at), fired: !late };
...
  const followCue = (before: number | null, after: number) => {
    if (!cueWait || !playing) return;
    const { at, wraps } = cueWait;
    const past = wraps ? (before !== null && after < before - EPSILON) || after > at + EPSILON : after >= at - EPSILON;
    if (!past) return;
```
**Failure mode** — Proved by execution in `docs/reviews/setlist-controller-62/repro/review-7-fresh-findings.test.ts` (`finding 2`): after tapping `Tag` at beat 21 in `Chorus` (16..24), Live turning loop on over 16..24, and playhead wrapping `23.9 → 16.1`, `jumps` remains `[]` instead of `[4]`, `waitingJump` stays `{ song: 1, section: 4 }`, and `GUIDE` stays muted.
**Recommended fix**
```diff
--- a/src/server/playback-controller.ts
+++ b/src/server/playback-controller.ts
@@ -271,7 +271,7 @@ export function startPlaybackController(
-  let cueWait: { target: SectionAddress; section: Section; slot: number; track: number; at: number; wraps: boolean; fired: boolean } | null = null;
+  let cueWait: { target: SectionAddress; section: Section; slot: number; track: number; at: number; fired: boolean } | null = null;
@@ -950,7 +950,7 @@ export function startPlaybackController(
-    cueWait = { target: address, section, slot, track: cuesTrack, at, wraps: wrapsAt(at), fired: !late };
+    cueWait = { target: address, section, slot, track: cuesTrack, at, fired: !late };
@@ -962,7 +962,8 @@ export function startPlaybackController(
   const followCue = (before: number | null, after: number) => {
     if (!cueWait || !playing) return;
-    const { at, wraps } = cueWait;
+    const { at } = cueWait;
+    const wraps = wrapsAt(at);
     const past = wraps ? (before !== null && after < before - EPSILON) || after > at + EPSILON : after >= at - EPSILON;
     if (!past) return;
     if (!cueWait.fired) {
       fireCue(cueWait.track, cueWait.slot);
       const next = nextBarLine(after);
-      cueWait = { ...cueWait, at: next, wraps: wrapsAt(next), fired: true };
+      cueWait = { ...cueWait, at: next, fired: true };
       return;
     }
```
**Remediation brief**
- **Design intent:** `followCue` must know whether Live's loop wraps at `cueWait.at` as the loop stands *now* (via `wrapsAt(at)`, which reads `intended()`), not as it stood when the tap arrived, so both loop-on and loop-off changes during the cue bar resolve cleanly.
- **Full surface:** `src/server/playback-controller.ts:274` (type and comment on `cueWait`), `:953`, `:965-971` (`followCue`).
- **Must preserve:** All tests in `test/spoken-cues.test.ts` (including loop wraps, brace-end report ignored, late tap in looped section's last bar, restart held then Loop pressed) and `test/guide-mute.test.ts`.
- **Do not touch:** `case 'loop'` at `:1478-1481` (pressing Loop from the iPad for a held restart still sends `jumpTo` immediately so it lands on the wrap).
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-7` (`finding 2` fails red at HEAD `2e2fcb3` with `expected [] to deeply equal [ 4 ]` and passes after the fix).

### 3. Slide look-ahead skips the next pass of a planned self-jump and falls through to End or the next song — LOW
- **Location:** `src/server/connections.ts:673`
- **Attribution:** introduced by `753a7e4` ("setlist-controller#63 Port the skips and transitions work, without the early slide"; at `186080d`, `inSections` iterated `for (let index = from; index < song.sections.length; index += 1)` where `index` strictly increased so `index === from` only held on step 0; `753a7e4` changed traversal to `index = playsAfter(song.number, index)` without changing `index === from`).
- **Real-world trigger:** An operator hand-writes a self-jump locator such as `1 - Chorus >>> Chorus` (valid in `set-parser.ts:115-124` and `playedPath`) on a song whose Chorus has a `-1` bar pickup in `config/slide-timing.json` with ProPresenter armed and `leadBeats > 0` (the set builder itself writes `+LOOP:2`, never a self-jump). After Chorus's last slide, look-ahead skips Chorus's repeated slide 0 pickup and falls through to `onward`, scheduling End's slide (or the next song's pickup) instead. Hand-authored locator + pickup slide required, so LOW.
**Evidence** —
```ts
// src/server/connections.ts:667-676
    for (let steps = 0; index !== 'end' && start !== undefined && steps <= song.sections.length; steps += 1) {
      const cue = cueFor(song, index, 'played-into');
      const section = song.sections[index];
      if (!section) return null;
      if (cue) {
        const plan = planOf(entry, cue);
        const playing = index === from && offset !== null;
        if (!playing && plan.length === 0) return passingClear(entry, song, index, start) ?? { clear: start };
        const next = playing ? plan.find(({ beat }) => beat > offset + EPSILON) : plan[0];
        if (next) return slideIn(cue, start, next);
      }
```
**Failure mode** — On `steps = 1`, `playsAfter(1, 1)` returns `1 === from`, so `playing` stays `true`, `plan.find(({ beat }) => beat > offset + EPSILON)` returns `undefined` again, the loop exits returning `null`, and `onward` schedules End's slide instead. Proved by execution in `docs/reviews/setlist-controller-62/repro/review-7-fresh-findings.test.ts` (`finding 3`: expected Chorus pickup `{ section: 1, slide: 0 }` at beat 26, got `[]`, and at beat 30 End's slide `{ section: 'end', slide: 9 }` fires instead).
**Recommended fix**
```diff
--- a/src/server/connections.ts
+++ b/src/server/connections.ts
@@ -670,7 +670,7 @@ export function startConnections({
       if (!section) return null;
       if (cue) {
         const plan = planOf(entry, cue);
-        const playing = index === from && offset !== null;
+        const playing = steps === 0 && offset !== null;
         if (!playing && plan.length === 0) return passingClear(entry, song, index, start) ?? { clear: start };
         const next = playing ? plan.find(({ beat }) => beat > offset + EPSILON) : plan[0];
         if (next) return slideIn(cue, start, next);
```
**Remediation brief**
- **Design intent:** Only the starting step (`steps === 0`) of `inSections` is the section the playhead is currently inside; every subsequent step (`steps > 0`) represents a future visit reached via `playsAfter`, even when a planned jump targets the same section (`Chorus >>> Chorus`).
- **Full surface:** `src/server/connections.ts:673` only.
- **Must preserve:** All ProPresenter and connection look-ahead tests in `test/propresenter.test.ts` and `test/connections.test.ts`.
- **Do not touch:** The `steps <= song.sections.length` loop bound at `:667`.
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-7` (`finding 3` fails red at HEAD `2e2fcb3` with `expected [] to deeply equal [ { section: 1, slide: 0 } ]` and passes after the fix).

### 4. Two section names in one song that map to the same cue WAV path crash `buildSet` with `EEXIST` — LOW
- **Location:** `src/set-builder/cue-clips.ts:30-32`, `src/set-builder/audio.ts:101-108`, `src/set-builder/build-set.ts:287-311`
- **Attribution:** introduced by `1d7c9c2` ("setlist-controller#62 Port the guide and cues work: spoken cues, the guide mute, planned loops, and Count in from Live").
- **Real-world trigger:** A MultiTracks song containing two locators whose names are distinct in `cueSlots` (exact trimmed string) but map to the same filename on disk: either differing only in letter case on macOS APFS (e.g. `Chorus` and `chorus`, which settles round 1's Needs Further Investigation D), or differing only between `/`, `:`, and `-` on any OS (e.g. `Verse / Bridge` and `Verse - Bridge`, both mapped by `cueProjectFile` to `Songs/_cues/1 - Verse - Bridge.wav`). `copyCues` opens with `{ flag: 'wx' }` and throws an unhandled `EEXIST`, aborting the build (without corrupting any existing set). Narrow trigger, so LOW.
**Evidence** —
```ts
// src/set-builder/cue-clips.ts:30-32
export function cueProjectFile(cue: Pick<CueFile, 'name'>): string {
  return `Songs/_cues/${cue.name.replaceAll(/[/:]/g, '-')}.wav`;
}
// src/set-builder/audio.ts:101-106
export async function copyCues(projectFolder: string, cues: CueFile[]): Promise<void> {
  for (const cue of cues) {
    const path = join(projectFolder, cueProjectFile(cue));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, cue.bytes, { flag: 'wx' });
```
**Failure mode** — Proved by execution on this Mac: both `Verse / Bridge` + `Verse - Bridge` (end-to-end `buildSet` in `docs/reviews/setlist-controller-62/repro/review-7-fresh-findings.test.ts`, `finding 4`) and `Chorus` + `chorus` throw `Error: EEXIST: file already exists, open '.../Songs/_cues/1 - Verse - Bridge.wav'` inside `copyCues`.
**Recommended fix**
```diff
--- a/src/set-builder/cue-clips.ts
+++ b/src/set-builder/cue-clips.ts
@@ -16,6 +16,7 @@ export type CueFile = {
   denominator: number;
   modified: number;
+  file?: string;
 };
 
-export function cueProjectFile(cue: Pick<CueFile, 'name'>): string {
-  return `Songs/_cues/${cue.name.replaceAll(/[/:]/g, '-')}.wav`;
+export function cueProjectFile(cue: Pick<CueFile, 'name' | 'file'>): string {
+  return cue.file ?? `Songs/_cues/${cue.name.replaceAll(/[/:]/g, '-')}.wav`;
+}
+
+export function assignCueFiles(cues: CueFile[]): CueFile[] {
+  const seen = new Set<string>();
+  return cues.map((cue) => {
+    const base = cue.name.replaceAll(/[/:]/g, '-');
+    let path = `Songs/_cues/${base}.wav`;
+    if (seen.has(path.toLowerCase())) path = `Songs/_cues/${base} (${cue.slot}).wav`;
+    seen.add(path.toLowerCase());
+    return { ...cue, file: path };
+  });
 }
--- a/src/set-builder/build-set.ts
+++ b/src/set-builder/build-set.ts
@@ -309,5 +309,5 @@ async function renderCues(liveSet: Element, placed: PlacedSong[], options: Build
   const failed = readings.find((reading) => !reading.ok);
   if (failed) return failed;
-  return { ok: true, cues: readings.flatMap((reading) => (reading.ok ? [reading.cue] : [])) };
+  return { ok: true, cues: assignCueFiles(readings.flatMap((reading) => (reading.ok ? [reading.cue] : []))) };
 }
```
**Remediation brief**
- **Design intent:** Every `CueFile` in a built set must have a case-insensitively unique path under `Songs/_cues/`, shared identically between Live's XML clip `FileRef` (`cueClip` in `cue-clips.ts`) and the WAV written to disk (`copyCues` in `audio.ts`). Non-colliding cues keep `<n> - <section>.wav`; only colliding paths take a ` (<slot>)` suffix.
- **Full surface:** `src/set-builder/cue-clips.ts` (`CueFile`, `cueProjectFile`, `assignCueFiles`), `src/set-builder/build-set.ts:10` (import `assignCueFiles`) and `:311` (`renderCues` return). `copyCues` (`src/set-builder/audio.ts:101`) and `cueClip` (`src/set-builder/cue-clips.ts:132`) already both call `cueProjectFile(cue)` and need no change.
- **Must preserve:** `test/set-builder-cues.test.ts` (all non-colliding filenames stay `Songs/_cues/<n> - <section>.wav`), `test/set-builder-plan-order.test.ts`, and `copyCues`'s `{ flag: 'wx' }` guard against silent overwrites. Note: if a song also has a literal section named `Verse - Bridge (2)` alongside two colliding names, a `while (seen.has(path.toLowerCase()))` suffix loop avoids any secondary collision too.
- **Do not touch:** `cueSlots` in `src/shared/spoken-cues.ts` (slot numbering is shared with the runtime controller and does not need to change).
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-7` (`finding 4` fails red at HEAD `2e2fcb3` with `EEXIST` inside `copyCues` and passes after the fix).

### 5. Early-end slide look-ahead uses the song's file End beat rather than the last played section's end, missing a next-song pickup before the early-end jump — LOW
- **Location:** `src/server/connections.ts:643-682`, `:692-700`
- **Attribution:** introduced by `753a7e4` ("setlist-controller#63 Port the skips and transitions work, without the early slide"; `inSections` was updated to walk `playsAfter` in play time, while `onward` and `passingClear` still schedule `ending` and `crossing` at `song.end` and the next song's file beat).
- **Real-world trigger:** A song whose trailing section(s) carry `+SKIP` (an early end), whose end toggle is `Continue into next song`, and whose following song starts on `End` with a pickup slide in `config/slide-timing.json` that comes due before the last bar of the song's last played section (e.g. a `-1` bar pickup with `leadBeats = 2`). Instead of firing `lead + pickup` before the last played section's end, `onward` schedules it relative to `song.end` (past where the early-end jump leaves the song), so the pickup slide misses its early send and fires on landing instead. Narrow trigger (early end + Continue + next-song pickup earlier than last bar), so LOW.
**Evidence** —
```ts
// src/server/connections.ts:643-651
  const onward = (entry: Entry, song: Song, from: number, offset: number): Change | Stop | null => {
    const inSong = inSections(entry, song, from, offset);
    if (inSong) return inSong;
    const next = crossing(entry, song);
    const end = cueFor(song, 'end', 'played-into');
    const first = end && song.end !== null ? planOf(entry, end)[0] : undefined;
    const ending = end && first && song.end !== null ? { cue: { ...end, slide: first.slide }, beat: song.end + first.beat } : null;
    return next && (!ending || endInsideLead(entry, song, next)) ? next : ending;
  };
```
**Failure mode** — Proved by execution in `docs/reviews/setlist-controller-62/repro/review-7-fresh-findings.test.ts` (`finding 5`): with Song 1 `Chorus` (16..32) skipping `Outro +SKIP` (32..48) to `End` (48) and Song 2 `Intro` at 48 with a `-4` beat pickup and `lead = 2`, at beat 26 (`32 - 4 - 2`) `target.cues` is `[]` instead of `[{ song: 2, section: 0, slide: 10 }]`, because `onward` scheduled it at beat 42 (`48 - 4 - 2`).
**Recommended fix**
```diff
--- a/src/server/connections.ts
+++ b/src/server/connections.ts
@@ -641,11 +641,18 @@ export function startConnections({
   const onward = (entry: Entry, song: Song, from: number, offset: number): Change | Stop | null => {
     const inSong = inSections(entry, song, from, offset);
-    if (inSong) return inSong;
-    const next = crossing(entry, song);
+    if (inSong && !('ended' in inSong)) return inSong;
+    const shift = inSong && song.end !== null ? inSong.ended - song.end : 0;
+    const shifted = (change: Change | null): Change | null =>
+      change && shift !== 0 ? { ...change, beat: change.beat + shift, ...(change.downbeat !== undefined ? { downbeat: change.downbeat + shift } : {}) } : change;
+    const next = shifted(crossing(entry, song));
     const end = cueFor(song, 'end', 'played-into');
     const first = end && song.end !== null ? planOf(entry, end)[0] : undefined;
-    const ending = end && first && song.end !== null ? { cue: { ...end, slide: first.slide }, beat: song.end + first.beat } : null;
+    const ending = end && first && song.end !== null ? { cue: { ...end, slide: first.slide }, beat: song.end + shift + first.beat } : null;
     return next && (!ending || endInsideLead(entry, song, next)) ? next : ending;
   };
-  const inSections = (entry: Entry, song: Song, from: number, offset: number | null): Change | Stop | null => {
+  const inSections = (entry: Entry, song: Song, from: number, offset: number | null): Change | Stop | { ended: number } | null => {
     let index: number | 'end' = from;
     let start = song.sections[from]?.time;
     for (let steps = 0; index !== 'end' && start !== undefined && steps <= song.sections.length; steps += 1) {
@@ -678,7 +685,7 @@ export function startConnections({
       start += (section.end ?? section.time) - section.time;
       index = playsAfter(song.number, index);
     }
-    return null;
+    return index === 'end' && start !== undefined ? { ended: start } : null;
   };
@@ -694,8 +701,10 @@ export function startConnections({
     if (after === 'end') {
-      const across = crossing(entry, song);
+      const from = start + (clearing.end ?? clearing.time) - clearing.time;
+      const raw = crossing(entry, song);
+      const shift = song.end !== null ? from - song.end : 0;
+      const across = raw && shift !== 0 ? { ...raw, beat: raw.beat + shift, ...(raw.downbeat !== undefined ? { downbeat: raw.downbeat + shift } : {}) } : raw;
       if (!across || across.downbeat === undefined || across.passes !== undefined || across.beat - leadOf(entry) > start + EPSILON) return null;
       return song.end === null || endInsideLead(entry, song, across) ? { ...across, passes: start } : null;
     }
@@ -719,7 +728,7 @@ export function startConnections({
     const first = next && inSections(entry, next, 0, null);
-    return first && !isStop(first) ? { ...first, crosses: song.number } : null;
+    return first && !isStop(first) && !('ended' in first) ? { ...first, crosses: song.number } : null;
   };
```
**Remediation brief**
- **Design intent:** `inSections` walks play time along `playsAfter`, so when it reaches `'end'`, `start` is the play-time beat where the song jumps to `song.end`. Shifting `crossing` and `ending` by `ended - song.end` aligns End and the next song's pickup with the actual play-time jump beat; when no trailing section is skipped, `shift === 0` and behaviour is unchanged.
- **Full surface:** `src/server/connections.ts:643-651` (`onward`), `:662-682` (`inSections`), `:692-700` (`passingClear`), `:716-722` (`crossing`), and `endInsideLead` (check whether `endInsideLead(entry, song, next)` compares `song.end` against `next.beat`: if `next` is shifted by `shift`, compare against `song.end + shift` so `endInsideLead` stays consistent!).
- **Must preserve:** All existing tests in `test/propresenter.test.ts` and `test/connections.test.ts`, including songs with `song.end === null`, normal songs with `shift === 0`, and `droppedEnd` / `passedClear` guards.
- **Do not touch:** `predict()` in `playback-controller.ts` (ordinary early slides inside the last bar remain gated on `#64`).
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-7` (`finding 5` fails red at HEAD `2e2fcb3` and passes after the fix).

### 6. `README.md` misstates spoken-cue behaviour for `Next` and omits planned skips and jumps — LOW
- **Location:** `README.md:181`
- **Attribution:** introduced by `1d7c9c2`, made false by `753a7e4` (`git show 186080d:README.md | grep 'Spoken cues'` is empty).
- **Real-world trigger:** A leader or operator reading `README.md` expects `Next` never to play a spoken cue or hold for a cue bar, whereas in a song with `+SKIP` or `>>>` flags `Next` goes to the planned next and fires its spoken cue and holds the jump for a bar (`src/server/playback-controller.ts:1505`, `test/planned-jump.test.ts:306`), and planned skips and jumps themselves fire the next section's spoken cue in the bar before the last bar. User-facing docs drift on runtime behaviour, so LOW.
**Evidence** —
```markdown
<!-- README.md:181 -->
During the service, a jump from the iPad or the pedal to a section that is not the next one in the song file fires that section's clip, which Live starts on the next bar line, and the jump waits for that bar, so it lands on the downbeat after the call. A jump to the next section in the file, Next, Play from start and a count-in keep their timing with no call.
```
**Failure mode** — Contradicts `src/server/playback-controller.ts:1108-1130` and `:1498-1508` (`test/planned-jump.test.ts:118`, `:232`, `:306`).
**Recommended fix**
```diff
--- a/README.md
+++ b/README.md
@@ -178,7 +178,7 @@ The build expects four things:
 
 When the template has an audio track named `CUES`, outside every group, the build gives it one Session clip per section name per song: one bar that speaks the section name on beat 1 and counts the bar's other beats, such as "Chorus, 2, 3, 4" in 4/4, "Chorus, 2, 3" in 3/4 and "Chorus, 2" in 6/8. A song's Count Off, Pad, Pad Out and End get none. Each clip is rendered with macOS `say` at the tempo and in the meter where its section first starts in its song, unwarped, and its WAV is written into `Songs/_cues/` as `<n> - <section>.wav`. The clips fill the track's slots song by song in order, and the build adds scenes when the template has too few. A WAV in the library's `_cues` folder named after a section, such as `_cues/Tag.wav`, in any letter case, replaces the `say` render of that name, while the count still comes from `say`. `_cues` is never a song.
 
-During the service, a jump from the iPad or the pedal to a section that is not the next one in the song file fires that section's clip, which Live starts on the next bar line, and the jump waits for that bar, so it lands on the downbeat after the call. A jump to the next section in the file, Next, Play from start and a count-in keep their timing with no call. While a loop is on, the looped section's call plays in its last bar on every pass. The setup screen warns when the set in Live has no `CUES` track: such a set, built before the spoken cues, plays no call.
+During the service, a jump from the iPad or the pedal to a section that is not the next one in the song file (including Next when the planned next skips a section or makes a planned jump) fires that section's clip, which Live starts on the next bar line, and the jump waits for that bar, so it lands on the downbeat after the call. Planned skips and planned jumps also fire the next section's clip in the bar before the last bar of the section playing, so the call plays in that last bar before the jump lands. A jump to the next section in the file (including Next when file order plays next), Play from start and a count-in keep their timing with no call. While a loop is on, the looped section's call plays in its last bar on every pass. The setup screen warns when the set in Live has no `CUES` track: such a set, built before the spoken cues, plays no call.
```
**Remediation brief**
- **Design intent:** `README.md` under `### Spoken cues` accurately describes when spoken cues play for manual jumps, `Next`, planned skips/jumps, and loops, without em-dashes.
- **Full surface:** `README.md:181` only.
- **Must preserve:** `test/readme-chart-view.test.ts` and no em-dashes in shipped copy (replace the em-dashes in the prose above with parentheses).
- **Do not touch:** Other sections of `README.md`.
- **Proof:** Read `README.md:181` against `src/server/playback-controller.ts:1108-1130, 1498-1508` and run `pnpm exec vitest run test/readme-chart-view.test.ts`.

### 7. `test/spoken-cue-slots.test.ts` includes a literal constant assertion that states no behavioural rule — LOW
- **Location:** `test/spoken-cue-slots.test.ts:19-21`
- **Attribution:** introduced by `1d7c9c2`.
- **Real-world trigger:** No user path; violates global rule `tests-state-a-rule` (asserts a source literal constant equals itself rather than a behavioural rule).
**Evidence** —
```ts
// test/spoken-cue-slots.test.ts:19-21
  it('names the track CUES', () => {
    expect(CUES_TRACK).toBe('CUES');
  });
```
**Failure mode** — Restates `export const CUES_TRACK = 'CUES'` as a literal check; `test/spoken-cues.test.ts` and `test/set-builder-cues.test.ts` already pin the track name behaviourally through Live track lookup and template placement.
**Recommended fix**
```diff
--- a/test/spoken-cue-slots.test.ts
+++ b/test/spoken-cue-slots.test.ts
@@ -1,5 +1,5 @@
 import { describe, expect, it } from 'vitest';
-import { CUES_TRACK, cueSlots, speaksCue } from '../src/shared/spoken-cues.ts';
+import { cueSlots, speaksCue } from '../src/shared/spoken-cues.ts';
@@ -16,10 +16,6 @@ describe('speaksCue', () => {
     expect(speaksCue('Pad Out')).toBe(false);
   });
-
-  it('names the track CUES', () => {
-    expect(CUES_TRACK).toBe('CUES');
-  });
 });
```
**Remediation brief**
- **Design intent:** Every unit test asserts a behavioural rule (`tests-state-a-rule`); remove literal constant equality tests.
- **Full surface:** `test/spoken-cue-slots.test.ts:2` and `:19-21`.
- **Must preserve:** All remaining tests in `test/spoken-cue-slots.test.ts` and `pnpm lint` (no unused `CUES_TRACK` import).
- **Do not touch:** `CUES_TRACK` in `src/shared/spoken-cues.ts`.
- **Proof:** `pnpm exec vitest run test/spoken-cue-slots.test.ts && pnpm lint`.

### 8. Count in pressed while Play's start is unreported is accepted, then dropped on Play's start report, leaving its jump in Live — LOW
- **Location:** `src/server/playback-controller.ts:1406`
- **Attribution:** introduced by `99b7562` (carried over open from `pre-pr-review-5.md` finding 1, confirmed still failing at HEAD `2e2fcb3`).
- **Real-world trigger:** Leader presses Play and then Count in within the ~100 ms before Live reports `is_playing: true`; Count in sends its jump while stopped (`holder.cue`), Play's `is_playing: true` arrives, `:1258` clears the count-in, and the stray jump stays in Live. Narrow timing window, so LOW.
**Evidence** — `if (playing || countIn) return;` at `src/server/playback-controller.ts:1406` (compared with `case 'play'` at `:1395`, `if (playing || countIn || startSent) return;`).
**Failure mode** — Proved by execution: `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-5` fails test 1 at HEAD (`expected [ 'jump 2' ] to deeply equal []`).
**Recommended fix**
```diff
--- a/src/server/playback-controller.ts
+++ b/src/server/playback-controller.ts
@@ -1403,7 +1403,7 @@ export function startPlaybackController(
-          if (playing || countIn) return;
+          if (playing || countIn || startSent) return;
```
**Remediation brief**
- **Design intent:** Mirror `case 'play'` (`:1395`): no stopped start command runs while a previous start is still unreported (`startSent !== null`).
- **Full surface:** `src/server/playback-controller.ts:1406` (and comment `:1401-1405`); full details in `pre-pr-review-5.md` finding 1.
- **Must preserve:** `test/count-in.test.ts`, `test/count-in-change.test.ts`, `test/count-in-cues.test.ts`, `test/count-in-loop.test.ts`.
- **Do not touch:** `case 'play'` at `:1395` and `if (event.playing && countIn && !countIn.started) clearJump()` at `:1258`.
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-5` (test 1 fails at HEAD and passes after the fix).

### 9. A stale stopped report inside the count before `startCount()` marks `countIn.reached = true`, causing Live's playing landing report to end the count-in — LOW
- **Location:** `src/server/playback-controller.ts:548-557`
- **Attribution:** introduced by `99b7562` (carried over open from `pre-pr-review-5.md` finding 2, confirmed still failing at HEAD `2e2fcb3`).
- **Real-world trigger:** Live reports a stale stopped position inside the count range before `startCount()` sends `start_playing`; `countLost` sets `countIn.reached = true` while stopped, and then Live's playing report at `countIn.landing` trips `!inTarget(after) && after < time - EPSILON`, ending the count-in early. Narrow race window, so LOW.
**Evidence** —
```ts
// src/server/playback-controller.ts:548-557
  const countLost = (after: number) => {
    if (!countIn || countIn.sent) return false;
    const { time, end } = countIn.count;
    if (after >= time - EPSILON && after < end - EPSILON) {
      countIn.reached = true;
      return false;
    }
    if (!playing) return false;
```
**Failure mode** — Proved by execution: `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-5` fails test 2 at HEAD (`countIn: false` where `true` is expected).
**Recommended fix**
```diff
--- a/src/server/playback-controller.ts
+++ b/src/server/playback-controller.ts
@@ -548,7 +548,7 @@ export function startPlaybackController(
   const countLost = (after: number) => {
-    if (!countIn || countIn.sent) return false;
+    if (!countIn || countIn.sent || !countIn.started) return false;
```
**Remediation brief**
- **Design intent:** Reports arriving before `countIn.started` belong to the pre-start jump wait and must never prove that the count has been reached or lost.
- **Full surface:** `src/server/playback-controller.ts:549`; full details in `pre-pr-review-5.md` finding 2.
- **Must preserve:** `test/count-in.test.ts`, `test/count-in-cues.test.ts`, `test/count-in-change.test.ts`.
- **Do not touch:** `startCount()` (`:765-778`) and `if (!countIn.reached) return !near(after, countIn.landing)` (`:556`).
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-5` (test 2 fails at HEAD and passes after the fix).

### 10. A spoken cue fires after Stop has gone to Live, before Live reports the stop — LOW
- **Location:** `src/server/playback-controller.ts:918-920`
- **Attribution:** introduced by `1d7c9c2` (carried over open from `pre-pr-review-1.md` finding 3, confirmed by execution at HEAD `2e2fcb3`).
- **Real-world trigger:** Leader presses Stop and immediately taps a non-next section within the ~100 ms before Live reports `is_playing: false`. `stopWait` is non-null, `playing` is still `true`, so `cueJump` fires a spoken cue clip into a stopping Live instead of treating the tap as a stopped jump. Narrow timing window, so LOW.
**Evidence** — `if (!playing || position === null || countIn || (waitingJump !== null && barLine !== null)) return false;` at `:919` does not check `stopWait !== null` (compare `case 'play-from-start'` at `:1383`, `if (playing && stopWait === null)`).
**Failure mode** — Reproduced against `startPlaybackController` at HEAD: `command({ kind: 'stop' })` followed by `command({ kind: 'jump', song: 1, section: 2 })` before Live reports stopped fires `fireCue(1, 2)` and holds the jump instead of jumping immediately.
**Recommended fix**
```diff
--- a/src/server/playback-controller.ts
+++ b/src/server/playback-controller.ts
@@ -916,7 +916,7 @@ export function startPlaybackController(
   const cueJump = (address: SectionAddress, section: Section, planCalled: SectionAddress | null = null) => {
-    if (!playing || position === null || countIn || (waitingJump !== null && barLine !== null)) return false;
+    if (!playing || stopWait !== null || position === null || countIn || (waitingJump !== null && barLine !== null)) return false;
```
**Remediation brief**
- **Design intent:** Once Stop has been sent (`stopWait !== null`), Live is stopping and no new spoken cue should be fired or held; fall through to `jumpTo` as when stopped.
- **Full surface:** `src/server/playback-controller.ts:919`; also check `followPlannedJump` (`:1118`) and `loopPassCue` (`:991`) if guarding `stopWait !== null` uniformly.
- **Must preserve:** `test/spoken-cues.test.ts` and `test/planned-jump.test.ts`.
- **Do not touch:** `case 'stop'` (`:1444-1459`).
- **Proof:** Add a unit test in `test/spoken-cues.test.ts` sending `stop` then a section jump before Live reports stopped and asserting zero `fireCue` calls.

### 11. An ignored command clears `plannedCued`, causing a planned spoken cue to fire a second time in the last bar — LOW
- **Location:** `src/server/playback-controller.ts:1354-1355`
- **Attribution:** introduced by `753a7e4` (carried over open from `pre-pr-review-1.md` finding 4, confirmed by execution at HEAD `2e2fcb3`).
- **Real-world trigger:** After `followPlannedJump` fires a planned spoken cue in the bar before a section's last bar, an ignored command arrives (e.g. `play` while already playing, a jump to an invalid section, or `count-in` while playing). `:1355` clears `plannedCued` unconditionally before the `switch` validates the command, so on the next bar's report `followPlannedJump` fires the same cue a second time over the landing bar. Narrow trigger, so LOW.
**Evidence** —
```ts
// src/server/playback-controller.ts:1354-1355
      const planCalled = plannedCued;
      if (!KEEPS_PLANNED_CALL.has(command.kind)) plannedCued = null;
```
**Failure mode** — Reproduced against `startPlaybackController` at HEAD: `position: 9` fires `[1, 2]`, `command({ kind: 'play' })` is ignored at `:1395` after `:1355` cleared `plannedCued`, and `position: 13` fires `[1, 2]` a second time.
**Recommended fix**
Clear `plannedCued = null` only after a command is actually accepted (at the end of `command()` before `onChange(snapshot())`, plus in accepted early-return branches `case 'stop'` and `case 'loop'`), rather than before the `switch`'s guard returns.
**Remediation brief**
- **Design intent:** Only an accepted transport/jump/loop command replaces a fired planned call; an ignored command must leave `plannedCued` intact.
- **Full surface:** `src/server/playback-controller.ts:1354-1355`, `:1444-1482` (`stop` and `loop` accepted branches), `:1563` (before `onChange`), and `KEEPS_PLANNED_CALL` (`:1621-1628`).
- **Must preserve:** `test/planned-jump.test.ts` ("plays its call in place of the planned one when the leader taps it...", "is replaced by a tap before it goes...") and `test/spoken-cues.test.ts`.
- **Do not touch:** `planCalled` forwarding to `cueJump` at `:1368`.
- **Proof:** Add a unit test in `test/planned-jump.test.ts` sending `play` while playing after the planned cue fires in bar -2 and asserting `fires()` stays length 1 through the last bar.

### 12. Section `Skip` and `to <name>` marks concatenate with section names with no space, and TimelineView's button `aria-label` omits those badges — LOW
- **Location:** `web/src/App.tsx:485-491`, `web/src/JumpTargets.tsx:49-54`, `web/src/ChartView.tsx:165-171`, `web/src/TimelineView.tsx:403`
- **Attribution:** introduced by `753a7e4` (carried over open from `pre-pr-review-1.md` findings 5 and 6, confirmed in code at HEAD `2e2fcb3`).
- **Real-world trigger:** Any song with `+SKIP` or `>>>` flags viewed in the setlist, tap targets, chart view, or Timeline view: DOM `textContent` and button accessible names concatenate without a space (`"Verse 2Skip"`, `"Bridgeto Chorus"`), and Timeline section buttons carry `aria-label={`${block.name}, ${title}`}` without `"Skip"` or `"to <name>"`. Display/accessibility polish, so LOW.
**Evidence** —
```tsx
// web/src/JumpTargets.tsx:49-54 (same pattern in App.tsx:486-491 and ChartView.tsx:167-172)
            {section.name}
            {marksOf(song.sections, index).map((mark) => (
              <span key={mark} className="section-mark">
                {mark}
              </span>
            ))}
// web/src/TimelineView.tsx:403
                      aria-label={`${block.name}, ${title}`}
```
**Failure mode** — `textContent` / screen-reader accessible names read `"Verse 2Skip"` / `"Bridgeto Chorus"` (masked in `test/pages.test.ts:171` only because the test's `text()` helper replaces HTML tags with spaces), and Timeline buttons omit `"Skip"` / `"to <name>"` from `aria-label`.
**Recommended fix**
Insert `{' '}` before each `<span className="section-mark">` in `App.tsx`, `JumpTargets.tsx`, and `ChartView.tsx`, and append `block.skipped ? ', Skip' : ''` and `jumpTo !== undefined ? `, to ${jumpTo}` : ''` to `TimelineView.tsx:403`'s `aria-label`.
**Remediation brief**
- **Design intent:** Visible badge text separates cleanly from section names in both DOM text and accessibility trees across all four views (setlist, tap targets, chart view, Timeline).
- **Full surface:** `web/src/App.tsx:488`, `web/src/JumpTargets.tsx:50`, `web/src/ChartView.tsx:169`, `web/src/TimelineView.tsx:403`.
- **Must preserve:** Visual badge spacing (`margin-left: 0.5rem` on `.section-mark` in `web/src/styles.css:281`), `test/pages.test.ts`, `test/timeline.test.ts`, and `e2e/timeline.spec.ts`.
- **Do not touch:** `sectionMarks` and `marksOf` in `web/src/section-state.ts`.
- **Proof:** Verify `renderToStaticMarkup` produces `Verse 2 <span class="section-mark">Skip</span>` and Timeline button `aria-label` includes `, Skip` / `, to Chorus`; run `pnpm exec vitest run test/pages.test.ts test/timeline.test.ts`.

### 13. `loop <name>` notes do not match numbered order entries and warn of nothing when targeting a section dropped by an overlap — LOW
- **Location:** `src/set-builder/plan-order.ts:160-166`, `src/set-builder/build-set.ts:185`
- **Attribution:** introduced by `1d7c9c2` / `753a7e4` (carried over open from `pre-pr-review-1.md` findings 8 and 9, confirmed by execution at HEAD `2e2fcb3`).
- **Real-world trigger:** A Planning Center song with item note `loop Chorus` whose arrangement order writes `Chorus 1` and `Chorus 2` gets a false warning and no `+LOOP` (even though the same note matches both sections in file order), and a note `loop Ending` on an overlap song whose `Ending` is dropped writes nothing and emits no warning. Narrow build-time edge case, so LOW.
**Evidence** —
```ts
// src/set-builder/plan-order.ts:160-166
  for (const name of notes.map(loopNote).filter((name) => name !== undefined)) {
    const flagged = steps
      ? steps.filter((step) => sameName(step.entry, name)).map((step) => step.section)
      : sections.flatMap((section, index) => (orderNameMatches(name, section) ? [index] : []));
    if (flagged.length === 0) warnings.push({ kind: 'note', name });
    for (const index of flagged) loops.set(index, { passes: null });
  }
```
**Failure mode** — Proved by execution: `plannedFlags({ sections: ['Intro', 'Chorus 1', 'Verse', 'Chorus 2'], order: ['Intro', 'Chorus 1', 'Verse', 'Chorus 2'], notes: ['loop Chorus'] })` returns empty flags + `[{ kind: 'note', name: 'Chorus' }]`, while `order: []` flags indices 1 and 3 with no warning; `plannedFlags({ sections: ['Intro', 'Chorus', 'Ending'], order: ['Intro', 'Chorus', 'Ending'], notes: ['loop Ending'], dropped: new Set([2]) })` returns `warnings: []` while `withPlannedFlags` skips dropped index 2.
**Recommended fix**
Use `orderNameMatches(name, step.entry)` at `plan-order.ts:162`, and pass `dropped` into `plannedLoops` so dropped indices are excluded from `flagged` (emitting `{ kind: 'note', name }` when every matched section was dropped).
**Remediation brief**
- **Design intent:** `loop <name>` notes obey the same `orderNameMatches` rule whether an order is present or not, and warn whenever no kept section in the built set receives the open loop.
- **Full surface:** `src/set-builder/plan-order.ts:95` (`plannedFlags` passes `dropped` to `plannedLoops`), `:142-166` (`plannedLoops`).
- **Must preserve:** `test/plan-order.test.ts` and `test/set-builder-plan-order.test.ts`.
- **Do not touch:** `orderNameMatches` in `src/set-builder/name-rule.ts`.
- **Proof:** Add cases in `test/plan-order.test.ts` for `loop Chorus` against numbered order `['Intro', 'Chorus 1', 'Chorus 2']` and `loop Ending` with `dropped: new Set([2])`; run `pnpm exec vitest run test/plan-order.test.ts test/set-builder-plan-order.test.ts`.

### 14. On a Mac without WebKit installed, `playwright.config.ts` hides Playwright's `playwright install` error — LOW
- **Location:** `playwright.config.ts:10-14`
- **Attribution:** introduced by `789da18` (carried over open from `pre-pr-review-3.md` finding 1, confirmed in code at HEAD `2e2fcb3`).
- **Real-world trigger:** Running `pnpm test:e2e` on a fresh macOS checkout where `pnpm exec playwright install webkit` has not been run yet fails with a shell `exec` error from `e2e/webkit-without-window-animations.sh` instead of Playwright's actionable `"Please run npx playwright install"` message. Developer tooling only, so LOW.
**Evidence** — `webkitLaunchOptions()` unconditionally returns `{ executablePath: '.../webkit-without-window-animations.sh' }` on `darwin` without checking `existsSync(webkit.executablePath())`.
**Failure mode** — Documented and preserved in `docs/reviews/setlist-controller-62/repro/review-3-missing-webkit-hint.sh`.
**Recommended fix**
Return `{}` from `webkitLaunchOptions()` when `!existsSync(webkit.executablePath())` so Playwright reports its own missing-browser install hint.
**Remediation brief**
- **Design intent:** Wrap WebKit on macOS only when the WebKit binary is actually installed; otherwise let Playwright emit its standard install instructions.
- **Full surface:** `playwright.config.ts:1-15` (import `existsSync` from `'node:fs'`, check `existsSync(executable)` before returning the wrapper).
- **Must preserve:** `e2e/browser-pages.spec.ts` and the macOS display-asleep wrapper behaviour when WebKit is installed.
- **Do not touch:** `e2e/webkit-without-window-animations.sh`.
- **Proof:** `bash docs/reviews/setlist-controller-62/repro/review-3-missing-webkit-hint.sh`.

### 15. Contract check test-strength gaps from `#195` (landing argument unexercised on fake Live, fake transport test rules/order, landing tolerance test data) — LOW
- **Location:** `src/contract/run.ts:631, 636`, `test/fake-live-transport.test.ts:227-247`, `test/contract.test.ts:450`
- **Attribution:** introduced by `6aa17b0` (carried over open from `pre-pr-review-6.md` findings 1, 2, and 3, confirmed in code at HEAD `2e2fcb3`).
- **Real-world trigger:** Future edits dropping `, verse` in `jumpThenStartAndSetStep`, changing fake Live's one-tick report order, or widening `LANDING_TOLERANCE_BEATS` to `0.05` would pass `pnpm test` undetected. Hand-run diagnostic / test strength only, so LOW.
**Evidence** — `src/contract/run.ts:631,636` judges from `sentAt` (after `waitFor`) instead of `jumpedAt`, so the fake's landing report is never inside `run.positions(sentAt)`; `test/fake-live-transport.test.ts:227-247` joins two rules and repeats `:218-224` without asserting `expect(live.positions(messages)).toEqual([16, 24])`; `test/contract.test.ts:450` passes `at(16, 16.004, 16.024, 16.064)` where `16.024`/`16.064` mask a widened tolerance.
**Failure mode** — Verified in `pre-pr-review-6.md` via `docs/reviews/setlist-controller-62/repro/review-6-count-in-step-landing.sh` and mutation audit.
**Recommended fix**
Apply the three exact diffs recorded in `pre-pr-review-6.md` findings 1, 2, and 3: judge `jumpThenStartAndSetStep` from `jumpedAt`, split/pin `[16, 24]` in `test/fake-live-transport.test.ts:227-247`, and pass `at(16, 16.004)` in `test/contract.test.ts:450`.
**Remediation brief**
- **Design intent:** Every `#195` contract rule has a test that goes red when that rule breaks (`tests-can-go-red`, `tests-state-a-rule`).
- **Full surface:** `src/contract/run.ts:551-568, 631, 636`, `test/fake-live-transport.test.ts:227-247`, `test/contract.test.ts:450`.
- **Must preserve:** All 24 tests in `test/contract.test.ts` and all tests in `test/fake-live-transport.test.ts` and `test/bar-seek.test.ts`.
- **Do not touch:** `LANDING_TOLERANCE_BEATS = 1e-4` (`src/contract/run.ts:84`) and `setTimeThenStartStep` (`:541, 546`).
- **Proof:** `bash docs/reviews/setlist-controller-62/repro/review-6-count-in-step-landing.sh` and `pnpm exec vitest run test/contract.test.ts test/fake-live-transport.test.ts`.

### 16. Comment hygiene — LOW (aggregated)
- `src/set-builder/main.ts:649` — "which give the planned loops the build writes." → "which give the planned loops, skips and jumps the build writes."
- `README.md:83` — "A build by song names reads no order and writes no loop." → "A build by song names reads no order and writes no planned loop, skip or jump."
- `docs/install.md:229` — "so the controller still sends its jump a tick before the start" → "so the controller still holds the start until Live reports the jump, or 250 ms pass"
- `src/contract/run.ts:566-568` — "A playing Live reports a hair past the locator, 16.004 and on, never the locator itself, so a Live that ignores the set still reads no." → "A Live that ignores the set reports from past the locator on, 16.004 and later, which the landing does not cover, so it still reads no."
- `test/contract.test.ts:433-436` — "The judgement of the set-time steps, fed the playhead reports real Live sent after the sends in the contract run of 2026-12-03" → note that only the two `yes` cases come from the real-Live run of 2026-12-03 and the `no`/`unobserved` cases are constructed for each rule.

## Needs Further Investigation
### A. Socket-bound unit tests, `pnpm test:e2e`, and `pnpm check:private` on the final merge `2e2fcb3`
This Antigravity run executed inside a no-network sandbox where `127.0.0.1` binds/connects return `EPERM`, macOS `say` produces 0 samples, and `~/.config/setlist-controller/private-terms.txt` is unreadable (`EPERM`). Confirm full `pnpm test`, `pnpm test:e2e`, and `node scripts/check-private-terms.mjs --range origin/main..HEAD` green outside the sandbox on `2e2fcb3` (or after fixing finding 1) before opening the PR.

### B. Open prior NFIs still carried on the branch
- Round 1 NFI A (`setlist-controller#112`, deferred to a later run per `docs/HANDOFF-setlist-controller-62.md`): a retargeted count-in mutes `GUIDE` for the rest of the count with no spoken cue.
- Round 3 NFI A: `e2e/browser-pages.spec.ts` (100-page test) timing under heavy CPU load.
- Round 4 F1 (`repro/review-4-lost-set-stops-at-shared-end.test.ts`): its preserved repro now fails on its setup assertion because `#97` round 2 (`99b7562`) changed Count in to wait for the landing report before sending `start` and `set`; confirm whether a lost `setSongTime` after `startCount()` still stops at a shared song End on real Live timing (if so, update the repro setup to deliver the landing report first).

## Reviewed and Dismissed
- `syncGuide()` not called inside clock timer callbacks (`forgetAskedLoop`, `startLostTimer`, `waitForStart`, `waitForLanding`): the three jump/count-in timers only run while Live is stopped (when `guideMuted()` is already `false`), and if `forgetAskedLoop` expires while Live is playing, Live's next `position` report (~100 ms later) calls `fromLive` → `syncGuide()` and restores `GUIDE` automatically.
- `tempoAt` in `src/set-builder/tempo.ts:12`: `findLastIndex(p => p.time <= beat)` always selects the last point at `beat`, so an instant tempo step returns the post-step BPM and `next.time > point.time` is guaranteed (no division by zero).
- `followPlannedLoop` + `followPlannedJump` + `loopPassCue` ordering in `fromLive` `case 'position'` (`playback-controller.ts:1246-1248`): on the wrap into a counted loop's last pass, `followPlannedLoop` runs first and turns the loop off, so `intended()` becomes `null`, allowing `followPlannedJump` to arm the planned leave and `loopPassCue` to skip firing a pass call.
- `withPlannedFlags` occurrence numbering on overlap songs (`src/set-builder/build-set.ts:190`): counting dropped sections in `itemsNamed` can write `@1` when a dropped later duplicate exists, which `set-parser.ts` still resolves to occurrence 1 identically.
- `readPcm` short `fmt ` chunk bounds (`src/set-builder/wav.ts:59`): throws a `RangeError` that `renderCues` catches and turns into a clean `{ ok: false, problem }` build failure, and `say`/`afconvert` always emit standard 16-byte `fmt ` chunks.
- `sayVoice()` (`src/set-builder/cue-voice.ts:26`) passing `text` without `--`: macOS `say` rejects `--` anyway, section names from `parseSet` do not begin with `-`, and any `say` failure is caught cleanly by `renderCues`.
- Latest `origin/main` merge `2e2fcb3` (`186080d`, PR #197): `git show --cc 2e2fcb3` is empty with zero conflict resolutions.
- Guide mute, spoken cues, planned loops, skips, and jumps not behind a `release_` flag: per `AGENTS.md`, epic `#62` is in flight on an epic branch and stays on the epic-branch flow until it lands.
- Commit author and committer addresses across `186080d..2e2fcb3`: every commit uses `139508085+nick-vogel@users.noreply.github.com` per `.claude/rules/public-repository.md`.
- `card-is-one-link` across modified UI files: no linked cards added or changed; `JumpTargets` and `TimelineView` use `<button>` elements for live playback controls.

## Minor / nits
- `src/set-builder/build-set.ts:171`: `clipShape(placed)` is evaluated unconditionally even when `spoken.cues` is empty (no `CUES` track); gating `if (spoken.cues.length > 0) placeCues(...)` avoids assuming a clip when no cues are rendered (all real MultiTracks songs have arrangement clips, so not a defect).
- `web/src/section-names.ts:36`: `nextAfter` passes `new Set()` for `spent` during a count-in; if Live played through a planned jump, stopped without leaving the song, and the leader then counts in to that same section, the count-in's `Next` line shows the planned jump target while the controller remembers it spent (very narrow edge case).
- `test/spoken-cues.test.ts` and `test/planned-jump.test.ts` helper `next(client, matches)` uses `client.received.indexOf(snapshot) >= start`: safe for distinct object references, clean.

## Test quality
New/modified test files audited statically across the branch (49 test files touched; base-oracle `git worktree add` not run per Antigravity non-worktree rule; 19 pure test files / 593 tests ran green in sandbox) · tautology shapes found: 1 literal constant assertion (`test/spoken-cue-slots.test.ts:19-21`, finding 7) · test-strength gaps: 3 carried from round 6 (`src/contract/run.ts:631,636`, `test/fake-live-transport.test.ts:227-247`, `test/contract.test.ts:450`, finding 15) · coverage gaps exposed by new defects: no test in `test/planned-jump.test.ts` pressed `Next` twice or in the last bar of a `>>>` section or cancelled `Next` with a restart (finding 1), no test toggled Live's loop on during `cueWait` (finding 2), no test checked a planned self-jump or early-end pickup in `connections.ts` (findings 3 and 5), and no build test checked colliding cue WAV filenames (finding 4).

## Before opening the PR
- **CI readiness:** `pnpm lint`, `pnpm typecheck`, `pnpm check:config`, and `pnpm build` all pass at HEAD `2e2fcb3`. Outside the sandbox, run `pnpm test`, `pnpm test:e2e`, and `node scripts/check-private-terms.mjs --range origin/main..HEAD` (plus `--stdin` on the PR title and body).
- **Commit hygiene:** Commit this doc and `docs/reviews/setlist-controller-62/repro/review-7-fresh-findings.test.ts` with subject `setlist-controller#62 pre-PR review 7`; nothing else untracked.
- **Likely reviewer asks:** Fix finding 1 (planned jump spent on send instead of landing); list the deferred LOWs and open follow-up tickets (`#111`, `#112`, `#113`) in the PR body, plus the manual AbletonOSC local patch and `CUES` track template steps in `docs/install.md`.

## Verdict
**Not ready** until finding 1 (MEDIUM) is fixed, and full `pnpm test`, `pnpm test:e2e`, and `pnpm check:private` are confirmed green outside the sandbox on `2e2fcb3` (or the remediated HEAD). Finding 1 is a concrete live-stage playback defect in a core `#63` feature (a planned jump `>>>` spent on send instead of landing causes double-`Next`, last-bar `Next`, or a cancelled `Next` to send Live to the wrong section or lose the planned jump). Zero CRITICAL or HIGH findings; findings 2–16 are all LOW and can either ride along or ship as follow-up tickets.

## Remediation, 2026-12-04
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `7cb6e54` setlist-controller#62 pre-PR review 7 finding 1: a planned jump is spent when it lands, not when it is sent | red→green: `pnpm exec vitest run test/planned-jump.test.ts` (4 new tests red at `b4b29af`: second Next before the downbeat, Next in the last bar after the plan sent the jump, a restart replacing the sent jump, a restart replacing the held Next) and `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro review-7` (3 `finding 1` cases red at `b4b29af`, green at `7cb6e54`); preserve suites `test/planned-jump.test.ts test/spoken-cues.test.ts test/guide-mute.test.ts test/propresenter.test.ts` 479/479 | 1 new (test cue set: why the song stops at its End); 2 existing comments rewritten so they stay true (`followPlannedJump`'s "spent once sent", `case 'next'`'s "so it is spent") | proved by execution (MEDIUM, proof executed, preserve suites green; no verify agent per triage) |
| 2 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 3 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 4 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 5 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 6 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 7 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 8 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 9 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 10 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 11 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 12 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 13 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 14 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 15 (LOW) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |
| 16 (LOW, comment hygiene) | not worked | n/a | n/a | deferred by design (eng-pipeline#34) |

Full checks at `7cb6e54`: `pnpm -s lint` pass, `pnpm -s typecheck` pass, `pnpm -s check:private` pass (and `--range origin/main..HEAD` pass), `pnpm -s test` 139 files, 4129 passed and 6 skipped, `pnpm -s test:e2e` 250 passed. Repro `review-7`: the 3 `finding 1` cases now pass; the 4 cases for deferred findings 2 to 5 still fail, as expected.

Where the fix departs from the recommended diff:
- `cueWait` carries no `spend` field. `followCue` and `case 'loop'` pass `waitingSpend` to `jumpTo`, the way they already pass `waitingLeaves`: while `cueWait` is set, `waitingSpend` is always the one its `cueJump` set, since only `cueJump` sets `cueWait`, and `jumpTo` and `clearJump` clear both.
- The recommended diff alone opened a new path, found by the line-by-line audit and proved by execution: leaving a lost planned jump unspent (Design intent) let `followPlannedJump`'s bar-after path send the jump again on the report that proved it lost. On a song whose last section carries the jump and whose End stops, that report lands on End within a bar of the last bar, so the controller sent Stop and then the jump again (`jumps` `[1, 1]` where `b4b29af` gave `[1]`). That path's own comment limits it to a report "with none in its last bar", so a report that proves a jump lost now sends none, as one that lands a jump already sends none (`jumpLost` beside `landing`). Pinned by `test/planned-jump.test.ts` "is not sent again when it is lost on the way to Live from the song's last section, which stops at End", which fails on the recommended diff and passes at `b4b29af` and `7cb6e54`. Side effect beyond finding 1: a lost tap from a planned-leave section's last bar onto End no longer gets the planned jump sent behind it either. At `b4b29af` it did, because a tap never spends.

### Known regressions, deferred
- None introduced by this round.

### Rework briefs
- None (no verify pass ran, so there was no rework).
