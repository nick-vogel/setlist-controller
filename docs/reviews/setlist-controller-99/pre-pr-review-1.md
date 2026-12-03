# Pre-PR review: setlist-controller#99 Add the release_lights_failover flag, off

**Branch:** `setlist-controller-99-release-lights-failover-flag` vs `origin/main` (merge-base `8ab9d51`, "Merge pull request #110 from nick-vogel/setlist-controller-54-release-copy")
**Reviewed at:** HEAD `dbf4ddc` (Merge remote-tracking branch 'origin/main' into setlist-controller-99-release-lights-failover-flag) + 0 files with uncommitted changes, 0 untracked files, 5 files total, +60 / −6
**Reviewed against:** issue not read: no network; judged against commit `e0a93f3` ("setlist-controller#99 Add the release_lights_failover flag, off"), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, and the Approach decisions in `docs/reviews/setlist-controller-67/pre-pr-review-2.md` and `pre-pr-review-3.md`. No `CONTEXT.md`, ADRs, plan docs, or prior review docs exist for this issue.
**Date:** 2026-12-03
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `vite`, `vitest`) |
| Typecheck | `pnpm typecheck` (`tsc`, includes `src`, `web`, `test`, `e2e`) | pass (exit 0) |
| Lint | `pnpm lint` (`eslint .`) | pass (exit 0) |
| Build | `pnpm build` (`vite build`) | pass (exit 0; `dist/web` built in 92ms) |
| Pure unit suites | `pnpm exec vitest run test/pages.test.ts test/conflict-markers.test.ts test/readme.test.ts` | pass: 3 files, 244 passed |
| Flag suite (non-socket tests) | `pnpm exec vitest run test/flags.test.ts` | 9 passed (direct `readFlags`, `expectTypeOf`, and flag-registry contract checks); 11 failed with `connect EPERM 127.0.0.1:<port>` because the Antigravity CLI sandbox blocks loopback TCP connections |
| Full `pnpm test` and `pnpm test:e2e` | not completed in sandbox | loopback TCP connections (`127.0.0.1`) fail with `EPERM` in this sandbox; requires an unsandboxed run (the asking session / CI) |
| Private terms & commit metadata | `git log --format` + full manual inspection of all 5 changed files; `pnpm check:private` not run in sandbox | all commits (`e0a93f3`, `dbf4ddc`) authored and committed by the GitHub noreply address; diff contains no org, person, sermon, network, or home-folder details. `pnpm check:private` failed with `EPERM` reading `/Users/nick/.config/setlist-controller/private-terms.txt` outside the workspace — must run outside the sandbox before merge |
| Runtime probe against `$BASE` and HEAD | `node --input-type=module` in `mktemp -d` comparing `git show 8ab9d51:src/server/flags.ts` and HEAD `src/server/flags.ts` with `loadConnectionsConfig` | at `$BASE`: `good.json` and `missing.json` give `flags: []`, and `features-lights-failover.json` reports unknown-flag problem and reads `false`; at HEAD: `good.json`, `missing.json`, explicit `false`, and non-boolean `"yes"` all read `false` (the last with a problem), and `features-lights-failover.json` reads `true` with `problems: []` |
| Type probe against `$BASE`, HEAD, and widened `FlagName` | `tsc` in `mktemp -d` against real `expect-type` (`vitest`), `git show 8ab9d51:src/server/flags.ts`, and HEAD `src/server/flags.ts` | HEAD compiles `flags.read('release_lights_failover')` and rejects `flags.read('release_lights_failover_typo')` (TS2345); new `expectTypeOf<'release_lights_failover'>().toExtend<...>()` fails at `$BASE` (TS2554) and passes at HEAD; wrong name fails at HEAD (TS2344); widened `FlagName` still fails `test/flags.test.ts:119-121` (TS2554) |
| Whole-surface & stale-comment check | `git grep` across `src/`, `web/`, `test/`, `e2e/`, `docs/install.md`, `docs/merge-rules.md`, `README.md`, `AGENTS.md` | confirmed no other "none yet" / "starts empty" / "empty until" references remain; no production call site calls `flags.read` yet; no other test assumes `FLAGS` is empty |
| Tautology audit (base-checkout execution) | not run in a scratch worktree | non-Claude runs keep `git worktree add` out of the run; proved every new test fails against `$BASE` via the runtime and `tsc` probes above, and audited all 5 new tests for tautology shapes statically (see Test quality) |

