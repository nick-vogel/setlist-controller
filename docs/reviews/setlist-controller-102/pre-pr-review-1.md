# Pre-PR review: setlist-controller#102 Pick the Mac on the Lights row

**Branch:** `setlist-controller-102-pick-lights-mac` vs `origin/main` (merge-base `186080d`, "Merge pull request #197 from nick-vogel/setlist-controller-101-eos-hosts-list")
**Reviewed at:** HEAD `a314bf8` (setlist-controller#102 Pick the Mac on the Lights row) + 0 files with uncommitted changes, 0 untracked files, 14 files total, +654 / −51
**Reviewed against:** issue not read: no network; judged against commit `a314bf8` ("setlist-controller#102 Pick the Mac on the Lights row"), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, and `docs/reviews/setlist-controller-101/pre-pr-review-8.md`. Run with `--fresh`.
**Date:** 2026-12-03
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `vite`, `vitest`) |
| Typecheck | `pnpm typecheck` (`tsc`, includes `src`, `web`, `test`, `e2e`) | pass (exit 0) |
| Lint | `pnpm lint` (`eslint .`) | pass (exit 0) |
| Build | `pnpm build` (`vite build`) | pass (exit 0; `dist/web` built in 86ms) |
| Config check | `pnpm check:config` (`node src/check-config/main.ts`) | pass (exit 0 on `config/`) |
| Pure unit suites | `pnpm exec vitest run test/pages.test.ts test/native-loaders.test.ts test/conflict-markers.test.ts test/readme.test.ts test/readme-lights.test.ts` | `test/pages.test.ts`, `test/conflict-markers.test.ts`, `test/readme.test.ts`, `test/readme-lights.test.ts`: pass (4 files, 279 passed, including both new tests in `test/pages.test.ts`); `test/native-loaders.test.ts`: 6/7 passed (1 failed only with sandbox loopback `connect EPERM 127.0.0.1`) |
| Socket-backed suites (`test/connections.test.ts`, `test/eos.test.ts`, `test/fake-eos.test.ts`, `test/propresenter-adapter.test.ts`, full `pnpm test`, `pnpm test:e2e`) | not completed in sandbox | loopback TCP connections (`127.0.0.1`) fail with `EPERM` in this sandbox; requires an unsandboxed run (the asking session / CI) |
| Private terms & commit metadata | `git log --format=fuller 186080d..HEAD` + full manual inspection of all 14 changed files; `pnpm check:private` not run in sandbox | `a314bf8` is authored and committed by the GitHub noreply address; diff contains no org, person, sermon, public IP, new RFC 1918 example IP, or home-folder details. `pnpm check:private --range origin/main..HEAD` failed with `EPERM` reading `/Users/nick/.config/setlist-controller/private-terms.txt` outside the workspace — must run outside the sandbox before merge |
| Differential & functional probe (`src/server/connections.ts`) | `node` in `mktemp -d` comparing `git show 186080d:src/server/connections.ts` and HEAD across a 10-step non-`anyTime` pick + pause/arm matrix, plus HEAD-only `anyTime` and `switched` state-machine matrix | 10/10 non-`anyTime` steps byte-identical (no scope leak); all `anyTime` cases (offline/online × set/no-set, unoffered choice) and all `switched` transitions (from `disarmed`, `armed`, `moved`, `switched`; surviving `countOff` on Count Off / no-Count-Off / count-in, `fadeOut`, `changedByHand`, `movedOut`, offline/online; cleared by `arm` and `disarm`) passed; base confirmed red on `anyTime` |
| Differential & base-red probe (`web/src/ConnectionsPanel.tsx`) | `node` in `mktemp -d` (TypeScript JSX hook) comparing `git show 186080d:web/src/ConnectionsPanel.tsx` and HEAD across 7 non-`anyTime` / non-`switched` states plus the 2 new UI rules | 7/7 existing states byte-identical; both new `test/pages.test.ts` rules confirmed red at `$BASE` and green at HEAD |
| In-memory socket probe (`src/server/eos.ts`) | `node` in `mktemp -d` with a `module.registerHooks` in-memory `node:net` stub exercising `eosKind({ clock }).create` with `release_lights_failover` on/off and 1/2 Macs | verified flag/count gating, Mac switch while offline with pending retry (cancelled retry never opens a second socket), `before` reset (new Mac's active cue triggers no `changedByHand`), post-switch silent drop naming the new Mac and reconnecting to the new Mac, rapid double-switch ignoring left sockets, and aborted Go/Back `readCues(true)` behavior |
| Tautology audit (Phase 4.5) | static audit of all 16 added tests across `test/connections.test.ts` (6), `test/eos.test.ts` (7), `test/fake-eos.test.ts` (1), `test/pages.test.ts` (2), plus executed base-red checks for `ConnectionsPanel.tsx` and `connections.ts` (`anyTime`) | base-checkout `vitest` execution skipped (non-Claude run cannot use `git worktree add`, and socket suites fail `EPERM` in sandbox); 0 tautology shapes found, all 16 new tests would fail at `$BASE`; coverage gap noted for `moveTo` state resets and retry cancellation in `test/eos.test.ts` (Confirmed Issue 2) |

**Overall:** The implementation is clean, coherent, and preserves existing set-dependent pick and pause/arm behavior byte-for-byte while adding set-independent (`anyTime`) picks, the sticky `switched` pause reason, and live Mac switching on the Lights row behind `release_lights_failover`. Zero CRITICAL, HIGH, or MEDIUM defects were found. Three LOW items surfaced: a duplicated `safely` pick-execution block in `src/server/connections.ts` (`leave-the-code-better`), missing test coverage in `test/eos.test.ts` for `moveTo`'s live-cue/`before` reset, retry cancellation, and post-switch reconnect behavior, and four minor comment-hygiene drifts. Ready to open a PR with these LOW follow-ups (or after remediating them) once the asking session runs the socket-backed suites and `pnpm check:private` outside the sandbox and confirms `#102`'s acceptance criteria.

## Approach decisions
- Set-independent pick (`anyTime`): `ConnectionPick` carries optional `anyTime?: boolean`; `startConnections` and `ConnectionsPanel` allow an `anyTime` pick while offline and while no set is known, passing `SetList | null` to `Target.pick` and running `runCheck` only when online with a set known by the time `pick` resolves. Set-dependent picks (such as ProPresenter's playlist) omit `anyTime` and keep their online-and-set-known gate.
- Sticky `switched` pause reason: `TargetReport.switched(to)` mirrors `movedOut(item)` and reuses `movedTo` on `Connection`, transitioning any arm state except `disarmed` to `arm: 'paused', pause: 'switched', movedTo: to`. Only `Arm` (or `Disarm`) clears it; `countOff`, `fadeOut`, `changedByHand`, and `movedOut` all leave it intact.
- Eos Mac switch (`moveTo`): `eosTarget` offers `pick` (labelled `"Mac"`, `anyTime: true`, choices in config order) only when `release_lights_failover` is on and `macs.length > 1`. Picking another Mac cancels `retry`, marks the current socket `left` and destroys it, resets all per-Mac state (`cues`, `listRead`, `live`, `before`, `beforeOwn`, `named`, `echo`, `own`, `lastSong`, `shown`) while keeping `held`, reports `problem(null)` → `status('offline')` → `pick` → `switched(label)`, and connects to the new Mac immediately.

## Confirmed Issues

### 1. Duplicated `safely` pick-execution block in `startConnections` — LOW
- **Location:** `src/server/connections.ts:994-1012`
- **Attribution:** Introduced — `git show 186080d:src/server/connections.ts` had one `safely(entry, 'take a pick', ...)` block at lines 981-984; `git log --oneline --reverse -S'entry.pick?.anyTime' 186080d..HEAD` returns `a314bf8 setlist-controller#102 Pick the Mac on the Lights row`.
- **Real-world trigger:** No current runtime failure; both copies are identical today. A future edit to pick execution or error handling (such as logging, queueing, or check gating) can easily update one copy and miss the other (`leave-the-code-better`). LOW, capped: no user-visible failure today.
**Evidence** — `src/server/connections.ts:993-1012`:
```ts
          if (!pick || !offered) break;
          if (entry.pick?.anyTime) {
            safely(entry, 'take a pick', async () => {
              await pick.call(entry.target, command.choice, list);
              await runCheck(entry);
            });
            break;
          }
          if (entry.connection !== 'online') break;
          if (!list) {
            console.error(`Setlist server: the connection target ${entry.target.name} ignored the pick: no set has been read from Live.`);
            break;
          }
          safely(entry, 'take a pick', async () => {
            await pick.call(entry.target, command.choice, list);
            await runCheck(entry);
          });
```
**Failure mode** — The `anyTime` branch duplicates the exact 4-line `safely(entry, 'take a pick', ...)` invocation instead of gating only the online and set-known checks on `!entry.pick?.anyTime`, leaving two execution paths for one command.
**Recommended fix** — Collapse the two `safely` blocks into one by wrapping only the set-dependent guards in `if (!entry.pick?.anyTime)`:
```diff
--- a/src/server/connections.ts
+++ b/src/server/connections.ts
@@ -991,18 +991,13 @@ export function startConnections({
           // check. A pick that does not depend on the set, such as the lights' Mac, is taken whether
           // the target is online or not and whether a set is known or not.
           if (!pick || !offered) break;
-          if (entry.pick?.anyTime) {
-            safely(entry, 'take a pick', async () => {
-              await pick.call(entry.target, command.choice, list);
-              await runCheck(entry);
-            });
-            break;
-          }
-          if (entry.connection !== 'online') break;
-          // A page that raced the server can still send a pick before a set is read; it is dropped,
-          // and the log says why.
-          if (!list) {
-            console.error(`Setlist server: the connection target ${entry.target.name} ignored the pick: no set has been read from Live.`);
-            break;
+          if (!entry.pick?.anyTime) {
+            if (entry.connection !== 'online') break;
+            // A page that raced the server can still send a pick before a set is read; it is dropped,
+            // and the log says why.
+            if (!list) {
+              console.error(`Setlist server: the connection target ${entry.target.name} ignored the pick: no set has been read from Live.`);
+              break;
+            }
           }
           safely(entry, 'take a pick', async () => {
             await pick.call(entry.target, command.choice, list);
```
**Remediation brief**
- **Design intent:** `case 'pick'` in `startConnections` (`src/server/connections.ts:985-1013`) validates `!pick || !offered` for all picks, gates offline and missing-set rejection (with the `"ignored the pick"` `console.error`) on `!entry.pick?.anyTime`, and executes `pick.call(entry.target, command.choice, list)` followed by `runCheck(entry)` through one `safely` wrapper. `Target.pick` already accepts `SetList | null`, so `list` passes without narrowing.
- **Full surface:** `src/server/connections.ts:993-1013` only.
- **Must preserve:** Offline and no-set ignoring (and exact error log message) for non-`anyTime` picks; offline and no-set delivery (with no error log) for `anyTime` picks; `runCheck(entry)` skipping when offline or `!list` and running when online with a set; skipping `runCheck` when `pick` throws. Pinned by `test/connections.test.ts` (`describe("a target's pick", ...)`).
- **Do not touch:** `src/server/propresenter.ts:1281` (remains safe because ProPresenter never sets `anyTime: true`).
- **Proof:** `pnpm typecheck && pnpm lint && pnpm exec vitest run test/connections.test.ts` (outside sandbox) passes with zero failures, and `git grep -c "safely(entry, 'take a pick'" src/server/connections.ts` returns `1`.

### 2. `moveTo` state resets (`live`, `before`, `retry`) and post-switch reconnects have no test coverage in `test/eos.test.ts` — LOW
- **Location:** `test/eos.test.ts:4114-4252` (covering `src/server/eos.ts:897-923`)
- **Attribution:** Introduced — `git log --oneline --reverse -S'the lights picking a Mac' 186080d..HEAD` returns `a314bf8 setlist-controller#102 Pick the Mac on the Lights row`.
- **Real-world trigger:** The production code in `moveTo` is verified correct by our in-memory socket probe, so there is no current failure. However, a future refactor of `moveTo` that drops `retry?.()`, `live = null`, or `before = null` would ship with the entire suite green: a leaked retry timer would fire 5 seconds after switching off a refusing Mac and open a duplicate connection (overwriting `socket`/`leave`), and a leaked `before` would falsely trigger `Paused by hand` if the producer arms before the new Mac connects with a different active cue. LOW, capped: no current defect; coverage gap only.
**Evidence** — `test/eos.test.ts:4069,4130-4140`:
```ts
    return {
      first,
      second,
      clock,
      producer,
...
  it('move to the second Mac on a pick while the first refuses them, and drop the problem line about the first', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { first, second, latest, readOn, pick } = await pickRig({ refusing: true });
    await vi.waitFor(() => expect(latest()).toEqual(expect.objectContaining({ connection: 'offline', problems: [expect.stringContaining(`on iMac at 127.0.0.1:${first.port}`)] })));

    await pick('Production Mac');

    expect(await readOn('Production Mac')).toEqual(expect.objectContaining({ connection: 'online', problems: [] }));
    expect(second.accepted()).toBeGreaterThanOrEqual(1);
    logged.mockRestore();
  });
```
**Failure mode** — `clock` is returned from `pickRig()` at `test/eos.test.ts:4069` and never referenced by any of the 7 tests; none of the 7 tests ever gives `first` a live cue (or drops `first` after one), advances `clock` past `RETRY_MS` (5000 ms) after switching off a refusing Mac, or drops `second` after a switch to verify that reconnects and problem lines follow the picked Mac.
**Recommended fix** — Extend `test/eos.test.ts` inside `describe('the lights picking a Mac', ...)` to:
1. In the refusing-first-Mac test (`test/eos.test.ts:4130`), advance `clock` past `RETRY_MS` (pinging/answering on `second`, or checking `second.accepted()` after advancing `RETRY_MS`) and assert `second.accepted()` stays `1` (proving `first`'s retry timer was cancelled), then call `await second.refuse()`, assert the problem line names `Production Mac` at `127.0.0.1:${second.port}`, call `await second.accept()`, advance `clock` by `RETRY_MS`, and assert the lights reconnect to `Production Mac` (not `iMac`).
2. Add one test where `first` fires a live cue (`first.fireByHand('3')`), then drops (`await first.refuse()`, populating `before`), the producer switches to `Production Mac` and arms before `second` connects (with `second` holding a different active cue via `second.fireByHand('6')` before accepting, or `second.refuse()` → `pick` → `arm` → `second.accept()`), asserting the lights stay `armed` with `Production Mac`'s live cue and never pause as `by-hand`.
**Remediation brief**
- **Design intent:** `moveTo` (`src/server/eos.ts:897-923`) owns two load-bearing invariants documented at `src/server/eos.ts:42-47`: (a) cancelling any pending `retry` timer so the old Mac's reconnect loop never opens a second socket against the new Mac, and making all future reconnects and problem lines follow the picked `mac`; (b) resetting `live`, `before`, and `beforeOwn` so neither the old Mac's live cue line nor a pre-switch drop's `before` state causes a false `changedByHand` pause on the new Mac's active cue.
- **Full surface:** `test/eos.test.ts:4130-4252` only. No production change.
- **Must preserve:** Never connect to port `3032` (`test/eos.test.ts:16-18`); clean up `second` (`other`) via `afterEach` (`test/eos.test.ts:3995`); keep all 7 existing tests passing.
- **Do not touch:** `src/server/eos.ts:897-923` (already implements all resets correctly, verified by execution).
- **Proof:** `pnpm exec vitest run test/eos.test.ts -t "the lights picking a Mac"` (outside sandbox) passes; temporarily commenting out `retry?.()` at `src/server/eos.ts:898` or `before = null` at `src/server/eos.ts:911` makes the corresponding new assertion fail.

### 3. Comment hygiene — LOW (aggregated)
- `src/server/target.ts:42` — `The choice the target asks the producer to make for the set, such as its playlist` → `The choice the target asks the producer to make, such as its playlist for the set or the lights' Mac`
- `src/server/eos.ts:347-348` — `Forgotten on the producer's Arm and when the connection closes; null, unknown, counts as another song.` → `Forgotten on the producer's Arm, when the connection closes, and on a move to another Mac; null, unknown, counts as another song.`
- `web/src/ConnectionsPanel.tsx:38` — `Whether the server has read a set from Live, which a pick is kept for.` → `Whether the server has read a set from Live, which a set-dependent pick waits for.`
- `src/server/eos.ts:757` (pre-existing from `#101` review 8 Finding 3, adjacent to the edited `showLines` at `:768`) — `The lights row's read-only lines: the live cue, once Eos has named one, as the line the row always shows` → `The lights row's read-only lines: the Mac the lights follow (when named) and the live cue, once Eos has named one, as the lines the row always shows`

## Needs Further Investigation

### A. Confirm `#102` acceptance criteria against `nick-vogel/setlist-controller#102` — read issue `#102` on GitHub
Because this sandbox has no network access (`gh` cannot reach GitHub), the issue body of `nick-vogel/setlist-controller#102` was not read. Confirm against `gh issue view 102 --repo nick-vogel/setlist-controller` that:
1. The exact paused copy `"Paused: moved to <Mac>. Arm to follow the set."` (and `"Paused: moved. Arm to follow the set."` when `movedTo` is null) matches `#102`.
2. Showing `Mac: <name>` in both `PickField` (`.connection-picked`) and the state lines (`.connection-state`) while online with 2+ Macs matches `#102`.
3. Picking another Mac pauses from every arm state except `disarmed` (including `fade-out`, `by-hand`, `moved`, and an earlier `switched`) and clears only on `Arm` (or `Disarm`).
4. Picking the Mac already followed is a no-op (no reconnect, no pause).

### B. Unsandboxed execution of socket-backed test suites and `pnpm check:private` — run outside the sandbox
The Antigravity CLI sandbox blocks loopback TCP connections (`connect EPERM 127.0.0.1`) and reads outside the workspace (`/Users/nick/.config/setlist-controller/private-terms.txt`). Before opening/merging the PR, verify green outside the sandbox:
- `pnpm test` (specifically `test/connections.test.ts`, `test/eos.test.ts`, `test/fake-eos.test.ts`, `test/propresenter-adapter.test.ts`, `test/native-loaders.test.ts`)
- `pnpm test:e2e -- e2e/eos.spec.ts e2e/lights.spec.ts e2e/producer.spec.ts`
- `pnpm check:private --range origin/main..HEAD` (and `pnpm check:private --stdin` on PR title/body per `docs/merge-rules.md`)

## Reviewed and Dismissed
- `src/server/eos.ts:592-595` calling `reporter?.changedByHand()` on the next microtask when `moveTo` aborts an in-flight Go/Back `readCues(true)` — proved by execution in our in-memory probe, and dismissed because `moveTo` synchronously calls `report.switched(to)` before the microtask drains: in `src/server/connections.ts:867`, `changedByHand` ignores both `arm === 'disarmed'` and `pause === 'switched'`, and WebSocket commands run in separate I/O callbacks after microtasks drain, so no user path can observe it.
- `src/server/connections.ts:994-999` calling `runCheck(entry)` after an `anyTime` pick of the already-followed Mac while online — harmless cue-list re-read (no reconnect, no pause), a browser `<select>` fires no `onChange` for the already-selected option, and `Connections.command` documents that a pick runs the target's check again once taken.
- `src/server/propresenter.ts:1281` keeping `given: SetList` against `Target.pick?(choice: string, set: SetList | null)` — sound under TypeScript method bivariance because ProPresenter never sets `anyTime: true`, so `src/server/connections.ts:1004` guarantees `list !== null` before calling `pick`.
- `src/server/eos.ts:281` fallback `name ?? '${host}:${port}'` in `choiceOf` — unreachable when `offersPick` is true (`macs.length > 1` only occurs in the `"hosts"` form where every Mac has a trimmed non-empty name), kept strictly to narrow `string | null` without `!`.
- `src/server/eos.ts:855` leaving `leave` assigned after `connection.on('close')` — safe because the next `connect()` replaces `leave` before setting `stopTimers`, and calling a closed socket's `leave()` during a `retry` wait is an idempotent no-op (`stopTimers` is already `null` and `connection.destroy()` is idempotent).
- `src/server/eos.ts:905-907` assigning `read = null; again = null;` after `read?.end(false)` — redundant with `end(false)` (which clears both and resolves `again` to `false` since `online` was set to `null` at `:903`), harmless defensive cleanup.
- `web/src/ConnectionsPanel.tsx:169` rendering the disabled placeholder option as `"Pick a mac"` and showing both `PickField`'s `Mac: <name>` and `.connection-state`'s `Mac: <name>` — intentional reuse of `PickField` and `#101`'s Mac state line, both explicitly asserted in `test/pages.test.ts:2001-2002` and `test/eos.test.ts:4127`.
- `src/server/connections.ts:881-884` not calling `unschedule(entry)` inside `switched()` — mirrors `changedByHand()` (`:865`) and `movedOut()` (`:873`), `fire()` already checks `entry.arm !== 'armed'`, and Eos has no slide plan or lead (`leadOf(entry) === 0`).

## Minor / nits
- `test/connections.test.ts:754-779` tests `switched` from `armed`, `fade-out`, `by-hand`, and `disarmed`, omitting `moved` → `switched` and `switched` → `switched` (updating `movedTo`), though all share the single `entry.arm !== 'disarmed'` branch at `src/server/connections.ts:883` (verified in our probe).
- `src/server/eos.ts:592-595` could skip calling `reporter?.changedByHand()` when the read was aborted by a Mac switch (e.g. comparing `mac` before and after), keeping the `TargetReport` call stream clean for direct callers even though `startConnections` already ignores it.

## Test quality
tests added: 16 (`test/connections.test.ts`: 6, `test/eos.test.ts`: 7, `test/fake-eos.test.ts`: 1, `test/pages.test.ts`: 2) · green against `$BASE` (assert nothing new): 0 (2 UI tests in `test/pages.test.ts` and the `anyTime` rules in `src/server/connections.ts` were verified red at `$BASE` by execution in `mktemp -d`; socket-backed `vitest` suites were not executed at `$BASE` because non-Claude runs cannot use `git worktree add` and sandbox blocks loopback TCP, and static analysis confirms all 14 remaining tests fail at `$BASE`) · tautology shapes found: 0 · coverage gap: `test/eos.test.ts` leaves `moveTo`'s `live`/`before` reset, `retry` cancellation, and post-switch reconnect/problem naming uncovered (Confirmed Issue 2).

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm check:config`, and the pure unit suites (`test/pages.test.ts`, `test/conflict-markers.test.ts`, `test/readme.test.ts`, `test/readme-lights.test.ts`) pass locally. Run outside the sandbox before merge: `pnpm test`, `pnpm test:e2e -- e2e/eos.spec.ts e2e/lights.spec.ts e2e/producer.spec.ts`, and `pnpm check:private --range origin/main..HEAD` (plus `pnpm check:private --stdin` on PR title and body).
- **Commit hygiene:** commit this review doc as `setlist-controller#102 pre-PR review 1`.
- **Likely reviewer asks:**
  1. Confirm `#102` acceptance criteria in Needs Further Investigation A against GitHub.
  2. Deduplicate `safely(entry, 'take a pick', ...)` in `src/server/connections.ts` (Confirmed Issue 1) and add `test/eos.test.ts` assertions for `retry` cancellation, post-switch reconnect/problem naming, and `live`/`before` reset (Confirmed Issue 2).

## Verdict
**Ready with follow-ups (conditional on Needs Further Investigation A and B).** Zero CRITICAL, HIGH, or MEDIUM defects were found; the three confirmed findings are all LOW (a duplicated pick-execution block in `src/server/connections.ts`, untested `moveTo` state-reset and retry-cancellation invariants in `test/eos.test.ts`, and four minor comment-hygiene drifts). All three are cheap to remediate before opening the PR or can ship as follow-ups once the asking session confirms `#102`'s acceptance criteria and verifies `pnpm test`, `pnpm test:e2e`, and `pnpm check:private` outside the sandbox.

## Remediation — 2026-12-03
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | — deferred | — | — | deferred: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |
| 2 (LOW) | — deferred | — | — | deferred: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |
| 3 (LOW, comment hygiene) | — deferred | — | — | deferred: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |

No finding was CRITICAL, HIGH or MEDIUM, so this round changed no code, ran no proof command and dispatched no verify agent. The three LOW findings stay open for Nick to opt in to; their briefs above are unchanged and ready to work as written. Needs Further Investigation A (the issue's acceptance criteria) and B (the socket-backed suites and `pnpm check:private` outside the sandbox) are not remediation items and stay with the asking session.

### Known regressions, deferred
- None. This round made no fix commits.

### Rework briefs
- None.
