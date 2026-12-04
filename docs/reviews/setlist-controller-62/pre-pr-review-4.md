# Pre-PR review: setlist-controller#62 Guide and cues

**Branch:** `setlist-controller-62-guide-and-cues` vs `origin/main` (merge-base `17f0ccc`, "Merge pull request #92 from nick-vogel/setlist-controller-67-feature-flags-per-ticket-flow")
**Reviewed at:** HEAD `286f504` (setlist-controller#97 Count in starts from the count's first bar on real Live) + 0 files with uncommitted changes, 0 untracked files, 109 files total, +8355 / −745
**Delta under review:** since `789da18` (setlist-controller#62 E2E fix: WebKit stops loading pages after about 70 while the display is asleep), the HEAD that `pre-pr-review-3.md` reviewed. Since then: `5e51303` (pre-PR review 3, the doc only), `2075f7a` (a clean merge of `origin/main` at `17f0ccc`: feature flags, MIDI input and AGENTS.md, which reached `main` through their own reviewed PRs and are outside this branch's surface; `git show --cc 2075f7a` shows no conflict hunks), and `5e81ef5` / `286f504` (setlist-controller#97, merged with no change to the tree: `git diff 5e81ef5 286f504` is empty). The branch's own delta is `5e81ef5`: 19 files, +496 / −209 (`src/server/playback-controller.ts`, `src/server/live-bridge.ts`, `src/shared/abletonosc.ts`, `src/fake-live/fake-live.ts`, `src/contract/run.ts`, `src/contract/report.ts`, `docs/install.md`, two e2e specs and ten test files).
**Reviewed against:** `nick-vogel/setlist-controller#97` (its "Done when" list) and epic `#62` read with `gh`; `pre-pr-review-3.md` and its Approach decisions; the #97 lane's own review of the same commit (11 LOW, listed under "Carried from the lane review" below); `AGENTS.md`, `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`. Delta-scoped (no `--fresh`).
**Date:** 2026-12-03
**Reviewer:** 2 code-review agents + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Install | `pnpm install --frozen-lockfile` | up to date |
| Lint | `pnpm lint` | pass (exit 0); the new repro file passes `pnpm exec eslint` too |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Private terms | `node scripts/check-private-terms.mjs --range origin/main..HEAD` | pass (exit 0) |
| The delta's suites | `pnpm exec vitest run test/count-in.test.ts test/count-in-cues.test.ts test/count-in-change.test.ts test/count-in-loop.test.ts test/fake-live-transport.test.ts test/contract.test.ts test/eos.test.ts test/guide-mute.test.ts test/pre-service-check.test.ts test/spoken-cues.test.ts` | 478 of 478 pass (5-minute load 21, 1-minute 111). A finder's earlier run of six of these files failed `test/spoken-cues.test.ts:816` once and passed on rerun; that test is untouched by the delta and is a filed timing proposal from the #97 lane |
| Whole unit suite, build, e2e | not re-run here (1-minute load 111 on 14 cores). The #97 merge worker ran all five full checks green at `5e81ef5`, whose tree equals HEAD; gate 5 ran them green at `2075f7a` | green by record |
| Every other path that starts a stopped Live | finder A traced `play`, play from start, count-in to the top, planned and automatic transitions; `git grep setSongTime -- src` | only the `count-in` arm sends `set/current_song_time`; nothing else relied on a stopped set moving the start marker |
| The new stopped jump against the epic's followers | finder A traced spoken cues (`cues.ts:172`), the guide mute (`playback-controller.ts:975`), planned loops and jumps, `enteredCountOff`, `sendCountIn`, `lost`, a pending Stop, the metronome, a loop brace, song 2's clamp onto song 1's End beat | clean except finding 1: the jump's report and the landing are in the holder section, the same section the old stopped set reported |
| Finding 1 by execution | controller-input repro, `docs/reviews/setlist-controller-62/repro/review-4-lost-set-stops-at-shared-end.test.ts` | red at HEAD (`expected [ 'stop' ] to not include 'stop'`), its fake-order twin green; the recommended fix in a scratch worktree turns it green, and count-in, count-in-cues, count-in-change, count-in-loop and eos stay green (345 of 345) |
| Fake Live mutants | finder B, scratch worktree at HEAD, `test/fake-live-transport.test.ts` and `test/contract.test.ts` (27 tests) | old stopped-set behaviour: 4 red; a stopped set turning the loop off: 1 red; a set while playing ignored: 2 red. Every changed fake test can go red |
| The third new fake test's "only on a jump" | finder B scratch test: start marker on the Chorus, then `startPlaying(); setSongTime(24)` with no jump | plays from 24, so the fake does not need the jump (finding 2) |
| Contract step order on real Live | read `src/contract/run.ts` steps around the new one | each later step makes its own jump and starts from stopped; the new step stops and settles |
| `report.ts` against the fake | `test/contract.test.ts` asserts `| no | no |` and `| yes | yes |` | consistent; `docs/install.md`'s "seven behaviours" matches the seven `BEHAVIOURS` rows |
| Tautology audit of the delta's tests | the #97 lane's audit of this same commit: 71 tests, 71 red at `2075f7a`, plus a mutant dropping the landing check in `countLost` turning "holds the count-in through a report on the landing while playing" red | no tautology shapes; finding 2 is a name that claims more than the test proves |
| Em-dashes in shipped copy | `git diff 2075f7a 286f504 \| grep '^+.*—'` | none added |
| Real Live, AbletonOSC, Eos, ProPresenter | not run | guardrails. The real-Live contract run for #97's "Done when" item 4 is a filed proposal for Nick |

**Overall:** The #97 change does what its ticket asks: Count in from stopped now jumps to the locator of the section that holds the count's start, then sends the start and the set together, and the fake Live no longer lets a stopped set move the start marker. One new LOW: if the set is lost and Live reports the landing while playing, on a set where the song before ends on the next song's first locator, Live stops at that End. A second fake-Live test claims, in its name, that the jump is required, which neither the fake nor the contract row can show. Nothing blocks the PR.

## Approach decisions
- Carried forward from round 3, unchanged: the order's path check judges only the sections the built set holds; a view's current highlight sets its own text colour over a skipped section's grey; the path warning names the first entry the built song cannot play; a called-back skipped section is tested as "the same as any current section"; the overlap wiring is pinned in `test/set-builder-plan-order.test.ts`; the WebKit display-asleep hang is avoided with the launch wrapper, not a Playwright upgrade; the wrapper steps aside when WebKit is not installed.
- Count in from a stopped Live jumps to the locator of the section holding the count's start, then sends `start_playing` and `set/current_song_time` together with nothing between, and sends no set when the count starts on that locator (setlist-controller#97, mirroring #60's play from a parked bar).
- Before the count is reached, a playing report on the landing is no proof of a lost move (`countLost`); a lost stopped jump ends the count-in, as a lost set did before (#97 lane assumptions).
- This round: while a count-in has not reached its count, no report holds a song's End (`heldEnd`). The landing is a move Live makes for the start, not playback onto an End (finding 1).

## Prior-review closure
Round 3 (`pre-pr-review-3.md`, at `789da18`) confirmed 1 finding, LOW, and no remediation ran on it.
- **Fully fixed: 0.**
- **Partially fixed: 0.**
- **Untouched: 1.** Finding 1 (the lost `playwright install` hint on a Mac without WebKit): the delta does not touch `playwright.config.ts` or `e2e/webkit-without-window-animations.sh`. It stands as round 3 wrote it, as do round 3's Needs Further Investigation A, round 2's two LOWs and round 1's ten open LOWs (findings 3 to 12) and its Needs Further Investigation A; the delta touches none of their files.
- No prior MEDIUM or higher finding is open. No prior finding was resolved only by editing a comment or a doc.

## Confirmed Issues
### 1. A lost count-in set can stop Live at the End of the song before — LOW
- **Location:** `src/server/playback-controller.ts:1178` (with `endReached` at `:752-761` and `reachedEnd` at `:1088-1092`)
- **Attribution:** introduced by `5e81ef5`. Before it, a stopped Count in sent no jump, so a playing report on the landing could not happen; a lost set left Live playing from its old start marker. `git log -S'heldEnd = end'` shows the assignment itself is from the first public commit `adee302`; #97 makes it reachable from a count-in.
- **Real-world trigger:** all of these at once: Live stopped by hand in song 1's last bar; song 1's End set to stop; song 2's first locator (its Count Off) on song 1's End beat, the overlap shape `build-set` writes; a count that starts after that locator, so a set is sent; the set datagram lost (AbletonOSC on the same Mac over UDP); and real Live reporting the landing while playing with no stopped report of the jump first. The fake reports the jump while stopped first, and that order is safe. No observed user path: real Live's report order after a same-tick jump and start is unconfirmed, and localhost UDP loss is rare. Capped at LOW: raise to MEDIUM if the real-Live contract run shows a playing report on the jump's locator before any stopped report (`jump-then-start-and-set` row, its `positions`).

**Evidence**
```ts
const end = endReached(position, event.beats);
if (lost(event.beats, end) || countLost(event.beats)) clearJump();
const reached = reachedEnd(end);
...
} else if (waitingJump && playing && end) heldEnd = end;
```
**Failure mode** — Stopped at 14, Count in to song 2's Verse (36), 2 bars, so the sends are `jump 2`, `start`, `set 28`. Live reports playing, then 16: `endReached(14, 16)` reads it as playback onto song 1's End, and `heldEnd` becomes song 1. The set is lost, so the next report is 17: `endReached` returns `heldEnd`, `countLost(17)` clears the count-in (the recorded fate of a lost set), and `reachedEnd(song 1)`, now with no jump waiting, sends `stop`. Live stops in song 2's Count Off because of song 1's End toggle. Proved by the repro, red at HEAD.
**Recommended fix**
```diff
-          } else if (waitingJump && playing && end) heldEnd = end;
+          } else if (waitingJump && playing && end && !(countIn && !countIn.reached)) heldEnd = end;
```
**Remediation brief**
- **Design intent:** `heldEnd` keeps the End that playback carried the playhead onto while a jump waited, so that if the jump turns out lost, the stop at End still fires on the reports after it. A count-in that has not reached its count is a Live starting from stopped: its first reports are the start's landing and the set's move, never playback onto an End, so nothing it reports before reaching the count may hold an End. Once the count is reached, playback is real and the existing rule applies.
- **Full surface:** `src/server/playback-controller.ts:1178`, the only assignment of `heldEnd = end`. `endReached` (`:752`) and `reachedEnd` (`:1088`) need no change. Add the repro's two cases as a test in `test/count-in-cues.test.ts`, beside "holds the count-in through a report on the landing while playing", built on that file's controller stub.
- **Must preserve:** a tap's waiting jump while playing across an End still holds that End and stops there if the jump is lost (`test/transport.test.ts`, `test/jump.test.ts`); a count-in that has reached its count and plays over an End keeps today's behaviour (`test/count-in.test.ts`, `test/count-in-cues.test.ts`); the count-in still ends on a lost set, as recorded. Run `pnpm exec vitest run test/transport.test.ts test/jump.test.ts test/count-in.test.ts test/count-in-cues.test.ts test/count-in-change.test.ts test/count-in-loop.test.ts test/eos.test.ts`.
- **The fix's own failure:** when the count-in is later reached and a real End crossing follows, the guard is already off, so a lost jump there still stops at End. When the count-in is cleared before reaching (lost set), `heldEnd` stays null and Live plays on from the landing with no stop, which is the recorded lost-set outcome.
- **Do not touch:** the landing exemption in `countLost` (`:538`) and the no-set guard on a count that starts on its locator (`:1377`); both are recorded decisions (Approach decisions).
- **Proof:** `pnpm exec vitest run --root docs/reviews/setlist-controller-62/repro` from the repo root. `--root` is needed because `vitest.config.ts` includes only `test/**`. At HEAD: 1 failed, 1 passed; with the fix: 2 passed (both executed in this review).

### 2. A fake-Live test's name says the jump is required, and nothing shows it is — LOW
- **Location:** `test/fake-live-transport.test.ts:207`; `src/contract/run.ts:555-565`
- **Attribution:** introduced by `5e81ef5` (both the test and the contract step are new in it).
- **Real-world trigger:** a maintainer reading "plays from the sought bar only on a jump" trusts the fake to catch a Count in that drops the jump and keeps the start and the set; it would not. The count-in tests do assert the jump (`test/count-in.test.ts:222`, the e2e `JUMP` lists), so the controller is still pinned; this is a test-quality gap, LOW.

**Evidence**
```ts
it('plays from the sought bar only on a jump to its section while stopped, then start_playing and a set current_song_time in one tick', async () => {
  ...
  live.jump(CUE.verse);
  await live.barrier();
  live.startPlaying();
  live.setSongTime(24);
  expect(await live.playsFrom()).toBeCloseTo(24, 3);
```
**Failure mode** — Finder B's scratch test parked the start marker on the Chorus and sent `startPlaying(); setSongTime(24)` with no jump: the fake played from 24, so the test's second half passes without the jump, and its first half repeats the rule of the test at `:180`. In the contract run, `jumpWhileStoppedStep` already left the start marker on the Verse and `setTimeThenStartStep` does not move it, so the new step's `jump(CUE.verse)` moves the marker to where it already is, and a real-Live "yes" cannot tell whether the jump matters.
**Recommended fix** — Rename the fake test to the rule it proves ("plays from the set beat on start_playing and a set current_song_time in one tick") and drop its first half, which `:180` covers. In `jumpThenStartAndSetStep`, jump to the Chorus and settle before the jump to the Verse, so the row exercises a jump that moves the marker.
**Remediation brief**
- **Design intent:** the fake models real Live's start marker: a stopped jump moves it, a stopped set does not, and a set straight after `start_playing` moves playback at once. Same-tick quirks are not modelled (`src/fake-live/fake-live.ts:388-397`). The jump in Count in exists so `start_playing` begins in the count's own section rather than wherever the marker was; the fake cannot show an audible difference, so no fake test should claim the jump is required.
- **Full surface:** `test/fake-live-transport.test.ts:207-222`; `src/contract/run.ts:555-585` (`jumpThenStartAndSetStep`), whose comment at `:555-559` should match.
- **Must preserve:** the contract row label and its `fake: 'yes'` in `src/contract/report.ts`, and `test/contract.test.ts`'s `| yes | yes |`; the three mutants above still go red (`pnpm exec vitest run test/fake-live-transport.test.ts test/contract.test.ts`).
- **Proof:** none red by design (a rename and a contract-run reorder); check the renamed test still fails with the fake's set handler ignoring a set while playing, and that `test/contract.test.ts` passes.

### 3. Comment hygiene — LOW (aggregated)
- `src/fake-live/fake-live.ts:190-195` — "Whether a jump while playing moves the start marker is unconfirmed; here it does not." → add "nor whether a set while playing does; here it does not", since after a count-in the fake leaves the marker on the holder's locator.
- `docs/install.md:212` — the third of the seven behaviours ("a jump while stopped to the locator ... as Count in does from a bar that is no locator, `continue_playing` after a stop ...") runs into the list's separators → separate the seven behaviours with semicolons, and write "a count-in" as the rest of the paragraph does.

## Needs Further Investigation
### A. A second Count in press before Live reports the first start sends a jump to a Live that may already be playing — confirm with real Live's handling of a queued jump and a `start_playing`
The `count-in` arm returns only on `playing` (`src/server/playback-controller.ts:1345`), where `play` also refuses while `countIn || startSent` (`:1336`), and `web/src/CountInButton.tsx:29` enables the button on `!playing` alone. Finder A's probe showed a second press accepted with `starting` true, sending `jump`, `start`, `set` again. If real Live is already playing when the second `cue_point/jump` arrives, it quantizes it to the next bar line, the start and set move Live into the count, and the queued jump then fires a bar later at the holder's locator, which `countLost` ends the count-in on. Partly pre-existing: before #97 a second press sent a set and a start to a playing Live, which restarts from the start marker. To confirm: in the contract run, start Live, send `cue_point/jump`, `start_playing` and a set within one bar, and read whether the jump still lands. A confirmation makes the fix `if (playing || startSent) return;` in the `count-in` arm, mirroring `play`, plus the button disabled while `starting`.

### B. Round 3's Needs Further Investigation A stands
The hundred-page e2e test under heavy load; untouched by this delta.

## Reviewed and Dismissed
- The stopped jump's report or the landing firing a spoken cue, an Eos cue or a ProPresenter slide for the wrong section: both are in the holder section, the section the old stopped set reported; `cues.ts:172` stays silent while a count-in is held.
- The guide mute reacting to the count-in's jump: `guideMuted` needs Live playing and leaves out an unsent count-in (`:975`).
- Planned loops, planned jumps, loop-pass cues and `enteredCountOff` acting on the landing: all are blocked while `waitingJump` or `countIn` is held, a skipped or looped holder section included.
- `sendCountIn` firing on the landing: the landing is at or before the count start, at least a bar before the target.
- The holder being the target: the shortest count is one bar (`COUNT_IN_BARS` turns None into 1).
- Song 2's clamp jumping to song 1's End cue on the same beat: the holder lookup searches only the target song's sections.
- Something sent between the start and the set: `setMetronome` goes out before `start()`, and `server.ts` `waitForReport` only arms a timer.
- A pending Stop: `count-in` returns while it counts as playing; `forgetStop` clears it after the start.
- A loop braced on the section before the holder reading the landing as a wrap: only `wrapFrom` and `enteredCountOff` see it, and the held count-in suppresses both.
- `moveWhileStopped` dropping more than the start marker: it only ever set `startMarker` and reported the position; `stopPoint` and the brace are untouched, and "resumes at the stop point on continue_playing after a set current_song_time while stopped" still passes.
- The `setPosition` test hook still moving the start marker: its interface comment models a click on Live's timeline, not the OSC set.
- The contract step's judgement reading "no" on an early report at the landing: that would be an audible wrong start on stage, so the strict reading is right.
- The `?? first` holder fallback, the landing precedent and the other lane LOWs: already recorded, below.
- `test/spoken-cues.test.ts:816` failing once: untouched by the delta, a filed timing proposal from the #97 lane.

## Carried from the lane review
The #97 lane reviewed `5e81ef5` once and recorded 11 LOWs, none fixed and none repeated above: F1.1 the landing exemption's precedent claim; F1.2 a landing report after a report in the count ends the count-in; F1.3 no set when the count starts on the holder's locator (a recorded decision); F1.4 the new contract step duplicates #59's parked-seek step (filed proposal); F1.5 one contract test states three rules (`test/contract.test.ts:115`); F1.6 `jumpThenStartAndSetStep` repeats `setTimeThenStartStep`'s observation block; F1.7 `countingIn` copies `controller()`'s stub in `test/count-in-cues.test.ts`; F1.8 the Live 12.4.16 set fact restated in six comments; F1.9 "while stopped neither start plays from it" at `src/server/playback-controller.ts:91`; F1.10 bare cue numbers in new assertions; F1.11 the dead `?? first` fallback at `:1371`.

## Minor / nits
- `src/server/server.ts:221` keeps `(beats) => live.setSongTime(beats)` where the delta renamed the parameter to `beat` in `live-bridge.ts` and `playback-controller.ts`.
- `test/fake-live-transport.test.ts:179-180` has no blank line between `});` and the next `it(`.

## Test quality
Tests changed in the delta: the #97 lane audited 71, all red at `2075f7a`; finder B's three fake mutants each turn at least one changed test red · tautology shapes found: 0 · one test name claims more than it proves (finding 2) · missing coverage: the playing-first landing on a shared End (finding 1's repro).

## Before opening the PR
- **CI readiness:** lint, typecheck and private terms pass at HEAD; the delta's ten suites pass; the full five checks are green by the #97 merge worker's record at a tree equal to HEAD. Run `node scripts/check-private-terms.mjs --range origin/main..HEAD` again after any further commit, and `--stdin` on the PR title and body.
- **Commit hygiene:** commit this doc and its repro; nothing to drop.
- **Likely reviewer asks:** the real-Live contract run for #97 (filed proposal, the `jump-then-start-and-set` and `set-time-then-start` rows), which also settles finding 1's cap and Needs Further Investigation A; round 1's notes stand (the AbletonOSC local patch and the CUES track as manual steps in `docs/install.md`, the deferred proposals and the open LOWs in the PR body).

## Verdict
Ready with follow-ups. The delta has zero CRITICAL, HIGH or MEDIUM findings: two new LOWs and one comment-hygiene LOW, beside the lane's eleven LOWs on the same commit. Finding 1 is a one-line guard and can ride along; finding 2 and the comment entries can ship as follow-ups. The branch stays converged: rounds 2 to 4 confirmed 2, 1 and 3 LOWs, none in a subsystem rewritten in response to a review.