**Overall:** The flag registration and docs update are clean and match the `eng-pipeline#87` / `setlist-controller#67` flag contract: `release_lights_failover` is registered in `src/server/flags.ts` as a release flag for `setlist-controller#98` defaulting to `false`, `FlagName` narrows to `'release_lights_failover'` and rejects typos at compile time, `AGENTS.md` records `setlist-controller#98` as the first per-ticket epic, and typecheck, lint, build, and all non-socket tests pass. No CRITICAL, HIGH, or MEDIUM issues were found. One LOW finding stands: `test/flags.test.ts:160-163` adds a direct `readFlags` unit test that repeats the on/off rules already verified at the `/api/setup/flags` seam in `:144-158` and at the type level in `:165-167`.

## Approach decisions
- Flag name typing and guard test (carried from `setlist-controller#67` `pre-pr-review-2.md` and `pre-pr-review-3.md`): `FlagName` derives from `FLAGS` (`as const satisfies readonly FlagDefinition[]`), `Flags` defaults to `FlagName`, `server.ts:127` types the server reader as `Flags`, and `expectTypeOf` tests in `test/flags.test.ts` pin both rejection of unknown names (`:119-121`) and acceptance of registered names (`:165-167`).
- Flag test seam (carried from `setlist-controller#67` `pre-pr-review-3.md` Finding 1): runtime on/off behaviour for registered flags is tested at the highest seam (`/api/setup/flags` via `rig.flags()`), which calls `status()` -> `read(flag.name)`; `readFlags(...).read(...)` is tested directly only where the route seam cannot observe it (unknown names outside the registry).

