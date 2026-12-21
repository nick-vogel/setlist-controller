# Pre-PR review: setlist-controller#309 ATEM recording log (adversarial)

**Branch:** `setlist-controller-309-recording-log` vs `origin/main` (merge-base `e067887818944bcfd158845e8f59b368283093ac`, "Merge pull request #308 from nick-vogel/setlist-controller-305-atem-recording")
**Reviewed at:** HEAD `49be7e224ef8043124cce7e8f510c1f7d687f598` (`setlist-controller#309 Review 1: Gemini's two-axis review finds nothing at MEDIUM or above, and two LOWs`) + 0 files with uncommitted changes, 0 untracked files at start, 7 files total, +355 / −10 (6 code/doc files +232 / −10 excluding `pre-pr-review-1.md`)
**Reviewed against:** `nick-vogel/setlist-controller#309`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`, and `docs/reviews/setlist-controller-309/pre-pr-review-1.md` (its two LOWs are not repeated)
**Date:** 2026-12-20
**Reviewer:** Gemini Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Baseline ATEM & switcher suites | `pnpm -s vitest run test/atem.test.ts test/atem-switcher.test.ts` | Pass (2 files, 192 tests passed in 1.71s) |
| Attack 1: In-flight recording packet during `target.stop()` | `node docs/reviews/setlist-controller-309/repros/stop-inflight-recording-packet.mjs` (real `Atem` + `atemSwitcher`, and `fakeSwitcher` with deferred `close()`) | **Broke** (Confirmed Issue 1 — MEDIUM) |
| Attack 2: Recording name changed while recording (`holdNaming()` race) or on stop | `node docs/reviews/setlist-controller-309/repros/rename-while-recording.mjs` | **Broke** (Confirmed Issue 2 — LOW) |
| Attack 3: `RTMS` arriving before `RMSu` after controller Start | Executed with custom stub (`atem.js` + `atemSwitcher`), then checked `atemSocketChild.js:226-266` and `atem.ts:424-429` | **Cleared** (packet ordering on real ATEM) |
| Attack 4: Single ATEM packet carrying two `RecordingStatusUpdateCommand`s | `node docs/reviews/setlist-controller-309/repros/coalesced-recording-packet.mjs` (real `Atem` + `atemSwitcher`) | **Broke** (Confirmed Issue 3 — LOW) |
| Attack 5: Whitespace-only filename (`"   "`) from `atem-connection` | Node probe against real `Atem` + `atemSwitcher` + `atemKind` | **Held** (switcher string preserved verbatim; empty string maps to `null`) |
| Attack 6: Disk pulled while recording (`RTMD` delete before `RTMS` idle) | Node probe against real `Atem` + `atemSwitcher` + `atemKind` | **Cleared** (already dismissed in `pre-pr-review-1.md`; `left()` runs only on start/connect/60s tick) |
| Attack 7: Drop, `respawnFailingReconnect`, offline minute ticker, stop while offline, reconnect | Node probe with `countingClock` + `fakeSwitcher` + `atemKind` | **Held** (0 timers while offline, drop logged once per disconnect, `elapsed` respected on reconnect) |
| Attack 8: `recording` transitioning `null -> recording` and `recording -> null` while connected | Node probe + inspection of `atem.js:63,125,183` | **Cleared** (`atem-connection` never removes `state.recording` while `CONNECTED`) |
| Attack 9: Rapid `recording -> stopping -> recording` within 60s, `clock.stall`, `stopping` stops ticker | Node probe with `manualClock` + `fakeSwitcher` + `atemKind` | **Held** (no stale minute tick, `stopping` cancels ticker immediately, `stall` logs accurate elapsed time) |
| Attack 10: Caller contract (producer row, buttons, indicator, Count Off cuts, `actedOn`, `changedByHand`) | Node probe + `pnpm -s vitest run test/atem.test.ts test/atem-switcher.test.ts` | **Held** (no changes to row state, buttons, indicator, problems, cuts, or hand-change detection) |
| Attack 11: Error transitions (connect with idle error, repeated error, error-to-error, stop + clear in one report) | Node probe with `manualClock` + `fakeSwitcher` + `atemKind` | **Held** (each error logged once to stderr, clearing logged once to stdout) |

**Overall:** Most of the recording log state machine held under adversarial sequences: reconnects, `respawnFailingReconnect`, rapid stop/restart cycles, clock stalls, error transitions, and producer-row/cut isolation all behaved cleanly. Three breaks were proved by execution: one MEDIUM shutdown race where an in-flight recording packet during `target.stop()` logs a bogus reconnect and connection drop and restarts (and can leak) both recording timers, and two LOWs where a mid-recording/stop name update overwrites the active recording's logged name and where two `RecordingStatusUpdateCommand`s in one UDP packet lose the intermediate state/error. Fix Confirmed Issue 1 (MEDIUM) before merging; Confirmed Issues 2 and 3 (LOW) can be fixed alongside it or tracked as follow-ups.

## Confirmed Issues

### 1. In-flight recording packet during `stop()` logs a bogus reconnect and drop and restarts recording timers — MEDIUM
- **Location:** `src/server/atem.ts:506-535` (with `stop()` at `src/server/atem.ts:559-565`)
- **Attribution:** pre-existing, exposed — `git show e067887818944bcfd158845e8f59b368283093ac:src/server/atem.ts` (lines 447–476) already lacked `if (stopped) return;` in `switcher.onConnection` and `switcher.onRecording` (unlike `onGaveUp` at line 477), so an in-flight packet during `stop()` could already restart the 1-second `stopTicking` timer; commit `9fe46d7` (`setlist-controller#309 The server logs the ATEM's recording: ...`) widens the blast radius by writing false `"as it connects"` and `"lost the ATEM while it was recording"` log entries during clean shutdown and restarting the 60-second `stopLogging` timer.
- **Real-world trigger:** The setlist server shuts down or restarts cleanly (`connections.stop()` -> `target.stop()`) while the ATEM Mini Pro ISO is recording. `stop()` sets `stopped = true`, calls `forgetRecording()` (clearing `lastState = null`, `recordingSince = null`, and both interval timers), and awaits `switcher.close()` -> `atem.destroy()` -> `this._socketProcess.disconnect()` across `threadedclass` worker IPC (`node_modules/atem-connection/dist/lib/atemSocket.js:44,60`). While that async IPC call is in flight, a periodic recording status or disk-time packet already queued from the worker arrives on `onRecording` before `disconnected` fires.
**Evidence** — `src/server/atem.ts:506-535` and `559-565`:
```ts
      switcher.onConnection((connected) => {
        sent = [];
        if (connected) {
          ...
        } else {
          if (lastState === 'recording') console.error(`Setlist server: lost the ATEM while it was recording ${named()}, ${running(recordingSince)} in. The switcher keeps its own recording running.`);
          forgetRecording();
```
```ts
      switcher.onRecording(() => {
        takeRecordingReport();
        show();
        recheckOnChange(report);
      });
      switcher.onGaveUp((reason) => {
        if (stopped) return;
```
**Failure mode** — Executing `node docs/reviews/setlist-controller-309/repros/stop-inflight-recording-packet.mjs` proves both halves:
1. On real `Atem` + `atemSwitcher`, `target.stop()` clears `lastState` to `null` and cancels both timers (`activeTimers === 0`), then an in-flight `RecordingStatusUpdateCommand(Recording, None, 10775)` arrives before `disconnect` completes: `onRecording` sees `before === null` and logs `['out', 'Setlist server: the ATEM is recording "Service" as it connects, 5:00 in, 3 h 0 min left on the disk.']`, restarts both the 1-second `show` and 60-second `logRunning` timers (`timersMidShutdown === 2`), and when `disconnect` completes moments later, `onConnection(false)` sees `lastState === 'recording'` and logs `['error', 'Setlist server: lost the ATEM while it was recording "Service", 5:00 in. The switcher keeps its own recording running.']`.
2. When `switcher.close()` resolves without emitting `onConnection(false)` (as in `fakeSwitcher.close()`, or if worker disconnect fails), both restarted interval timers stay active after `stop()` resolves (`activeTimers === 2`), leaking uncancelled `setInterval` handles on `realClock`.
**Recommended fix** — Guard `onConnection` and `onRecording` with `if (stopped) return;`, matching `onGaveUp`, `connectOnce`, and `retryLater`:
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -504,6 +504,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
     async start(report) {
       reporter = report;
       switcher.onConnection((connected) => {
+        if (stopped) return;
         sent = [];
         if (connected) {
           retry?.();
@@ -529,6 +530,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
         }
       });
       switcher.onRecording(() => {
+        if (stopped) return;
         takeRecordingReport();
         show();
         recheckOnChange(report);
```
**Remediation brief**
- **Design intent:** Once `stop()` sets `stopped = true` and runs `forgetRecording()`, the ATEM target is shutting down: late callbacks from the underlying `SwitcherClient` (already guarded in `connectOnce`, `retryLater`, and `onGaveUp`) must not mutate state, restart recording timers, emit target reports, or write recording/drop log lines.
- **Full surface:** `src/server/atem.ts:506` (`switcher.onConnection`), `src/server/atem.ts:531` (`switcher.onRecording`).
- **Must preserve:** All existing connection, retry, give-up, recording, and shutdown behaviour pinned by `pnpm -s vitest run test/atem.test.ts test/atem-switcher.test.ts` (192 tests). `stop()` must still call `forgetRecording()` before `switcher.close()`.
- **Do not touch:** `src/server/atem.ts:547` (`switcher.onProgram`), `src/server/atem.ts:559-565` (`stop()` order), or `src/server/atem-switcher.ts`.
- **Proof:** `node docs/reviews/setlist-controller-309/repros/stop-inflight-recording-packet.mjs` (exits 1 on HEAD with `timersMidShutdown: 2` and the two bogus log lines; must exit 0 after the fix).

### 2. `logReport` overwrites `lastName` while recording and on stop, naming the wrong recording — LOW
- **Location:** `src/server/atem.ts:284, 297-301`
- **Attribution:** introduced — `git show e067887818944bcfd158845e8f59b368283093ac:src/server/atem.ts` had no `lastName` or `logReport`; commit `9fe46d7` (`setlist-controller#309 The server logs the ATEM's recording: ...`) introduced both.
- **Real-world trigger:** The producer clicks **Start recording** in the controller (sending `nameRecording("2026-12-20 Service")`) while someone presses Record at the switcher (starting `"Rehearsal"` before `nameRecording` lands — the exact race modeled in `test/atem.test.ts:1741` and `test/fake-switcher.ts:263`), or a recording's `properties.filename` setting is changed for the next recording while the current recording runs or on the stop report. LOW, capped: whether ATEM Mini Pro ISO firmware 10.3 applies `CRMS` (`setRecordingSettings`) to `properties.filename` mid-recording or ignores it until idle is unverified on hardware; upgrade to MEDIUM if a bench check on firmware 10.3 confirms `CRMS` updates `properties.filename` while recording.
**Evidence** — `src/server/atem.ts:297-301`:
```ts
  const logReport = (recording: SwitcherRecording, before: SwitcherRecording['state'] | null, sinceBefore: number | null) => {
    lastName = recording.name;
    if (recording.state === 'recording' && before === null) console.log(`Setlist server: the ATEM is recording ${named()} as it connects, ${running(recordingSince)} in${left(recording)}.`);
    else if (recording.state === 'recording' && before !== 'recording') console.log(`Setlist server: the ATEM started recording ${named()}${left(recording)}.`);
    if (before === 'recording' && recording.state !== 'recording') console.log(`Setlist server: the ATEM stopped recording ${named()} after ${running(sinceBefore)}.`);
```
**Failure mode** — Executing `node docs/reviews/setlist-controller-309/repros/rename-while-recording.mjs` shows:
1. In the `holdNaming()` race (`test/atem.test.ts:1741`), the switcher starts recording `"Rehearsal"` (`started recording "Rehearsal"`), then the in-flight `nameRecording` updates `properties.filename` to `"2026-12-20 Service"` while `"Rehearsal"` keeps running (`recordingCommands: []`). Because line 298 unconditionally overwrites `lastName = recording.name`, the 1-minute line and stop line both log `"2026-12-20 Service"` instead of `"Rehearsal"`.
2. When `"Service"` stops with a report carrying the next recording's name (`"Next"`), line 298 overwrites `lastName` before line 301 logs `stopped recording`, producing `stopped recording "Next" after 0:30` instead of `"Service"`.
**Recommended fix** — Keep `lastName` locked to the name the active recording started under while `before === 'recording'`, refreshing it only when not already recording:
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -295,7 +295,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
   };
   // Logs the change from the state reported before, with the recording's start then, to the report.
   const logReport = (recording: SwitcherRecording, before: SwitcherRecording['state'] | null, sinceBefore: number | null) => {
-    lastName = recording.name;
+    if (before !== 'recording') lastName = recording.name;
     if (recording.state === 'recording' && before === null) console.log(`Setlist server: the ATEM is recording ${named()} as it connects, ${running(recordingSince)} in${left(recording)}.`);
     else if (recording.state === 'recording' && before !== 'recording') console.log(`Setlist server: the ATEM started recording ${named()}${left(recording)}.`);
     if (before === 'recording' && recording.state !== 'recording') console.log(`Setlist server: the ATEM stopped recording ${named()} after ${running(sinceBefore)}.`);
```
**Remediation brief**
- **Design intent:** `lastName` records the name of the recording currently under way for its minute lines, error-while-recording lines, drop line, and stop line. Once a recording enters `'recording'` (at connect or start), `lastName` must stay fixed until after the stop transition (`before === 'recording'`); the next connect or start (`before !== 'recording'`) refreshes `lastName` from `recording.name`.
- **Full surface:** `src/server/atem.ts:298` (`logReport`). Every read of `named()` (`logRunning` at line 294, `logReport` at lines 299–303, and drop logging at line 513) either runs after `before !== 'recording'` refreshed `lastName` or belongs to the recording already in progress.
- **Must preserve:** Starting from idle, connecting while already recording, starting straight from `stopping`, `name: null` (`"unnamed"`), and all 150 tests in `test/atem.test.ts` (including `the ATEM's recording in the server's log` and `sends no Start once the name is taken when the switcher began recording meanwhile`).
- **Do not touch:** `src/server/atem.ts:424-430` (`record('start')` naming sequence) and `test/fake-switcher.ts:263`.
- **Proof:** `node docs/reviews/setlist-controller-309/repros/rename-while-recording.mjs` (exits 1 on HEAD logging `"2026-12-20 Service"` and `"Next"`; must exit 0 after the fix).

### 3. Single ATEM packet carrying multiple `RecordingStatusUpdateCommand`s drops intermediate recording states and errors — LOW
- **Location:** `src/server/atem-switcher.ts:96-112, 178-181`
- **Attribution:** pre-existing, exposed — `git show e067887818944bcfd158845e8f59b368283093ac:src/server/atem-switcher.ts` (lines 97–112) already intercepted `receivedCommands` only for `ProgramInputUpdateCommand` and fired `recordingListeners` once on `stateChanged` (sufficient in `#305` when only the final UI row state mattered); commit `9fe46d7` (`setlist-controller#309`) exposes this coalescing to the event log, which promises to log each start, stop, and error.
- **Real-world trigger:** An ATEM packet carries two `RTMS` (`RecordingStatusUpdateCommand`) commands in the same UDP datagram (for example, `Recording + DroppingFrames` followed immediately by `Idle + MediaFull`, or `Recording` followed by `Idle + MediaError`). `atem-connection`'s `AtemWrapper._mutateState` (`node_modules/atem-connection/dist/atem.js:157-185`) applies all commands in the packet to `state.recording.status` before emitting one `stateChanged`, overwriting the earlier status. LOW, capped: no packet capture on ATEM Mini Pro ISO firmware 10.3 has shown two `RTMS` commands packed into one UDP datagram; upgrade to MEDIUM if a capture on firmware 10.3 shows coalesced `RTMS` commands.
**Evidence** — `src/server/atem-switcher.ts:97-112`:
```ts
    let packet: number[] = [];
    atem.on('receivedCommands', (commands) => {
      packet = commands.flatMap((command) => (command instanceof Commands.ProgramInputUpdateCommand && command.mixEffect === 0 ? [command.properties.source] : []));
    });
    atem.on('stateChanged', (state, paths) => {
      const kept = packet;
      packet = [];
      if (!live()) return;
      if (paths.some((path) => path === RECORDING_PATH || path.startsWith(`${RECORDING_PATH}.`))) for (const listener of recordingListeners) listener();
```
**Failure mode** — Executing `node docs/reviews/setlist-controller-309/repros/coalesced-recording-packet.mjs` sends one packet containing `[RecordingStatusUpdateCommand(Recording, DroppingFrames, 10790), RecordingStatusUpdateCommand(Idle, MediaFull, 0)]` through real `new Atem()` and `atemSwitcher`. `logReport` logs only the stop and `a full disk`, completely missing `Setlist server: the ATEM reports dropping frames while recording "Service", 0:00 in.`.
**Recommended fix** — Collect `Commands.RecordingStatusUpdateCommand` entries per packet in `receivedCommands` and, when a packet carries more than one, notify `recordingListeners` for each status in order with a scoped `statusOverride`:
```diff
--- a/src/server/atem-switcher.ts
+++ b/src/server/atem-switcher.ts
@@ -70,6 +70,7 @@ export function atemSwitcher(make: () => AtemLike = () => new Atem(), onSocketPr
   const programListeners: ((input: number) => void)[] = [];
   const gaveUpListeners: ((reason: string) => void)[] = [];
   const recordingListeners: (() => void)[] = [];
+  let statusOverride: LibraryRecording['status'] | undefined;
   const follow = (next: boolean) => {
     connected = next;
     for (const listener of listeners) listener(next);
@@ -94,17 +95,31 @@ export function atemSwitcher(make: () => AtemLike = () => new Atem(), onSocketPr
       if (live()) follow(false);
     });
     // The program inputs the latest packet put on the first mix effect, in order.
     let packet: number[] = [];
+    let recordingStatuses: NonNullable<LibraryRecording['status']>[] = [];
     atem.on('receivedCommands', (commands) => {
       packet = commands.flatMap((command) => (command instanceof Commands.ProgramInputUpdateCommand && command.mixEffect === 0 ? [command.properties.source] : []));
+      recordingStatuses = commands.flatMap((command) => (command instanceof Commands.RecordingStatusUpdateCommand ? [command.properties] : []));
     });
     // Each program input the packet carried, or the input on program when none was kept, as for a
     // state change that came some other way.
     atem.on('stateChanged', (state, paths) => {
       const kept = packet;
+      const statuses = recordingStatuses;
       packet = [];
+      recordingStatuses = [];
       if (!live()) return;
-      if (paths.some((path) => path === RECORDING_PATH || path.startsWith(`${RECORDING_PATH}.`))) for (const listener of recordingListeners) listener();
+      if (paths.some((path) => path === RECORDING_PATH || path.startsWith(`${RECORDING_PATH}.`))) {
+        if (statuses.length > 1) {
+          try {
+            for (const status of statuses) {
+              statusOverride = status;
+              for (const listener of recordingListeners) listener();
+            }
+          } finally {
+            statusOverride = undefined;
+          }
+        } else for (const listener of recordingListeners) listener();
+      }
       if (!paths.includes(PROGRAM_PATH)) return;
       const input = state.video.mixEffects[0]?.programInput;
       if (input === undefined) return;
@@ -177,7 +192,7 @@ export function atemSwitcher(make: () => AtemLike = () => new Atem(), onSocketPr
     changeProgramInput: (input) => current.atem.changeProgramInput(input, 0),
     recording() {
       const recording = state()?.recording;
-      return recording ? recordingOf(recording) : null;
+      return recording ? recordingOf(statusOverride ? { ...recording, status: statusOverride } : recording) : null;
     },
     onRecording: (listener) => void recordingListeners.push(listener),
     nameRecording: (filename) => current.atem.setRecordingSettings({ filename }),
```
**Remediation brief**
- **Design intent:** Just as `atem-switcher.ts` replays every `ProgramInputUpdateCommand` from a single ATEM packet so `atem.ts` sees every cut in order, replaying each `RecordingStatusUpdateCommand` when a packet carries more than one ensures `atem.ts` sees every intermediate recording state and error while keeping the single-status and synthetic-`stateChanged` paths unchanged.
- **Full surface:** `src/server/atem-switcher.ts:70-112` and `src/server/atem-switcher.ts:178-181`.
- **Must preserve:** `SwitcherClient.onRecording` callback signature (`() => void`), `stubAtem` tests emitting `stateChanged` without `receivedCommands`, and all 42 tests in `test/atem-switcher.test.ts` plus all 150 tests in `test/atem.test.ts`.
- **Do not touch:** `src/server/atem.ts` (`logReport` already processes each `onRecording` callback in order once delivered).
- **Proof:** `node docs/reviews/setlist-controller-309/repros/coalesced-recording-packet.mjs` (exits 1 on HEAD because `dropping frames` is missed; must exit 0 after the fix).

## Reviewed and Dismissed

- cleared: Attack 3 (`RTMS` before `RMSu` after controller Start) — `src/server/atem.ts:424-429` awaits `CRMS` UDP ACK before sending `RcTM`, and `node_modules/atem-connection/dist/lib/atemSocketChild.js:226-266` delivers inbound packets in strict `remotePacketId` sequence, so `RMSu` precedes `RTMS` on the real protocol.
- held: Attack 5 (whitespace-only filename `"   "`) — Node probe against real `Atem` + `atemSwitcher` confirmed empty `""` maps to `null` (`"unnamed"`) while non-empty strings pass through verbatim as the switcher reported them.
- cleared: Attack 6 (`left(recording)` when `noDisk(recording)` is true during disk pull) — `src/server/atem.ts:287-290` is only invoked at connect, start, or the 60-second tick while `state === 'recording'`, whereas pulling the disk stops recording immediately (already dismissed in `pre-pr-review-1.md`).
- held: Attack 7 (drop, `respawnFailingReconnect`, offline minute ticker, stop while offline, reconnect) — Node probe with `countingClock` confirmed 0 active timers while offline, 0 minute lines during 5 minutes offline, exactly one drop line per disconnect, accurate `elapsed` resume on reconnect, and silence after stopping while offline.
- cleared: Attack 8 (`recording: null -> recording` and `recording -> null` while connected) — `node_modules/atem-connection/dist/atem.js:63,125,183` never deletes `state.recording` while `AtemConnectionStatus.CONNECTED`; `setRecording(null)` while connected exists only in `fakeSwitcher`.
- held: Attack 9 (rapid `recording -> stopping -> recording` within 60s, `clock.stall`, `stopping` stopping the minute ticker) — Node probe confirmed old minute timers cancel immediately on `stopping`, no stale tick fires at `t=60s`, `clock.stall(185_000)` logs accurate elapsed time once, and `stopping -> idle` logs stop only once.
- held: Attack 10 (caller contract: producer row, buttons, indicator, Count Off cuts, `actedOn`, `changedByHand`) — Node probe and `pnpm -s vitest run test/atem.test.ts test/atem-switcher.test.ts` (192 tests) confirmed recording logging does not alter row snapshots, buttons, indicators, problems, or cuts.
- held: Attack 11 (error transitions: connect with idle error, repeated errors, error-to-error, simultaneous stop + error clear) — Node probe confirmed each error logs once to stderr, repeated reports stay silent, and stop + clear in one report logs both stop and clear.

## Verdict

**Not ready — 0 CRITICAL, 0 HIGH, 1 MEDIUM, 2 LOW.** Confirmed Issue 1 (MEDIUM) is a merge blocker; Confirmed Issues 2 and 3 (LOW) are follow-ups.

## Remediation

- **Issue 1 (MEDIUM), fixed:** `switcher.onConnection` and `switcher.onRecording` in `src/server/atem.ts` return at once once `stop()` has run, as `onGaveUp` already did. The new test "logs nothing for a report or a drop that comes while the server stops, and logs no minute line after" in `test/atem.test.ts` failed on the unfixed code with the two bogus lines and passes now; `repros/stop-inflight-recording-packet.mjs` exits 0.
- **Issues 2 and 3 (LOW):** not fixed in this pass, by the pass cap's rule of a fix only on MEDIUM or higher. They go to the branch's end report.
