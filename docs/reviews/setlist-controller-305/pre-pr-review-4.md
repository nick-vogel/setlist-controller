# Pre-PR review: setlist-controller#305 ATEM Pro ISO recording (adversarial)

**Branch:** `setlist-controller-305-atem-recording` vs `origin/main` (merge-base `e86e7e78d025f5a3d065938aa6a5e40b75c116cc`)
**Reviewed at:** HEAD `ba1bbb1e3f2b35e29ffda66f90c2ae78409fb855` (`setlist-controller#305 Review fixes: a recording that stopped on an error is no longer wanted once the disk is good, and the switcher's own reason replaces the 5 second line`), clean working tree at start, 35 files total, +3346 / −73
**Reviewed against:** `nick-vogel/setlist-controller#305`, parent epic `nick-vogel/setlist-controller#262`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-18
**Reviewer:** Gemini 4 Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass |
| Lint | `pnpm lint` | Pass |
| Stage config validation | `pnpm check:config` | Pass (`connections-production.json`, `connections-dev.json`, `pedal.json`) |
| Public repository private-terms guard | `pnpm check:private --range origin/main..HEAD` | Pass |
| Unit & integration test suite | `pnpm test` | Pass (136 files, 3715 passed, 7 skipped) |
| Playwright ATEM e2e suite (WebKit iPad & Chromium Android) | `pnpm build && pnpm exec playwright test e2e/atem.spec.ts` | Pass (6 passed) |
| Attack 1: Stale in-flight Start/Stop press across a completed recording cycle | Executed `node docs/reviews/setlist-controller-305/repro/pass4-break-1-stale-press-across-cycle.ts` | **Broke** (Confirmed Issue 1) |
| Attack 2: `switcher.recording()` transitioning to `null` while online with active `pressProblem` or in-flight `nameRecording` | Executed `node docs/reviews/setlist-controller-305/repro/pass4-break-2-null-recording-leaks-state.ts` | **Broke** (Confirmed Issue 2) |
| Attack 3: `onConnection(true)` firing twice without an intervening `onConnection(false)` | Code inspection of `SwitcherClient` contract and `atem-connection` `AtemSocketChild.restartConnection()` | Cleared |
| Attack 4: Start pressed on `no-disk`, 5s elapse, then good disk plugged in | Executed scratch Node probe against `atemKind` + `manualClock` | Held |
| Attack 5: Boundary inputs in `recordingCheck`, `recordingLine`, `indicatorOf`, `duration` (5399s/5400s, 0s, `disk-error` + 0s, `disk-full` + 3h, blank/padded names, 2 spare disks, `stopping`, `unknown`, `elapsed` 59:59 -> 1:00:00 -> 100:00:00) | Executed scratch Node probe against `atemKind` | Held |
| Attack 6: Real `atem-connection` `Atem` packet deserialization & mapping (4-byte `RTMS`, `RTMD` delete flag `1 << 5`, `RecordingDiskStatus` flag precedence, path boundary `'recording'` vs `'recordingOther'`) | Executed scratch Node probe against `atemSwitcher` + `new Atem()` | Held |
| Attack 7: `atemSwitcher` `stateChanged` arriving after `RESPAWN_RECONNECT_FAILED` while `connected === false` | Code inspection of `atem-connection/dist/atem.js` and `lib/atemSocket.js` | Cleared |
| Attack 8: Double-press `Start recording` while `nameRecording` is in flight | Executed scratch Node probe against `atemKind` | Held |
| Attack 9: `connections.ts` contract (disabled `stop-recording` press, offline `start-recording` press, offline buttons & indicator) | Executed scratch Node probe against `startConnections` + `atemKind` | Held |
| Attack 10: Playwright UI edge cases at 390px viewport (clipping check, mid-hold disable cancellation, keyboard `Space` tap vs 1s hold) | Executed scratch Playwright probe against real server + Chromium | Held |
| Attack 11: `target.stop()` timer/in-flight cleanup and `connectOnce()` resolving after `onConnection(true)` with active recording error | Executed scratch Node probe against `atemKind` + `manualClock` | Held |
| Attack 12: `check:config` `neverConnects` refusal and RFC 1918 stage config addresses | Verified via `pnpm check:config` and `src/check-config/main.ts` inspection | Cleared |

