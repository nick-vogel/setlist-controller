# Pre-PR review: setlist-controller#103 Confirm a lights pick on the producer page

**Branch:** `setlist-controller-103-confirm-lights-pick` vs `origin/main` (merge-base `66dc412`, "Merge pull request #223 from nick-vogel/setlist-controller-62-guide-and-cues")
**Reviewed at:** HEAD `6c8492a` (Merge remote-tracking branch 'origin/main' into setlist-controller-103-confirm-lights-pick) + 0 files with uncommitted changes, 0 untracked files, 8 files total, +265 / −12
**Reviewed against:** issue not read: no network; judged against commit `9263577` ("setlist-controller#103 Confirm a lights pick on the producer page"), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, and `docs/reviews/setlist-controller-102/pre-pr-review-1.md`. Run with `--fresh`.
**Date:** 2026-12-04
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `vite`, `vitest`) |
| Typecheck | `pnpm typecheck` (`tsc`, includes `src`, `web`, `test`, `e2e`) | pass (exit 0) |
| Lint | `pnpm lint` (`eslint .`) | pass (exit 0) |
| Build | `pnpm build` (`vite build`) | pass (exit 0; `dist/web` built in 84ms) |
| Config check | `pnpm check:config` (`node src/check-config/main.ts`) | pass (exit 0 on `config/`) |
| Pure unit suites | `pnpm exec vitest run test/pages.test.ts test/conflict-markers.test.ts test/readme.test.ts test/readme-lights.test.ts` | pass (4 files, 291 passed, including all 3 new tests in `test/pages.test.ts`) |
| Socket-backed suites (`test/connections.test.ts`, `test/eos.test.ts`, full `pnpm test`, `pnpm test:e2e` including `e2e/lights-failover.spec.ts`) | not completed in sandbox | loopback TCP connections (`127.0.0.1`) fail with `EPERM` in this sandbox; requires an unsandboxed run (the asking session / CI, plus `pnpm test:e2e` in both `webkit-ipad` and `chromium-android`) |
| Private terms & commit metadata | `git log --format=fuller 66dc412..HEAD` + manual inspection of all 8 changed files; `pnpm check:private` not run in sandbox | `9263577` and `6c8492a` are authored and committed by the GitHub noreply address; diff uses only approved stand-ins (`iMac`, `Production Mac`, `Series One - October 25, 2026`, `127.0.0.1`) with no org, person, sermon, public IP, or home-folder details. `pnpm check:private --range origin/main..HEAD` failed with `EPERM` reading `/Users/nick/.config/setlist-controller/private-terms.txt` outside the workspace — must run outside the sandbox before merge |
| Differential & functional probe (`src/server/connections.ts`) | `node` in `mktemp -d` comparing `git show 66dc412:src/server/connections.ts` and HEAD on plain and `question`-bearing picks | non-question picks byte-identical to `$BASE` (no scope leak); HEAD preserves `question` only on options that carry it, omits the property when absent, strips `question` from `picked`, isolates snapshot copies from caller mutation, and emits `onChange` on a question-only update; `$BASE` confirmed to strip `question` (proving `test/connections.test.ts:716` red at `$BASE`) |
| Differential & base-red probe (`web/src/ConnectionsPanel.tsx`) | `node` in `mktemp -d` (TypeScript JSX hook) comparing `git show 66dc412:web/src/ConnectionsPanel.tsx` and HEAD across markup and `onChange` cases | static markup byte-identical across plain, asking, and mixed rows; non-question and empty-string picks byte-identical to `$BASE`; asking picks call `window.confirm(question)` strictly before `onPick`, cancel sends nothing, switching back to `iMac` asks `iMac`'s question; all 3 new `test/pages.test.ts` rules confirmed red at `$BASE` and green at HEAD |
| In-memory socket probe (`src/server/eos.ts`) | `node` in `mktemp -d` with a `module.registerHooks` in-memory `node:net` stub comparing `git show 66dc412:src/server/eos.ts` and HEAD | HEAD attaches the Gadget II / show-file `question` to every Mac option on both `start` and `moveTo` while keeping `picked` without `question`; flag-off and 1-Mac still emit no pick; `$BASE` emits no `question` (proving updated `test/eos.test.ts:4137,4144` red at `$BASE`) |
| Tautology audit (Phase 4.5) | static audit of all 9 new/updated tests (`test/connections.test.ts` (1), `test/eos.test.ts` (updated `MACS` in 2 assertions), `test/pages.test.ts` (3), `e2e/lights-failover.spec.ts` (5)), plus executed base-red probes for the 3 core modules | base-checkout `vitest`/`playwright` execution skipped (non-Claude run cannot use `git worktree add`, and socket/browser suites fail `EPERM` in sandbox); 0 tautology shapes found; 7 of 9 new/updated tests are red at `$BASE`; 2 E2E tests (`e2e/lights-failover.spec.ts:124` non-regression on ProPresenter and `:158` first-time E2E flag-off check for `#102`) pass at `$BASE` by design and still fail on real regressions; 1 weak assertion-ordering race found in `e2e/lights-failover.spec.ts:118-119` (Confirmed Issue 2) |

