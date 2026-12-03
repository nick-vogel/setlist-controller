# Pre-PR review: setlist-controller#62 Guide and cues

**Branch:** `setlist-controller-62-guide-and-cues` vs `origin/main` (merge-base `ad71c53`, "Merge pull request #52 from nick-vogel/merge-rules-reinstall-app")
**Reviewed at:** HEAD `0e715a4` (setlist-controller#63 Automatic transitions and skipped sections from locator flags) + 0 files with uncommitted changes, 0 untracked files, 101 files total, +7368 / −736
**Reviewed against:** epic `nick-vogel/setlist-controller#62` and its sub-issues #63 (open, built here), #64 and #65 (open, not built here); the archive specs `nick-vogel/setlist-controller-archive#582`, `#583`, `#584`, `#596` that the port commit carries; `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, ADRs or plan docs. Run with `--fresh`.
**Date:** 2026-12-02
**Reviewer:** 3 code-review agents + 1 tautology-audit agent + verify pass

The branch is a port. `1d7c9c2` carries archive #596, #582, #584 and #583 as one commit, `753a7e4` carries archive #585 (this repo's #63) without the early-slide chain, `2e0a63a` fixes two new-repo tests, and `ef090f6` / `0e715a4` land #63. Each archive ticket was reviewed until it converged in the archive, so this review aimed at three things the per-ticket reviews could not see: the port's conflict resolutions, new-repo code the epic must now reach, and interactions across the five tickets. The proposals the epic's runs already filed (`.epic-loop/tickets/*/proposals.md`, `.epic-loop/port/proposals.md`) were treated as known and are not reported again.

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin`; `git diff --name-only ad71c53 HEAD -- package.json pnpm-lock.yaml` | present; lockfile and manifest unchanged by the branch |
| Lint | `pnpm lint` | pass (exit 0) |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Private terms | `pnpm check:private`; `node scripts/check-private-terms.mjs --range origin/main..HEAD` (list present) | both pass (exit 0) |
| Em-dashes in shipped copy | `git diff ad71c53 HEAD -- web/ docs/ README.md src/ \| grep '^+.*—'` | none added |
| Unit and integration suites, build, e2e | not re-run here (5-minute load 14 to 20 on 14 cores). The #63 merge worker ran `pnpm lint`, `pnpm typecheck`, `pnpm build` and `pnpm test` green at `ef090f6`, and `pnpm test:e2e` was counted green by Nick after `messages.spec.ts` and `setup.spec.ts` passed 46 of 46 alone on 3 runs. `git rev-parse ef090f6^{tree} 0e715a4^{tree}` gives the same tree `79075a0` | green at the same tree, by the run's record |
| Targeted suites | `pnpm exec vitest run test/plan-order.test.ts test/cue-voice.test.ts test/name-rule.test.ts test/set-builder-plan-order.test.ts test/set-builder-cues.test.ts` | 64 of 64 pass |
| Port fidelity | scratch worktree at `ad71c53`, `git cherry-pick --no-commit $(git commit-tree 38b7802^{tree} -p 74f2edc -m port-source)`, then `git diff --cached 0e715a4` (removed after) | 24 files conflict mechanically; every resolution read against both sides and keeps both intents (Safe Mode, start wait, metronome, power, durations, `--skip` plan numbers, pitch shift, synthetic fixtures; cues, mute, loops, skips, count-in). 15 non-conflict differences are the adaptations `.epic-loop/port/assumptions.md` lists (`cuesTrack: 'found'` literals, Safe Mode off in cross-song tests, the Timeline loop line and jump badge, `section-names.ts`) |
| New-repo surfaces the epic must reach | read Play, Play from start, Count in, Stop, the End-toggle stop, Next and Previous, Safe Mode, the metronome, the Timeline, the stage status line and Setup at HEAD | all go through the cue, mute and planned-jump logic; findings 2, 5, 6 and 7 are view gaps |
| Finding 1 | `node --test docs/reviews/setlist-controller-62/repro/review-1-overlap-drops-skips.mjs` | red at `0e715a4`: 1 of 2 fail, `warnings` is `[{ kind: 'path', entry: 'Chorus' }]` |
| Finding 2 | WCAG contrast computed for `#8a8a8a` on `#2f6fd6` (`web/src/styles.css:126-129`, `:717-719`) | 1.39:1; grey on the plain row `#2a2a2a` is 4.16:1; `#fff` on the blue is 4.81:1 |
| Findings 3 and 4 | throwaway scripts in the scratchpad that drive `src/server/playback-controller.ts` with a stub clock and stub outputs, no ports | outputs quoted in each finding; not preserved, both LOW |
| Tautology audit | scratch worktree at `ad71c53`, the 49 added and modified test files copied in from HEAD, `pnpm exec vitest run <files> --maxWorkers=4` at 5-minute load 13.1 (removed after) | 5 files red on import, 1771 tests run, 1489 pass at base; 6 added tests green at base, none a prior finding's proof (`git log -S` over `74f2edc..38b7802`); 4 need a stronger assertion (finding 10) |
| Live, AbletonOSC, Eos, ProPresenter | not run | guardrails: no real Live, Eos or ProPresenter; what Live does with a clip fire while stopped stays unconfirmed (finding 3) |

**Overall:** The port is faithful: every conflict keeps both sides, and the new repo's Safe Mode, metronome, Timeline and stage status line all reach the epic's features. Two MEDIUM defects should be fixed before the PR opens: an overlap song whose order leaves out its Ending loses every planned skip to a false path warning, and a skipped section a leader calls back is nearly unreadable while it plays (grey on the blue current highlight). The other ten findings are LOW and can ride along or become follow-up tickets.

## Approach decisions
- The order's path check (`plannedFlags`) judges only the sections the built set holds. An overlap drops a song's Ending and every locator after it (`writtenLocators`, `src/set-builder/write-set.ts:410-414`), so the held sections are a prefix, and an order that ends inside the dropped part plays as the held part does (finding 1).
- A view's current highlight sets its own text colour over a skipped section's grey, as the Timeline's `.timeline-section.current` already does after `.timeline-section.skipped` (`web/src/styles.css:1893-1902`, finding 2).
- The order's path warning (remediation, finding 1 and its rework) names the first entry the built song cannot play: the held part's steps are checked first with `firstUnplayed`, a path that plays on past them names the first entry in the dropped part (`firstUnplayed`'s `after`), an order that comes back from the dropped part names that entry, and an order whose first step is already dropped names its first entry, since the built song holds none of it.
- A called-back skipped section's colour is tested as "the same as any current section" in each view, not against a contrast floor: the current highlight's own `#eee` on `#2f6fd6` is 4.15:1 at the base, filed as a proposal in `.epic-loop/stage2/proposals.md` (remediation, finding 2).

## Confirmed Issues
### 1. An overlap song whose order leaves out its Ending loses every planned skip, with a false path warning — MEDIUM
- **Location:** `src/set-builder/plan-order.ts:106-110`
- **Attribution:** introduced. `plan-order.ts` does not exist at `ad71c53` (`git show ad71c53:src/set-builder/plan-order.ts` fails); `git log -S'const held = sections.map' ad71c53..HEAD` gives `753a7e4` (setlist-controller#63 Port the skips and transitions work, without the early slide), byte-identical to archive `38b7802`.
- **Real-world trigger:** a song followed by an overlap (a plan item note `overlap`), whose Planning Center order leaves out the Ending, as many orders do, and skips a section, for example `Intro, Verse, Chorus` on a song with a Pre Chorus. `build-set --plan` prints a path warning and writes no skip, so on Sunday playback plays the Pre Chorus the order dropped. The build-set skill does not relay the path warning yet (a filed proposal), so the warning is easy to miss.

**Evidence**
```ts
const held = sections.map((_, index) => (dropped.has(index) ? {} : (flags.get(index) ?? {})));
const path = playedPath(held.map(({ loop, ...rest }) => ({ ...rest, ...(loop && { plannedLoop: loop }) })));
const unplayed = !countOff && held[0]?.skip ? walk.steps[0]?.entry : firstUnplayed(walk.steps, path, held);
if (unplayed === undefined) return { flags: new Map([...flags].toSorted(([a], [b]) => a - b)), warnings };
return { flags: loopsOnly, warnings: [...warnings, { kind: 'path', entry: unplayed }] };
```
**Failure mode** — Sections `Intro, Verse, Pre Chorus, Chorus, Ending, Tag`, order `Intro, Verse, Chorus`, `dropped {4, 5}`. The walk skips 2 (passed over) and 4 and 5 (after the last entry). `held` clears the flags of 4 and 5, so `playedPath` plays `0, 1, 3, 4, 5`, sections the built set does not hold. `firstUnplayed` runs off the end of the steps at 4 and returns `Chorus`, and the song falls back to loops only: the real skip on the Pre Chorus is lost. With no overlap the same order gives skips on 2, 4 and 5 and no warning. Proved by `repro/review-1-overlap-drops-skips.mjs`, red at HEAD.
**Recommended fix**
```diff
-  const held = sections.map((_, index) => (dropped.has(index) ? {} : (flags.get(index) ?? {})));
+  const firstDropped = sections.findIndex((_, index) => dropped.has(index));
+  const heldCount = firstDropped === -1 ? sections.length : firstDropped;
+  const held = sections.slice(0, heldCount).map((_, index) => flags.get(index) ?? {});
+  const tail = walk.steps.findIndex((step) => step.section >= heldCount);
+  const returns = tail !== -1 && walk.steps.slice(tail).some((step) => step.section < heldCount);
+  const steps = tail === -1 || returns ? walk.steps : walk.steps.slice(0, tail);
   const path = playedPath(held.map(({ loop, ...rest }) => ({ ...rest, ...(loop && { plannedLoop: loop }) })));
-  const unplayed = !countOff && held[0]?.skip ? walk.steps[0]?.entry : firstUnplayed(walk.steps, path, held);
+  const unplayed =
+    !countOff && held[0]?.skip ? walk.steps[0]?.entry
+    : returns ? walk.steps[tail]?.entry
+    : steps.length === 0 ? walk.steps[0]?.entry
+    : firstUnplayed(steps, path, held);
```
**Remediation brief**
- **Design intent:** `plannedFlags` writes skips and jumps only when the flags replay the walk's order exactly in the set as built; otherwise the song keeps its loops and gets one path warning. An overlap hands the song off at its Ending, so the built song is the prefix of sections before the first dropped one. An order that reaches the dropped part and stays there is played as far as the hand-off; an order that comes back from the dropped part to a held section (a step back from the Ending) cannot be played and still warns.
- **Full surface:** `src/set-builder/plan-order.ts:106-108` (the check), and its doc comment at `:74-80`, which says "with the flags of the sections the built set drops left out" and should say the check stops at the first dropped section. The caller `src/set-builder/build-set.ts:235-242` already skips flags on dropped sections; no change there.
- **Must preserve:** the first-section rule with no Count Off (`!countOff && held[0]?.skip`, `test/plan-order.test.ts:255-266`); the open-loop runs in `firstUnplayed`; the "falls back when it needed one" intent of `test/plan-order.test.ts:268-275`, whose first expectation changes on purpose: order `Verse, Chorus, Ending` with `dropped {2, 3}` now gives `{ flags: new Map([[3, { skip: true }]]), warnings: [] }`, since the built song plays Verse then Chorus and hands off. Add beside it a case that still needs the fallback: order `Verse, Chorus, Ending, Chorus` with `dropped {2, 3}` gives `{ flags: new Map(), warnings: [{ kind: 'path', entry: 'Ending' }] }`. Keep `test/set-builder-plan-order.test.ts:90` ("writes no flag on a section an overlap drops") green.
- **Do not touch:** the fallback's all-or-nothing shape (dropping every skip on a real path failure) is the filed proposal from archive #585 review 7, finding 1; out of scope here.
- **Proof:** `node --test docs/reviews/setlist-controller-62/repro/review-1-overlap-drops-skips.mjs` is red now and must pass; then `pnpm exec vitest run test/plan-order.test.ts test/set-builder-plan-order.test.ts test/set-builder-plan.test.ts`. Move the repro's second case into `test/plan-order.test.ts` as the regression test.

### 2. A skipped section that a leader calls back shows its name grey on the blue current highlight, at 1.39:1 — MEDIUM
- **Location:** `web/src/styles.css:268-273`, against `:126-129` and `:717-719`
- **Attribution:** introduced. `git log -S'.jump-target.skipped' ad71c53..HEAD` gives `753a7e4`; the rule is in archive `38b7802` too.
- **Real-world trigger:** the leader taps a skipped section to call it back, which #63 keeps tappable on purpose. While it plays, the setlist row, the leader's tap target and the chart view block for it are blue with grey text. Capped at MEDIUM: a display defect.

**Evidence**
```css
.sections li.current,
.chart-block.current {
  background: #2f6fd6;
}
/* A section playback passes over shows grey, and stays tappable. */
.sections li.skipped,
.chart-block.skipped,
.jump-target.skipped {
  color: #8a8a8a;
}
```
**Failure mode** — `sectionState` (`web/src/section-state.ts:21`) gives a called-back skipped section both `current` and `skipped`. Neither `.current` rule sets a text colour, so the grey stays: `#8a8a8a` on `#2f6fd6` is 1.39:1 (computed with the WCAG relative-luminance formula). The name of the section the band is playing is close to unreadable from the stage for as long as it plays.
**Recommended fix**
```diff
 .sections li.skipped,
 .chart-block.skipped,
 .jump-target.skipped {
   color: #8a8a8a;
 }
+
+.sections li.current.skipped,
+.chart-block.current.skipped,
+.jump-target.current.skipped {
+  color: inherit;
+}
```
**Remediation brief**
- **Design intent:** grey says "playback passes over this"; the blue current highlight says "this is playing". When both hold, the playing state wins, as the Timeline already does (`.timeline-section.current` sets `color: #fff` after `.timeline-section.skipped`, `web/src/styles.css:1893-1902`). `inherit` gives each view its normal text colour (`.jump-target` already has `color: inherit`).
- **Full surface:** `web/src/styles.css:268-273` (the three skipped selectors) and the new rule after it. The Timeline needs no change.
- **Must preserve:** a skipped section that is not current stays `#8a8a8a`, pinned by `test/pages.test.ts:3117-3123` ("shows a skipped section grey in the setlist, the tap targets and the chart view, and its marks"); the `.section-mark` border at `currentColor`.
- **Do not touch:** the Timeline's own skipped and current rules.
- **Proof:** add to `test/pages.test.ts` beside `:3117` a test that resolves `stylesheet.value([...item.slice(0, -1), { tag: 'li', classes: ['current', 'skipped'] }], 'color')` (and the tap-target and chart-block paths with `current` added) and asserts it is not `#8a8a8a`; red now, green after. Then `pnpm exec vitest run test/pages.test.ts`.

### 3. A spoken cue is fired after Stop has gone to Live, before Live reports the stop — LOW
- **Location:** `src/server/playback-controller.ts:861`, and the same `playing`-only guard in the loop-pass call (`loopPassCue`, near `:930`) and the planned call (`followPlannedJump`, near `:1054`)
- **Attribution:** introduced (archive #582 code, in `1d7c9c2`). Raised in the archive as #582 review 6, finding 7, LOW and unverified; this review executed it.
- **Real-world trigger:** the leader presses Stop and, before Live's stop report arrives, taps a section that leaves the file order; or a position report already in flight when Stop is sent lands in a planned call's bar. **LOW, capped: upgrade to MEDIUM if Live starts its transport when a Session clip is fired while stopped**, which would restart Live right after Stop. Check in a real Live with a test set, never on Sunday's set.

**Evidence**
```ts
const cueJump = (address: SectionAddress, section: Section, planCalled: SectionAddress | null = null) => {
  if (!playing || position === null || countIn || (waitingJump !== null && barLine !== null)) return false;
```
**Failure mode** — connected, playing in Verse 1, `command({ kind: 'stop' })`, then a jump to section 4: outputs `stopPlaying()`, `fireCue(2,3)`, `muteGuide(0,true)`. `playing` stays true until Live reports the stop, and `stopWait` (`:217`, set at `:469`) is not checked. The held jump itself is refused later (`sendTarget` checks `stopWait`), so only the call and the mute go out.
**Recommended fix** — treat a stop sent and not yet reported as stopped in every call path: `if (!playing || stopWait !== null || position === null || countIn || (waitingJump !== null && barLine !== null)) return false;` in `cueJump`, and an early return on `stopWait !== null` in `loopPassCue` and `followPlannedJump`.
**Remediation brief**
- **Design intent:** a call belongs to a jump or a pass that will happen. Once Stop is sent, none will, so no call fires and the guide does not mute. The precedent is `play-from-start`, which treats `stopWait !== null` as stopped (`:412`, `:1319`).
- **Full surface:** `cueJump` (`:860-861`), `loopPassCue` (around `:930-942`), `followPlannedJump` (around `:1050-1062`), and the fake Live comment at `src/fake-live/fake-live.ts:250` ("the controller never sends one"), which becomes true with the fix.
- **Must preserve:** every test in `test/spoken-cues.test.ts`, `test/planned-jump.test.ts` and `test/planned-loop.test.ts`; the End toggle's `askStop` path; count-in's own `stopWait` rule at `:787`.
- **Proof:** a new test in `test/spoken-cues.test.ts`: playing, send `stop`, then a jump that leaves the file order before the fake Live reports the stop; assert no `/live/clip_slot/fire` and no GUIDE mute. Red now, green after.

### 4. A command that is accepted and then ignored clears the planned call, so it fires a second time over the landing bar — LOW
- **Location:** `src/server/playback-controller.ts:1291`, with the early returns at `:1296` (jump to an unknown section), `:1331` (Play while playing) and `:1340` (Count in while playing)
- **Attribution:** introduced (archive #585 code; `KEEPS_PLANNED_CALL` came with the port in `753a7e4`, which added `set-safe-mode` and `set-metronome` to it correctly).
- **Real-world trigger:** Play and Count in are disabled while Live plays, so it takes a stale page or a second client sending one in a planned call's window. LOW: no plausible single-page user path.

**Evidence**
```ts
const planCalled = plannedCued;
if (!KEEPS_PLANNED_CALL.has(command.kind)) plannedCued = null;
switch (command.kind) {
```
**Failure mode** — a Verse (12 to 28) whose planned next passes over a `+SKIP` Chorus: the report at 20.5 fires the call (`fireCue(2,3)`); a `play` command at 23.9 is ignored by `if (playing || countIn || startSent) return;` but has cleared `plannedCued`, so the report at 24.2 gives `fireCue(2,3)`, `jump(4)`, `muteGuide(0,true)`. Live relaunches the call on the landing downbeat, and the band hears it twice. Without the ignored command the report at 24.2 gives only `jump(4)`, `muteGuide(0,true)`.
**Recommended fix** — clear the planned call only when the command acts: restore `plannedCued = planCalled` before each early `return` at `:1296`, `:1331` and `:1340`.
**Remediation brief**
- **Design intent:** a leader's command in place of the plan spends the fired call, so the window fires one again should the playhead come back; a command that changes nothing replaces nothing, the rule the comment at `:1286-1289` states for refused commands.
- **Full surface:** the three early returns above; check `next` (`:1413`) and `previous` (`:1439`) for a no-section return of the same shape.
- **Must preserve:** `KEEPS_PLANNED_CALL` (`:1545-1552`); Safe Mode's refusal before the clear (`:1285`); the tap-on-a-skipped-section tests in `test/planned-jump.test.ts`.
- **Proof:** a test in `test/planned-jump.test.ts` that sends `play` while playing between the call's fire and the last bar, then counts `/live/clip_slot/fire` messages: one now is two, and must be one.

### 5. The Skip and "to <section>" marks join the section name with no space, in the text and the tap target's accessible name — LOW
- **Location:** `web/src/App.tsx:487-492`, `web/src/JumpTargets.tsx:49-54`, `web/src/ChartView.tsx:167-173`
- **Attribution:** introduced (`git log -S'className="section-mark"' ad71c53..HEAD` gives `753a7e4`; same JSX in archive `38b7802`).
- **Real-world trigger:** a screen reader or the browser's text of a tap target reads "Verse 2Skip" and "Bridgeto Chorus". The stage pages are read by eye, so LOW.

**Evidence**
```tsx
{section.name}
{marksOf(song.sections, index).map((mark) => (
  <span key={mark} className="section-mark">
```
**Failure mode** — JSX drops the line break between the two expressions, so the markup is `Verse 2<span class="section-mark">Skip</span>`; the `margin-left` separates them only visually. `test/pages.test.ts`'s `text()` helper replaces every tag with a space, so its `'Verse 2 Skip'` and `'Bridge to Chorus'` expectations (`:3100`, `:3108-3111`) pass on markup that has no space.
**Recommended fix** — render `{' '}` before each mark span in all three views.
**Remediation brief**
- **Design intent:** the mark is a word after the name, for the eye and for assistive tech.
- **Full surface:** the three sites above. The Timeline is finding 6.
- **Must preserve:** the marks' order and the `.section-mark` styling; the tests at `test/pages.test.ts:3097-3115`.
- **Proof:** assert on the raw text with tags removed to nothing (`markup.replace(/<[^>]*>/g, '')`) containing `Verse 2 Skip` in `test/pages.test.ts`; red now.

### 6. The Timeline section button's accessible name leaves out its Skip and "to <section>" badges — LOW
- **Location:** `web/src/TimelineView.tsx:403`, badges at `:423-424`
- **Attribution:** pre-existing, exposed for the Skip badge (it is in `ad71c53`), introduced for the jump badge: `git log -S'timeline-section-badge jump' ad71c53..HEAD` gives `753a7e4`, a port adaptation the mechanical merge does not have.
- **Real-world trigger:** a screen reader on the Timeline hears "Bridge, <title>" with no skip or jump. LOW.

**Evidence**
```tsx
aria-label={`${block.name}, ${title}`}
```
**Failure mode** — `aria-label` replaces the button's content as its name, so the badges never reach the name.
**Recommended fix** — build the label from the same marks: `` aria-label={`${block.name}${block.skipped ? ', Skip' : ''}${jumpTo !== undefined ? `, to ${jumpTo}` : ''}, ${title}`} ``.
**Remediation brief**
- **Design intent:** the name says what the eye sees on the button.
- **Full surface:** `web/src/TimelineView.tsx:403`; `:377-379` (`jumpTo`) is the jump target's name.
- **Must preserve:** `test/timeline.test.ts` and `e2e/timeline.spec.ts` lookups by name; update any `getByRole(..., { name })` that the longer name changes.
- **Proof:** a `test/timeline.test.ts` case asserting the skipped block's `aria-label` contains `Skip` and the jumping block's contains `to Chorus`; red now.

### 7. Nothing tests that the chart view shows a skipped section grey with its marks — LOW
- **Location:** `web/src/ChartView.tsx:160`, `:167-173`
- **Attribution:** introduced (archive #585 code, in `753a7e4`).
- **Real-world trigger:** none today; a later edit that stops passing the block to `sectionState` or drops the marks goes unnoticed. LOW.

**Evidence** — `test/chart-blocks.test.ts` checks the block data (`skip`, `jump`); `test/pages.test.ts:3117-3123` checks only the stylesheet; `git grep -n "chart-block[^s]*skipped\|section-mark" test/` finds no render of `ChartView` with a flagged set.
**Failure mode** — a regression in the chart view's skipped class or marks stays green.
**Recommended fix** — render the chart page for a part on `FLAGGED_SET` in `test/pages.test.ts` and assert the Verse 2 block's `skipped` class and its `Skip` mark, as the setlist and tap-target tests at `:3097-3115` do.
**Remediation brief**
- **Design intent:** every page that shows sections shows the skip (the #63 spec).
- **Full surface:** `test/pages.test.ts` only.
- **Must preserve:** the existing chart-view tests.
- **Proof:** the new test goes red when `ChartView.tsx:160` passes `undefined` for the block.

### 8. A `loop <name>` note does not match order entries with a number, though it matches those sections in file order — LOW
- **Location:** `src/set-builder/plan-order.ts:151-153`
- **Attribution:** introduced (archive #584 code, byte-identical in `1d7c9c2`).
- **Real-world trigger:** a note `loop Chorus` on a song whose order names `Chorus 1, Chorus 2`. LOW: the build prints a `note` warning, and the Loop button still covers it live.

**Evidence**
```ts
const flagged = steps
  ? steps.filter((step) => sameName(step.entry, name)).map((step) => step.section)
  : sections.flatMap((section, index) => (orderNameMatches(name, section) ? [index] : []));
```
**Failure mode** — sections `Verse, Chorus 1, Chorus 2`, order `Verse, Chorus 1, Chorus 2`, note `loop Chorus`: no flag and a `note` warning. With an empty order the same note flags both Choruses open (executed by the finder against the module).
**Recommended fix** — `steps.filter((step) => orderNameMatches(name, sections[step.section] ?? '')).map((step) => step.section)`, so the note names sections by the build's own name rule in both branches.
**Remediation brief**
- **Design intent:** a loop note names sections by the build's order name rule (`Chorus` names `Chorus 1` and `Chorus 2`), whether or not the song has an order.
- **Full surface:** `src/set-builder/plan-order.ts:151-153`.
- **Must preserve:** a note matching an entry written exactly; the `note` warning when nothing matches; open replacing a count.
- **Proof:** a `test/plan-order.test.ts` case with the inputs above, asserting both Choruses open and no warning.

### 9. A loop note naming a section the overlap drops writes nothing and warns of nothing — LOW
- **Location:** `src/set-builder/plan-order.ts:154`, `src/set-builder/build-set.ts:242`
- **Attribution:** introduced (archive #584 code).
- **Real-world trigger:** `loop Ending` on a song that overlaps into the next. LOW: rare, and the overlap makes the loop meaningless anyway.

**Evidence** — `plannedLoops` flags index 2 for `loop Ending` and adds no warning; `withPlannedFlags` then drops it (`if (!locator || dropped.has(index)) continue;`). `test/set-builder-plan-order.test.ts:90` passes `loop Ending` and asserts only on the written loops. The README promises a warning for "a loop note that names no section the song plays".
**Failure mode** — sections `Verse, Outro, Ending`, `dropped {2}`, note `loop Ending`: flags `{2: open}`, warnings `[]`, and nothing is written.
**Recommended fix** — pass `dropped` into `plannedLoops` and count a note's sections without the dropped ones before the `flagged.length === 0` warning.
**Remediation brief**
- **Design intent:** a note that loops nothing in the built set is a `note` warning.
- **Full surface:** `plannedLoops` (`:133-157`) and its call at `:95`.
- **Must preserve:** `test/set-builder-plan-order.test.ts:90`'s written loops (`1 - Outro +LOOP`); add the warning assertion to it.
- **Proof:** that test asserting `orderWarnings` holds `{ kind: 'note', name: 'Ending' }`; red now.

### 10. Four added tests are green at the base because they only assert that something does not happen — LOW
- **Location:** `test/fake-live-clip-slot.test.ts:160`, `test/pages.test.ts:573`, `test/planned-loop.test.ts:264`, `test/set-builder-plan-order.test.ts:101`
- **Attribution:** introduced; none is a prior finding's proof (`git log -S` over `74f2edc..38b7802` finds only the commits that added them).
- **Real-world trigger:** none; each claims coverage it cannot lose. LOW, since a positive test beside each covers the feature.

**Evidence** — run at `ad71c53` with the branch's test files copied in, each passes: the base fake Live answers no `is_playing` at all; the base Setup page has no CUES warning; the base never braces a loop; the base ignores orders.
**Failure mode** — each would stay green if its feature were removed.
**Recommended fix** — give each a positive half in the same test: `is_playing` answered for CUES track 2 slot 0, then none for track 7; the `cuesTrack: 'missing'` case renders the warning; the run goes on into the flagged Chorus and the brace arrives; the order adds `loop Chorus` and `flagged(root)` equals `['1 - Chorus +LOOP']` only.
**Remediation brief**
- **Design intent:** `tests-can-go-red`: each test fails at the base.
- **Full surface:** the four tests above.
- **Must preserve:** `test/fake-live-transport.test.ts:147` and `test/set-builder-cues.test.ts:274` are also green at base and stay as they are: one pins a fake capability count-in uses, the other a deliberate no-CUES compatibility guard.
- **Proof:** copy each strengthened file into a scratch worktree at `ad71c53` and run it: each named test is red.

### 11. Exact-markup and repeated copy assertions in the new view tests — LOW
- **Location:** `test/timeline.test.ts:271`, `test/pages.test.ts:2353-2354`, `test/pages.test.ts:559-569` with `e2e/setup.spec.ts:29-38`
- **Attribution:** introduced; `timeline.test.ts:271` is a port adaptation (`753a7e4`), the others came from the archive.
- **Real-world trigger:** none; a markup change with no behaviour change turns them red. LOW.

**Evidence**
```ts
expect(sectionButton(2)).toContain('<span class="timeline-section-badge jump">to Chorus</span>');
expect(strip(page('Keys', { loop: { ...loop, left: 2 } }))).toBe('<span class="chart-strip-loop">Loop, 2 more passes</span>');
```
**Failure mode** — `tests-state-a-rule` deletes exact HTML strings; the no-CUES warning sentence is asserted word for word in both the unit and the e2e test, one rule in two places.
**Recommended fix** — assert the badge's and the strip's text through the parsed fragment; keep the no-CUES sentence in `test/pages.test.ts` and let `e2e/setup.spec.ts` check that a line naming CUES follows the locator warnings.
**Remediation brief**
- **Design intent:** the rule is "the badge says where the jump goes" and "the strip says the passes left".
- **Full surface:** the three sites above. The chart-strip shape at `test/pages.test.ts:2347` predates the branch and is left alone.
- **Must preserve:** what each test observes (the badge, the passes left, the warning's place in the list).
- **Proof:** the rewritten tests stay green and go red when the badge text or the passes left change.

### 12. Comment hygiene — LOW (aggregated)
- `src/fake-live/fake-live.ts:250` — "and the controller never sends one" → true only once finding 3 is fixed; until then "the controller sends one only between a Stop and Live's report of it".
- `src/set-builder/main.ts:998`, `src/set-builder/main.ts:74`, `README.md:83` — "so it plays in file order with no planned loop, skip or jump" → "with no counted loop, skip or jump": a loop note's open loop is still written (`plan-order.ts:65-66` already says it this way).
- `web/src/ChartStrip.tsx:7`, `web/src/chart-strip.ts:5` — comment lines run far past the file's wrap → rewrap to the block's width.

## Needs Further Investigation
### A. A retargeted count-in mutes GUIDE for the rest of the count with no spoken cue — needs Nick's call on the rule
Count in to the Bridge, then Previous in the count's last bar: `jump(3)`, `muteGuide(0,true)` while `countIn` is still true (`src/server/playback-controller.ts:970`, executed by the finder). The #596 spec says Count in plays the guide and no cue; the #583 rule says the guide mutes whenever the next section is not file-next, which a retarget makes true. Either exclude a held count-in from `jumpLeaves`, or route a retargeted count-in's jump through the call. Confirm by deciding which rule wins.

### B. `test/spoken-cues.test.ts:814-820` may race — would be confirmed by a failure under load
"knows no CUES track before Live names its tracks" connects a viewer to a running fake Live and expects its first snapshot before the track-names answer. `test/song-meters.test.ts:116-118` makes the same assumption deterministic with `{ liveRunning: false }`. It has not failed in the run's recorded flakes; starting the rig with Live not running and then starting it would remove the question.

### C. `clipShape(placed)` runs even when no cue is rendered — confirm whether a placed song can have no arrangement clip
`src/set-builder/build-set.ts` evaluates `clipShape(placed)` as an argument before `placeCues` returns on an empty cue list, so a template with no CUES track and a first song with no clip would throw "The first song has no clip for the cue clips to copy." outside the problem path. The stem checks may already rule that song out; check `readSong` and `stemProblems`.

### D. Cue WAV names that differ only in letter case collide on the case-insensitive disk — confirm with a song that has both
`cueSlots` keys names case-sensitively, while `Songs/_cues/<n> - <name>.wav` is written with `{ flag: 'wx' }` (`src/set-builder/audio.ts`, `src/set-builder/cue-clips.ts:30-31`), which throws `EEXIST` on APFS. No library song is known to carry both spellings.

### E. Count in is not blocked while a Play is starting — pre-existing, confirm by sending both inside one report
`src/server/playback-controller.ts:1340` checks only `playing`, not `startSent`; `web/src/CountInButton.tsx` enables on `!playing` alone. The base had the same gap with a jump to the Count Off; the branch carries it into the new `setSongTime` path. Not executed.

## Reviewed and Dismissed
- Port conflict resolutions in all 24 mechanically conflicted files — each keeps both sides (see the table); no defect.
- The guide mutes for a planned skip or step back from the section's last bar, not from the report that fires its call (`test/planned-jump.test.ts:128-136`) — correct: the call is fired a bar ahead because Live's 1-bar launch quantization starts it on the next bar line, so the cue bar is the last bar, which is when the jump is sent and the mute opens, as #583 asks.
- A counted loop from a later visit applied to the first visit, under the path fallback — covered by the filed proposals "one section looped at two places of the order" and "an order that plays a section twice with different sections after it".
- The contract check leaves the probe track `Single` unmuted rather than as found — documented in `docs/install.md`.
- `renderCues` starts every `say` at once — about 40 clips for a five-song set, with no failure seen; no defect.
- A hand-written `>>> X` naming the section itself or a later one — `build-set` writes only step-backs, and hand-edited Sunday locators are out of scope (`.out-of-scope/hand-edited-song-shapes.md`).
- Snapshot-counting tests racing the `cuesTrack` snapshot, the shape `2e0a63a` fixed — every other counting site in the changed tests waits for `cuesTrack !== null`.
- The flag parser's index alignment between `locators` and `sections` in `src/server/set-parser.ts:116-131` — both skip only the End locator, so the indexes match; titles are only on the Count Off, which is never flagged.

## Minor / nits
- `web/src/TimelineView.tsx:377-379` looks the jump target up by hand where the other views use `marksOf` (`web/src/section-state.ts`).
- `test/pre-service-check.test.ts` holds a count-in meter test, which a reader looks for in `test/count-in*.test.ts`.
- A self-targeting hand-written jump gives no warning (`src/server/set-parser.ts:116-131`).

## Test quality
Tests added: 14 new test files and 35 modified, 1771 tests run at the base · green against `ad71c53` (assert nothing new): 6 added tests, of which 2 are kept as they are and 4 need a positive half (finding 10) · tautology shapes found: 0 (no mocks of the unit under test, no call-shaped-only assertions, no snapshots, no prose tests in the new files) · exact-markup and duplicated copy assertions: finding 11 · a missing view test: finding 7.

## Before opening the PR
- **CI readiness:** lint, typecheck and private terms pass at HEAD; the suites, build and e2e were green at the same tree by the run's record. CI does not run e2e.
- **Commit hygiene:** the port commit's body lists each conflict resolution; keep that. Run `node scripts/check-private-terms.mjs --range origin/main..HEAD` again after remediation, and `--stdin` on the PR title and body.
- **Likely reviewer asks:** the AbletonOSC local patch (`count_in_duration`) and the CUES track in the real template are manual steps in `docs/install.md`; say so in the PR body. The early-slide removal (moved to #64) and the deferred proposals belong in the PR body too.

## Verdict
Not ready as-is. Fix findings 1 and 2 (both MEDIUM, both small) before the PR opens. Findings 3 to 12 are LOW and can ride along or ship as follow-up tickets; Needs Further Investigation A needs Nick's decision on which rule a retargeted count-in follows.

## Remediation, 2026-12-02
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `79f34f3` setlist-controller#62 pre-PR review 1 finding 1: an overlap song whose order leaves out its Ending no longer loses its skips to a false path warning | red→green: `node --test docs/reviews/setlist-controller-62/repro/review-1-overlap-drops-skips.mjs` (1 of 2 fail → 2 of 2 pass); the repro's case moved into `test/plan-order.test.ts` as "keeps the skips of an overlap song whose order leaves out the Ending the overlap drops", and the overlap test's first expectation changed as the brief says, with the return case added; `pnpm exec vitest run test/plan-order.test.ts test/set-builder-plan-order.test.ts test/set-builder-plan.test.ts` 134 of 134 | 0 (the `plannedFlags` doc comment corrected, as the brief's Full surface asks) | introduced, 2 of 3 real: the path warning named the wrong entry when the path played on past the held steps (`Intro, Verse, Chorus, Verse, Ending` with `dropped {4, 5}` named Verse, the base named Ending) and when a held-part mismatch came before a return (`Intro, Chorus, Verse, Pre Chorus, Ending, Chorus` named Ending, the base named Chorus). The third ("an order that starts in the dropped part now warns", `Ending, Tag`) is the brief's own `steps.length === 0` branch and is right, since the built song holds none of the order: kept, and now pinned by a test |
| 1 rework | `378a634` setlist-controller#62 pre-PR review 1 finding 1 rework: an overlap song's path warning names the first entry it cannot play | red→green: `pnpm exec vitest run test/plan-order.test.ts` ("names the first entry an overlap song cannot play, in the sections it holds or where it hands off", red naming Verse for Ending → 30 of 30); the three suites above 135 of 135; repro 2 of 2 | 0 (`firstUnplayed`'s doc comment corrected for its new parameter) | fixed (scoped re-verify: 42,776 nothing-dropped inputs byte-identical to `79f34f3^`, 213,880 dropped-suffix inputs match an oracle written from the brief, 0 divergent) |
| 2 (MEDIUM) | `ca6ea05` setlist-controller#62 pre-PR review 1 finding 2: a skipped section a leader calls back no longer shows grey on the blue current highlight | red→green: `pnpm exec vitest run test/pages.test.ts` ("shows a skipped section a leader calls back in the text colour of any current section while it plays", red `#8a8a8a` for `#eee` → 242 of 242) | 0 | proved by execution |
| 3 to 12 (LOW) | deferred | none | none | not worked: the default scope is CRITICAL, HIGH and MEDIUM, and the LOW tail goes to Nick |

Differential for finding 1, run by the remediator over the inputs the fix should not change: 200,000 random inputs with nothing dropped give output identical to `79f34f3^`, and all 31,056 dropped-suffix inputs the base accepted with no path warning give the same flags and warnings at `378a634`. Typecheck passes at `378a634`. At `378a634`, `pnpm lint` passes and `pnpm test` passes (135 files, 3998 passed, 5 skipped) on its second run; the first run timed out one test, `test/propresenter.test.ts:6090` ("sends Ancient Gates Verse 3's first slide half a bar before its start less 2 beats ..."), waiting 2000ms for a snapshot at 5-minute load 12.5 on 14 cores, a file this round does not touch. `pnpm build` and `pnpm test:e2e` were not run by the remediator.

### Known regressions, deferred
- None. The two introduced defects in `79f34f3` were closed by `378a634`, and the scoped re-verify found none in it.

### Rework briefs
- Finding 1 rework. **Achieve:** the path warning names the first entry the flags cannot play in the built set. Check the held part's steps first, and when the path plays on past them, name the first entry in the dropped part. When they all play and the order comes back from the dropped part, name that entry. **Preserve:** nothing-dropped output identical to the base (the last-step fallback), the reported case (skips 2, 4 and 5, no warning), the one-return case naming Ending, the no-Count-Off first-section rule, open-loop runs, and the warning for an order that starts in the dropped part. **Proof:** the new `test/plan-order.test.ts` case with the verifier's two inputs and `Ending, Tag`, red now, then the three plan suites and the differential.