**Overall:** Every acceptance criterion in #305 and #262, all unit/rig/Playwright suites, and all real `atem-connection` packet and UI hold/layout checks hold. Two narrow state-machine edge breaks were proved by execution in `src/server/atem.ts`, both rated LOW due to narrow or non-production attainability: in-flight Start/Stop presses are not retired when the switcher reaches the requested state, and `takeRecordingReport()` returns early without clearing recording state if `switcher.recording()` becomes `null` while connected. Neither is a merge blocker.

## Confirmed Issues

### 1. In-flight Start/Stop press is not retired when the switcher reaches the requested state — LOW
- **Location:** `src/server/atem.ts:298-305`, `src/server/atem.ts:347-380`
- **Attribution:** introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts | grep -n "takeRecordingReport\|nameRecording"` returns nothing; `git log --oneline --reverse -S'nameRecording' e86e7e78d025f5a3d065938aa6a5e40b75c116cc..HEAD` traces `nameRecording` to `fa3778c` and the `press` counter to `9ebf115` (`setlist-controller#305 Review fixes: an online row with a problem turns red, a Start still naming its recording yields to a newer press or a drop, and a drop forgets the recording asked for`).
- **Real-world trigger:** Requires a switcher to complete a full state cycle (`idle -> recording -> idle` for Start, or `recording -> idle -> recording` for Stop) while an earlier `nameRecording()`, `startRecording()`, or `stopRecording()` promise is still pending without triggering a disconnect. Under `atem-connection`, unacked packets time out and trigger `restartConnection()` (which emits `disconnected` and bumps `press`) after `MAX_PACKET_RETRIES * IN_FLIGHT_TIMEOUT` (~660 ms) and `threadedclass` RPCs time out at 600 ms (`node_modules/atem-connection/dist/atem.js:46`), making the window very narrow on a real Pro ISO. **LOW, capped:** upgrade to MEDIUM if a `SwitcherClient` holds command promises open across longer windows than the disconnect timeout; check `IN_FLIGHT_TIMEOUT * MAX_PACKET_RETRIES` in `node_modules/atem-connection/dist/lib/atemSocketChild.js` and `childProcessTimeout` in `node_modules/atem-connection/dist/atem.js`.

**Evidence** — `src/server/atem.ts:298-305` and `src/server/atem.ts:364-380`:
```ts
    if (recording.state === 'recording') {
      awaitingStart = false;
      cancelStartCheck();
    }
```
```ts
      const asked =
        command === 'start'
          ? switcher
              .nameRecording(recordingName(new Date()))
              .catch(failed('name the recording'))
              .then(() => (current() && switcher.recording()?.state !== 'recording' ? switcher.startRecording() : undefined))
          : switcher.stopRecording();
      asked.catch((error: unknown) => {
        failed(`${command} recording`)(error);
        const state = switcher.recording()?.state ?? null;
        if (!current() || (command === 'start' ? state === 'recording' : state !== 'recording')) return;
        pressProblem = { command, problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state };
        show();
      });
```

**Failure mode** — `press` is only incremented by another button press (`record()`) or a disconnect/stop (`forgetRecording()`), never when `takeRecordingReport()` observes the switcher reach the state the press asked for. Three wrong results follow, all proved by `docs/reviews/setlist-controller-305/repro/pass4-break-1-stale-press-across-cycle.ts`:
1. `Start recording` is pressed while `nameRecording()` is pending -> switcher starts recording (`state: 'recording'`) and stops cleanly (`state: 'idle'`) -> `nameRecording()` resolves -> `current()` is still `true` and `switcher.recording()?.state !== 'recording'` is `true` -> `switcher.startRecording()` is sent, starting an unwanted recording (`recordingCommands` is `['start']` instead of `[]`).
2. `Start recording` is pressed -> `startRecording()` is sent and hangs -> switcher records (`state: 'recording'`) and stops cleanly (`state: 'idle'`, clearing `recordingWanted` and disabling `stop-recording`) -> stale `startRecording()` rejects -> `current()` is still `true` and `state === 'idle' !== 'recording'` -> `pressProblem` turns the row red with `"The ATEM could not start recording: old start timed out."` while `Stop recording` is disabled (`stopDisabled=true`), so the producer cannot clear the red row by holding Stop.
3. Symmetric pair: `Stop recording` is pressed while recording -> `stopRecording()` hangs -> switcher stops (`state: 'idle'`) and a new recording starts (`state: 'recording'`) -> stale `stopRecording()` rejects -> `current()` is still `true` and `state === 'recording'` -> `pressProblem` turns the row red with `"The ATEM could not stop recording: old stop timed out."` on the new recording.

