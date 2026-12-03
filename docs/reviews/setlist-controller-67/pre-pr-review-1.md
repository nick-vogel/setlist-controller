# Pre-PR review: setlist-controller#67 Feature flags and the per-ticket flow trial

**Branch:** `setlist-controller-67-feature-flags-per-ticket-flow` vs `origin/main` (merge-base `ad71c53`, "Merge pull request #52 from nick-vogel/merge-rules-reinstall-app")
**Reviewed at:** HEAD `f930679` (setlist-controller#68 Add the flag registry, the features block, and the flags on /setup) + 0 files with uncommitted changes, 0 untracked files, 20 files total, +556 / −18
**Reviewed against:** epic `nick-vogel/setlist-controller#67` (open; sub-issues #68 open and carried here, #69 open and skipped by this run), the flag contract in `nick-vogel/eng-pipeline#87` (Implementation and Testing Decisions), the global rules in `~/.claude/rules/`, and `.claude/rules/public-repository.md`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, ADRs or plan docs. Run with `--fresh`; no prior review of this branch.
**Date:** 2026-12-02
**Reviewer:** 2 code-review agents + 1 tautology-audit agent + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`) |
| Lint | `pnpm lint` | pass |
| Typecheck | `pnpm typecheck` | pass |
| Touched suites | `pnpm exec vitest run test/flags.test.ts test/pages.test.ts test/setup-screen.test.ts test/connections-config.test.ts` | pass: 4 files, 276 passed, 6 skipped (the Linux-only laptop refusal tests) |
| Setup e2e | `pnpm build && pnpm exec playwright test e2e/setup.spec.ts`, after the 5-minute load fell below the core count | pass: 10 of 10, the new Flags test on WebKit iPad and Chromium Android |
| Full `pnpm test` | not run | the touched files and the loader's own suite were run; the full suite runs at the merge gate |
| Private terms | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD` | pass |
| Tautology audit | scratch worktree at `ad71c53`, the branch's test files copied in (pass 1), then also `flags.ts`, `setup.ts`, `routes.ts`, `FlagsSetup.tsx` (pass 2) | pass 1: every new test red at base (import or 404), the Linux-only refusal test skipped on macOS. Pass 2: 6 green, see Test quality |
| Finding 1 proof | `node --test docs/reviews/setlist-controller-67/repro/review-1-flag-name.mjs` | red at `f930679`: `tsc` accepts `flags.read('release_chart_veiw')` |
| Finding 1 fix | the recommended diff applied in a scratch worktree at `f930679`, then `tsc -p .`, the repro, `vitest run test/flags.test.ts test/setup-screen.test.ts test/pages.test.ts`, `eslint` | repro green, typecheck clean, 267 passed, lint clean. With one registry entry added, the right name compiles and a misspelt one fails with TS2345 |
| Loader paths into `readFlags` | finder probe of `readFlags` over `null`, `[]`, `"x"`, `{}`, `__proto__`, `constructor`, `toString` keys | every path correct; prototype names are safe because values live in a `Map` and names in a `Set` |
| CI | read `.github/workflows/ci.yml` | lint, typecheck, `pnpm test`, build on `ubuntu-latest` for every push to a branch of the public repository, so the Linux-only refusal tests run there |

**Overall:** The flag registry, the `features` block, the read function and the Flags section on `/setup` meet every acceptance criterion of #68, the docs match the code apart from two small gaps, and lint, typecheck, the touched suites and the setup e2e are green. One real gap: the read function's name type never narrows to the registry, so a misspelt or removed flag name at a future call site compiles and silently reads off, which the ticket's own recorded decision relies on typecheck to catch. Fix that (a small, proven diff), trim the duplicated read-function tests, and sweep the comment hygiene before opening the PR.

## Approach decisions
- Flag name typing: `FlagName` derives from the real registry (`FLAGS` declared `as const satisfies readonly FlagDefinition[]`), `Flags` is generic in the names it reads with `FlagName` as its default, and `readFlags` infers its registry's names; the server types its one reader as `Flags`, so a call site can only read a flag the real registry holds, while a test registry keeps its own names. This overturns the reason recorded for "what the read function returns for a name the registry does not hold" ("the name is typed `release_*` or `ops_*` so most typos fail typecheck"); the runtime rule it records (off, never a throw) stands. Precedent: the template-literal name types the branch already uses on `ReleaseFlag` and `OpsFlag`.
- Flag name guard test: the repro is kept in the suite as a type test in `test/flags.test.ts` ("takes on the server's reader only a name the real registry holds ..."), `expectTypeOf<'release_chart_veiw'>().not.toExtend<Parameters<Flags['read']>[0]>()`, so `pnpm typecheck` goes red when the reader's name type widens again. Precedent: the `expectTypeOf` pins in `test/atem-switcher.test.ts`.

## Confirmed Issues
### 1. A misspelt or removed flag name at a call site compiles and reads off — MEDIUM
- **Location:** `src/server/flags.ts:23`, `src/server/flags.ts:27`, `src/server/flags.ts:30-33`, `src/server/flags.ts:43`, `src/server/server.ts:127`
- **Attribution:** introduced. `src/server/flags.ts` is new in this branch (`git diff --name-status ad71c53` lists it as `A`), first added by `df24669` "setlist-controller#68 Add the flag registry, the features block, and the flags on /setup".
- **Real-world trigger:** no call site reads a flag yet, so nothing is wrong at run time today. The trigger arrives with the next flagged epic: a ticket that reads `release_<feature>` with a typo, or the epic's removal ticket that deletes the registry entry and misses one call site. Either compiles, and that code path reads off for good: after the production flip, the shipped feature stays hidden with no error. `/setup` lists the block's name as unknown only when the block still holds it. MEDIUM, capped: it is the silent-wrong-result class with no live call site yet; it becomes a live defect the moment `git grep -n "flags.read(" src` returns a hit.
**Evidence**
```ts
export type FlagName = FlagDefinition['name'];          // `release_${string}` | `ops_${string}`
export const FLAGS: FlagDefinition[] = [];
export type Flags = {
  read(name: FlagName): boolean;
```
`FLAGS` is annotated `FlagDefinition[]`, so `FlagName` is the template-literal union and never the registry's names, whatever the registry holds. `test/flags.test.ts:111` casts `'release_retired_feature' as FlagName`, a cast that does nothing for the same reason.
**Failure mode** — `declare const flags: Flags; flags.read('release_chart_veiw')` typechecks (`tsc` exit 0), and at run time `readFlags({ release_chart_view: true }, registry).read('release_chart_veiw')` returns `false` while the correctly spelt name returns `true`. Proved by `docs/reviews/setlist-controller-67/repro/review-1-flag-name.mjs`, red at `f930679`.
**Recommended fix**
```diff
--- a/src/server/flags.ts
+++ b/src/server/flags.ts
 export type FlagDefinition = ReleaseFlag | OpsFlag;
-export type FlagName = FlagDefinition['name'];
 
 // The registry: every flag the server has. Empty until a flagged epic's first ticket adds its
 // release flag here.
-export const FLAGS: FlagDefinition[] = [];
+export const FLAGS = [] as const satisfies readonly FlagDefinition[];
+export type FlagName = (typeof FLAGS)[number]['name'];
 
 // The one way the server reads a flag. Every call site gets it from startServer.
-export type Flags = {
+export type Flags<Name extends string = FlagName> = {
   // The flag's value: the block's value for it, or its default, off. A name the registry does not
   // hold reads off too.
-  read(name: FlagName): boolean;
+  read(name: Name): boolean;
@@
-export function readFlags(features: unknown, registry: readonly FlagDefinition[]): Flags {
+export function readFlags<const Registry extends readonly FlagDefinition[]>(features: unknown, registry: Registry): Flags<Registry[number]['name']> {
--- a/src/server/server.ts
+++ b/src/server/server.ts
-import { FLAGS, readFlags, type FlagDefinition } from './flags.ts';
+import { FLAGS, readFlags, type FlagDefinition, type Flags } from './flags.ts';
@@
-  const flags = readFlags(connectionsConfig.features, registry);
+  const flags: Flags = readFlags(connectionsConfig.features, registry);
--- a/test/flags.test.ts
+++ b/test/flags.test.ts
-import { FLAGS, readFlags, type FlagDefinition, type FlagName } from '../src/server/flags.ts';
+import { FLAGS, readFlags, type FlagDefinition } from '../src/server/flags.ts';
@@
+const REAL_REGISTRY: readonly FlagDefinition[] = FLAGS;
+
 const flagsWith = async (connectionsConfig: string) => {
@@
-    expect(flags.read('release_retired_feature' as FlagName)).toBe(false);
+    expect(flags.read('release_retired_feature')).toBe(false);
@@
-    expect(status.flags.map(({ name, value }) => ({ name, value }))).toEqual(FLAGS.map(({ name }) => ({ name, value: false })));
+    expect(status.flags.map(({ name, value }) => ({ name, value }))).toEqual(REAL_REGISTRY.map(({ name }) => ({ name, value: false })));
@@
-    expect(FLAGS.flatMap(contractProblems)).toEqual([]);
-    expect(new Set(FLAGS.map((flag) => flag.name)).size).toBe(FLAGS.length);
+    expect(REAL_REGISTRY.flatMap(contractProblems)).toEqual([]);
+    expect(new Set(REAL_REGISTRY.map((flag) => flag.name)).size).toBe(REAL_REGISTRY.length);
```
**Remediation brief**
- **Design intent:** one registry in code (`FLAGS`), one read function (`readFlags` builds it once in `startServer` from the connections config's `features` block), every default off. The type of a call site's argument is the registry's own names, so the compiler, not a run-time lookup, catches a name that is in no registry. While the registry is empty, `FlagName` is `never` and no production code can read a flag, which is correct: there is none. Tests still pass a registry of their own through `ServerOptions.flags` / `RigOptions.flags`; `readFlags` infers that registry's names for its own reader, and `ServerOptions.flags` stays `readonly FlagDefinition[]`.
- **Full surface:** `src/server/flags.ts:23` (move `FlagName` below `FLAGS` and derive it), `:27` (`FLAGS` as `as const satisfies`), `:30-33` (generic `Flags`), `:43` (generic `readFlags`); `src/server/server.ts:19` (import `Flags`), `:127` (type the reader `Flags`); `test/flags.test.ts:5` (drop `FlagName` import), `:111` (drop the cast), `:147`, `:166-167` (`FLAGS` is now an empty tuple whose element type is `never`, so `FLAGS.map((flag) => flag.name)` fails typecheck: read it through a `readonly FlagDefinition[]` binding). `server.ts:118` (`flags: registry = FLAGS`), `test/harness.ts` `RigOptions.flags` and `e2e/setup.spec.ts` need no change; both were typechecked with the diff.
- **Must preserve:** the run-time rule that a name the registry does not hold reads off and never throws (`test/flags.test.ts` "never uses a name the registry does not hold, even one the block turns on"); `ServerOptions.flags` defaulting to the real registry ("the suite" test in `test/flags.test.ts`); every test passing its own registry (`test/flags.test.ts`, `test/setup-screen.test.ts` "answers the flags only to a GET or a HEAD", `e2e/setup.spec.ts` "the setup screen lists each flag ..."); the existing comments on `FLAGS` and `Flags`, unchanged.
- **Do not touch:** the off-not-throw behaviour of `read` for an unknown name (a recorded decision, see Reviewed and Dismissed); the `Map`/`Set` storage in `readFlags` (proved safe against prototype keys).
- **Proof:** `node --test docs/reviews/setlist-controller-67/repro/review-1-flag-name.mjs` fails now ("tsc accepted a flag name that is in no registry") and passes after the fix (checked in a scratch worktree). Then `pnpm typecheck` and `pnpm exec vitest run test/flags.test.ts test/setup-screen.test.ts`.

### 2. The read-function tests repeat the setup-screen tests' rules — LOW
- **Location:** `test/flags.test.ts:98-128` ("the read function")
- **Attribution:** introduced (`test/flags.test.ts` is new in this branch).
- **Real-world trigger:** none for a user; a maintainer changing a rule edits two tests for it. LOW.
**Evidence** — `status()` builds every row's value by calling the same `read` closure (`src/server/flags.ts:59-63`), so the route tests already observe `read` for every registry name:
- "returns the value the block gives a flag, and off for a flag the block leaves out" (`:101`) repeats "gives each flag the value the setup screen shows, and a flag it leaves out reads off" (`:55`).
- "reads a flag with a bad value off, and the rest of the block as it stands" (`:115`) repeats "reports a value that is not true or false, and reads that flag off" (`:81`).
- "reads every flag off when the block is not an object or the file has no block" (`:122`) repeats "reports a block that is not an object once, and reads every flag off" (`:88`) and the "a connections config with no features block" table (`:131-137`). It is also green at base once `flags.ts` alone is copied in (tautology pass 2), since the base loader gives no `features` at all.
**Failure mode** — one rule, two tests, against `tests-state-a-rule` ("a duplicate that covers a rule an existing test already covers").
**Recommended fix** — delete the three tests at `:101`, `:115` and `:122`; keep "never uses a name the registry does not hold, even one the block turns on" (`:108`), the one case no route shows, and its describe block and comment.
**Remediation brief**
- **Design intent:** the contract's testing decision is the highest seam, the `/api/setup/flags` response the setup screen reads. The read function is tested directly only where that seam cannot see it: a name outside the registry, which `status()` never lists.
- **Full surface:** `test/flags.test.ts:101-106`, `:115-120`, `:122-128`. The fixtures they use stay, since the route tests use them too.
- **Must preserve:** `:108` and the `reader` helper it uses; the comment at `:96-97`, which still states why the block exists. Apply after finding 1, which edits `:111`.
- **Do not touch:** the route-level tests at `:53-94` and `:130-138`.
- **Proof:** `pnpm exec vitest run test/flags.test.ts` passes with 12 tests in place of 15, and a mutation that reports an unknown name but still stores its value (`src/server/flags.ts:51-53`: make the `else if` at `:52` a plain `if`, so a boolean under an unknown name reaches `values.set`) still turns `:108` red. That is the mutation the route tests alone let through, since `status()` never lists an unknown name.

### 3. Comment hygiene — LOW (aggregated)
- `src/server/flags.ts:40-42` — "undefined when the file had no block, or when the file itself could not be read, in which case the connections section already shows the file's problem." → "undefined when the file had no block, or was missing, unreadable, not JSON or not a JSON object, in which case the connections section already shows the file's state."
- `docs/install.md:311` — "A file that is missing, cannot be read or is not JSON turns every flag off, and the Connections section shows the file's problem." → "A file that is missing, cannot be read or is not JSON turns every flag off; the Connections section says there is no file, or shows the file's problem." (a missing file has no problem; the section says "No connections config.")
- `docs/install.md:305` — "lists every flag in the registry with its kind and On or Off" → "lists every flag in the registry with its kind, a release flag's epic, and On or Off"

## Needs Further Investigation
### A. The ProPresenter host example in `docs/install.md` section 7 is a private-range address, not an RFC 5737 one — confirm whether it is the stage network's real address
Outside this branch's diff (pre-existing, untouched). `.claude/rules/public-repository.md` asks for documentation addresses from RFC 5737 (`192.0.2.x`). Nick knows whether it is the real stage address; if it is, it goes on the private terms list and the example becomes `192.0.2.x` in a follow-up. This doc does not quote it.

## Reviewed and Dismissed
- The problem sentences in `test/flags.test.ts:78`, `:85`, `:92` as copy tests — each observes a branch through its text, and the nearest precedent asserts full problem sentences the same way (`test/pedal.test.ts:211`, `:298`, `:305`).
- `aria-label={name}` on each flag row hiding the kind and value from a screen reader — mirrors `web/src/ConnectionsSetup.tsx:42`, and the e2e locator relies on it; screen-reader behaviour unverified and not specific to this branch.
- The Linux-only "refuses the flags to any machine but the laptop" never runs — `.github/workflows/ci.yml` runs `pnpm test` on `ubuntu-latest` for every push to a branch of the public repository.
- A `null` or primitive `features` block untested — it takes the same `features !== undefined && !isObject(features)` branch as the array fixture.
- Prototype names (`__proto__`, `constructor`, `toString`) in the block — values live in a `Map` and known names in a `Set`; probed, every one is reported as unknown and reads off.
- "a search for `release_` lists every flag still to go" (`src/server/flags.ts:3-5`) — the contract's own wording, eng-pipeline#87 user story 19.
- `read` returning off for a name the registry lacks, not throwing — a recorded decision; finding 1 moves the guard to compile time and keeps this.
- The stylesheet test "sets a flag name in a monospaced face that wraps anywhere, so a long name never widens the page" claiming layout it cannot measure — the file states its limit at `test/pages.test.ts:32`, and it mirrors the join URL test at `:564`.
- `features` leaking into `/api/setup/connections` — `connectionsStatus` picks its fields explicitly.
- The `"...": "the targets, as above"` placeholder in the docs example — follows the section's existing placeholder convention.

## Minor / nits
- `src/server/flags.ts:16-18`: `epic: string` could be `` `${string}#${number}` `` so a bare `#67` fails at compile time; the registry test holds it at run time.
- `src/server/server.ts:62-65`: `ServerOptions.flags` is a registry while the local `flags` at `:127` is the reader; `flagRegistry` would read better.
- `web/src/styles.css:1140-1145`: `.flag-problems` copies `.pedal-problems` byte for byte; the Connections problems copy it too, so this follows precedent.
- `web/src/FlagsSetup.tsx:23` branches on `epic` presence, not on `kind`; the server only sends `epic` for a release flag.
- `test/pages.test.ts:868` asserts the row's class and `aria-label` string; the green On colour (`.flag.on .flag-value`) has no test, unlike the Connections precedent's "marks a not-configured row in red" (`test/pages.test.ts:2102`).
- `test/pages.test.ts:879` builds `&quot;` into the expected text, and its second assertion checks the same list.
- `test/setup-screen.test.ts` "answers the flags only to a GET or a HEAD": its `POST` half passes at base, since the static handler answers 405 to any POST; the HEAD and GET halves make it red. Same shape as the pedal and connections tests.

## Test quality
Tests added: 23 (15 in `test/flags.test.ts`, 5 in `test/pages.test.ts`, 2 in `test/setup-screen.test.ts`, 1 in `e2e/setup.spec.ts`). Green against `$BASE` with only the test files copied: 0 (the Linux-only refusal test is skipped on macOS and runs in CI). Green in pass 2, with the new modules copied in but not the loader, server or `Setup.tsx`: 6.
- The three `FlagsSetup` render tests in `test/pages.test.ts`: expected, the component under test was copied in.
- "holds every flag under the contract": vacuous while `FLAGS` is empty, and meant for the first entry; keep.
- "has a contract check that catches each way an entry can break it": tests the test file's own `contractProblems`, and says why (the registry starts empty); keep until the first real entry exercises the check.
- "reads every flag off when the block is not an object or the file has no block": a duplicate, finding 2.
No tautology shapes beyond those.

## Before opening the PR
- **CI readiness:** lint, typecheck, the touched suites and the setup e2e pass at `f930679`. CI on the public repository runs lint, typecheck, `pnpm test` and build on Linux, so the Linux-only refusal tests run there. The run's proposal "Run the laptop-only refusal tests somewhere since CI was removed" rests on CI being gone, which `.github/workflows/ci.yml` contradicts; check it before filing.
- **Commit hygiene:** three commits, all `setlist-controller#68`; this doc and its repro go in with the review commit.
- **Likely reviewer asks:** whether `FlagName` catches a typo (finding 1); where the leader and band pages will get flag values (the run's proposal); whether the `features` block reaches the redacted config example of setlist-controller#56.

## Verdict
Not ready as-is, ready after one small fix. Gate: finding 1 (MEDIUM) before the PR opens; findings 2 and 3 (LOW) are cheap and belong in the same remediation. Finding A is a pre-existing follow-up for Nick. No prior review findings to close.

## Remediation — 2026-12-02
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `66e663c` setlist-controller#67 pre-PR review 1 finding 1: A misspelt or removed flag name at a call site compiled and read off | red→green: `node --test docs/reviews/setlist-controller-67/repro/review-1-flag-name.mjs`, and the new type test red under `pnpm typecheck` (TS2554 at `test/flags.test.ts:116`) before the fix, green after; `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run test/flags.test.ts test/setup-screen.test.ts test/pages.test.ts test/connections-config.test.ts` (277 passed, 6 skipped) | 0 | proved by execution |
| 2 (LOW) | — deferred | — | — | LOW tail, left for Nick (eng-pipeline#34) |
| 3 (LOW) | — deferred | — | — | LOW tail, left for Nick (eng-pipeline#34) |

The diff is type-only (erasable syntax), so the server's run-time code is unchanged; `e2e/setup.spec.ts` was typechecked with it and not re-run.

### Known regressions, deferred
None.

### Rework briefs
None.
