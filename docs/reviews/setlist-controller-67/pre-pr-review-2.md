# Pre-PR review: setlist-controller#67 Feature flags and the per-ticket flow trial

**Branch:** `setlist-controller-67-feature-flags-per-ticket-flow` vs `origin/main` (merge-base `ad71c53`, "Merge pull request #52 from nick-vogel/merge-rules-reinstall-app")
**Reviewed at:** HEAD `d2ec895` (setlist-controller#67 pre-PR review 1 remediation closure table) + 0 files with uncommitted changes, 0 untracked files, 22 files total, +776 / −18
**Delta under review:** since `f930679` (setlist-controller#68 Add the flag registry, the features block, and the flags on /setup), the commit `pre-pr-review-1.md` reviewed. The delta is `66e663c` (pre-PR review 1 finding 1) and `d2ec895` (closure table), plus the review commit `a393471`: 5 files, +233 / −13, of which 3 are code (`src/server/flags.ts`, `src/server/server.ts`, `test/flags.test.ts`, +19 / −13).
**Reviewed against:** epic `nick-vogel/setlist-controller#67` and its sub-issue #68 (as distilled in `pre-pr-review-1.md`), the flag contract in `nick-vogel/eng-pipeline#87`, `pre-pr-review-1.md` (its findings, Approach decisions and closure table), the global rules in `~/.claude/rules/`, and `.claude/rules/public-repository.md`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, ADRs or plan docs.
**Date:** 2026-12-02
**Reviewer:** 1 code-review agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `pnpm install --frozen-lockfile` | up to date |
| Lint | `pnpm lint` | pass (exit 0) |
| Typecheck | `pnpm typecheck` (`tsc`; `tsconfig.json` includes `test`) | pass (exit 0) |
| Touched suites | `pnpm exec vitest run test/flags.test.ts test/setup-screen.test.ts` | pass: 2 files, 30 passed, 6 skipped (the Linux-only laptop refusal tests) |
| Prior finding 1 repro | `node --test docs/reviews/setlist-controller-67/repro/review-1-flag-name.mjs` | pass (was red at `f930679`) |
| Prior finding 1 against its intent, with a real registry entry | finder probe: a copy of `flags.ts` with `{ name: 'release_chart_view', kind: 'release', default: false, epic: 'setlist-controller#67' }` in `FLAGS`, compiled with the repo's `tsc` | the right name compiles on a `Flags`, the misspelt one fails, `server.ts`'s `const flags: Flags = readFlags(connectionsConfig.features, registry)` and the `flags: registry = FLAGS` default compile, `status()` compiles, `FLAGS.map(...)` compiles |
| New type test can go red | scratch worktree at `f930679` with the branch's `test/flags.test.ts` copied in, `tsc -p .`; finder probes with `FlagName` widened back to `FlagDefinition['name']`, with `FLAGS` empty and with one entry | red at `f930679` (`test/flags.test.ts(118,46): error TS2554`), red under both widened probes, green at HEAD and with a real entry |
| Private terms | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD` | pass (exit 0); every commit's author and committer is the noreply address |
| Mergeability with the PR base | `git merge-tree --write-tree origin/main HEAD` | **conflict** in `src/server/connections-config.ts`; see Before opening the PR |
| Full `pnpm test`, `pnpm build`, `pnpm test:e2e` | not run | the delta is type-only (erasable syntax), so run-time code is unchanged since `f930679`, whose setup e2e passed in review 1; the 5-minute load was 18.33 on 14 cores; the full checks belong after the merge with `origin/main` |
| Tautology audit | the one new test (the type test), above | goes red at `f930679`; no tautology shape |

**Overall:** Prior finding 1 (MEDIUM) is fixed, and fixed against its intent: a misspelt or removed flag name on the server's reader now fails the typecheck, and still does once the registry holds a real entry, while the run-time rule that an unknown name reads off is unchanged. Nothing MEDIUM or higher is open. The two LOW findings from review 1 (duplicated read-function tests, comment hygiene) were deferred and still stand, re-emitted below. Before the PR opens, the branch needs `origin/main` merged in: PR #66 added a `midi` entry to the same lines of the connections config loader that this branch extends with `features`, and the merge conflicts.

## Approach decisions
- Flag name typing (carried from review 1, now landed in `66e663c`): `FlagName` derives from the real registry (`FLAGS` declared `as const satisfies readonly FlagDefinition[]`), `Flags` is generic in the names it reads with `FlagName` as its default, and `readFlags` infers its registry's names; the server types its one reader as `Flags`, so a call site can only read a flag the real registry holds, while a test registry keeps its own names. Precedent: the template-literal name types on `ReleaseFlag` and `OpsFlag`.
- Flag name guard test (carried from review 1): the type test in `test/flags.test.ts` ("takes on the server's reader only a name the real registry holds ...") pins the `Flags` type; `pnpm typecheck` goes red when it widens. Precedent: the `expectTypeOf` pins in `test/atem-switcher.test.ts`.
- `Flags.read` stays a method signature (this review): every interface of this shape in `src/server` uses method syntax (`src/server/devices.ts:17`, `src/server/lateness.ts:12`, `src/server/power.ts:18`, `src/server/cues.ts:38`), so the bivariance hardening in Minor / nits is not taken without a reason beyond it.

## Prior-review closure
| Prior finding | Status | How verified |
| --- | --- | --- |
| 1. A misspelt or removed flag name at a call site compiles and reads off (MEDIUM) | fully fixed | repro green; type test red at `f930679` and under a widened `FlagName`, green at HEAD and with a real entry; run-time behaviour unchanged |
| 2. The read-function tests repeat the setup-screen tests' rules (LOW) | untouched, deferred as the LOW tail (closure row "LOW tail, left for Nick (eng-pipeline#34)") | the three tests are still at `test/flags.test.ts:103`, `:121`, `:128`; re-emitted as finding 1 |
| 3. Comment hygiene (LOW) | untouched, deferred as the LOW tail | all three texts still present; re-emitted as finding 2 |

Fully fixed 1, partially fixed 0, untouched 2 (both LOW, both deferred by the remediation's own LOW-tail rule, not escalated). No prior finding was "resolved" by editing only a comment or a doc. The prior doc's "Known regressions, deferred" list is empty.

## Confirmed Issues
### 1. The read-function tests repeat the setup-screen tests' rules — LOW
- **Location:** `test/flags.test.ts:103-108`, `:121-126`, `:128-134` ("the read function")
- **Attribution:** introduced (`test/flags.test.ts` is new in this branch, added by `df24669`); untouched by the remediation. This is `pre-pr-review-1.md` finding 2, deferred as the LOW tail.
- **Real-world trigger:** none for a user; a maintainer changing a rule edits two tests for it. LOW.
**Evidence** — `status()` builds every row's value by calling the same `read` closure (`src/server/flags.ts:57-63`), so the route tests already observe `read` for every registry name:
- "returns the value the block gives a flag, and off for a flag the block leaves out" (`:103`) repeats "gives each flag the value the setup screen shows, and a flag it leaves out reads off" (`:57`).
- "reads a flag with a bad value off, and the rest of the block as it stands" (`:121`) repeats "reports a value that is not true or false, and reads that flag off" (`:83`).
- "reads every flag off when the block is not an object or the file has no block" (`:128`) repeats "reports a block that is not an object once, and reads every flag off" (`:90`) and the "a connections config with no features block" table (`:136-144`).
**Failure mode** — one rule, two tests, against `tests-state-a-rule` ("a duplicate that covers a rule an existing test already covers").
**Recommended fix** — delete the three tests at `:103`, `:121` and `:128`. Keep "never uses a name the registry does not hold, even one the block turns on" (`:110`), the one run-time case no route shows, the type test at `:117`, and the describe block with its comment at `:98-99`.
**Remediation brief**
- **Design intent:** the contract's testing decision is the highest seam, the `/api/setup/flags` response the setup screen reads. The read function is tested directly only where that seam cannot see it: a name outside the registry, which `status()` never lists, and the compile-time name type.
- **Full surface:** `test/flags.test.ts:103-108`, `:121-126`, `:128-134`. The fixtures and the `reader` helper they use stay, since `:110` and the route tests use them.
- **Must preserve:** `:110` ("never uses a name the registry does not hold ...") and the `reader` helper; `:117` (the type test, pre-PR review 1 finding 1's guard); the comment at `:98-99`.
- **Do not touch:** the route-level tests at `:56-96` and `:136-144`; `REAL_REGISTRY` at `:49` (load-bearing while `FLAGS` is the empty tuple, see Reviewed and Dismissed).
- **Proof:** `pnpm exec vitest run test/flags.test.ts` passes with 13 tests in place of 16, and `pnpm typecheck` stays green. A mutation that reports an unknown name but still stores its value (`src/server/flags.ts:52`: make the `else if` a plain `if`, so a boolean under an unknown name reaches `values.set` at `:53`) still turns `:110` red; that is the mutation the route tests alone let through.

### 2. Comment hygiene — LOW (aggregated)
- `src/server/flags.ts:40-42` — "undefined when the file had no block, or when the file itself could not be read, in which case the connections section already shows the file's problem." → "undefined when the file had no block, or was missing, unreadable, not JSON or not a JSON object, in which case the connections section already shows the file's state."
- `docs/install.md:311` — "A file that is missing, cannot be read or is not JSON turns every flag off, and the Connections section shows the file's problem." → "A file that is missing, cannot be read or is not JSON turns every flag off, and the Connections section says there is no file, or shows the file's problem." (a missing file has no problem; the section says "No connections config.")
- `docs/install.md:305` — "lists every flag in the registry with its kind and On or Off" → "lists every flag in the registry with its kind, a release flag's epic, and On or Off"

## Needs Further Investigation
### A. The ProPresenter host example in `docs/install.md` section 7 is a private-range address, not an RFC 5737 one — confirm whether it is the stage network's real address
Carried from `pre-pr-review-1.md` finding A. Outside this branch's diff (pre-existing, untouched). `.claude/rules/public-repository.md` asks for documentation addresses from RFC 5737 (`192.0.2.x`). Nick knows whether it is the real stage address; if it is, it goes on the private terms list and the example becomes `192.0.2.x` in a follow-up. This doc does not quote it.

## Reviewed and Dismissed
- The server reader's narrowing rests on the `: Flags` annotation at `src/server/server.ts:127`; without it `readFlags` infers the wide `release_*` / `ops_*` union from `registry: readonly FlagDefinition[]` (finder probe) — this is the mechanism review 1's Approach decision chose, the annotation sits on the one reader every call site gets, and any module that takes the reader as a `Flags` parameter gets the narrow default type on its own. A later edit that deletes the annotation is not a defect of this branch.
- The type test's name says "the server's reader" while it pins the `Flags` type — `Flags` is the type the server's reader is declared with at `server.ts:127`; the name states the rule it guards.
- The `const` type parameter on `readFlags` has no caller that passes a literal registry (every test registry is typed `FlagDefinition[]`, so its reader takes the wide union) — part of review 1's recorded mechanism, it costs nothing at run time, and the probe showed it narrows an inline literal registry as intended for a flagged epic's tests.
- `REAL_REGISTRY: readonly FlagDefinition[] = FLAGS` (`test/flags.test.ts:49`) has no comment — it is load-bearing while `FLAGS` is the empty tuple (`FLAGS.map((flag) => flag.name)` fails with TS2339 on `never`, finder probe), and removing it fails the typecheck at once, so no maintainer can make a silent mistake with it.
- While `FLAGS` is empty, `Flags['read']` takes `never`, so the type test is green partly because nothing extends `never` — it is not vacuous: it went red under a widened `FlagName` both with `FLAGS` empty and with one entry.
- `as const` on future registry entries against `ServerOptions.flags: readonly FlagDefinition[]`, `status()`'s `epic` output and the contract test — finder probe with a real entry: all compile.
- Carried from review 1, re-checked as unchanged by the delta: the off-not-throw rule for an unknown name (recorded decision); `Map` / `Set` storage against prototype keys; the problem sentences as copy tests; `aria-label={name}` on flag rows; the Linux-only refusal test (CI runs it); a `null` or primitive `features` block; the `release_` search comment; the stylesheet test's stated limit; `features` not leaking into `/api/setup/connections`; the docs example's placeholder.

## Minor / nits
- `src/server/flags.ts:33`: `read(name: Name): boolean` is a method signature, so TypeScript checks its parameter bivariantly, and the narrow `Flags` reader can be assigned to a `Flags<FlagDefinition['name']>` (or `Flags<string>`) binding without an error, after which a misspelt name compiles there (finder probe). Property syntax, `read: (name: Name) => boolean;`, rejects that assignment (TS2322) and still accepts `server.ts:127`. Not taken, since it breaks the repo's uniform method-signature style (see Approach decisions) and needs someone to write the wide type on purpose; revisit if a flag-reading helper ever takes a wide `Flags`.
- Carried from review 1, unchanged: `epic: string` could be `` `${string}#${number}` ``; `ServerOptions.flags` vs the local reader `flags` naming (`flagRegistry` would read better); `.flag-problems` copies `.pedal-problems`; `FlagsSetup.tsx:23` branches on `epic` presence, not `kind`; the green On colour has no stylesheet test; `test/pages.test.ts:879` builds `&quot;` into its expected text; the `POST` half of "answers the flags only to a GET or a HEAD" passes at base.

## Test quality
Tests added in the delta: 1 (the type test at `test/flags.test.ts:117`). Green against `f930679`: 0 (red with TS2554). Tautology shapes found: 0. The `REAL_REGISTRY` swaps at `:154`, `:172-173` keep the same assertions, and dropping the `as FlagName` cast at `:113` keeps the run-time unknown-name test compiling through the test registry's wide type. Whole-branch counts are in `pre-pr-review-1.md`; the one duplicate set it found is finding 1 here.

## Before opening the PR
- **Merge `origin/main` first.** `git merge-tree --write-tree origin/main HEAD` conflicts in `src/server/connections-config.ts`: `origin/main` (`d92f8ae`, PR #66, `1a2da02` "MIDI input: each source goes to the consumer that names it") adds a `midi: MidiSources` field to `ConnectionsConfig`, a `midi: noSources()` to the `none` helper and a `midi: midiSources(...)` to the loaded return, on the same lines where this branch adds `features` to the type, a `features` parameter to `none`, and `features` to the loaded return. The resolution keeps both: `none` returns `{ ..., targets: [], midi: noSources(), features }`, the loaded return carries both `midi` and `features`, and the header comment keeps both the `midi` and the `features` paragraphs. `README.md`, `docs/install.md`, `src/server/server.ts`, `src/shared/setup.ts`, `test/pages.test.ts` and `web/src/styles.css` auto-merge; read `docs/install.md`'s connections config example after the merge so it shows `midi`, `targets` and `features` together. Then run the full checks (`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:e2e`) on the merge result.
- **CI readiness:** lint and typecheck pass at `d2ec895`; the touched suites pass; the full suite, build and e2e were not re-run for a type-only delta and are due after the merge above.
- **Commit hygiene:** this doc goes in with the review commit. The branch carries `setlist-controller#68` feature commits and `setlist-controller#67` review commits, each with a noreply author.
- **Likely reviewer asks:** where the leader and band pages will get flag values; whether the `features` block reaches the redacted config example of setlist-controller#56; how `features` and `midi` sit side by side in the connections config file once main is merged.

## Verdict
Ready to open the PR with follow-ups, once `origin/main` is merged in and the full checks pass on the result. No confirmed finding gates the PR: zero CRITICAL, HIGH or MEDIUM. The prior round's one MEDIUM is fully fixed and verified against its intent; its two LOWs (findings 1 and 2 here) are cheap and untouched, and can ride a remediation pass or a follow-up. The confirmed list shrank from three to two, both carried LOWs, which is the expected shape for a clean re-review. The gate is the merge conflict with `origin/main` in `src/server/connections-config.ts`, which is a merge task, not a finding.