**Overall:** The implementation is minimal, clean, and preserves non-asking picks and rendered markup byte-for-byte while adding optional per-choice browser confirmation (`ConnectionChoice.question`) for the Lights Mac picker behind `release_lights_failover`. Zero CRITICAL, HIGH, or MEDIUM defects were found. Two LOW test-hygiene items surfaced: a duplicated `selectsIn`/`pickSelectsIn` tree-walker helper in `test/pages.test.ts` (`leave-the-code-better`), and an assertion-ordering race in `e2e/lights-failover.spec.ts` where `.connection-status` (`Online`) is checked before `.connection-picked` (`Mac: Production Mac`). Ready to open a PR with these LOW follow-ups (or after remediating them) once the asking session runs the socket-backed unit suites, `pnpm test:e2e`, and `pnpm check:private` outside the sandbox and confirms `#103`'s acceptance criteria.

## Approach decisions
- Optional per-choice confirmation (`question?: string`): `ConnectionChoice` carries an optional `question` string; `pickCopy` preserves it only on `options` that set it and strips it from `picked`; `eosTarget`'s `reportPick` attaches `"Move the lights to ${choice.label}? Move the Gadget II and open the show file there first."` to every Mac option; `PickField` in `web/src/ConnectionsPanel.tsx` gates `onPick(choice)` on `question === undefined || window.confirm(question)`, relying on React's controlled `<select value={picked?.id ?? ''}>` to keep the select unchanged on cancel. Choices without `question` (such as ProPresenter's playlist) send immediately without calling `window.confirm`.

## Confirmed Issues

### 1. Duplicated select tree-walker helper in `test/pages.test.ts` — LOW
- **Location:** `test/pages.test.ts:2005-2011` and `test/pages.test.ts:2041-2049`
- **Attribution:** Introduced — `git show 66dc412:test/pages.test.ts` already defined `selectsIn` at lines 2005-2011; `git log --oneline --reverse -S'pickSelectsIn' 66dc412..HEAD` returns `9263577 setlist-controller#103 Confirm a lights pick on the producer page`, which added an identical copy 30 lines below in the same `describe('the producer page')` block.
- **Real-world trigger:** No runtime failure today; both helpers live only in the unit test file. Violates `leave-the-code-better` by duplicating a 7-line recursive React tree walker in the same block instead of hoisting and sharing it. LOW, capped: test maintainability only, no user path.
**Evidence** — `test/pages.test.ts:2005-2011` vs `test/pages.test.ts:2041-2049`:
```ts
    const selectsIn = (node: unknown): { props: { onChange?: (event: { target: { value: string } }) => void } }[] => {
      if (!node || typeof node !== 'object') return [];
      if (Array.isArray(node)) return node.flatMap(selectsIn);
      const { type, props } = node as { type: unknown; props: { children?: unknown } };
      if (typeof type === 'function') return selectsIn((type as (props: unknown) => unknown)(props));
      return type === 'select' ? [node as { props: { onChange?: (event: { target: { value: string } }) => void } }] : selectsIn(props?.children);
    };
```
```ts
  type PickSelect = { props: { onChange?: (event: { target: { value: string } }) => void } };
  const pickSelectsIn = (node: unknown): PickSelect[] => {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(pickSelectsIn);
    const { type, props } = node as { type: unknown; props: { children?: unknown } };
    if (typeof type === 'function') return pickSelectsIn((type as (props: unknown) => unknown)(props));
    return type === 'select' ? [node as PickSelect] : pickSelectsIn(props?.children);
  };
```
**Failure mode** — Any future change to how `PickField` renders its `<select>` (for example, wrapping it in a component or memo) requires updating two identical walkers in the same `describe` block.
**Recommended fix** — Hoist `PickSelect` and `pickSelectsIn` directly above the test at line 2001 and reuse `pickSelectsIn` there:
```diff
--- a/test/pages.test.ts
+++ b/test/pages.test.ts
@@ -1998,19 +1998,18 @@ describe('the producer page', () => {
     expect(selectOf(producerPage(SNAPSHOT.set))?.disabled).toBe(false);
   });
 
+  type PickSelect = { props: { onChange?: (event: { target: { value: string } }) => void } };
+  const pickSelectsIn = (node: unknown): PickSelect[] => {
+    if (!node || typeof node !== 'object') return [];
+    if (Array.isArray(node)) return node.flatMap(pickSelectsIn);
+    const { type, props } = node as { type: unknown; props: { children?: unknown } };
+    if (typeof type === 'function') return pickSelectsIn((type as (props: unknown) => unknown)(props));
+    return type === 'select' ? [node as PickSelect] : pickSelectsIn(props?.children);
+  };
+
   it('sends the pick by the target name and the choice id when the producer chooses one', () => {
     const sent: PageCommand[] = [];
     const element = panel([WITH_PICK], true, (command) => sent.push(command));
-    // The panel's select, found in the rendered tree without a browser.
-    const selectsIn = (node: unknown): { props: { onChange?: (event: { target: { value: string } }) => void } }[] => {
-      if (!node || typeof node !== 'object') return [];
-      if (Array.isArray(node)) return node.flatMap(selectsIn);
-      const { type, props } = node as { type: unknown; props: { children?: unknown } };
-      if (typeof type === 'function') return selectsIn((type as (props: unknown) => unknown)(props));
-      return type === 'select' ? [node as { props: { onChange?: (event: { target: { value: string } }) => void } }] : selectsIn(props?.children);
-    };
-
-    const [select] = selectsIn(element);
+    const [select] = pickSelectsIn(element);
     select?.props.onChange?.({ target: { value: 'p2' } });
 
     expect(sent).toEqual([{ kind: 'pick', target: 'propresenter', choice: 'p2' }]);
@@ -2038,15 +2037,6 @@ describe('the producer page', () => {
     { id: 'Production Mac', label: 'Production Mac', question: 'Move the lights to Production Mac? Move the Gadget II and open the show file there first.' },
   ];
   const ASKING_PICK: Connection = { ...LIGHTS_PICK, connection: 'online', pick: { label: 'Mac', options: ASKING_MACS, picked: { id: 'iMac', label: 'iMac' }, anyTime: true } };
-  type PickSelect = { props: { onChange?: (event: { target: { value: string } }) => void } };
-  // The panel's selects, found in the rendered tree without a browser.
-  const pickSelectsIn = (node: unknown): PickSelect[] => {
-    if (!node || typeof node !== 'object') return [];
-    if (Array.isArray(node)) return node.flatMap(pickSelectsIn);
-    const { type, props } = node as { type: unknown; props: { children?: unknown } };
-    if (typeof type === 'function') return pickSelectsIn((type as (props: unknown) => unknown)(props));
-    return type === 'select' ? [node as PickSelect] : pickSelectsIn(props?.children);
-  };
   // Picks each choice on its row's select, in the rows' order, with the browser's question answered
   // as answer, and returns what the page sent and every question it asked.
   const pickWith = (rows: Connection[], choices: string[], answer: boolean) => {
```
**Remediation brief**
- **Design intent:** `test/pages.test.ts` drives `PickField`'s `onChange` handler without a browser by recursively walking the React element tree returned by `ConnectionsPanel` to collect `<select>` elements. One shared `PickSelect` type and `pickSelectsIn` helper in `describe('the producer page')` serves both the plain-pick test (line 2001) and `pickWith` (line 2052).
- **Full surface:** `test/pages.test.ts:2001-2064` only (`git grep -n "selectsIn"` confirms no other occurrences exist in the repo).
- **Must preserve:** All four pick-handler tests in `test/pages.test.ts` (plain ProPresenter pick at line 2001 and the three confirmation tests at lines 2069-2088) and the rest of `test/pages.test.ts`.
- **Do not touch:** `selectOf` elsewhere in `test/pages.test.ts` (parses static HTML markup rather than React elements).
- **Proof:** `pnpm typecheck && pnpm lint && pnpm exec vitest run test/pages.test.ts` passes with zero failures, and `git grep -c "type === 'select'" test/pages.test.ts` returns `1`.

### 2. Post-switch `Online` assertion can match the pre-switch `iMac` frame in `e2e/lights-failover.spec.ts` — LOW
- **Location:** `e2e/lights-failover.spec.ts:116-121`
- **Attribution:** Introduced — `e2e/lights-failover.spec.ts` is newly added by `9263577 setlist-controller#103 Confirm a lights pick on the producer page`.
- **Real-world trigger:** No production user failure; this weakens an E2E assertion. Under a future regression where `moveTo` accepts TCP on the second Mac but never reaches `Online` (e.g., broken post-switch framed handshake), checking `.connection-status` (`Online`) before `.connection-picked` (`Mac: Production Mac`) can match `iMac`'s stale `Online` DOM text while the `moveTo` snapshot is still in flight over the browser WebSocket, and then pass the remaining assertions while the row sits `Offline`. LOW, capped: test-assertion race only.
**Evidence** — `e2e/lights-failover.spec.ts:116-121` (with `src/server/eos.ts:931-935`):
```ts
  await expect.poll(() => production.accepted()).toBeGreaterThanOrEqual(1);
  await expect.poll(() => iMac.open()).toBe(0);
  await expect(row.locator('.connection-status')).toHaveText('Online');
  await expect(row.locator('.connection-picked')).toHaveText('Mac: Production Mac');
  await expect(mac).toHaveValue('Production Mac');
  await expect(row.locator('.connection-arm')).toHaveText('Paused: moved to Production Mac. Arm to follow the set.');
```
**Failure mode** — `lightsOnTwoMacs` leaves `.connection-status` at `'Online'` on `iMac`. When the producer confirms `'Production Mac'`, `moveTo` (`src/server/eos.ts:931-935`) calls `report.status('offline')`, then `reportPick(report)` (`Mac: Production Mac`), then `report.switched(...)`, then `connect(report)`. Because `production.accepted()` increments on TCP accept before the framed OSC handshake completes and before the browser renders the WebSocket snapshot, line 118 can read `iMac`'s pre-switch `'Online'` text immediately, after which lines 119-121 pass on the `offline` `moveTo` snapshot without ever proving the row came back `'Online'` on `Production Mac`.
**Recommended fix** — Assert `.connection-picked` (`Mac: Production Mac`) before `.connection-status` (`Online`), so the browser is guaranteed to have applied the `moveTo` snapshot (which set `offline` before `reportPick`) before waiting for `'Online'`:
```diff
--- a/e2e/lights-failover.spec.ts
+++ b/e2e/lights-failover.spec.ts
@@ -115,8 +115,8 @@ test('confirming the question moves the lights to the second Mac, and the row na
 
   await expect.poll(() => production.accepted()).toBeGreaterThanOrEqual(1);
   await expect.poll(() => iMac.open()).toBe(0);
-  await expect(row.locator('.connection-status')).toHaveText('Online');
   await expect(row.locator('.connection-picked')).toHaveText('Mac: Production Mac');
+  await expect(row.locator('.connection-status')).toHaveText('Online');
   await expect(mac).toHaveValue('Production Mac');
   await expect(row.locator('.connection-arm')).toHaveText('Paused: moved to Production Mac. Arm to follow the set.');
 });
```
**Remediation brief**
- **Design intent:** `moveTo` in `src/server/eos.ts:931-935` emits `status('offline')` before `reportPick(report)` (`picked: Production Mac`), and only emits `status('online')` after the new Mac completes its framed OSC handshake. Waiting for `Mac: Production Mac` in the browser DOM before asserting `Online` ensures the DOM has moved past `iMac`'s pre-switch `Online` state and proves the post-switch connection actually came online.
- **Full surface:** `e2e/lights-failover.spec.ts:118-119` only.
- **Must preserve:** All 5 tests in `e2e/lights-failover.spec.ts` passing in both `webkit-ipad` and `chromium-android`.
- **Do not touch:** `e2e/lights-failover.spec.ts:88-105` (the cancel test intentionally keeps `iMac` online and unchanged) and `src/server/eos.ts:931-935` (the server's offline → pick → switched → connect order is load-bearing).
- **Proof:** `pnpm typecheck && pnpm lint && pnpm build && pnpm exec playwright test e2e/lights-failover.spec.ts` (outside sandbox) passes in both `webkit-ipad` and `chromium-android`.

## Needs Further Investigation
- None from code inspection, but the unsandboxed runs of `pnpm test` (specifically `test/connections.test.ts` and `test/eos.test.ts`), `pnpm test:e2e` (specifically `e2e/lights-failover.spec.ts` on both `webkit-ipad` and `chromium-android` to verify WebKit's controlled `<select>` restore after cancelling `window.confirm`), and `pnpm check:private --range origin/main..HEAD` remain required before merge because this sandbox blocks loopback sockets and reads outside the workspace.

## Reviewed and Dismissed
- `web/src/ConnectionsPanel.tsx:167-171` controlled `<select>` value reset on cancel — React 19's controlled-input restoration restores `select.value` to `picked?.id ?? ''` when `onChange` returns without updating `value`, and `e2e/lights-failover.spec.ts:100` verifies `await expect(mac).toHaveValue('iMac')` in both WebKit and Chromium.
- `web/src/ConnectionsPanel.tsx:169` looking up `question` in `options` rather than `shown` — the extra entry in `shown` is only `picked` when `picked` is no longer in `options`, which is already selected (cannot fire `onChange` to itself), has `question` stripped by `pickCopy`, and is rejected by `connections.ts` (`!offered`) anyway.
- `src/server/connections.ts:312` stripping `question` from `picked` in `pickCopy` — intentional and consistent with `eos.ts:903` (`picked: choiceOf(mac)`), `test/eos.test.ts:4137,4144`, and `pickCopy`'s comment ("Each option keeps its question only when it carries one").
- `src/server/eos.ts:899-902` attaching `question` to the currently picked Mac as well as other Macs — intentional so switching back to `iMac` after moving to `Production Mac` asks `iMac`'s question, while re-selecting the already-selected Mac in a native `<select>` does not fire `onChange` (and `eos.ts:1015` ignores `to === mac`).
- `e2e/lights-failover.spec.ts:124-156` ("the ProPresenter row's playlist pick still sends at once, with no question") passing against `$BASE` — intentional non-regression check that goes red if confirmation leaks to picks without `question`; `test/pages.test.ts:2083` already covers the combined red-at-base assertion for both rows.
- `e2e/lights-failover.spec.ts:158-163` ("with the flag off, the Lights row shows no pick") passing against `$BASE` — intentional first-time browser E2E coverage for `#102`'s `release_lights_failover` gate (PR #198 added no E2E spec) and fails red if the flag gate regresses.
- `e2e/lights-failover.spec.ts:81,93,111` not asserting `dialog.type() === 'confirm'` explicitly — `window.alert` returns `undefined` (falsy), so test 3 (`confirming the question moves the lights...`) would fail if `alert` were used in place of `confirm`.
- `src/server/connections.ts:1012-1028` duplicated `safely(entry, 'take a pick', ...)` block — pre-existing from `#102` and untouched by this branch.

## Minor / nits
- `test/pages.test.ts:2065-2067`: `afterEach(() => { vi.unstubAllGlobals(); })` sits directly inside the large `describe('the producer page')` block rather than a nested `describe` for the pick-confirmation tests; harmless today because no other test in that block stubs globals across tests.
- `src/server/connections.ts:309`: comment line runs 103 characters (3 over 100).

## Test quality
tests added/updated: 9 (`test/connections.test.ts` +1, `test/eos.test.ts` updated `MACS` in 2 assertions, `test/pages.test.ts` +3, `e2e/lights-failover.spec.ts` +5; note `test/eos.test.ts` updates an existing fixture constant rather than adding a new `it`) · green against `$BASE`: 2 (`e2e/lights-failover.spec.ts:124` non-regression on ProPresenter and `:158` first-time E2E coverage for `#102`'s flag-off gate — both state real rules and fail on regressions, so keep both; `:124` can optionally also pick `'Production Mac'` on the Lights row after asserting `asked` is empty for ProPresenter to prove its comment at line 145 and go red at `$BASE`) · tautology shapes found: 0 · weak assertion ordering: 1 (`e2e/lights-failover.spec.ts:118-119`, Confirmed Issue 2). Base-checkout `vitest`/`playwright` execution was skipped (non-Claude run cannot use `git worktree add`, and socket/browser suites fail `EPERM` in sandbox); base-red status for `test/connections.test.ts:716`, `test/eos.test.ts:4137,4144`, and `test/pages.test.ts:2069-2088` was proved directly via `node` probes against `git show 66dc412:<path>`.

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm check:config`, and the pure unit suites (`test/pages.test.ts`, `test/conflict-markers.test.ts`, `test/readme.test.ts`, `test/readme-lights.test.ts`) all pass. Run outside the sandbox before opening/merging: `pnpm test`, `pnpm test:e2e` (specifically `e2e/lights-failover.spec.ts` in both `webkit-ipad` and `chromium-android`), and `pnpm check:private --range origin/main..HEAD`.
- **Commit hygiene:** Working tree was clean at review time (`6c8492a`); only `docs/reviews/setlist-controller-103/pre-pr-review-1.md` was written by this review. Confirm `#103`'s exact acceptance criteria (including the exact confirmation copy `"Move the lights to <Mac>? Move the Gadget II and open the show file there first."`) against GitHub issue `nick-vogel/setlist-controller#103`, which could not be fetched from this sandbox.
- **Likely reviewer asks:** Confirming that cancelling `window.confirm` on a `<select>` restores the picker cleanly on real iPad WebKit (`webkit-ipad` Playwright project covers this).

## Verdict
**Ready with follow-ups** (zero CRITICAL, HIGH, or MEDIUM findings; two LOW test-quality items in `test/pages.test.ts` and `e2e/lights-failover.spec.ts` that are quick to fix or safe as follow-ups). Gate before merge: run `pnpm test`, `pnpm test:e2e`, and `pnpm check:private --range origin/main..HEAD` outside the sandbox, and confirm `#103`'s acceptance criteria on GitHub.

## Remediation 2026-12-04
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |
| 2 (LOW) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |

No CRITICAL, HIGH or MEDIUM finding was confirmed, so this round made no code change and ran no verify pass. Both LOW findings keep their remediation briefs above for a round that opts in to the tail.

### Known regressions, deferred
- None.

### Rework briefs
- None.