**Recommended fix** — track the command of the active in-flight press and retire it (bump `press` and clear it) in `takeRecordingReport()` once the switcher reaches the requested state (`recording` for a pending Start; any non-`recording` state for a pending Stop):
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -295,6 +295,10 @@
     if (recording?.state !== 'recording') recordingSince = null;
     tickWhileRecording(recording?.state === 'recording');
     if (!recording) return;
+    if ((pendingCommand === 'start' && recording.state === 'recording') || (pendingCommand === 'stop' && recording.state !== 'recording')) {
+      pendingCommand = null;
+      press += 1;
+    }
     if (recording.state === 'recording') {
       awaitingStart = false;
       cancelStartCheck();
@@ -317,6 +321,7 @@
     awaitingStart = false;
     pressProblem = null;
     cancelStartCheck();
+    pendingCommand = null;
     press += 1;
   };
@@ -345,6 +350,7 @@
   let press = 0;
+  let pendingCommand: RecordingCommand | null = null;
   const record = (command: RecordingCommand) => {
     const recording = switcher.recording();
     if (!recording) return;
@@ -354,11 +360,13 @@
     awaitingStart = command === 'start' && recording.state !== 'recording';
     cancelStartCheck();
     press += 1;
+    pendingCommand = null;
     const thisPress = press;
     const current = () => thisPress === press;
     if (command === 'start' && recording.state === 'recording') console.error('Setlist server: the ATEM did not send start recording, since it reports itself recording.');
     else {
+      pendingCommand = command;
       const asked =
         command === 'start'
           ? switcher
```

**Remediation brief**
- **Design intent:** `press` is the generation token ensuring that a late settlement of an older button press (naming completion or command rejection) can neither send a stale `startRecording()` nor overwrite row state. A press is retired not only by a newer press or a drop/stop, but also once the switcher reports reaching the state that press asked for (`recording` for Start; `stopping` or `idle` for Stop).
- **Full surface:** `src/server/atem.ts:288-321` (`takeRecordingReport`, `forgetRecording`), `src/server/atem.ts:347-384` (`record`). No other file reads `press` or tracks in-flight recording commands.
- **Must preserve:**
  - Start pressed while `stopping` still sends `startRecording()` and fires the 5s check if the switcher finishes stopping to `idle` without recording (`test/atem.test.ts` "turns the row red 5 seconds after a Start pressed while the switcher was stopping, when it stops without starting").
  - Stop pressed while `recording` still turns the row red if `stopRecording()` rejects while the switcher is still `recording` (including after a `dropping-frames` report while still `recording`), and stays quiet if the switcher has already moved to `stopping` or `idle` (`test/atem.test.ts` "turns the row red on a Stop that cannot be sent", "shows no Stop failure when Stop hands back a Start the idle switcher never ran, and greys Stop").
  - Start pressed when `nameRecording()` fails still proceeds to `startRecording()`, and Start yields when `recording` begins while `nameRecording()` is pending (`test/atem.test.ts` "starts recording when the name cannot be set...", "sends no Start once the name is taken when the switcher began recording meanwhile").
- **Do not touch:** `awaitingStart` and `recordingWanted` transitions for a Start that never ran (`src/server/atem.ts:304-305`, dismissed in Attack 4).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass4-break-1-stale-press-across-cycle.ts` (exits 1 now with all 3 cases failing; must exit 0 after the fix), plus `pnpm test`.

### 2. Losing recording capability while online leaks `pressProblem`, timers, and in-flight Start commands — LOW
- **Location:** `src/server/atem.ts:288-297`, `src/server/atem.ts:369`
- **Attribution:** introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts | grep -n "takeRecordingReport"` returns nothing; `git log --oneline --reverse -S'takeRecordingReport' e86e7e78d025f5a3d065938aa6a5e40b75c116cc..HEAD` traces `takeRecordingReport` to `9cd7e7c` and the early `if (!recording) return;` alongside `pressProblem`/`forgetRecording` to `9ebf115` and `ba1bbb1`.
- **Real-world trigger:** Only reachable if a `SwitcherClient` transitions `recording()` from non-null to `null` while remaining connected (a transition `test/atem.test.ts:1290` explicitly exercises on `FakeSwitcher` via `setRecording(null)`). In production `atem-connection` (`node_modules/atem-connection/dist/atem.js`), `state.recording` is never deleted mid-connection without a `disconnected` event or `VersionCommand` session reset. **LOW, capped:** upgrade to MEDIUM if any production `SwitcherClient` or future `atem-connection` version can drop `state.recording` while connected; check `applyToState` across `node_modules/atem-connection/dist/commands/Recording/`.

**Evidence** — `src/server/atem.ts:288-297` and `src/server/atem.ts:369`:
```ts
  const takeRecordingReport = () => {
    const recording = switcher.recording();
    const before = lastState;
    lastState = recording?.state ?? null;
    if (recording?.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
    if (recording?.state !== 'recording') recordingSince = null;
    tickWhileRecording(recording?.state === 'recording');
    if (!recording) return;
```
```ts
              .then(() => (current() && switcher.recording()?.state !== 'recording' ? switcher.startRecording() : undefined))
```

**Failure mode** — When `switcher.recording()` becomes `null` while connected, `takeRecordingReport()` returns on line 297 without clearing `pressProblem`, `recordingWanted`, `awaitingStart`, `startCheck`, or bumping `press`. Proved by `docs/reviews/setlist-controller-305/repro/pass4-break-2-null-recording-leaks-state.ts`:
1. After a failed `Start recording`, `switcher.setRecording(null)` removes the recording line and both recording buttons (`buttons` becomes `['pro', 'camera']`), but `show()` (`src/server/atem.ts:269`) still reports `pressProblem?.problem` (`"The ATEM could not start recording: Socket process is not open."`), leaving the online row permanently red with no Stop button to clear it.
2. When `switcher.setRecording(null)` happens while `nameRecording()` is in flight, `press` is not bumped and `switcher.recording()?.state !== 'recording'` evaluates `undefined !== 'recording'` (`true`), so `switcher.startRecording()` is still called (`recordingCommands` is `['start']` instead of `[]`).

**Recommended fix** — delegate the `!recording` branch of `takeRecordingReport()` to `forgetRecording()` (which already resets `lastState`, `recordingSince`, `stopTicking`, `recordingWanted`, `awaitingStart`, `pressProblem`, `startCheck`, and bumps `press`):
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -287,14 +287,15 @@
   const takeRecordingReport = () => {
     const recording = switcher.recording();
+    if (!recording) {
+      forgetRecording();
+      return;
+    }
     const before = lastState;
-    lastState = recording?.state ?? null;
+    lastState = recording.state;
-    if (recording?.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
+    if (recording.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
-    if (recording?.state !== 'recording') recordingSince = null;
+    if (recording.state !== 'recording') recordingSince = null;
-    tickWhileRecording(recording?.state === 'recording');
+    tickWhileRecording(recording.state === 'recording');
-    if (!recording) return;
     if (recording.state === 'recording') {
```

**Remediation brief**
- **Design intent:** `forgetRecording()` is the single reset path for all adapter recording state (`lastState`, `recordingSince`, ticker, `recordingWanted`, `awaitingStart`, `pressProblem`, `startCheck`, `press`). Losing recording capability while connected must reset all of it the same way a disconnect does, without touching `shownRecordingProblem` so the following `show()` call clears any recording problem it set while never clearing a connection problem it did not set.
- **Full surface:** `src/server/atem.ts:288-321` (`takeRecordingReport`, `forgetRecording`). When combined with Issue 1, `forgetRecording()` also clears `pendingCommand = null`.
- **Must preserve:**
  - Connecting to a switcher with no recording capability (such as an original ATEM Mini) offers only Pro/Camera buttons, shows no recording line, and never clears a connection problem it did not set (`test/atem.test.ts` "offers the recording buttons once a switcher that could not record reports a recording, and drops them when it stops reporting one", plus all original ATEM Mini tests).
  - Going offline clears `shownRecordingProblem` and preserves any subsequent connect/give-up problem (`test/atem.test.ts` "drops the recording's problem from the row when the ATEM goes offline").
- **Do not touch:** `show()` (`src/server/atem.ts:263-273`), which already compares `problem === shownRecordingProblem` so connection problems remain isolated.
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass4-break-2-null-recording-leaks-state.ts` (exits 1 now with both cases failing; must exit 0 after the fix), plus `pnpm test`.

## Reviewed and Dismissed

- cleared: `src/server/atem.ts:85` and `node_modules/atem-connection/dist/lib/atemSocketChild.js:108-112` — `onConnection(true)` cannot fire twice without an intervening `onConnection(false)` under `SwitcherClient`'s contract or `atem-connection`'s `restartConnection()`, which always emits `disconnect` before re-handshaking from `Established`.
- held: ran scratch Node probe pressing Start on `no-disk`, advancing 5000ms, then plugging in a good disk — row turned red on `no-disk`, cleared when the good disk arrived, and kept `recordingWanted`/`awaitingStart` true until Stop, matching the explicit rule in `src/server/atem.ts:234-235`.
- held: ran scratch Node probe across 11 boundary inputs for `recordingCheck`, `recordingLine`, `indicatorOf`, and `duration` (5399s vs 5400s threshold, 0s, `disk-error` + 0s, `disk-full` + 3h, blank/padded disk names, 2 spare disks with 1 unformatted, `stopping` with 10m left, `unknown` with no disks, `elapsed` crossing 59:59 -> 1:00:00 -> 100:00:00) — every check and display line matched spec.
- held: ran scratch Node probe feeding real `atem-connection` `RecordingSettingsUpdateCommand`, 4-byte `RecordingStatusUpdateCommand` (`recordingTimeAvailable = -1` -> `timeLeft: null`), `RecordingDiskInfoUpdateCommand` (`Unformatted | Active | Recording` precedence and `isDelete: true` deletion), and `stateChanged` path boundary (`'recordingOther'` ignored, `'recording'` delivered) into `atemSwitcher(() => new Atem())`.
- cleared: `node_modules/atem-connection/dist/atem.js:183` and `node_modules/atem-connection/dist/lib/atemSocket.js:120-122` — `atem-connection` emits `stateChanged` only while `this._status === AtemConnectionStatus.CONNECTED`, and `thread_closed` emits `disconnect` (setting `_status = CLOSED`) before `restarted` can fail with `RESPAWN_RECONNECT_FAILED`, so `atemSwitcher`'s `stateChanged` handler cannot fire while disconnected.
- held: ran scratch Node probe double-pressing `Start recording` while `nameRecording` was held — first press yielded cleanly on `current()` and `startRecording()` was called once after the second press's name settled.
- held: ran scratch Node probe through `startConnections()` — pressing disabled `stop-recording` and pressing `start-recording` while offline were both ignored and logged; offline row omitted recording buttons and cleared `indicator` to `null`.
- held: ran scratch Playwright probe against real server at 390px viewport — zero text/layout clipping on `.connection-indicator`, state lines, or buttons; stopping at the switcher mid-hold cancelled the in-progress `Stop recording` hold; keyboard `Space` tap sent nothing while a 1200ms `Space` hold sent `stop`.
- held: ran scratch Node probe verifying `target.stop()` cancelled ticker, `startCheck`, and in-flight `nameRecording` with zero post-stop reports or commands, and `connectOnce()` resolving after `onConnection(true)` preserved a `dropping-frames` problem already on the row.
- cleared: `src/check-config/main.ts:30-50`, `config/connections-dev.json`, `config/connections-production.json` — `pnpm check:config` and `pnpm check:private --range origin/main..HEAD` both pass; `neverConnects` refuses `nameRecording`/`startRecording`/`stopRecording` and both configs use RFC 1918 address `192.168.10.117`.

## Verdict

Ready with follow-ups — **0 CRITICAL, 0 HIGH, 0 MEDIUM (no merge blockers), 2 LOW** follow-ups (both proved by execution with preserved repros under `docs/reviews/setlist-controller-305/repro/`).

## Remediation

No finding here is MEDIUM or above, and `review-pass` reports that the gate has converged. Both LOWs go to the end report.

Review pass 4 named three hard violations, all in comments and repro scripts, with no change to behaviour. They are fixed in the last commit:
- The `pressProblem` and `recordingSince` comments in `src/server/atem.ts` now match the code.
- The library-packet test's comment in `test/atem-switcher.test.ts` now cites the bench check.
- Pass 1's repro scripts use the RFC 5737 address `192.0.2.10`.
