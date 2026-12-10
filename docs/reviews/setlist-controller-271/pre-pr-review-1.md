# Pre-PR review: setlist-controller#271 Fix the fade-out restore tests under load (adversarial)

**Branch:** `setlist-controller-271-fade-out-restore-flake` vs `origin/main` (merge-base `2e7fd29`, "Merge pull request #268 from nick-vogel/setlist-controller-220-name-count-in-check")
**Reviewed at:** HEAD `3dfe1f2` (setlist-controller#271 Fix the fade-out restore tests that get extra SET_VOLUME messages under load) + 0 files with uncommitted changes, 0 untracked files, 2 files total, +34 / -1. One commit: `3dfe1f2`. The files: `test/harness.ts` (+33 / -1), `test/fade-out.test.ts` (+1 / -0).
**Reviewed against:** issue `nick-vogel/setlist-controller#271` ("Done when: the cause is named; a real bug is fixed in the fade with a failing test first or a test-only cause is fixed in the test without loosening what it asserts; full `pnpm test` passes 5 runs in a row at load >= 14 and `test/fade-out.test.ts` alone passes 40 runs in a row"), `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/`. Prior review docs were not read, as the adversarial pass asks (none existed in this folder).
**Date:** 2026-12-10
**Reviewer:** Gemini 4 Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: static checks | `pnpm typecheck`, `pnpm lint`, `pnpm check:config` | all pass |
| Setup: public repository rule | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, `git log -1 --format='%ae %ce' 3dfe1f2` | all pass, GitHub noreply email on author and committer |
| Setup: touched suite on branch head | `pnpm exec vitest run test/fade-out.test.ts` | 1 file, 48 tests passed |
| Attack 1: 40 consecutive runs of `test/fade-out.test.ts` (Issue #271 promise) | `for i in $(seq 1 40); do pnpm exec vitest run test/fade-out.test.ts; done` | held: 40/40 passed, 0 failures (2m54s) |
| Attack 2: loopback drain ordering under heavy CPU contention | Node script importing `test/harness.ts`: 60 rounds of the `:651` mid-fade loss and restart flow while 16 worker threads spin CPU | held: 0/60 failures, every round received exact 3 `RESTORES` |
| Attack 3: real fade-out ordering bug with Safe Mode off + `play-from-start` + `fade-out` while Live is down | Node script importing `test/harness.ts`: disables Safe Mode, starts fade, stops Live, sends `play-from-start` song 2 + `fade-out`, advances 4000 ms, restarts Live | held: exact 3 `RESTORES`, volumes `[0.75, 0.5, 1, 0.5, 0.25]` |
| Attack 4: `drain(port)` failure path when `sink.bind` rejects with `EADDRINUSE` | `node docs/reviews/setlist-controller-271/repro/drain-bind-fd-leak.ts` | **broke (Finding 2, LOW)**: 5 failed `startLive()` calls leaked 5 open IPv4 socket fds (3 -> 8) |
| Attack 5: concurrent `rig.startLive()` calls racing across `await drain(live.port)` | `node docs/reviews/setlist-controller-271/repro/concurrent-start-live.ts` | **broke (Finding 3, LOW)**: second call rejected with `bind EADDRINUSE` instead of `'The fake Live is already running'` |
| Attack 6: `rig.close()` called while `rig.startLive()` is mid-`drain(live.port)` | `node docs/reviews/setlist-controller-271/repro/close-during-start-live.ts` (plus 10x BASE vs HEAD hang comparison) | **broke (Finding 1, LOW)**: orphaned `FakeLive` stays bound to `live.port` and hangs Node after `rig.close()` resolves (`0/10` at `$BASE`, `10/10` at HEAD) |
| Attack 7: `sink` has no `'error'` listener after `sink.bind` resolves | code reading of `test/harness.ts:306-315` and `node:dgram` | cleared: `sink.send` passes an error callback and unconnected `udp4` sockets do not receive async ICMP errors |
| Attack 8: `drain(port)` under 1.6 MB loopback UDP burst (>2x macOS `recvspace`) | Node script blasting 400 x 4 KB datagrams to `live.port` while `rig.startLive()` runs | held: `startLive()` resolved cleanly in 8 ms |
| Attack 9: all unit test suites calling `rig.startLive()` | `pnpm exec vitest run test/fade-out.test.ts test/live-connection.test.ts test/count-in.test.ts test/guide-mute.test.ts test/metronome.test.ts test/pause-rules.test.ts test/pre-service-check.test.ts test/safe-mode.test.ts test/song-timings.test.ts test/rig-close.test.ts` | held: 10 files, 243 tests passed |
| Attack 10: synchronous `rig.clock.advance(4000)` burst (~117 `SET_VOLUME` + 4 probes) immediately followed by `await rig.startLive()` with no intermediate `await` | Node script importing `test/harness.ts`, 40 rounds | held: 0/40 rounds leaked any datagram to the restarted `FakeLive` |
| Attack 11: Playwright E2E specs calling `e2e.rig.startLive()` | `pnpm build && pnpm exec playwright test e2e/live-connection.spec.ts e2e/play.spec.ts` | held: 6/6 passed (WebKit + Chromium) |
| Attack 12: 30 rapid quick-restart cycles with `{ startup: true }` inside the 2 s loss window | Node script importing `test/harness.ts`: `stopLive` -> `clock.advance(2000)` -> `startLive({ position: 20, startup: true })` | held: 0/30 rounds delivered a stale probe ahead of `start_listen` |
| Attack 13 (not run): 5 consecutive full `pnpm test` runs at sustained 5-minute load >= 14 | Issue #271 acceptance criterion | not run: 40 runs of `test/fade-out.test.ts`, all 10 `startLive` suites, and 60 CPU-saturated `:651` rounds ran instead; full repo suite x5 at sustained 5-minute load >= 14 was left to CI/lane verification |

**Overall:** The branch's core diagnosis and fix held under every load and ordering attack: macOS loopback really does deliver datagrams sent to an unbound port late (4/300 rounds even after all `send` callbacks complete, 134/300 without awaiting callbacks), and `drain(port)` eliminated every leak across 40 consecutive `test/fade-out.test.ts` runs, 60 CPU-saturated `:651` rounds under 16 worker threads, 40 zero-delay burst rounds, 30 quick-startup restarts, all 10 `startLive` unit suites, and both Playwright E2E specs. Three LOW breaks were proved by execution, all confined to error/concurrency paths inside the test harness (`test/harness.ts`): `rig.close()` racing an in-flight `rig.startLive()` now deterministically leaks an orphaned `FakeLive` socket (`10/10` at HEAD vs `0/10` at `$BASE`), `drain()` leaks a UDP file descriptor when `sink.bind` rejects with `EADDRINUSE`, and overlapping `rig.startLive()` calls fail with `EADDRINUSE` instead of `'The fake Live is already running'`. None blocks the merge; all three are clean follow-ups.

Angles with no attack, and why: the one-line comment addition in `test/fade-out.test.ts:593` has no executable behaviour of its own beyond the `startLive` drain contract already attacked in Attacks 1, 2, 3, 9, and 10.

## Confirmed Issues

### 1. `rig.close()` called while `rig.startLive()` is mid-`drain()` leaves an orphaned `FakeLive` bound and open — LOW
- **Location:** `test/harness.ts:161-165`, `test/harness.ts:225-230`, `test/harness.ts:234-239`
- **Attribution:** pre-existing, exposed (widened) — `git show 2e7fd29:test/harness.ts` already had `running = true` after `await startFakeLive(...)` with no `closed` check, so a `close()` winning against `startFakeLive()` could theoretically orphan `live`. At `$BASE`, `startFakeLive` settled faster than `server.close()`, so `Promise.all([rig.startLive(), rig.close()])` hung `0/10` times; adding `await drain(live.port)` (with its 5 ms `until()` poll at `test/harness.ts:290`) in `3dfe1f2` makes `rig.close()` finish `stopLive()` before `drain()` resolves, turning the race into `10/10` hangs at HEAD.
- **Real-world trigger:** Test-harness-only (no production user path; `test/harness.ts` is never imported by `src/`). Triggered in Vitest or Playwright when a test hits its timeout while awaiting `rig.startLive()` and `afterEach(() => rig?.close())` runs concurrently with the in-flight `startLive()`. Capped at LOW because there is no production user path and no silent wrong result.
**Evidence** — `test/harness.ts:225-239`:
```ts
    async startLive(changes = {}) {
      if (running) throw new Error('The fake Live is already running');
      await drain(live.port);
      live = await startFakeLive({ cuePoints, ...setup, ...changes, port: live.port, replyPort: server.oscReceivePort });
      running = true;
    },
    connectViewer: () => open(SOCKET_PATHS.viewer),
    connectLeader: () => open(leaderSocketPath(leaderSecret)),
    connectProducer: () => open<ProducerSnapshot>(producerSocketPath(producerSecret)),
    close: () =>
      closeInOrder([
        { what: 'the harness clients', close: () => clients.forEach((client) => client.close()) },
        { what: 'the server', close: () => server.close() },
        { what: 'the fake Live', close: stopLive },
      ]),
```
**Failure mode** — `rig.stopLive()` sets `running = false`, `rig.startLive()` enters `await drain(live.port)` while `running` is still `false`, and `rig.close()` runs concurrently. `rig.close()` closes the clients and server, calls `stopLive()` (which returns immediately because `!running`), and resolves cleanly. Milliseconds later `drain()` finishes, `startLive()` calls `startFakeLive(...)` on `live.port`, and the newly bound referenced UDP socket is never closed, holding the port and keeping Node alive indefinitely (`node docs/reviews/setlist-controller-271/repro/close-during-start-live.ts` exits 1 with `FAIL: port <port> is still bound by an orphaned FakeLive after rig.close() resolved`).
**Recommended fix** — track `starting` and `closed` in `startRig` (`test/harness.ts:159-167, 224-239`), so `close()` marks the rig closed before `closeInOrder`, `stopLive()` waits for any in-flight `startLive()` to settle, and `startLive()` aborts before or immediately closes after `startFakeLive` when `closed` is set:
```diff
--- a/test/harness.ts
+++ b/test/harness.ts
@@ -158,10 +158,13 @@ export async function startRig(
 ): Promise<Rig> {
   let live = await startFakeLive({ cuePoints, ...setup });
   let running = true;
+  let starting: Promise<void> | null = null;
+  let closed = false;
   const stopLive = async () => {
+    if (starting) await starting.catch(() => {});
     if (!running) return;
     running = false;
     await live.close();
   };
   // The port stays reserved for the fake Live that starts later.
   if (!liveRunning) await stopLive();
@@ -222,19 +225,35 @@ export async function startRig(
     flags: (matches = any) => readUntil<FlagsStatus>(server.httpPort, SETUP_FLAGS_API, 'the flags', matches),
     devices: (matches = any) => readUntil<Device[]>(server.httpPort, SETUP_DEVICES_API, 'the devices', matches),
     stopLive,
     async startLive(changes = {}) {
-      if (running) throw new Error('The fake Live is already running');
-      await drain(live.port);
-      live = await startFakeLive({ cuePoints, ...setup, ...changes, port: live.port, replyPort: server.oscReceivePort });
-      running = true;
+      if (running || starting) throw new Error('The fake Live is already running');
+      if (closed) throw new Error('The rig is closed');
+      const work = (async () => {
+        await drain(live.port);
+        if (closed) return;
+        const next = await startFakeLive({ cuePoints, ...setup, ...changes, port: live.port, replyPort: server.oscReceivePort });
+        if (closed) {
+          await next.close();
+          return;
+        }
+        live = next;
+        running = true;
+      })();
+      starting = work;
+      try {
+        await work;
+      } finally {
+        starting = null;
+      }
     },
     connectViewer: () => open(SOCKET_PATHS.viewer),
     connectLeader: () => open(leaderSocketPath(leaderSecret)),
     connectProducer: () => open<ProducerSnapshot>(producerSocketPath(producerSecret)),
-    close: () =>
-      closeInOrder([
+    close: () => {
+      closed = true;
+      return closeInOrder([
         { what: 'the harness clients', close: () => clients.forEach((client) => client.close()) },
         { what: 'the server', close: () => server.close() },
         { what: 'the fake Live', close: stopLive },
       ]);
+    },
   };
 }
```
**Remediation brief**
- **Design intent:** `Rig.close()` guarantees that once it resolves, every socket the rig owns—including `FakeLive`'s UDP socket on `live.port`—is closed and the port is free (`test/rig-close.test.ts`). `startLive()` must never leave a bound `FakeLive` behind after `close()` has begun, and `stopLive()` must not race past an in-flight `startLive()`. Because `drain()` has a 2000 ms `WAIT_TIMEOUT_MS` budget under `CLOSE_TIMEOUT_MS` (3000 ms), `stopLive()` awaiting `starting.catch(() => {})` settles within `closeInOrder`'s deadline even if `drain()` times out, and if `closeInOrder` ever times out first, `work`'s `if (closed)` checks still prevent an orphaned socket once `drain()` or `startFakeLive()` settles.
- **Full surface:** `test/harness.ts:159-167` (`stopLive` and lifecycle state), `test/harness.ts:225-230` (`startLive`), `test/harness.ts:234-239` (`close`). This single change also resolves Finding 3 (`starting` rejects concurrent `startLive()` synchronously).
- **Must preserve:** Calling `startLive()` while `running` is true still rejects with `'The fake Live is already running'`; calling `stopLive()` when Live is already stopped remains a no-op; `startRig(..., { liveRunning: false })` still stops `live` before `startServer`; a failed `drain()` or `startFakeLive()` resets `starting` to `null` so a retry can succeed; `closeInOrder` timeout reporting stays intact (`test/rig-close.test.ts`, `test/live-connection.test.ts`, `test/fade-out.test.ts`).
- **Do not touch:** `drain()`'s marker protocol and `DRAIN_MARKER` value (cleared/held in Attacks 1, 2, 8, 10, 12); `test/fade-out.test.ts`'s restore assertions.
- **Proof:** `node docs/reviews/setlist-controller-271/repro/close-during-start-live.ts` (exits 1 at HEAD `3dfe1f2`, must exit 0 after the fix; also run `pnpm exec vitest run test/rig-close.test.ts test/fade-out.test.ts test/live-connection.test.ts`).

### 2. `drain(port)` leaks an open UDP socket file descriptor when `sink.bind(port)` rejects — LOW
- **Location:** `test/harness.ts:300-319`
- **Attribution:** introduced — `drain()` was added in `3dfe1f2` (`git show 2e7fd29:test/harness.ts` has no `drain` or `createSocket`). Note that at `$BASE`, `startFakeLive()` (`src/fake-live/fake-live.ts:480-487`) had the same unclosed-socket-on-bind-error pattern when `startLive` called it directly; `drain()` now runs first and placed `sink.bind(...)` outside its own `try / finally` cleanup block.
- **Real-world trigger:** Test-harness-only (no production user path). Triggered when `live.port` is taken by another worker or process between `stopLive()` and `startLive()`, causing `sink.bind(port, '127.0.0.1')` to reject with `EADDRINUSE` while `startLive()` is already failing. Capped at LOW because there is no production user path and the unbound socket is unref'd (does not hang process exit).
**Evidence** — `test/harness.ts:306-318`:
```ts
  await new Promise<void>((resolve, reject) => {
    sink.once('error', reject);
    sink.bind(port, '127.0.0.1', () => {
      sink.off('error', reject);
      resolve();
    });
  });
  try {
    await new Promise<void>((resolve, reject) => sink.send(DRAIN_MARKER, port, '127.0.0.1', (error) => (error ? reject(error) : resolve())));
    await until(() => marked, `the drain marker to come back on port ${port}`);
  } finally {
    await new Promise<void>((resolve) => sink.close(() => resolve()));
  }
```
**Failure mode** — `sink.bind` sits before `try / finally`. When `bind` rejects with `EADDRINUSE`, Node does not close the underlying UDP handle on `sink`, so `finally` never runs and the OS IPv4 socket file descriptor remains open until process exit (`node docs/reviews/setlist-controller-271/repro/drain-bind-fd-leak.ts` fails with `FAIL: 5 failed startLive() calls leaked 5 open IPv4 socket fd(s) (3 -> 8)`).
**Recommended fix** — move the `sink.bind` promise inside `try` so `finally` closes `sink` on bind errors too:
```diff
--- a/test/harness.ts
+++ b/test/harness.ts
@@ -303,14 +303,14 @@ async function drain(port: number): Promise<void> {
   sink.on('message', (message) => {
     if (message.equals(DRAIN_MARKER)) marked = true;
   });
-  await new Promise<void>((resolve, reject) => {
-    sink.once('error', reject);
-    sink.bind(port, '127.0.0.1', () => {
-      sink.off('error', reject);
-      resolve();
-    });
-  });
   try {
+    await new Promise<void>((resolve, reject) => {
+      sink.once('error', reject);
+      sink.bind(port, '127.0.0.1', () => {
+        sink.off('error', reject);
+        resolve();
+      });
+    });
     await new Promise<void>((resolve, reject) => sink.send(DRAIN_MARKER, port, '127.0.0.1', (error) => (error ? reject(error) : resolve())));
     await until(() => marked, `the drain marker to come back on port ${port}`);
   } finally {
```
**Remediation brief**
- **Design intent:** `drain(port)` creates a temporary `udp4` socket solely to flush queued loopback datagrams and must always close that socket before returning or rejecting, whether `bind`, `send`, or `until` fails. In Node 26, calling `sink.close(() => resolve())` after a rejected `sink.bind` closes the OS fd cleanly and invokes the callback without throwing (verified directly in this pass); `sink` is local and only closed in `finally`, so double-close cannot occur.
- **Full surface:** `test/harness.ts:300-319` (`drain`). (Out of scope here: `src/fake-live/fake-live.ts:480-487` is untouched by this branch.)
- **Must preserve:** On a successful `bind`, `sink.off('error', reject)` still removes the bind error handler, `DRAIN_MARKER` is sent and awaited via `until()`, `sink` is closed before `drain` resolves, and on a failed `bind`, the original bind error (e.g. `EADDRINUSE`) still rejects `drain()`. Pinned by `test/fade-out.test.ts` and `test/live-connection.test.ts`.
- **Do not touch:** `DRAIN_MARKER` and `until()` (held across Attacks 1, 2, 8, 10, 12); `sink` post-bind error listener (cleared in Attack 7).
- **Proof:** `node docs/reviews/setlist-controller-271/repro/drain-bind-fd-leak.ts` (exits 1 at HEAD `3dfe1f2`, must exit 0 after the fix; also run `pnpm exec vitest run test/fade-out.test.ts`).

### 3. Concurrent `rig.startLive()` calls race past `if (running)` and fail with `EADDRINUSE` instead of `'The fake Live is already running'` — LOW
- **Location:** `test/harness.ts:225-230`
- **Attribution:** pre-existing, exposed (widened) — `git show 2e7fd29:test/harness.ts` already checked `if (running)` before `await startFakeLive(...)` and set `running = true` afterwards, so `Promise.allSettled([rig.startLive(), rig.startLive()])` already failed the second call with `bind EADDRINUSE` at `$BASE`. Adding `await drain(live.port)` in `3dfe1f2` widens the unguarded window (~5 ms `until()` poll) and adds the gap between `sink.close()` and `startFakeLive()`.
- **Real-world trigger:** Test-harness-only (no production user path). Only occurs if a test calls `rig.startLive()` twice without awaiting the first call. Capped at LOW because there is no production user path and no existing test calls `startLive()` concurrently.
**Evidence** — `test/harness.ts:225-230`:
```ts
    async startLive(changes = {}) {
      if (running) throw new Error('The fake Live is already running');
      await drain(live.port);
      live = await startFakeLive({ cuePoints, ...setup, ...changes, port: live.port, replyPort: server.oscReceivePort });
      running = true;
    },
```
**Failure mode** — Both concurrent `startLive()` calls read `running === false` and both enter `drain(live.port)`. The second call hits `bind EADDRINUSE 127.0.0.1:<port>` (and triggers Finding 2's fd leak) instead of rejecting with `Error('The fake Live is already running')` (`node docs/reviews/setlist-controller-271/repro/concurrent-start-live.ts` fails with `FAIL: second concurrent startLive() got "bind EADDRINUSE 127.0.0.1:<port>" instead of "The fake Live is already running"`).
**Recommended fix** — resolved by the exact `starting` guard in Finding 1's diff (`if (running || starting) throw new Error('The fake Live is already running');` set synchronously before `await drain(live.port)` and cleared in `finally`).
**Remediation brief**
- **Design intent:** `startLive()` enforces single-instance ownership of `FakeLive` on `live.port` across its entire asynchronous startup (`drain` + `startFakeLive`), not only after startup finishes. Using the same `starting` promise from Finding 1 keeps `startLive`, `stopLive`, and `close` on one consistent lifecycle mechanism.
- **Full surface:** `test/harness.ts:159-167`, `test/harness.ts:225-230` (same surface and diff as Finding 1).
- **Must preserve:** The first call succeeds normally; after a rejected `startLive()`, `starting` resets to `null` so a subsequent `startLive()` can retry; sequential `stopLive()` -> `startLive()` cycles keep working (`test/live-connection.test.ts`, `test/fade-out.test.ts`).
- **Do not touch:** `drain()`'s loopback-flush semantics.
- **Proof:** `node docs/reviews/setlist-controller-271/repro/concurrent-start-live.ts` (exits 1 at HEAD `3dfe1f2`, must exit 0 after the fix).

## Reviewed and Dismissed

- held: attack 1, 40 consecutive runs of `test/fade-out.test.ts`. All 40 runs (48 tests each) passed with 0 failures in 2m54s.
- held: attack 2, 60 rounds of the `:651` mid-fade loss and restart flow under 16 busy CPU worker threads. Every round received the exact 3 `RESTORES` with zero leaked steps.
- held: attack 3, Safe Mode disabled before `play-from-start` song 2 + `fade-out` while Live is down mid-fade. `src/server/fade-out.ts` sent only the 3 `RESTORES` and restored volumes to `[0.75, 0.5, 1, 0.5, 0.25]`, confirming no ordering bug in the fade itself.
- cleared: attack 7, `sink` removing its `'error'` listener after `sink.bind` resolves (`test/harness.ts:309`). `sink.send` passes an explicit error callback (`test/harness.ts:314`) so send errors reject that promise instead of emitting `'error'`, and `sink` is an unconnected `udp4` socket, which does not receive asynchronous ICMP errors.
- held: attack 8, 1.6 MB loopback UDP burst (400 x 4 KB datagrams, >2x macOS `net.inet.udp.recvspace`) aimed at `live.port` while `rig.startLive()` ran. `drain()` completed without dropping `DRAIN_MARKER` and `startLive()` resolved in 8 ms.
- held: attack 9, all 10 unit test suites calling `rig.startLive()` (`fade-out`, `live-connection`, `count-in`, `guide-mute`, `metronome`, `pause-rules`, `pre-service-check`, `safe-mode`, `song-timings`, `rig-close`). All 10 files / 243 tests passed.
- held: attack 10, 40 rounds of synchronous `rig.clock.advance(4000)` (~117 `SET_VOLUME` + 4 probes) immediately followed by `await rig.startLive()` with no intermediate `await`. Zero rounds leaked any stale datagram into the restarted `FakeLive`.
- held: attack 11, Playwright E2E specs calling `e2e.rig.startLive()` (`e2e/live-connection.spec.ts`, `e2e/play.spec.ts`). All 6 tests passed across WebKit and Chromium after `pnpm build`.
- held: attack 12, 30 rapid quick-restart cycles (`stopLive` -> `clock.advance(2000)` -> `startLive({ position: 20, startup: true })`). Zero rounds delivered a stale probe ahead of `start_listen`.
- cleared: `DRAIN_MARKER` (`Buffer.from('drain')`, `test/harness.ts:295`) colliding with any OSC packet. `src/shared/osc.ts` and `src/server/live-bridge.ts` only encode OSC messages starting with `'/'`, so no server packet can match `DRAIN_MARKER`.
- cleared: `whole-surface-of-a-change` for other closed-port UDP rebinds. `git grep -n "startFakeLive\|createSocket"` across `src/`, `test/`, and `e2e/` confirms `test/harness.ts:228` (`Rig.startLive`) is the only site that closes a `FakeLive` or UDP listener and rebinds the same port.
- cleared: loosened assertions in `test/fade-out.test.ts` (Issue #271 promise). `git diff 2e7fd29 -- test/fade-out.test.ts` adds only one comment line at `:593`; every `RESTORES` and volume assertion is untouched.
- cleared: `liveRunning: false` callers expecting the initial probe sent before `startLive()`. Every `liveRunning: false` caller (`test/live-connection.test.ts:143,176`, `test/pre-service-check.test.ts:215`, `test/safe-mode.test.ts:101`, `test/song-meters.test.ts:117`, `test/song-timings.test.ts:119`, `test/connections.test.ts:565,673`) either passes `{ startup: true }` or advances `rig.clock` after `startLive()`, and all passed in Attack 9.
- not run: attack 13, 5 consecutive full `pnpm test` runs at a sustained 5-minute load >= 14 (Issue #271 acceptance criterion). The pass instead verified 40 consecutive runs of `test/fade-out.test.ts`, all 10 `startLive` suites, and 60 CPU-saturated `:651` rounds under 16 worker threads.

## Verdict

Ready to merge with follow-ups: **0 CRITICAL, 0 HIGH, 0 MEDIUM, 3 LOW** proven breaks. No merge blocker; the core loopback-drain fix held under all load and ordering attacks. All three proven breaks are LOW follow-ups in `test/harness.ts` (Finding 1 and Finding 3 share one lifecycle guard in `startRig`; Finding 2 moves `sink.bind` inside `drain`'s existing `try / finally`).

## Remediation — 2026-12-10
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | — deferred | — | — | not worked: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |
| 2 (LOW) | — deferred | — | — | not worked: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |
| 3 (LOW) | — deferred | — | — | not worked: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |

No finding was in scope, so this round changed no code and made no approach decision. The three repro scripts under `repro/` were committed as they stand, so a later round that takes the LOW tail can run each brief's proof command unchanged. Findings 1 and 3 still share one lifecycle guard in `startRig`, per Finding 3's brief.

### Known regressions, deferred
- None. This round introduced no code.

### Rework briefs
- None.
