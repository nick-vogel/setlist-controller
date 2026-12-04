# Pre-PR review: setlist-controller#104 The lights pick survives a restart

**Branch:** `setlist-controller-104-lights-pick-restart` vs `origin/main` (merge-base `7c7a89e`, "Merge pull request #225 from nick-vogel/setlist-controller-103-confirm-lights-pick")
**Reviewed at:** HEAD `55753b4` (Merge remote-tracking branch 'origin/main' into setlist-controller-104-lights-pick-restart) + 0 files with uncommitted changes, 0 untracked files, 8 files total, +403 / −26
**Reviewed against:** issue not read: no network; judged against commits `9b791f5` ("setlist-controller#104 The lights pick survives a restart") and `cb2a470` ("setlist-controller#104 review pass 1 finding 1: no test guarded the store keeping another config's pick when it saves"), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, `src/server/propresenter-picks.ts` (nearest in-repo precedent), and `docs/reviews/setlist-controller-103/pre-pr-review-1.md`. Run with `--fresh`.
**Date:** 2026-12-04
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `vite`, `vitest`) |
| Typecheck | `pnpm typecheck` (`tsc`, includes `src`, `web`, `test`, `e2e`) | pass (exit 0) |
| Lint | `pnpm lint` (`eslint .`) | pass (exit 0, including preserved repro under `docs/reviews/setlist-controller-104/repro/`) |
| Build | `pnpm build` (`vite build`) | pass (exit 0; `dist/web` built in 78ms) |
| Config check | `pnpm check:config` (`node src/check-config/main.ts`) | pass (exit 0 on `config/`) |
| Bare-checkout config check & pure unit suites | `pnpm exec vitest run test/check-config.test.ts test/conflict-markers.test.ts test/readme.test.ts test/readme-lights.test.ts` | 59 passed, 1 failed (`test/check-config.test.ts:200` only because sandboxed `pnpm` emits `EPERM` warnings reading `/Users/nick/.npmrc` to stderr; the bare-checkout no-`node_modules` test at `:184` passed, proving `lights-picks.ts` loads no external package) |
| Socket-backed suites (`test/eos.test.ts`, `test/start-up.test.ts`, `test/connections-config.test.ts`, full `pnpm test`, `pnpm test:e2e`) | not completed in sandbox | loopback TCP connections (`127.0.0.1`) fail with `EPERM` in this sandbox; requires an unsandboxed run (the asking session / CI) |
| Private terms & commit metadata | `git log --format=fuller 7c7a89e..HEAD` + manual inspection of all 8 changed files; `pnpm check:private` not run in sandbox | `9b791f5`, `cb2a470`, and `55753b4` are authored and committed by the GitHub noreply address; diff uses only approved stand-ins (`iMac`, `Production Mac`, `Old Mac`, `127.0.0.1`, maintainer's own `/Users/nick/...` example path matching `test/pages.test.ts:602`) with no org, other person, sermon, public IP, or other home-folder details. `pnpm check:private --range origin/main..HEAD` failed with `EPERM` reading `/Users/nick/.config/setlist-controller/private-terms.txt` outside the workspace — must run outside the sandbox before merge |
| Functional & edge-case probe (`src/server/lights-picks.ts`) | `node` in `mktemp -d` against `lightsPicksStore` | pass: `ENOENT` logs via `console.log` and returns `null`; 12 malformed/non-object/blank-value shapes and `EISDIR` log via `console.error` and return `null`; relative config paths normalize via `resolve`; saving `configB` keeps `configA`; rapid sequential `save` calls land last-wins; `__proto__`/`constructor` keys cause no prototype pollution; failed `rename` when target is a directory logs error and leaves 1 `.tmp` file (noted in Minor / nits) |
| Differential probe (`src/server/connections-config.ts`) | `node` in `mktemp -d` comparing `git show 7c7a89e:src/server/connections-config.ts` and HEAD across 8 fixtures | byte-identical `ConnectionsConfig` output for all 8 fixtures (`missing`, `good`, `bad-section`, `unknown-kind`, `not-json`, `no-targets-object`, `midi-pedal`, `features-lights-failover`); HEAD passes `{ configPath: path }` as 3rd arg to `kind.create`, while `$BASE` passes `undefined` |
| In-memory socket & differential probe (`src/server/eos.ts`) | `node` in `mktemp -d` with `module.registerHooks` stubbing `node:net`, comparing `git show 7c7a89e:src/server/eos.ts` and HEAD | pass: restart connects to kept Mac with no `switched` pause; switching back to `iMac` persists `iMac`; case/spacing mismatch resolves via `namesMatch`; flag-off and 1-Mac neither read nor write the store; `stop()` during `load()` prevents connect/report; no-store behaviour is byte-identical to `$BASE`; `$BASE` ignores stored picks (proving new tests red at `$BASE`) |
| Shutdown flush repro (`src/server/eos.ts`) | `node docs/reviews/setlist-controller-104/repro/review-1-stop-before-save.ts` | confirmed red (`ENOENT` reading `lights-picks.json` immediately after `await target.stop()`, proving Finding 2) |
| Tautology audit (Phase 4.5) | static audit of all 13 new test cases (`test/eos.test.ts` (12 across 6 `it` + 1 `it.each` of 6) and `test/start-up.test.ts` (1)) + base-red probes above | base-checkout `vitest` execution skipped (no `git worktree add` in Antigravity runs, and loopback TCP fails `EPERM` in sandbox); all 13 cases are red at `$BASE`; 1 vacuous assertion found across the 6 `unreadable` cases (`test/eos.test.ts:4444`, Finding 1) |

**Overall:** The core persistence design is clean, mirrors `src/server/propresenter-picks.ts` (`nearest-in-repo-precedent`), keeps the feature strictly behind `release_lights_failover` with two or more Macs, and preserves non-store behaviour byte-for-byte. Zero CRITICAL, HIGH, or MEDIUM defects were found. Four LOW findings surfaced: a vacuous `producer.snapshot(() => true)` check in the 6 `unreadable`-store tests (`tests-can-go-red`), `eosTarget.stop()` resolving without awaiting an in-flight `keep.store.save()` write, a third duplicate copy of `ON`/`hostsOn` in `test/eos.test.ts` (`leave-the-code-better`), and one stale comment in `src/check-config/main.ts` (`Comment hygiene`). Ready to open a PR with follow-ups (or after quick remediation of the four LOW findings) once the asking session runs the socket-backed suites and `pnpm check:private` outside the sandbox and confirms `#104`'s acceptance criteria.

## Approach decisions
- Per-config lights pick store (`src/server/lights-picks.ts`): mirrors `src/server/propresenter-picks.ts` — atomic write via `${path}.${process.pid}.${writes}.tmp` + `rename`, serialised through a `writing` promise chain, keyed by `resolve(configPath)` under `{ "picks": { ... } }`, catching all I/O and parse errors so a bad or unwritable store never stops the server.
- Config-path plumbing (`src/server/connections-config.ts`): optional 3rd `place?: SectionPlace` (`{ configPath: string }`) parameter on `TargetKind.create`, keeping all callers that omit `place` (such as `src/set-builder/lights.ts` and direct unit tests) backward-compatible with `keep = null`.
- Gating & lifecycle (`src/server/eos.ts`): `offersPick = failover && macs.length > 1` gates both `keep.store.load()` in `async start(report)` and the `pick` method, so flag-off and single-Mac configs neither read nor write `lights-picks.json`; `pick()` runs `moveTo` synchronously and fires `keep.store.save(...)` without awaiting it inside `pick()` so `moveTo` and `connections.ts` checks are never delayed, while `stop()` awaits the latest `saving` promise so graceful shutdown flushes any in-flight write.

## Confirmed Issues

### 1. `unreadable` store tests use `producer.snapshot(() => true)`, which resolves on an already-buffered snapshot before `arm` is sent — LOW
- **Location:** `test/eos.test.ts:4443-4446`
- **Attribution:** Introduced — `git show 7c7a89e:test/eos.test.ts` contains no `snapshot(() => true)`; `git log --oneline --reverse -S'snapshot(() => true)' 7c7a89e..HEAD` returns `9b791f5 setlist-controller#104 The lights pick survives a restart`.
- **Real-world trigger:** No production user path (the production code keeps serving after an unreadable store); this is a vacuous assertion (`tests-can-go-red`) across all 6 `it.each(unreadable)` cases whose title claims "and keep serving" and whose comment claims "The server still answers the producer." LOW, capped: test-coverage gap only, no user path.
**Evidence** — `test/eos.test.ts:4439-4447` alongside `test/harness.ts:371-373`:
```ts
    await onlineOn('iMac');
    expect(first.accepted()).toBe(1);
    expect(second.accepted()).toBe(0);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining(statePath), ...(method === 'error' ? [expect.anything()] : []));
    // The server still answers the producer.
    const seen = producer.snapshot(() => true);
    producer.send({ kind: 'arm', target: 'eos' });
    await seen;
    logged.mockRestore();
```
```ts
        snapshot(matches = any) {
          const found = received.find(matches);
          if (found) return Promise.resolve(found);
```
**Failure mode** — By line 4444, `producer.received` already holds snapshots from `serve()` (`producer.snapshot(loaded)` at line 4325) and `onlineOn('iMac')` (line 4439). `received.find(() => true)` returns `received[0]` synchronously, so `seen` is already resolved before `producer.send({ kind: 'arm', target: 'eos' })` runs at line 4445. `await seen` never waits for `arm` to be handled and never checks that `eos` became `'armed'`; deleting line 4445 or ignoring `arm` still passes all 6 cases.
**Recommended fix** — Send `arm` and wait for a snapshot where the `eos` row is `'armed'`:
```diff
--- a/test/eos.test.ts
+++ b/test/eos.test.ts
@@ -4441,9 +4441,8 @@ describe('the lights pick across a restart', () => {
     expect(second.accepted()).toBe(0);
     expect(logged).toHaveBeenCalledWith(expect.stringContaining(statePath), ...(method === 'error' ? [expect.anything()] : []));
     // The server still answers the producer.
-    const seen = producer.snapshot(() => true);
     producer.send({ kind: 'arm', target: 'eos' });
-    await seen;
+    await producer.snapshot((snapshot) => rowOf(snapshot, 'eos')?.arm === 'armed');
     logged.mockRestore();
   });
```
**Remediation brief**
- **Design intent:** `Client.snapshot(matches)` in `test/harness.ts:371-373` checks previously buffered `received` snapshots first and only waits for a future snapshot if none match yet. Because every connection starts `'disarmed'` and nothing in the `unreadable` test arms `'eos'` beforehand, waiting for `rowOf(snapshot, 'eos')?.arm === 'armed'` guarantees the server actually processed the producer's `arm` command and broadcast the updated snapshot.
- **Full surface:** `test/eos.test.ts:4443-4446` only (`git grep -n "snapshot(() => true)" test/` confirms no other occurrence in the repository).
- **Must preserve:** All 6 `it.each(unreadable)` cases (`missing`, `a folder, so unreadable`, `not JSON`, `a list, not an object`, `a pick that is no name`, `a pick that is blank`) in `test/eos.test.ts:4422-4448`, including their `first.accepted()`, `second.accepted()`, and `logged` assertions.
- **Do not touch:** `test/harness.ts:371-373` (`snapshot()`'s check-buffered-first contract is depended on across the entire test suite).
- **Proof:** `pnpm exec vitest run test/eos.test.ts -t "when the store is"` passes all 6 cases, and temporarily commenting out `producer.send({ kind: 'arm', target: 'eos' })` causes the test to fail (red before green).

### 2. `eosTarget.stop()` resolves without flushing an in-flight `keep.store.save(...)` write — LOW
- **Location:** `src/server/eos.ts:990-1000` and `src/server/eos.ts:1043`
- **Attribution:** Introduced — `git show 7c7a89e:src/server/eos.ts` had no store write in `pick()`; `git log --oneline --reverse -S'keep.store.save' 7c7a89e..HEAD` returns `9b791f5 setlist-controller#104 The lights pick survives a restart`.
- **Real-world trigger:** The producer switches the lights to another Mac and immediately quits or restarts Setlist Controller (or `launchctl bootout` / `SIGTERM` arrives while APFS is momentarily busy). `src/server/main.ts:35` calls `server.close().finally(() => process.exit(0))`; because `eosTarget.stop()` resolves while `lights-picks.json`'s `mkdir` + `writeFile` + `rename` is still in flight, `process.exit(0)` can abort the write, silently reverting the lights to the previous/first Mac on restart and leaving an orphan `.tmp` file. Rated LOW because on an unstalled local APFS SSD the write finishes in milliseconds, well under a typical manual restart pause (upgrade to MEDIUM if automated restarts or slow network-mounted settings folders trigger shutdown right after a pick).
**Evidence** — `src/server/eos.ts:990-1000` and `src/server/eos.ts:1039-1044`:
```ts
    async stop() {
      stopped = true;
      retry?.();
      retry = null;
      stopTimers?.();
      stopTimers = null;
      read?.end(false);
      socket?.destroy();
      socket = null;
      online = null;
    },
```
```ts
      pick(choice: string) {
        const to = macs.find((candidate) => choiceOf(candidate).id === choice);
        if (!to || to === mac || !reporter || stopped) return;
        moveTo(reporter, to);
        if (keep && to.name !== null) void keep.store.save(keep.configPath, to.name);
      },
```
**Failure mode** — Calling `target.pick('Production Mac', null)` followed immediately by `await target.stop()` resolves `stop()` before `lights-picks.json` exists on disk. Proved by executing `node docs/reviews/setlist-controller-104/repro/review-1-stop-before-save.ts`, which fails with `Error: ENOENT: no such file or directory, open '.../lights-picks.json'` right after `await target.stop()`.
**Recommended fix** — Track the latest `keep.store.save(...)` promise in `eosTarget` and await it at the end of `stop()`:
```diff
--- a/src/server/eos.ts
+++ b/src/server/eos.ts
@@ -301,6 +301,7 @@ function eosTarget(clock: Pick<Clock, 'every' | 'now'>, { macs, cueList }: EosSe
   // The connection connecting or open, if any, and set by stop.
   let socket: Socket | null = null;
   let stopped = false;
+  let saving: Promise<void> = Promise.resolve();
   // The pending connect again, if any.
   let retry: (() => void) | null = null;
@@ -997,6 +998,7 @@ function eosTarget(clock: Pick<Clock, 'every' | 'now'>, { macs, cueList }: EosSe
       socket?.destroy();
       socket = null;
       online = null;
+      await saving;
     },
@@ -1040,7 +1042,7 @@ function eosTarget(clock: Pick<Clock, 'every' | 'now'>, { macs, cueList }: EosSe
         const to = macs.find((candidate) => choiceOf(candidate).id === choice);
         if (!to || to === mac || !reporter || stopped) return;
         moveTo(reporter, to);
-        if (keep && to.name !== null) void keep.store.save(keep.configPath, to.name);
+        if (keep && to.name !== null) saving = keep.store.save(keep.configPath, to.name);
       },
     }),
```
**Remediation brief**
- **Design intent:** `pick()` intentionally leaves `keep.store.save(...)` unawaited so `moveTo` is synchronous and never waits on disk I/O (and `connections.ts:1013-1016` does not delay or re-trigger `runCheck` after reconnect). `lightsPicksStore.save()` chains every write sequentially onto one `writing` promise (`src/server/lights-picks.ts:71-72`) and catches all I/O errors internally (`src/server/lights-picks.ts:39-45`), so `saving` always points to the tail of all pending writes and never rejects. Awaiting `saving` at the end of `stop()` after socket and timer teardown flushes any pending write before `server.close()` returns and `main.ts:35` exits; if disk I/O hangs indefinitely, `main.ts:34`'s `setTimeout(() => process.exit(0), 3000).unref()` backstop still bounds exit.
- **Full surface:** `src/server/eos.ts:303, 990-1000, 1043` (`git grep -n "keep.store.save" src/` confirms `:1043` is the sole write site).
- **Must preserve:** Synchronous `moveTo` and unawaited save inside `pick()`; immediate cancellation of `retry`, `stopTimers`, `read`, and `socket.destroy()` before `await saving` in `stop()`; non-throwing `stop()` when a write fails (`test/eos.test.ts:4450`, `take a pick and move the lights when the store cannot be written, and log the failed write`); all tests in `test/eos.test.ts` and `test/start-up.test.ts`.
- **Do not touch:** `src/server/lights-picks.ts` error-catching in `write()` (the non-rejecting contract is what keeps `await saving` safe in `stop()`) and `src/server/propresenter.ts` (outside this branch's path).
- **Proof:** `node docs/reviews/setlist-controller-104/repro/review-1-stop-before-save.ts` fails with `ENOENT` now and prints `PASS: lights-picks.json was flushed before stop() resolved` (exit 0) after the fix, plus `pnpm exec vitest run test/eos.test.ts test/start-up.test.ts` passes.

### 3. Third duplicate copy of `ON` and `hostsOn` in `test/eos.test.ts` — LOW
- **Location:** `test/eos.test.ts:3774-3784`, `test/eos.test.ts:4016, 4021-4030`, and `test/eos.test.ts:4283, 4296-4305`
- **Attribution:** Introduced — `git show 7c7a89e:test/eos.test.ts` already had two identical copies at lines 3774-3784 and 4016-4030; `9b791f5 setlist-controller#104 The lights pick survives a restart` added an identical third copy (including the same comment) at lines 4283 and 4296-4305 instead of hoisting them.
- **Real-world trigger:** No production user path; violates `leave-the-code-better` ("Opening a file to add a feature is when the stale comment, the third copy of a list, the dead fallback and the identity `map` are cheapest to remove"). LOW, capped: test maintainability only.
**Evidence** — `test/eos.test.ts:3774-3784`, `:4016-4030`, and `:4283-4305`:
```ts
  const ON = { release_lights_failover: true };
  // The eos section with a "hosts" list of the iMac, then the Production Mac, on these fakes.
  const hostsOn = (first: FakeEos, second: FakeEos) => ({
    eos: {
      hosts: [
        { name: 'iMac', host: '127.0.0.1', port: first.port },
        { name: 'Production Mac', host: '127.0.0.1', port: second.port },
      ],
      cueList: 1,
    },
  });
```
**Failure mode** — Three identical definitions of `ON` and `hostsOn` in adjacent `describe` blocks in `test/eos.test.ts` must be updated in lockstep if the `hosts` test fixture shape or flag name changes.
**Recommended fix** — Hoist `ON` and `hostsOn` once directly above `describe('the lights on a list of named Macs', ...)` at line 3765 and remove the three inner copies:
```diff
--- a/test/eos.test.ts
+++ b/test/eos.test.ts
@@ -3763,6 +3763,16 @@ describe('the lights', () => {
 });
 
 
+const ON = { release_lights_failover: true };
+const hostsOn = (first: FakeEos, second: FakeEos) => ({
+  eos: {
+    hosts: [
+      { name: 'iMac', host: '127.0.0.1', port: first.port },
+      { name: 'Production Mac', host: '127.0.0.1', port: second.port },
+    ],
+    cueList: 1,
+  },
+});
+
 describe('the lights on a list of named Macs', () => {
   // The second fake Eos, the Production Mac, which the lights never connect to.
   let other: FakeEos | undefined;
@@ -3771,18 +3781,6 @@ describe('the lights on a list of named Macs', () => {
     other = undefined;
   });
 
-  const ON = { release_lights_failover: true };
-  // The eos section with a "hosts" list of the iMac, then the Production Mac, on these fakes.
-  const hostsOn = (first: FakeEos, second: FakeEos) => ({
-    eos: {
-      hosts: [
-        { name: 'iMac', host: '127.0.0.1', port: first.port },
-        { name: 'Production Mac', host: '127.0.0.1', port: second.port },
-      ],
-      cueList: 1,
-    },
-  });
-
   // A rig with the lights on the eos section `targets` gives for two fake Eos, the first (refusing
@@ -4013,22 +4011,11 @@ describe('the lights picking a Mac', () => {
     other = undefined;
   });
 
-  const ON = { release_lights_failover: true };
   const MACS = [
     { id: 'iMac', label: 'iMac', question: 'Move the lights to iMac? Move the Gadget II and open the show file there first.' },
     { id: 'Production Mac', label: 'Production Mac', question: 'Move the lights to Production Mac? Move the Gadget II and open the show file there first.' },
   ];
-  // The eos section with a "hosts" list of the iMac, then the Production Mac, on these fakes.
-  const hostsOn = (first: FakeEos, second: FakeEos) => ({
-    eos: {
-      hosts: [
-        { name: 'iMac', host: '127.0.0.1', port: first.port },
-        { name: 'Production Mac', host: '127.0.0.1', port: second.port },
-      ],
-      cueList: 1,
-    },
-  });
   // Each show labels one song alone, so a check tells the two Macs apart: the iMac's has a cue for
@@ -4280,29 +4267,17 @@ describe('the lights pick across a restart', () => {
     stateDir = undefined;
   });
 
-  const ON = { release_lights_failover: true };
-
   // The iMac and the Production Mac, kept across every restart of a test.
   async function twoFakes() {
     const first = await startFakeEos();
     eos = first;
     first.setShow(SONG_SHOW);
     const second = await startFakeEos();
     other = second;
     second.setShow(SONG_SHOW);
     return { first, second };
   }
 
-  // The eos section with a "hosts" list of the iMac, then the Production Mac, on these fakes.
-  const hostsOn = (first: FakeEos, second: FakeEos) => ({
-    eos: {
-      hosts: [
-        { name: 'iMac', host: '127.0.0.1', port: first.port },
-        { name: 'Production Mac', host: '127.0.0.1', port: second.port },
-      ],
-      cueList: 1,
-    },
-  });
-
   // The path of the store in a new, empty folder: no file there yet.
```
**Remediation brief**
- **Design intent:** The three failover `describe` blocks at the bottom of `test/eos.test.ts` (`the lights on a list of named Macs`, `the lights picking a Mac`, and `the lights pick across a restart`) all build the same two-Mac `hosts` section and enable `release_lights_failover`. Defining `ON` and `hostsOn` once directly above the first of those three blocks removes the triplication with zero behavioural change.
- **Full surface:** `test/eos.test.ts:3765-3784`, `test/eos.test.ts:4016-4030`, and `test/eos.test.ts:4283-4305` (`git grep -n '\bON\b\|\bhostsOn\b' test/eos.test.ts` confirms zero other definitions or collisions anywhere in `test/eos.test.ts`).
- **Must preserve:** All tests in `describe('the lights on a list of named Macs')`, `describe('the lights picking a Mac')`, and `describe('the lights pick across a restart')` in `test/eos.test.ts`.
- **Do not touch:** `test/start-up.test.ts:185-189` (uses its own local `hosts` inline in a different file) and `e2e/lights-failover.spec.ts`.
- **Proof:** `pnpm typecheck && pnpm lint && pnpm exec vitest run test/eos.test.ts` passes, and `git grep -c "const hostsOn =" test/eos.test.ts` returns `1`.

### 4. Comment hygiene — LOW (aggregated)
- `src/check-config/main.ts:37-38` — `// The ProPresenter and lights kinds keep their picks beside the config they run with. A folder of its own keeps the` / `// check from reading or writing the real ones; the check starts no target, so it never reads the lights' store.` → `// The ProPresenter and lights kinds keep their picks in the settings folder. A folder of its own keeps the` / `// check from reading or writing the real ones; the check starts no target, so it never reads either store.` (Pre-existing inaccuracy on ProPresenter widened to the lights in `9b791f5`; both kinds store their picks in `appSupport`, per `src/server/target-kinds.ts:11-19` and `docs/reviews/setlist-controller-84/pre-pr-review-1.md:227`.)

## Needs Further Investigation
None. (Outside this sandbox, confirm `pnpm test`, `pnpm check:private --range origin/main..HEAD`, and `#104`'s GitHub issue acceptance criteria.)

## Reviewed and Dismissed
- Concurrent two-process `save()` clobbering another config's pick in `src/server/lights-picks.ts:68-73` — Production and Dev launchd jobs share port 8080 and are mutually exclusive under `Setlist Controller.app` (`docs/install.md:90`), and `lights-picks.ts` intentionally mirrors `src/server/propresenter-picks.ts:77-84` (`nearest-in-repo-precedent`). Sequential restarts across `configA` and `configB` load the existing file before saving and preserve both entries.
- `ENOENT` logged via `console.log` in `src/server/lights-picks.ts:54` (unlike `propresenter-picks.ts:63`, which stays silent on `ENOENT`) — intentional requirement explicitly documented in `src/server/eos.ts:58-59` and `src/server/lights-picks.ts:11` and tested in `test/eos.test.ts:4423`.
- `/Users/nick/Library/Application Support/setlist-controller/connections-production.json` in `src/server/lights-picks.ts:9` — permitted by `.claude/rules/public-repository.md` (maintainer's own account, not another person's home folder; matches `test/pages.test.ts:602` and `test/build-set-skill.test.ts`).
- `logged.mockRestore()` not wrapped in `try/finally` in `test/eos.test.ts:4367, 4431, 4451` — matches all 9 existing `vi.spyOn(console, 'error')` tests in `test/eos.test.ts:1114-4159`.
- `pick()` not awaiting `keep.store.save(...)` in `src/server/eos.ts:1043` — intentional so `moveTo` stays synchronous and `connections.ts:1015` does not run a redundant `runCheck` after reconnect; the shutdown flush gap is tracked separately in Finding 2.
- No `README.md` or `docs/install.md` update — user-visible behaviour sits behind `release_lights_failover`, which remains off in production (`AGENTS.md`); matches `#101`, `#102`, and `#103`.
- Prototype pollution or `Object.prototype` lookup in `src/server/lights-picks.ts:64-67, 78-84` — `Object.fromEntries` defines own data properties without mutating `Object.prototype`, `get()` uses `Object.hasOwn(picks, key)`, and `resolve(configPath)` always produces an absolute path; verified in the `lights-picks.ts` probe.

## Minor / nits
- `src/server/eos.ts:981-982`: moving `if (stopped) return;` directly after `await keep.store.load();` would skip logging a missing kept Mac if `stop()` was called while `load()` was in flight.
- `src/server/lights-picks.ts:41-45`: when `rename(temporary, path)` fails (for example, `path` is an existing directory), the `.tmp` file is left behind in `dirname(path)`. Matches `src/server/propresenter-picks.ts:50-54` (previously noted as a nit in `docs/reviews/setlist-controller-84/pre-pr-review-1.md:257`).

## Test quality
Tests added: 13 (12 in `test/eos.test.ts:4271-4492` — 6 `it` plus 6 `it.each(unreadable)` cases — and 1 in `test/start-up.test.ts:178-205`). Base-checkout `vitest` execution skipped (non-Claude Antigravity run cannot run `git worktree add`, and loopback TCP fails `EPERM` in sandbox); base-red status confirmed via our in-memory `$BASE`-vs-HEAD probe (`$BASE` ignores `statePath` and `place`, never reads or writes `lights-picks.json`, and never logs store reads/writes, so all 13 cases are red at `$BASE`). Tautology shapes found: 1 (`test/eos.test.ts:4444`, `producer.snapshot(() => true)` resolves on an already-buffered snapshot before `arm` is sent across all 6 `unreadable` cases — Finding 1). Commit `cb2a470` closed pass 1's finding by verifying in `test/eos.test.ts:4395-4418` that saving `configB` keeps `configA`'s pick in the same store. Note: switching back to the first Mac (`iMac`) after starting on `Production Mac` and starting with a 1-Mac `hosts` list under `release_lights_failover: true` have no dedicated tests in `test/eos.test.ts`, though both share the verified `to !== mac` and `offersPick = failover && macs.length > 1` paths (confirmed in our in-memory probe).

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm check:config`, and the pure unit suites (`test/conflict-markers.test.ts`, `test/readme.test.ts`, `test/readme-lights.test.ts`, and `test/check-config.test.ts`'s bare-checkout test) pass locally. Because the Antigravity CLI sandbox blocks loopback TCP connections (`127.0.0.1` `EPERM`) and reads outside the workspace (`/Users/nick/.config/setlist-controller/private-terms.txt`), confirm outside the sandbox before merge: `pnpm test` (especially `test/eos.test.ts`, `test/start-up.test.ts`, `test/connections-config.test.ts`, `test/check-config.test.ts`), `pnpm test:e2e`, and `pnpm check:private --range origin/main..HEAD` (plus `pnpm check:private --stdin` on the PR title and body, per `docs/merge-rules.md`).
- **Commit hygiene:** Commit `docs/reviews/setlist-controller-104/pre-pr-review-1.md` and `docs/reviews/setlist-controller-104/repro/review-1-stop-before-save.ts` with subject `setlist-controller#104 pre-PR review 1` (the repro is outside `test/` so `pnpm test` does not run it, and it passes `pnpm lint`).
- **Likely reviewer asks:** Confirm against GitHub issue `nick-vogel/setlist-controller#104` (unreadable in this offline sandbox) that every acceptance criterion is covered — in particular whether the `ENOENT` log on first start and the fallback behaviour on a malformed store match the issue verbatim, and whether Findings 1–4 should be remediated before opening the PR.

## Verdict
**Ready with follow-ups** (zero CRITICAL, HIGH, or MEDIUM defects). All four confirmed findings are LOW and cheap to fix via `/pr-review-remediate docs/reviews/setlist-controller-104/pre-pr-review-1.md` before opening the PR if desired. Gate before merge: run `pnpm test`, `pnpm test:e2e`, and `pnpm check:private --range origin/main..HEAD` outside the sandbox, and check the diff against `nick-vogel/setlist-controller#104`'s acceptance criteria.

## Remediation 2026-12-04
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |
| 2 (LOW) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |
| 3 (LOW) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |
| 4 (LOW, comment hygiene) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |

No CRITICAL, HIGH or MEDIUM finding was confirmed, so this round made no code change and ran no verify pass. All four LOW findings keep their remediation briefs above for a round that opts in to the tail. Finding 2 carries an upgrade condition (automated restarts, or a slow network-mounted settings folder, right after a pick) and its repro `docs/reviews/setlist-controller-104/repro/review-1-stop-before-save.ts` still fails red.

### Known regressions, deferred
- None.

### Rework briefs
- None.
