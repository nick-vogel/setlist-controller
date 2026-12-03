# Pre-PR review: setlist-controller#67 Feature flags and the per-ticket flow trial

**Branch:** `setlist-controller-67-feature-flags-per-ticket-flow` vs `origin/main` (merge-base `d92f8ae`, "Merge pull request #66 from nick-vogel/setlist-controller-archive-599-pedal-midi-source")
**Reviewed at:** HEAD `52b92d3` (setlist-controller#67 Merge origin/main (PR #66, MIDI input) into the epic branch) + 0 files with uncommitted changes, 0 untracked files, 24 files total, +872 / −20 (review docs and their repro included)
**Delta under review:** since `d2ec895` (setlist-controller#67 pre-PR review 1 remediation closure table), the commit `pre-pr-review-2.md` reviewed. The delta is the review commit `9646458` (pre-PR review 2), `af1463f` (pre-PR review 1 finding A: the public-repository rule lets a private-range address stay; `.claude/rules/public-repository.md`, +4 / −2) and the merge `52b92d3` of `origin/main` (`d92f8ae`, PR #66). `git diff d2ec895 HEAD` spans 22 files, +547 / −108, almost all of it PR #66's own code, already reviewed and merged on main. The branch's own part of the merge is the conflict resolution in `src/server/connections-config.ts` and a hand edit to `docs/install.md`'s features example (`git show --remerge-diff 52b92d3`), plus the seven files both sides touched: `README.md`, `docs/install.md`, `src/server/connections-config.ts`, `src/server/server.ts`, `src/shared/setup.ts`, `test/pages.test.ts`, `web/src/styles.css`.
**Reviewed against:** epic `nick-vogel/setlist-controller#67` and its sub-issue #68 (as distilled in `pre-pr-review-1.md`), `pre-pr-review-2.md` (its findings, Approach decisions and closure), the global rules in `~/.claude/rules/`, and `.claude/rules/public-repository.md` as amended by `af1463f`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, ADRs or plan docs.
**Date:** 2026-12-02
**Reviewer:** 1 code-review agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `pnpm install --frozen-lockfile` | up to date |
| Lint | `pnpm lint` | pass (exit 0) |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Touched suites | `pnpm exec vitest run test/flags.test.ts test/connections-config.test.ts test/setup-screen.test.ts test/pages.test.ts` | pass: 4 files, 286 passed, 6 skipped (the Linux-only laptop refusal tests, which CI runs) |
| Further suites (finder) | vitest on `readme-pedal-source`, `readme`, `conflict-markers`, `pedal`, `start-up`, `check-private-terms` beside the above | pass |
| Private terms | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD` | pass (exit 0 both); every commit's author and committer is the noreply address |
| Merge resolution, every return path | read `loadConnectionsConfig` (`src/server/connections-config.ts:66-90`) against both parents | missing, unreadable and not-JSON files give `midi: noSources()` and no `features`; a file with no `targets` object gives `noSources()` and its `features` block; a loaded file gives `midiSources(...)` and `features`. Main's rule (midi read only from a loaded file) and the branch's rule (flags do not depend on `targets`) both hold |
| Semantic conflicts in auto-merged files | finder read of each side's diff from `ad71c53` | no test compares a whole `ConnectionsConfig` with `toEqual`; `connectionsStatus` (`src/server/server.ts:280-285`) still builds its fields one by one, so neither `features` nor `midi` reaches `/api/setup/connections`; no duplicate test names in `test/pages.test.ts`; one stylesheet duplication (finding 2) |
| `af1463f` against the rest of the repo | finder grep for 5737, 192.0.2, "stage network", "network details", 1918, "private-range" outside `docs/reviews`, and a scan for public IPv4 addresses | no other file restates the old rule; the existing private-range examples are allowed under the amended rule; no public address in the tree |
| Full `pnpm test`, `pnpm build`, `pnpm test:e2e` | not re-run here | the orchestrator ran them at `52b92d3`: test and build pass; e2e passes 240 of 242 in the full run, and the 2 failures (`e2e/messages.spec.ts:60`, `e2e/setup.spec.ts:28`) pass alone, a known WebKit page-load limit on this Mac that Nick accepted and filed separately |
| Tautology audit | the delta's branch-side commits | the delta adds no branch-side tests (the tests that arrive with the merge are PR #66's, reviewed on main); not run |

**Overall:** The merge with `origin/main` is resolved correctly: the connections config loader carries both main's `midi` and the branch's `features` on every return path, each side's rules still hold, and every check passes. The rule change in `af1463f` resolves review 2's open question A by Nick's decision, and nothing else in the repo still states the old rule. Nothing MEDIUM or higher is open. Three LOW findings stand: review 2's two carried LOWs, and one new LOW that the merge exposed, where the flags section copies the problems style that main now shares by a selector list.

## Approach decisions
- Flag name typing (carried from reviews 1 and 2, landed in `66e663c`): `FlagName` derives from the real registry (`FLAGS` declared `as const satisfies readonly FlagDefinition[]`), `Flags` is generic in the names it reads with `FlagName` as its default, and `readFlags` infers its registry's names; the server types its one reader as `Flags`. Precedent: the template-literal name types on `ReleaseFlag` and `OpsFlag`.
- Flag name guard test (carried): the type test in `test/flags.test.ts:117` pins the `Flags` type. Precedent: the `expectTypeOf` pins in `test/atem-switcher.test.ts`.
- `Flags.read` stays a method signature (carried from review 2): every interface of this shape in `src/server` uses method syntax.
- Connections config merge (this review): `none` returns `{ configPath, config, problems, targets: [], midi: noSources(), features }`, and the loaded return carries both `midi` and `features`. The two keys are read independently from their own properties of the parsed file.
- Problem list styles (this review): a setup-screen section's problem list joins the shared problems selector lists (`web/src/styles.css:824-830` and `:840-845`). Precedent: PR #66 added `.pedal-source-problems` to `.pedal-problems`'s rules rather than copying them.

## Prior-review closure
| Prior finding | Status | How verified |
| --- | --- | --- |
| 1. The read-function tests repeat the setup-screen tests' rules (LOW) | untouched, deferred as the LOW tail | the three tests are still at `test/flags.test.ts:103`, `:121`, `:128`; re-emitted as finding 1 |
| 2. Comment hygiene (LOW) | untouched, deferred as the LOW tail | all three texts still present (the `docs/install.md` ones moved to `:318` and `:324` with the merge); re-emitted in finding 3 |
| A. The ProPresenter host example in `docs/install.md` section 7 is a private-range address (Needs Further Investigation) | resolved by decision | `af1463f` amends `.claude/rules/public-repository.md:15-18`: a private-range address may stay, the stage network's own included. Nick chose this at close-out; `pnpm check:private` passes |

Fully fixed 0, partially fixed 0, untouched 2 (both LOW), resolved by decision 1 (the open question). No prior MEDIUM-or-higher finding exists to close. No prior finding was "resolved" by editing only a comment or a doc; finding A was a question about the rule, and the rule itself changed. Review 2 had no remediation closure table, and no "Known regressions, deferred" list.

## Confirmed Issues
### 1. The read-function tests repeat the setup-screen tests' rules — LOW
- **Location:** `test/flags.test.ts:103-108`, `:121-126`, `:128-134` ("the read function")
- **Attribution:** introduced (`test/flags.test.ts` is new in this branch, added by `df24669`); untouched by the delta. This is `pre-pr-review-2.md` finding 1 (and `pre-pr-review-1.md` finding 2), deferred as the LOW tail.
- **Real-world trigger:** none for a user; a maintainer changing a rule edits two tests for it. LOW.
**Evidence** — `status()` builds every row's value by calling the same `read` closure (`src/server/flags.ts:57-63`), so the route tests already observe `read` for every registry name:
- "returns the value the block gives a flag, and off for a flag the block leaves out" (`:103`) repeats "gives each flag the value the setup screen shows, and a flag it leaves out reads off" (`:57`).
- "reads a flag with a bad value off, and the rest of the block as it stands" (`:121`) repeats "reports a value that is not true or false, and reads that flag off" (`:83`).
- "reads every flag off when the block is not an object or the file has no block" (`:128`) repeats "reports a block that is not an object once, and reads every flag off" (`:90`) and the "a connections config with no features block" table (`:136-144`).
**Failure mode** — one rule, two tests, against `tests-state-a-rule` ("a duplicate that covers a rule an existing test already covers").
**Recommended fix** — delete the three tests at `:103`, `:121` and `:128`. Keep "never uses a name the registry does not hold, even one the block turns on" (`:110`), the type test at `:117`, and the describe block with its comment at `:98-99`.
**Remediation brief**
- **Design intent:** the contract's testing decision is the highest seam, the `/api/setup/flags` response the setup screen reads. The read function is tested directly only where that seam cannot see it: a name outside the registry, which `status()` never lists, and the compile-time name type.
- **Full surface:** `test/flags.test.ts:103-108`, `:121-126`, `:128-134`. The fixtures and the `reader` helper they use stay, since `:110` and the route tests use them.
- **Must preserve:** `:110` ("never uses a name the registry does not hold ...") and the `reader` helper; `:117` (the type test, pre-PR review 1 finding 1's guard); the comment at `:98-99`.
- **Do not touch:** the route-level tests at `:56-96` and `:136-144`; `REAL_REGISTRY` at `:49` (load-bearing while `FLAGS` is the empty tuple, see `pre-pr-review-2.md` Reviewed and Dismissed).
- **Proof:** `pnpm exec vitest run test/flags.test.ts` passes with 3 fewer tests than before, and `pnpm typecheck` stays green. A mutation that reports an unknown name but still stores its value (`src/server/flags.ts:52`: make the `else if` a plain `if`, so a boolean under an unknown name reaches `values.set` at `:53`) still turns `:110` red; that is the mutation the route tests alone let through. Run the mutation in a scratch worktree, not in the branch's worktree.

### 2. The flags section's problem list copies the problems style that main now shares by a selector list — LOW
- **Location:** `web/src/styles.css:1147-1152` (`.flag-problems`), `:1128-1131` (`.flag-problem + .flag-problem`)
- **Attribution:** introduced by `df24669` (`git log -S'.flag-problems {' d92f8ae..HEAD -- web/src/styles.css`); exposed by the merge, since PR #66 (`1a2da02`, "MIDI input: each source goes to the consumer that names it") turned `.pedal-problems` into a shared selector list with `.pedal-source-problems` in the same file. Review 1 and 2 carried the copy as a nit; main's change made the shared list this file's precedent for a second problem list.
- **Real-world trigger:** none for a user today, since the declarations match. A maintainer who changes the problems' colour or spacing in the shared rule leaves the flags section behind, while the comment at `:1119-1120` says it is "in the pedal problems' style". LOW. (The global rule `nearest-in-repo-precedent` filters to script files, so this rests on the in-file precedent rather than the rule.)
**Evidence** —
```css
.pedal-problems,
.pedal-source-problems {
  margin: 0 0 0.5rem;
  padding-left: 1.25rem;
  font-size: 1.125rem;
  color: #f0b429;
}
/* ... :1147 */
.flag-problems {
  margin: 0 0 0.5rem;
  padding-left: 1.25rem;
  font-size: 1.125rem;
  color: #f0b429;
}
```
**Failure mode** — two copies of one style; an edit to one silently diverges the flags section's problems from the pedal section's.
**Recommended fix** —
```diff
 .pedal-problems,
-.pedal-source-problems {
+.pedal-source-problems,
+.flag-problems {
   margin: 0 0 0.5rem;
@@
 .pedal-problems li + li,
-.pedal-source-problems li + li {
+.pedal-source-problems li + li,
+.flag-problems li + li {
   margin-top: 0.25rem;
 }
@@
-.setup-flags li + li,
-.flag-problem + .flag-problem {
+.setup-flags li + li {
   margin-top: 0.25rem;
 }
@@
-.flag-problems {
-  margin: 0 0 0.5rem;
-  padding-left: 1.25rem;
-  font-size: 1.125rem;
-  color: #f0b429;
-}
-
```
**Remediation brief**
- **Design intent:** each setup-screen section shows its problems as one amber list in one shared style; a new section's problem list joins the shared selector lists rather than copying their declarations.
- **Full surface:** `web/src/styles.css:824-830` (the shared problems rule), `:840-845` (the shared `li + li` spacing), `:1128-1131` (the flags spacing rule), `:1147-1152` (the copy to delete). `web/src/FlagsSetup.tsx:30-32` renders `ul.flag-problems > li.flag-problem` and does not change.
- **Must preserve:** the same computed style for the flags problems (margin `0 0 0.5rem`, padding-left `1.25rem`, font-size `1.125rem`, colour `#f0b429`, `0.25rem` between items); `.setup-flags li + li` spacing for the flag rows; the `flag-problem` class on each `li`, which `test/pages.test.ts:910` matches; the comment at `:1119-1120`, which stays accurate.
- **Do not touch:** `.pedal-problems` and `.pedal-source-problems` declarations themselves; `.flag.on .flag-value` (the green On, see `pre-pr-review-2.md` Minor / nits).
- **Proof:** no test reads these selectors, so the proof is `grep -n "color: #f0b429" web/src/styles.css` showing one fewer match than before and no `.flag-problems {` block of its own, with `pnpm lint` and `pnpm exec vitest run test/pages.test.ts` green.

### 3. Comment hygiene — LOW (aggregated)
- `src/server/flags.ts:40-42` — "undefined when the file had no block, or when the file itself could not be read, in which case the connections section already shows the file's problem." → "undefined when the file had no block, or was missing, unreadable, not JSON or not a JSON object, in which case the connections section already shows the file's state." (carried from review 2)
- `docs/install.md:324` — "A file that is missing, cannot be read or is not JSON turns every flag off, and the Connections section shows the file's problem." → "A file that is missing, cannot be read or is not JSON turns every flag off, and the Connections section says there is no file, or shows the file's problem." (carried from review 2, was `:311`)
- `docs/install.md:318` — "lists every flag in the registry with its kind and On or Off" → "lists every flag in the registry with its kind, a release flag's epic, and On or Off" (carried from review 2, was `:305`)
- `src/server/connections-config.ts:10` — the "Beside "targets", an optional "features" block ..." line sits between the `targets` example at `:8` and the paragraph about `targets` sections at `:12-16`, splitting it, while the merge put the `midi` paragraph after it at `:18-24` → move it below the `midi` paragraph as its own paragraph after `:24`: "Beside them, an optional "features" block gives the feature flags' values (flags.ts)." (new with the merge)

## Needs Further Investigation
None.

## Reviewed and Dismissed
- No test asserts that `features` stays off `/api/setup/connections` — carried dismissal from review 1: `connectionsStatus` (`src/server/server.ts:280-285`) builds its four fields one by one, and the merge did not change that.
- No fixture holds both `midi` and `features` — the two keys are read from their own properties of the parsed file with no shared state, and each side's tests pin its key on every return path: `test/flags.test.ts:57` (loaded) and `:69` (no `targets` object) for `features`; `test/connections-config.test.ts:208-249` (loaded) and `:222` (missing and invalid files) for `midi`.
- A file with no `targets` object gives its flags but no MIDI source — main's behaviour for `midi`, documented at `docs/install.md:286` and `:288`, and the branch's stated rule for `features`; both docs statements are true.
- The hand-edited `docs/install.md` features example — valid JSON, shows `midi`, `targets` and `features` together, as review 2 asked; the `midi` value is the same product name main's docs and code use.
- `README.md`'s added features sentence — sits after main's `midi` paragraph and contradicts nothing in it; `test/readme-pedal-source.test.ts` reads only text the branch did not change.
- `af1463f` left another file stating the old rule — none found outside `docs/reviews`; the existing private-range examples in docs, source and tests are allowed by the amended rule, and no public address is in the tree.
- The laptop-only refusal test for `/api/setup/flags` is skipped on this Mac — it is one of six Linux-only refusal tests that CI runs (`.github/workflows/ci.yml`), and the route uses the same `serveLaptopJson` as its siblings (`src/server/server.ts:453`).
- Carried from reviews 1 and 2, re-checked as unchanged by the delta: the off-not-throw rule for an unknown name; `Map` / `Set` storage against prototype keys; the `: Flags` annotation at `server.ts:127`; the `const` type parameter on `readFlags`; `REAL_REGISTRY`; the type test while `FLAGS` is empty; `aria-label={name}` on flag rows; a `null` or primitive `features` block.

## Minor / nits
- `.claude/rules/public-repository.md:15-18` (`af1463f`): "may stay" reads as covering only text already in the repo, and leaves open whether new non-example text (a recorded fixture, a log excerpt) may add a private-range address; "may land" would say it. The permission also sits under the heading "What never lands". Nick's wording, recorded only.
- Carried from review 2: `Flags.read` as a method signature checks its parameter bivariantly (see Approach decisions).
- Carried from review 1: `epic: string` could be `` `${string}#${number}` ``; `ServerOptions.flags` vs the local reader `flags` naming; `FlagsSetup.tsx:23` branches on `epic` presence, not `kind`; the green On colour has no stylesheet test; `test/pages.test.ts` builds `&quot;` into its expected text; the `POST` half of "answers the flags only to a GET or a HEAD" passes at base. (The `.flag-problems` copy nit is now finding 2.)

## Test quality
Tests added in the delta on the branch's side: 0. The tests the merge brings are PR #66's, reviewed on main, and they pass on the merge result. Tautology shapes found: 0. Whole-branch counts are in `pre-pr-review-1.md`; its one duplicate set is finding 1 here.

## Before opening the PR
- **CI readiness:** lint, typecheck, the touched suites and both `pnpm check:private` runs pass at `52b92d3`; the orchestrator's full `pnpm test` and `pnpm build` pass there too. CI does not run e2e.
- **Commit hygiene:** this doc goes in with the review commit. The branch carries `setlist-controller#68` feature commits, `setlist-controller#67` review and rule commits, and one merge commit, each with a noreply author.
- **Likely reviewer asks:** where the leader and band pages will get flag values; why the flags are read from a file with no `targets` object while the MIDI source is not; whether the `features` block reaches the redacted config example of setlist-controller#56.

## Verdict
Ready to open the PR with follow-ups. No confirmed finding gates it: zero CRITICAL, HIGH or MEDIUM. Review 2's gate, the merge with `origin/main`, is done and correct, and its open question A is closed by Nick's rule change. The three LOWs (two carried, one the merge exposed) are cheap and can ride a remediation pass or a follow-up. The confirmed list grew from two to three only by one LOW stylesheet duplication that main's new precedent made visible, plus one comment line in the merged header; this is the bottom of the barrel, not a branch that regressed.