## Confirmed Issues
### 1. The new read-function test for release_lights_failover repeats the setup-screen route tests' rules — LOW
- **Location:** `test/flags.test.ts:142`, `test/flags.test.ts:160-163`
- **Attribution:** introduced by `e0a93f3` (`setlist-controller#99 Add the release_lights_failover flag, off`), verified via `git log --oneline --reverse -S'realReader' 8ab9d51..HEAD` and `git show 8ab9d51:test/flags.test.ts` (absent at `$BASE`).
- **Real-world trigger:** none for a user; a maintainer changing or retiring `release_lights_failover` updates an extra test and helper that assert the exact same on/off behaviour already observed through `/api/setup/flags` by `:144-158`. LOW.
**Evidence** —
```ts
  const realReader = async (path: string) => readFlags((await loadConnectionsConfig(path, {})).features, FLAGS);
  ...
  it('reads off with no features block, and on when the block turns it on', async () => {
    expect((await realReader(NO_BLOCK)).read('release_lights_failover')).toBe(false);
    expect((await realReader(LIGHTS_FAILOVER)).read('release_lights_failover')).toBe(true);
  });
```
**Failure mode** — `status()` (`src/server/flags.ts:60-66`) computes every row's `value` by calling the same `read(flag.name)` closure. Therefore `:144-150` (`NO_BLOCK` -> `value: false`) and `:152-158` (`LIGHTS_FAILOVER` -> `value: true`) already verify `read('release_lights_failover')` against the real `FLAGS` registry through `/api/setup/flags`, while `:165-167` pins the compile-time name type on `Flags['read']`. Violates `tests-state-a-rule` ("A duplicate that covers a rule an existing test already covers. One rule, one test.") and departs from the test-seam intent recorded in `docs/reviews/setlist-controller-67/pre-pr-review-3.md` Finding 1.
**Recommended fix** —
```diff
--- a/test/flags.test.ts
+++ b/test/flags.test.ts
@@ -139,7 +139,6 @@ describe('the read function', () => {
 // the server takes it with no registry of a test's own.
 describe('release_lights_failover', () => {
   const LIGHTS_FAILOVER_FLAG = { name: 'release_lights_failover', kind: 'release', epic: 'setlist-controller#98' } as const;
-  const realReader = async (path: string) => readFlags((await loadConnectionsConfig(path, {})).features, FLAGS);
 
   it('lists the flag off on the setup screen when the connections config has no features block', async () => {
     rig = await startRig(SET, {}, { connectionsConfig: NO_BLOCK });
@@ -157,11 +156,6 @@ describe('release_lights_failover', () => {
     expect(status.problems).toEqual([]);
   });
 
-  it('reads off with no features block, and on when the block turns it on', async () => {
-    expect((await realReader(NO_BLOCK)).read('release_lights_failover')).toBe(false);
-    expect((await realReader(LIGHTS_FAILOVER)).read('release_lights_failover')).toBe(true);
-  });
-
   it("takes the flag's name on the server's reader", () => {
     expectTypeOf<'release_lights_failover'>().toExtend<Parameters<Flags['read']>[0]>();
   });
```
**Remediation brief**
- **Design intent:** `readFlags` exposes both `read(name)` and `status()`, and `status()` derives each registered flag's `value` by calling `read(flag.name)`. Under the flag contract's testing seam (`setlist-controller#67`), registered flags' on/off values are verified through the real server's `/api/setup/flags` route (`rig.flags()`), while `read()` is tested directly only for cases the route cannot show (names outside the registry) and at compile time via `expectTypeOf`.
- **Full surface:** `test/flags.test.ts:142` (`realReader`, whose only call sites are `:161-162`) and `test/flags.test.ts:160-163`. All imports (`loadConnectionsConfig`, `readFlags`, `FLAGS`) and fixture constants (`NO_BLOCK`, `LIGHTS_FAILOVER`) remain used elsewhere in `test/flags.test.ts`.
- **Must preserve:** `test/flags.test.ts:144-150` (`NO_BLOCK` lists `release_lights_failover` off on `/api/setup/flags`), `:152-158` (`LIGHTS_FAILOVER` lists `release_lights_failover` on with no problem), `:165-167` (`expectTypeOf<'release_lights_failover'>().toExtend<Parameters<Flags['read']>[0]>()`), and the existing `describe('the read function')` suite at `:102-136`.
- **Do not touch:** the pre-existing `describe('the read function')` tests at `test/flags.test.ts:105-135` (untouched by this branch and deferred as #67's LOW tail); `REAL_REGISTRY` at `test/flags.test.ts:51` (see Reviewed and Dismissed); `e2e/setup.spec.ts:66-77` (distinct browser E2E seam).
- **Proof:** `pnpm lint && pnpm typecheck && pnpm exec vitest run test/flags.test.ts` passes with 19 tests (down from 20).

## Needs Further Investigation
None.

## Reviewed and Dismissed
- `test/flags.test.ts:51` (`const REAL_REGISTRY: readonly FlagDefinition[] = FLAGS;`) kept despite `FLAGS` now having one entry — load-bearing across the flag lifecycle: when `setlist-controller#98`'s removal ticket empties `FLAGS` again, `FLAGS.map((flag) => flag.name)` at `:187` and `:207` would fail `tsc` with TS2339 on `never` (`setlist-controller#67` `pre-pr-review-2.md` Reviewed and Dismissed).
- `test/flags.test.ts:100-101` comment ("The read function has no call site yet...") — verified via `git grep '\bflags\b' src/` that no production code calls `flags.read(...)` yet, so the comment remains true.
- `test/flags.test.ts:144-150` vs `:183-189` (`the suite > runs with every flag in the registry at its registry default, off`) — distinct rules: `:183-189` derives its expectation from `REAL_REGISTRY` with no connections file and would pass even if `release_lights_failover` were removed, whereas `:144-150` asserts the literal `release_lights_failover` entry (`kind: 'release'`, `epic: 'setlist-controller#98'`, `value: false`) against a valid connections config with no `features` block (`NO_BLOCK`).
- `e2e/setup.spec.ts:66-77` vs `:51-64` — distinct scopes: `:51-64` verifies general Flags UI formatting against a synthetic registry, whereas `:66-77` verifies `release_lights_failover` through the real `FLAGS` registry in a real browser and will retire with the flag while `:51-64` stays.
- `src/server/flags.ts:27` comment (`// The lights fail over between two Macs during a service.`) — load-bearing domain description of what the flag gates, not restated by the identifier alone; complies with `comments-must-be-load-bearing`.
- `src/server/server.ts:127` (`const flags: Flags = readFlags(connectionsConfig.features, registry)`) with non-empty `FLAGS` — proved with `tsc` that `FlagName` narrows to `'release_lights_failover'`, `flags.read('release_lights_failover')` compiles, and typos fail with TS2345.
- `e2e/setup.spec.ts:40-49` horizontal scroll-width check now that `/setup` renders a real flag row — `.flag-name` carries `overflow-wrap: anywhere` (`web/src/styles.css:1136`) and the rest of the row wraps on spaces, so no narrow-viewport overflow is introduced.
- Pre-existing LOW items from `setlist-controller#67` (`test/flags.test.ts:105-110`, `:123-135`; `src/server/flags.ts:43-45`) — untouched by this branch and previously deferred as the LOW tail in `docs/reviews/setlist-controller-67/pre-pr-review-3.md`.

## Minor / nits
- `e2e/setup.spec.ts:71-74`: after `await e2e.close()`, `e2e` is not reset to `undefined` before `e2e = await startE2eRig(...)`; if the second `startE2eRig` ever rejected, `test.afterEach` would call `e2e.close()` a second time on an already-closed HTTP server (`ERR_SERVER_NOT_RUNNING`). Matches the existing restart pattern in `test/safe-mode.test.ts:94-95` and `test/song-timings.test.ts:63-64`.
- `test/fixtures/connections/features-lights-failover.json:3`: writes `"features": { "release_lights_failover": true }` on one line while the sibling `features*.json` fixtures expand `"features"` across multiple lines (`test/fixtures/connections/features.json:3-5`); valid JSON and matches `midi-pedal.json`.

## Test quality
Tests added: 5 (4 in `test/flags.test.ts`, 1 in `e2e/setup.spec.ts`) · green against `$BASE`: 0 (base-checkout worktree execution not run per non-Claude sandbox rules; runtime and `tsc` probes against `git show 8ab9d51:src/server/flags.ts` confirmed all 5 fail at `$BASE`) · tautology shapes found: 0 · duplicate rule found: 1 (`test/flags.test.ts:160-163`, Finding 1 — delete along with `realReader` at `:142`, since `:144-158` and `:165-167` already prove the rule at the `/api/setup/flags` and type seams).

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, and `pnpm build` pass locally. Because the Antigravity CLI sandbox blocks loopback sockets and `~/.config`, confirm outside the sandbox before merge: `pnpm test`, `pnpm test:e2e -- e2e/setup.spec.ts`, and `pnpm check:private --range origin/main..HEAD` (plus `pnpm check:private --stdin` on the PR title and body, per `docs/merge-rules.md`).
- **Commit hygiene:** commit this review doc as `setlist-controller#99 pre-PR review 1` (and commit any remediation of Finding 1 separately if taken).
- **Likely reviewer asks:** confirm against issue `nick-vogel/setlist-controller#99` (unreadable in this offline sandbox) that no additional acceptance criterion beyond registering `release_lights_failover` off, updating `AGENTS.md`, and testing both off and on states was requested.

## Verdict
**Ready to open a PR with follow-ups** (or as-is if the single LOW is accepted/deferred). Zero CRITICAL, HIGH, or MEDIUM findings. The only confirmed issue is Finding 1 (LOW, duplicate direct `read` unit test in `test/flags.test.ts:160-163`), which is optional before merge and cheap to drop via `/pr-review-remediate`.

## Remediation — 2026-12-03
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | — deferred | — | — | LOW tail, left for Nick (eng-pipeline#34) |

The review confirmed no CRITICAL, HIGH, or MEDIUM finding, so this round changed no code and ran no proof, suite, or verify agent.

### Known regressions, deferred
None.

### Rework briefs
None.
