# Pre-PR review: setlist-controller#62 Guide and cues

**Branch:** `setlist-controller-62-guide-and-cues` vs `origin/main` (merge-base `ad71c53`, "Merge pull request #52 from nick-vogel/merge-rules-reinstall-app")
**Reviewed at:** HEAD `63a450b` (setlist-controller#62 pre-PR review 1 remediation closure table) + 0 files with uncommitted changes, 0 untracked files, 103 files total, +7785 / −736
**Delta under review:** since `0e715a4` (setlist-controller#63 Automatic transitions and skipped sections from locator flags), the HEAD that `pre-pr-review-1.md` reviewed: 6 files, +429 / −12, of which 4 are code and tests (+73 / −12: `src/set-builder/plan-order.ts`, `test/plan-order.test.ts`, `test/pages.test.ts`, `web/src/styles.css`) and 2 are the round 1 doc and its repro. Commits `c3fc7d2`, `79f34f3`, `ca6ea05`, `378a634`, `63a450b`.
**Reviewed against:** epic `nick-vogel/setlist-controller#62` as round 1 distilled it; `pre-pr-review-1.md` findings 1 and 2 (the two this delta claims to fix), its Approach decisions and its remediation closure table; `.epic-loop/stage2/proposals.md`; `.claude/rules/public-repository.md` and the global rules in `~/.claude/rules/`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, ADRs or plan docs. Delta-scoped (no `--fresh`).
**Date:** 2026-12-02
**Reviewer:** 1 code-review agent + 1 differential-harness agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Lint | `pnpm lint` at 5-minute load under 14 cores | pass (exit 0) |
| Private terms | `pnpm check:private`; `node scripts/check-private-terms.mjs --range origin/main..HEAD` (list present) | both pass (exit 0) |
| Em-dashes in shipped copy | `git diff 0e715a4 HEAD -- web/ src/ test/ README.md \| grep '^+.*—'` | none added |
| Targeted suites | `pnpm exec vitest run test/plan-order.test.ts test/set-builder-plan-order.test.ts test/set-builder-plan.test.ts test/pages.test.ts` | 377 of 377 pass |
| Round 1 finding 1 repro | `node --test docs/reviews/setlist-controller-62/repro/review-1-overlap-drops-skips.mjs` | 2 of 2 pass (red at `0e715a4`, per round 1) |
| Whole suite, build, e2e | not re-run here. The remediator ran `pnpm lint` and `pnpm test` green at `378a634` (135 files, 3998 passed, 5 skipped, on the second run after one load timeout in `test/propresenter.test.ts:6090`, a file the delta does not touch). `git diff --stat 378a634 63a450b` is the round 1 doc alone. `pnpm build` and `pnpm test:e2e` have not been run since `0e715a4`; the delta's only shipped web change is 6 lines of CSS | green by the run's record for `pnpm test`; build and e2e owed before the PR |
| No scope leak in `plannedFlags` | differential harness, `0e715a4`'s `plan-order.ts`, `name-rule.ts`, `planned-order.ts`, `locator-flags.ts` exported with `git show` into the scratchpad against HEAD's, 300,000 random inputs with `dropped` empty or omitted, seeds 20261202 and 987654321 | 0 divergent on both seeds |
| `plannedFlags` against its intent with a dropped suffix | the same harness: an oracle built from the rule (the held part of the walk, `playedPath` over the held prefix, open-loop runs, counted loops, the no-Count-Off rule, the return rule), 300,000 inputs per seed; the finder agent's own fuzz over 300,000 overlap-shaped songs (body, Ending, optional Tag, suffix from the Ending dropped) | 0 orders accepted that the built song would not play, 0 orders warned that it would play, every warning names the entry the rule describes. The one disagreement with the literal oracle is the first-step-dropped rule, which is intended (Reviewed and Dismissed) |
| `dropped` is always a suffix | read `src/set-builder/song.ts:56` (`byTime` over the locators), `src/set-builder/als.ts:147-148`, `writtenLocators` (`src/set-builder/write-set.ts:410-414`, `Time < end`), `orderSections` (`src/set-builder/build-set.ts:222`), `src/set-builder/checks.ts:88` (an overlap needs an Ending) | holds: the sections are in time order and everything at or after the Ending's time is dropped |
| CSS cascade of the finding 2 fix | every rule matching `.sections li`, `.chart-block`, `.jump-target` and their children read for `color` and specificity | `inherit` overrides only the grey; `.waiting`, `.looping`, `.unavailable` set no colour; `.section-mark` follows `currentColor` |
| Tautology audit of the delta's tests | scratch worktree at `0e715a4`, HEAD's `test/plan-order.test.ts` and `test/pages.test.ts` copied in, `pnpm exec vitest run` on both (removed after) | all 4 new or changed tests red at `0e715a4`, 268 others pass |
| Live, AbletonOSC, Eos, ProPresenter | not run | guardrails |

**Overall:** Both round 1 MEDIUMs are fixed and hold up under 600,000 differential and oracle inputs plus a cascade read: an overlap song keeps the skips of the part it plays, and a called-back skipped section shows the current section's colour. This round finds no MEDIUM or higher, only two LOWs: the build has no end-to-end test of the case finding 1 was about, and two comments no longer say what the check does. The branch can open its PR once `pnpm build` and `pnpm test:e2e` are run.

## Approach decisions
- The order's path check (`plannedFlags`) judges only the sections the built set holds. An overlap drops a song's Ending and every locator after it (`writtenLocators`, `src/set-builder/write-set.ts:410-414`), so the held sections are a prefix, and an order that ends inside the dropped part plays as the held part does (round 1, finding 1).
- A view's current highlight sets its own text colour over a skipped section's grey, as the Timeline's `.timeline-section.current` already does after `.timeline-section.skipped` (`web/src/styles.css:1893-1902`, round 1 finding 2).
- The order's path warning names the first entry the built song cannot play: the held part's steps are checked first with `firstUnplayed`, a path that plays on past them names the first entry in the dropped part (`firstUnplayed`'s `after`), an order that comes back from the dropped part names that entry, and an order whose first step is already dropped names its first entry, since the built song holds none of it (round 1 remediation).
- A called-back skipped section's colour is tested as "the same as any current section" in each view, not against a contrast floor: the current highlight's own `#eee` on `#2f6fd6` is 4.15:1 at the base, filed as a proposal in `.epic-loop/stage2/proposals.md` (round 1 remediation, finding 2).
- The overlap wiring through `buildSet` is pinned by an integration test in `test/set-builder-plan-order.test.ts`, beside the existing overlap loop test, in the shape of that file's `+SKIP` tests (this round, finding 1).

## Prior-review closure
Round 1 (`pre-pr-review-1.md`, at `0e715a4`) confirmed 12 findings, 2 MEDIUM and 10 LOW.
- **Fully fixed: 2.** Finding 1 (MEDIUM, overlap song loses its skips to a false path warning): fixed by `79f34f3` and `378a634`; the reported case gives skips 2, 4 and 5 and no warning, the return case warns, and the differential shows no change with nothing dropped. Finding 2 (MEDIUM, grey on the blue current highlight): fixed by `ca6ea05`; all three views resolve a current skipped section to the current colour.
- **Partially fixed: 0.**
- **Untouched: 10.** Findings 3 to 12, all LOW, left by the remediation's default scope ("not worked: the default scope is CRITICAL, HIGH and MEDIUM, and the LOW tail goes to Nick"). They stand as round 1 wrote them and are not repeated here. Round 1's Needs Further Investigation A (which rule a retargeted count-in follows) still needs Nick's call.
- No prior finding was resolved only by editing a comment or a doc.

## Confirmed Issues
### 1. No build test covers an overlap song whose order skips a section it plays — LOW
- **Location:** `test/set-builder-plan-order.test.ts:90-99`
- **Attribution:** introduced. The plan-order wiring through `buildSet` arrived with `753a7e4` (setlist-controller#63 Port the skips and transitions work, without the early slide), and the round 1 fix `79f34f3` added unit tests in `test/plan-order.test.ts` only; `grep -ln "orders:" test/*.ts | xargs grep -ln overlap` gives `test/set-builder-plan-order.test.ts` alone, and its one overlap test passes `order([], ['loop Ending', 'loop Outro'])`, an empty order.
- **Real-world trigger:** none known; this is a coverage gap, not a defect. The unit tests pin `plannedFlags`, and the build's `dropped` (`src/set-builder/build-set.ts:235`) and the flag filter (`:242`) are read correct. A later change to `writtenLocators` or `withPlannedFlags` that breaks the suffix shape would bring back round 1 finding 1 with no red test. LOW.

**Evidence**
```ts
  it('writes no flag on a section an overlap drops, and names no loop for it', async () => {
    const { root, result } = await build(await createWorkspace(), [GRACE, GREAT_ARE], {
      transitions: { 1: { type: 'overlap' } },
      orders: { 1: order([], ['loop Ending', 'loop Outro']) },
    });
```
**Failure mode** — no test fails if the build stops passing `dropped` to `plannedFlags`, or passes a set that is not the suffix from the Ending: the unit tests call `plannedFlags` directly with a hand-made `dropped`.
**Recommended fix**
```diff
+  it('keeps the skips of an overlap song whose order leaves out its Ending, and warns of nothing', async () => {
+    const { root, result } = await build(await createWorkspace(), [GRACE, GREAT_ARE], {
+      transitions: { 1: { type: 'overlap' } },
+      orders: { 1: order(GRACE_ORDER.filter((_, index) => index !== 3 && index !== 10)) },
+    });
+
+    expect(songNames(root)).toContain('1 - Intro +SKIP');
+    expect(names(root)).not.toContain('1 - Ending');
+    expect(result.ok && result.songs[0]).toMatchObject({ skips: ['Intro@2'], jumps: [], orderWarnings: [] });
+  });
```
**Remediation brief**
- **Design intent:** `withPlannedFlags` (`src/set-builder/build-set.ts:227-250`) computes `dropped` as the section indexes `writtenLocators` leaves out, which before an overlap is every section from the Ending on, and hands it to `plannedFlags`, which checks the order only as far as the first dropped section and keeps the held part's skips. The flags of dropped sections are filtered out at `:242`, so the song summary's `skips` names only held sections.
- **Full surface:** one new test in `test/set-builder-plan-order.test.ts`, placed in `describe('the planned skips and jumps in the Sunday set', ...)` after `GRACE_ORDER` (`:109`) and `songNames` (`:110`) are defined, since it uses both; `GRACE`, `GREAT_ARE`, `build`, `names`, `order` are already in the file. GRACE's sections are Intro, Verse 1, Chorus, Intro, Verse 2, Chorus, Bridge, Bridge, Chorus, Outro, Ending (`:108`), so the order leaves out the second Intro (index 3) and the Ending (index 10). No production code changes.
- **Must preserve:** `test/set-builder-plan-order.test.ts:90-99` ("writes no flag on a section an overlap drops, and names no loop for it") unchanged; the `+SKIP` tests at `:113` and `:135`.
- **Do not touch:** `plannedFlags`' first-step-dropped warning (Reviewed and Dismissed, first bullet).
- **Proof:** the new test should be red at `0e715a4` (there the order check runs with the Ending's skip cleared, so the path plays Outro then Ending against an order that ends at Outro, and the song warns `{ kind: 'path', entry: 'Outro' }` with no skips) and green at HEAD; not executed in this review, so confirm the red with a scratch worktree at `0e715a4` (`git worktree add --detach <scratch>/wt 0e715a4`, copy the test file in, symlink `node_modules`, run it). Then `pnpm exec vitest run test/set-builder-plan-order.test.ts`.

### 2. Comment hygiene — LOW (aggregated)
- `src/set-builder/plan-order.ts:79-80` — "They are written only when a skip of the first section has a Count Off to jump from (`countOff`)" → "and only when a skip of the first section has a Count Off to jump from (`countOff`)", joined to the sentence before it, since as written it reads as if no skip or jump is written unless the first section is skipped (the wording came in with `79f34f3`; the base read "..., and only when ...").
- `src/set-builder/plan-order.ts:79` — "an order that comes back from a dropped section to a held one cannot be played." → "an order that comes back from a dropped section to a held one cannot be played, and nor can one whose first entry is already dropped, since the built song holds none of it." (the `steps.length === 0` branch at `:117` that `378a634` pins with `Ending, Tag` is not in the comment, so a reader holding the code to it would "fix" the branch).
- `src/set-builder/build-set.ts:224-226` — "The flags of a section the built set drops, as an overlap drops its song's Ending, are not written, and the order's check runs without them." → "The flags of a section the built set drops, as an overlap drops its song's Ending and everything after it, are not written, and the order's check stops where the song hands off (plannedFlags)." (written in `753a7e4`, left behind by `79f34f3`).

## Needs Further Investigation
None this round. Round 1's A to E stand as written there.

## Reviewed and Dismissed
- An order whose first step is already in the dropped part now warns, where the base wrote skips on every held section (for example sections `Intro, Verse 2`, order `Verse`, Ending dropped from index 1: the base skipped `Intro`, HEAD warns `Verse`) — the rule the round 1 remediation chose and pins with `Ending, Tag` in `test/plan-order.test.ts`, recorded in Approach decisions. The base's flags made the song play its Count Off and hand straight off, which no Planning Center order means; the warning plus file order is the safer build. The harness counted 6,067 such inputs out of 300,000, every one this shape.
- The same rule when no section is held (`heldCount === 0`, a song whose first section is its Ending) — warns where the base did not, with the same flags; a song shaped so is not one the overlap check (`src/set-builder/checks.ts:88`) or the fixtures produce.
- `dropped` not being a suffix — the locators are sorted by time when read (`src/set-builder/song.ts:56`), and `writtenLocators` keeps those before the Ending's time, so it always is.
- `firstUnplayed`'s new `after` parameter changing the nothing-dropped result — `after` is `steps.at(-1)` there, the base's value; 600,000 differential inputs agree.
- A jump flag on a held section that comes from a step after the hand-off — only a return can add one, and a return always warns, so nothing is written.
- `color: inherit` on `.sections li.current.skipped`, `.chart-block.current.skipped`, `.jump-target.current.skipped` overriding a colour the element should keep — `.waiting`, `.looping` and `.waiting.looping` set only border, outline or shadow, `.unavailable` sets opacity and cursor, and the children that key on `.current` (`.chart-block-bars`, `.chart-chord`, `.chart-note`) ignore `.skipped`.
- The current section's own `#eee` on `#2f6fd6` at 4.15:1, under 4.5:1 for the setlist row's normal-weight text — pre-existing at `ad71c53`, already filed in `.epic-loop/stage2/proposals.md`.

## Minor / nits
- `test/pages.test.ts:3126-3132` writes its own ancestor walk (`shown`) where `stylesheet.inherited` (`test/css.ts:40-47`) exists and three tests use it; `inherited` returns the literal `'inherit'` for a rule that sets it, which is why the test could not use it. Teaching `inherited` to skip `inherit` and calling it here would follow `nearest-in-repo-precedent`.
- `web/src/styles.css:275-279` has no comment, and `color: inherit` can read as a no-op; the comment above at `:268` covers only the grey.

## Test quality
Tests added or changed in the delta: 4 (3 in `test/plan-order.test.ts`, 1 in `test/pages.test.ts`) · green against `0e715a4`: 0 (all 4 red there) · within them, two assertions of "names the first entry an overlap song cannot play" (`Intro, Verse, Chorus, Verse, Ending` and `Intro, Chorus, Verse, Pre Chorus, Ending, Chorus`) are green at `0e715a4` and red only at `79f34f3`, which is their purpose as the rework's proof · tautology shapes found: 0 · missing coverage: the build-level overlap case (finding 1).

## Before opening the PR
- **CI readiness:** lint, typecheck and private terms pass at HEAD; the targeted suites pass; `pnpm test` passed at `378a634` by the remediator's record. Run `pnpm build` and `pnpm test:e2e` before the PR opens, since neither has run since `0e715a4`; CI does not run e2e.
- **Commit hygiene:** commit this doc; nothing to drop. Run `node scripts/check-private-terms.mjs --range origin/main..HEAD` again after any further commit, and `--stdin` on the PR title and body.
- **Likely reviewer asks:** as round 1 said: the AbletonOSC local patch and the CUES track are manual steps in `docs/install.md`; the early-slide removal (moved to #64), the deferred proposals and round 1's open LOWs belong in the PR body.

## Verdict
Ready with follow-ups. No finding this round blocks the PR: both round 1 MEDIUMs are closed, and the two new LOWs (a build-level test of the overlap case, three comment corrections) can ride along or ship as follow-ups with round 1's ten open LOWs. The gate before the PR opens is the checks that have not run since the last review: `pnpm build` and `pnpm test:e2e`. Round 1's Needs Further Investigation A still needs Nick's decision. The confirmed list shrank from 12 to 2, and its content moved from behaviour bugs to a coverage gap and comment drift, which is the branch converging, not a review to be repeated.
