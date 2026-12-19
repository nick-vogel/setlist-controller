# Pre-PR review: setlist-controller#305 ATEM Mini Pro ISO recording (adversarial)

**Branch:** `setlist-controller-305-atem-recording` vs `origin/main` (merge-base `e86e7e7` Merge pull request #303 from nick-vogel/slide-timing-start-after-downbeat)
**Reviewed at:** HEAD `87e60f2` (setlist-controller#305 The recording's name reads the calendar, not the server's clock, which counts from its start) + 0 files with uncommitted changes, 19 files total, +1251 / −65
**Reviewed against:** `nick-vogel/setlist-controller#305`, parent epic `nick-vogel/setlist-controller#262`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-18
**Reviewer:** Gemini Neon (High), adversarial pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Passed (`tsc`, exit 0) |
| Lint | `pnpm lint` | Passed (`eslint .`, exit 0) |
| Config check | `pnpm check:config` | Passed (`connections-production.json`, `connections-dev.json`, `pedal.json`) |
| Private terms check | `pnpm check:private --range origin/main..HEAD` | Passed (exit 0) |
| Unit & rig suite | `pnpm test` | Passed (136 files, 3694 passed, 7 skipped) |
| Existing Playwright ATEM spec | `pnpm build && pnpm exec playwright test e2e/atem.spec.ts --project=webkit-ipad` | Passed (2 passed) |
| Attack 1: Online ATEM row with recording error turns red (AC4) | Playwright Chromium against real server (`break-1-row-not-red.ts`) | **Broke** — row stays grey `rgb(68, 68, 68)` / `rgb(42, 42, 42)` instead of red `rgb(229, 72, 77)` / `rgb(42, 18, 21)` |
| Attack 2: Async `nameRecording` → `startRecording` races and late rejection in `record()` | Node harness (`break-2-recording-async-race.ts`) | **Broke** — delayed `startRecording` fires after Stop, while already recording, and after `target.stop()`; late Start rejection sticks red error onto an active recording |
| Attack 3: Disconnect / reconnect leaves `recordingWanted`, `pressProblem`, and `startCheck` live | Node harness (`break-3-disconnect-stale-state.ts`) | **Broke** — clean stop while offline leaves Stop enabled and flags later idle disk removal; pre-disconnect `startCheck` and `pressProblem` survive reconnect |
| Attack 4: Unformatted working disk with empty volume name and `timeLeft: 0` in `recordingCheck` | Node harness (`break-4-unformatted-empty-name.ts`) | **Broke** — emits double space `"disk  is not formatted"` and spurious `"Only 0 min of recording is left"` |
| Attack 5: Late `elapsed` report after connect and `stopping -> recording` without `idle` | Node harness (`break-5-late-elapsed-indicator.ts`) | **Broke** — top bar ignores follow-up `elapsed` and retains previous `recordingSince` across `stopping -> recording` |
| Attack 6: `HoldRowButton` across 1 s indicator ticks and narrow viewport overflow (412 px) | Playwright Chromium against real server | **Held** — hold completes cleanly across ticks; no horizontal clipping on indicator, hold button, or state line |
| Attack 7: Direct `run-button` commands for greyed `stop-recording`, offline target, and unknown button | Node harness against `startConnections` | **Held** — all three rejected with zero `recordingCommands` sent |
| Attack 8: Real `atem-connection` binary recording command deserialization edge cases | Node harness against `atemSwitcher` + `atem-connection` | **Held** — 4-byte `RTMS` maps to `timeLeft: null`, `Unformatted \| Active` maps to `unformatted`, delete flag removes disk |
| Attack 9: Boundary values for 90-minute threshold (`5399` vs `5400`) and hour format (`3599` vs `3600`) | Node harness against `atemKind` | **Held** — `5399` flagged as `1 h 29 min`, `5400` passes, `3599` prints `59 min`, `3600` prints `1 h 0 min` |
| Attack 10: `atem-connection` emitting `stateChanged` for `recording.*` before `connected` | Code read (`node_modules/atem-connection/dist/atem.js:183`) | **Cleared** — library only emits `stateChanged` once `CONNECTED`, after `InitCompleteCommand` emits `connected` |
| Attack 11: `connections.ts` `set()` diff omitting `buttons` | Code read (`src/server/connections.ts:398-416,1036`, `src/server/atem.ts:467-472`) | **Cleared** — `run-button` calls `onChange()` unconditionally and all other button changes accompany `state` or `connection` changes |
| Attack 12: `SwitcherClient` and `Connection` callers across repo | `git grep` + `pnpm typecheck` + `pnpm check:config` | **Cleared** — all implementers (`atem-switcher.ts`, `check-config/main.ts`, `fake-switcher.ts`) and producers updated |

**Overall:** The core recording controls, press-and-hold Stop, binary library mapping, and 90-minute check boundaries work as built, and all existing checks are green. Five defects were proved by execution: three MEDIUM merge blockers (an online ATEM row with a recording error never turns red in the UI, the async `nameRecording` → `startRecording` chain in `record()` has no cancellation/staleness guard, and a disconnect leaves `recordingWanted`, `pressProblem`, and the 5-second Start timer active across reconnect) and two LOW follow-ups (an unnamed unformatted disk produces a double space and a redundant low-time line, and a late `elapsed` report or `stopping -> recording` transition leaves the top-bar counter wrong). Fix the three MEDIUM findings before merging.

## Confirmed Issues

### 1. Online ATEM row with a recording error or refused start never turns red — MEDIUM
- **Location:** `web/src/ConnectionsPanel.tsx:61`, `web/src/styles.css:1472-1476`
- **Attribution:** pre-existing, exposed — `git show e86e7e7:web/src/ConnectionsPanel.tsx` (line 60) and `git show e86e7e7:web/src/styles.css` (lines 1441-1445) already styled only `.connection.offline` and `.connection.not-configured` red because prior targets (`eos.ts`, `propresenter.ts`) only set `report.problem(...)` while offline. This branch (`4671bb8`, `ab9c4a4`) introduced the first online `report.problem(...)` path and promised in AC4, `src/server/atem.ts:21-23`, and `docs/install.md:710` that a refused start or recording error turns the row red.
- **Real-world trigger:** Any refused Start, 5-second Start timeout, failed Start/Stop command, or mid-service recording error (`no-disk`, `unformatted`, `disk-full`, `disk-error`, `dropping-frames`, `unknown`) on an online Pro ISO. The producer sees the grey default row border/background with amber problem text instead of a red row.
**Evidence** — `web/src/ConnectionsPanel.tsx:61` and `web/src/styles.css:1472-1493`:
```tsx
<li key={name} className={connection === 'offline' ? 'connection offline' : 'connection'} aria-label={label}>
```
```css
.connection.offline,
.connection.not-configured {
  border: 2px solid #e5484d;
  background: #2a1215;
}
```
**Failure mode** — Producer opens the Connections panel while ATEM is online with `error: 'disk-full'`. The server sends `connection: 'online'` and `problems: ['The ATEM stopped recording: its disk is full.']`. In Chromium (`break-1-row-not-red.ts`), the `<li aria-label="ATEM">` renders `class="connection"` with computed `borderTopColor: "rgb(68, 68, 68)"` (`#444`) and `backgroundColor: "rgb(42, 42, 42)"` (`#2a2a2a`), whereas an offline red row renders `borderTopColor: "rgb(229, 72, 77)"` (`#e5484d`) and `backgroundColor: "rgb(42, 18, 21)"` (`#2a1215`).
**Recommended fix** — Add a class to the online row when `problems.length > 0` and apply the red row border and background to it:
```diff
--- a/web/src/ConnectionsPanel.tsx
+++ b/web/src/ConnectionsPanel.tsx
@@ -58,7 +58,7 @@
                 <ConnectionProblems problems={problems} />
               </li>
             ) : (
-              <li key={name} className={connection === 'offline' ? 'connection offline' : 'connection'} aria-label={label}>
+              <li key={name} className={['connection', connection === 'offline' && 'offline', problems.length > 0 && 'has-problem'].filter(Boolean).join(' ')} aria-label={label}>
                 <span className="connection-label">{label}</span>
                 <span className="connection-status">{connection === 'online' ? 'Online' : 'Offline'}</span>
                 <span className="connection-arm">{arm === 'armed' ? 'Armed' : arm === 'paused' ? pausedLine(pause, movedTo) : 'Disarmed'}</span>
--- a/web/src/styles.css
+++ b/web/src/styles.css
@@ -1470,7 +1470,8 @@ main.leader-page {
 /* A target that cannot be reached, or that the connections config file disabled, in the red of Live
    not connected. */
 .connection.offline,
-.connection.not-configured {
+.connection.not-configured,
+.connection.has-problem {
   border: 2px solid #e5484d;
   background: #2a1215;
 }
```
**Remediation brief**
- **Design intent:** `ConnectionsPanel` renders every configured target's `problems` array under its row (`ConnectionsPanel.tsx:91`). Before ATEM recording, targets only reported problems when offline; now an online target reporting a recording problem must turn the row card itself red (`#e5484d` border, `#2a1215` background) while keeping `.connection-status` ("Online") in its normal `#aaa` color (not the offline red status color).
- **Full surface:** `web/src/ConnectionsPanel.tsx:61` (and update the leading comment on line 26 if desired), `web/src/styles.css:1472-1476`. Other targets (`src/server/eos.ts:837`, `src/server/propresenter.ts:549`) always clear `report.problem(null)` when coming online, so no other online target is spuriously reddened.
- **Must preserve:** Offline rows still carry `connection offline` and color `.connection-status` red (`#ff6369`); unconfigured rows still carry `connection not-configured`; online rows with `problems: []` still render `class="connection"` with `#444` border and `#2a2a2a` background; `test/pages.test.ts` and `e2e/atem.spec.ts` stay green.
- **Do not touch:** `HoldRowButton` and `.connection-indicator` styling (Dismissed: Attack 6 held).
- **Proof:** `pnpm build && node docs/reviews/setlist-controller-305/repro/break-1-row-not-red.ts`

### 2. Unguarded async `nameRecording` → `startRecording` chain in `record()` fires stale starts and sticks stale errors — MEDIUM
- **Location:** `src/server/atem.ts:320-339`
- **Attribution:** introduced — `git log --oneline --reverse -S'nameRecording' e86e7e7..HEAD` shows `fa3778c` (`setlist-controller#305 Start recording names the recording by the day's date first, and starts it even when the name fails`) added the async `.nameRecording(...).catch(...).then(() => switcher.startRecording())` chain, and `4671bb8` / `ab9c4a4` added the unguarded `asked.catch(...)` handler capturing `switcher.recording()?.state` at rejection time.
- **Real-world trigger:** On a sluggish or dropping stage network where `nameRecording()` or `startRecording()` takes hundreds of milliseconds to settle or times out: (1) the producer taps Start recording and then holds Stop recording while `nameRecording()` is still in flight — `stopRecording()` runs first, then `.then(() => switcher.startRecording())` fires after it and starts an unwanted recording; (2) the switcher starts recording from ATEM Software Control or a physical button (or a double-tap) while `nameRecording()` is in flight, so `startRecording()` still fires against a switcher already reporting `state: 'recording'`; (3) `target.stop()` closes the switcher while `nameRecording()` is pending, its rejection is swallowed by `.catch(failed(...))`, and `startRecording()` is still invoked on the closed switcher; (4) `startRecording()` rejects after the switcher has already transitioned to `recording`, setting `pressProblem` with `state: 'recording'` so the row stays red for the entire service until recording stops.
**Evidence** — `src/server/atem.ts:327-337`:
```ts
    else {
      // A Start names the recording by the day's date first; a name that cannot be set is logged and
      // the recording starts anyway, under the switcher's last name.
      const asked = command === 'start' ? switcher.nameRecording(recordingName(new Date())).catch(failed('name the recording')).then(() => switcher.startRecording()) : switcher.stopRecording();
      asked.catch((error: unknown) => {
        failed(`${command} recording`)(error);
        pressProblem = { problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state: switcher.recording()?.state ?? null };
        show();
      });
      if (command === 'start') startCheck = clock.every(START_CHECK_MS, checkStart);
    }
```
**Failure mode** — Executed in `break-2-recording-async-race.ts`:
1. Start then Stop while `nameRecording` is pending → `recordingCommands` is `['stop', 'start']` instead of `['stop']`.
2. Switcher becomes `recording` while `nameRecording` is pending → `recordingCommands` is `['start']` instead of `[]`.
3. `target.stop()` while `nameRecording` is pending, then `nameRecording` rejects → `recordingCommands` is `['start']` instead of `[]`.
4. `startRecording` rejects after switcher reports `state: 'recording'` → `rec.problem` becomes `"The ATEM could not start recording: Command timed out."` with `pressProblem.state === 'recording'`, sticking on the active recording.
**Recommended fix** — Track a monotonic attempt token (`recordingAttempt`) incremented on every press, disconnect (`forgetRecording`), and `stop()`, and guard both the post-`nameRecording` start step and the `asked.catch` handler against staleness, shutdown, offline state, and an already-completed state transition:
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -292,6 +292,7 @@
   // A drop or a stop forgets the recording under way, so the next connect counts from the time the
   // switcher says it has run.
   const forgetRecording = () => {
+    recordingAttempt += 1;
     lastState = null;
     recordingSince = null;
     tickWhileRecording(false);
@@ -311,6 +312,7 @@
   let startCheck: (() => void) | null = null;
   const cancelStartCheck = () => {
     startCheck?.();
     startCheck = null;
   };
+  let recordingAttempt = 0;
   // The producer's Start or Stop recording, either of which sets whether a recording is wanted. A
   // Start goes to a switcher that is not recording, so a press never restarts one. A Stop goes
   // whenever the row offers it: while the switcher reports a recording, or one is wanted. The library resolves a command the switcher
@@ -320,17 +322,28 @@
   const record = (command: RecordingCommand) => {
     const recording = switcher.recording();
     if (!recording) return;
+    const attempt = ++recordingAttempt;
+    const beforeState = recording.state;
+    const stale = () => stopped || attempt !== recordingAttempt;
     pressProblem = null;
     recordingWanted = command === 'start';
     cancelStartCheck();
     if (command === 'start' && recording.state === 'recording') console.error('Setlist server: the ATEM did not send start recording, since it reports itself recording.');
     else {
-      // A Start names the recording by the day's date first; a name that cannot be set is logged and
-      // the recording starts anyway, under the switcher's last name.
-      const asked = command === 'start' ? switcher.nameRecording(recordingName(new Date())).catch(failed('name the recording')).then(() => switcher.startRecording()) : switcher.stopRecording();
+      const asked =
+        command === 'start'
+          ? switcher
+              .nameRecording(recordingName(new Date()))
+              .catch(failed('name the recording'))
+              .then(() => {
+                if (stale()) return;
+                const now = switcher.recording();
+                if (!now || now.state === 'recording') return;
+                return switcher.startRecording();
+              })
+          : switcher.stopRecording();
       asked.catch((error: unknown) => {
+        if (stale()) return;
+        const now = switcher.recording();
+        if (!now || (command === 'start' && now.state === 'recording') || (command === 'stop' && beforeState !== 'idle' && now.state === 'idle')) return;
         failed(`${command} recording`)(error);
-        pressProblem = { problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state: switcher.recording()?.state ?? null };
+        pressProblem = { problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state: now.state };
         show();
       });
       if (command === 'start') startCheck = clock.every(START_CHECK_MS, checkStart);
```
**Remediation brief**
- **Design intent:** Only the latest Start or Stop press owns the switcher transition. A Start names the recording first and proceeds to `startRecording()` even when naming fails, but never after a newer press, a disconnect, `stop()`, or once the switcher is already recording. A rejection from a superseded press, a dropped connection, or a command whose desired transition already happened must not surface a stuck `pressProblem`.
- **Full surface:** `src/server/atem.ts:294-298` (`forgetRecording`, also called from `stop()` at `:450` and `onConnection(false)` at `:415`), `src/server/atem.ts:320-339` (`record`). Coordinate with Finding 3 in `forgetRecording()`.
- **Must preserve:** Naming failure still logs and proceeds to `startRecording()` when the attempt is current (`test/atem.test.ts:1319`); immediate `startRecording()` or `stopRecording()` failure while connected and still in the pre-command state still logs and sets `pressProblem` (`test/atem.test.ts:1527,1546`); Stop while idle after a Start that never ran still sends `stopRecording()` and reports a rejection if it fails (`test/atem.test.ts:1413`). Note: if `startRecording()` rejects while `switcher.recording()` is still `idle`, `pressProblem` is still set; if a fallback `stop` is sent during an in-flight `start`, `attempt` bumps so the cancelled `start` never fires `startRecording()`.
- **Do not touch:** `connections.ts` `run-button` handler (Dismissed: Attack 7 held).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/break-2-recording-async-race.ts`

### 3. Disconnect leaves `recordingWanted`, `pressProblem`, and `startCheck` live across offline/reconnect — MEDIUM
- **Location:** `src/server/atem.ts:294-298`, `src/server/atem.ts:401-416`
- **Attribution:** introduced — `git log --oneline --reverse -S'forgetRecording' e86e7e7..HEAD` shows `0eae9ee` added `forgetRecording()` on disconnect without resetting `recordingWanted`, `pressProblem`, or `startCheck` (introduced in `4671bb8`, `071a080`, `ab9c4a4`).
- **Real-world trigger:** (1) The ATEM is recording (`recordingWanted = true`), drops offline (cable bump, switch reboot, or Mac sleep), recording is stopped cleanly at the switcher while offline, and the ATEM reconnects idle (`state: 'idle', error: null`). Because `forgetRecording()` cleared `lastState` to `null`, `takeRecordingReport()` sees `before === null` at line 290 and never clears `recordingWanted`. `Stop recording` stays enabled on a cleanly idle switcher, and pulling the USB disk later to offload files turns the row red as a recording failure instead of leaving it to the pre-service check. (2) The producer presses Start recording and the ATEM drops offline and reconnects idle within 5 seconds (or is power-cycled after a failed Start): the pre-disconnect `startCheck` timer fires after reconnect, or the pre-disconnect `pressProblem` reappears on the freshly reconnected healthy row.
**Evidence** — `src/server/atem.ts:288-298` and `401-416`:
```ts
    if (pressProblem && pressProblem.state !== recording.state) pressProblem = null;
    if (recording.state !== 'idle') recordingWanted = true;
    else if (recording.error === null && before !== null && before !== 'idle') recordingWanted = false;
  };
  const forgetRecording = () => {
    lastState = null;
    recordingSince = null;
    tickWhileRecording(false);
  };
```
**Failure mode** — Executed in `break-3-disconnect-stale-state.ts`:
1. Recording → `goOffline()` → `setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: null })` → `goOnline()`: `stop-recording` has `disabled: undefined` (enabled), and a subsequent idle `error: 'no-disk'` sets `rec.problem = "The ATEM is not recording: no disk is plugged in."`.
2. Start (ignored) → 1 s → `goOffline()` → 3 s → `goOnline()` → 1 s: old `startCheck` fires and sets `rec.problem = "The ATEM has not started recording 5 seconds after Start recording."`.
3. After `pressProblem` is set while idle, `goOffline()` → `goOnline()`: `takeRecordingReport()` sees `pressProblem.state === 'idle' === recording.state`, so `show()` restores the old `pressProblem`.
**Recommended fix** — Reset `recordingWanted`, `pressProblem`, and the pending `startCheck` timer in `forgetRecording()`, and on `onConnection(false)` clear any recording-only problem that `show()` had placed on the row (without clearing a connection problem or emitting during `stop()`):
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -292,6 +292,9 @@
   // A drop or a stop forgets the recording under way, so the next connect counts from the time the
   // switcher says it has run.
   const forgetRecording = () => {
+    cancelStartCheck();
+    recordingWanted = false;
+    pressProblem = null;
     lastState = null;
     recordingSince = null;
     tickWhileRecording(false);
@@ -412,7 +415,13 @@
           lastCheckLines = JSON.stringify(switcherRecordingCheck(switcher));
           takeRecordingReport();
           show();
-        } else forgetRecording();
+        } else {
+          forgetRecording();
+          if (!stopped && shownRecordingProblem !== null) {
+            shownRecordingProblem = null;
+            report.problem(null);
+          }
+        }
       });
       switcher.onRecording(() => {
```
**Remediation brief**
- **Design intent:** Each connection session starts from the switcher's live report at connect (`onConnection(true)` → `takeRecordingReport()`). If the switcher reconnects while recording or stopping, `takeRecordingReport()` sets `recordingWanted = true` immediately (`src/server/atem.ts:289`); if it reconnects idle, no prior Start or running recording carries over across the disconnect. Clearing `shownRecordingProblem` on `onConnection(false)` only runs when `shownRecordingProblem !== null` (which `connectionProblem()` always nulls), so a connection or give-up error is never overwritten.
- **Full surface:** `src/server/atem.ts:294-298` (`forgetRecording`), `src/server/atem.ts:415` (`onConnection(false)`). Coordinate with Finding 2 (`recordingAttempt += 1` in `forgetRecording()`).
- **Must preserve:** Reconnecting to a switcher that started recording while offline (`test/atem.test.ts:1624`) still shows `Recording`, enables Stop, and sets `recordingWanted = true`; connecting to a switcher already reporting a recording error while recording (`test/atem.test.ts:1491`) still displays the error; `onGaveUp` (which emits `disconnected` before `gaveUp` in `src/server/atem-switcher.ts:78-79`) still leaves its connection reason on the offline row; `stop()` emits no post-stop `report.problem` calls; `test/atem.test.ts` stays green.
- **Do not touch:** `src/server/atem.ts:290` (`before !== null && before !== 'idle'` remains needed while connected so an idle disk-time report between a Start and an error keeps `recordingWanted = true`, tested at `test/atem.test.ts:1592`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/break-3-disconnect-stale-state.ts`

### 4. Unformatted disk with empty volume name and zero time left produces malformed text and a spurious low-time warning — LOW
- **Location:** `src/server/atem.ts:588-596`
- **Attribution:** introduced — `git log --oneline --reverse -S'recordingCheck' e86e7e7..HEAD` shows `4671bb8` added `recordingCheck()` and `9cd7e7c` / `f78f6eb` refined it.
- **Real-world trigger:** Plugging a brand-new or unformatted USB drive into the Pro ISO before a service. Without a filesystem, the disk can report an empty `volumeName` (`""`) and `recordingTimeAvailable: 0`.
**Evidence** — `src/server/atem.ts:588-596`:
```ts
  const unformatted = (working.length > 0 ? working : disks).filter(({ status }) => status === 'unformatted');
  const format = 'Format it in ATEM Software Control.';
  for (const disk of unformatted) problems.push(`The ATEM's recording disk ${disk.name} is not formatted. ${format}`);
  if (unformatted.length === 0 && error === 'unformatted') problems.push(`The ATEM's recording disk is not formatted. ${format}`);
  if (error === 'disk-error') problems.push("The ATEM's recording disk reports an error.");
  if (error === 'disk-full') problems.push("The ATEM's recording disk is full.");
  else if (recording.state === 'idle' && time !== null && time < LEAST_RECORDING_SECONDS) problems.push(`Only ${duration(time)} of recording is left on the disk, under the ${duration(LEAST_RECORDING_SECONDS)} a service needs.`);
```
**Failure mode** — Executed in `break-4-unformatted-empty-name.ts`: with `disks: [{ name: '', status: 'unformatted', timeLeft: 0, working: true }]` and `error: 'unformatted'`, `deviceCheck` returns `["The ATEM's recording disk  is not formatted. Format it in ATEM Software Control.", "Only 0 min of recording is left on the disk, under the 1 h 30 min a service needs."]`.
**Recommended fix** — Omit the disk name when `disk.name.trim()` is empty, and skip the under-90-minutes warning when the checked disk is unformatted (just as `disk-full` already skips it):
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -587,13 +587,16 @@
   const time = workingTimeLeft(recording);
   const unformatted = (working.length > 0 ? working : disks).filter(({ status }) => status === 'unformatted');
   const format = 'Format it in ATEM Software Control.';
-  for (const disk of unformatted) problems.push(`The ATEM's recording disk ${disk.name} is not formatted. ${format}`);
-  if (unformatted.length === 0 && error === 'unformatted') problems.push(`The ATEM's recording disk is not formatted. ${format}`);
+  for (const disk of unformatted) {
+    const named = disk.name.trim();
+    problems.push(`The ATEM's recording disk${named ? ` ${named}` : ''} is not formatted. ${format}`);
+  }
+  const isUnformatted = unformatted.length > 0 || error === 'unformatted';
+  if (unformatted.length === 0 && error === 'unformatted') problems.push(`The ATEM's recording disk is not formatted. ${format}`);
   if (error === 'disk-error') problems.push("The ATEM's recording disk reports an error.");
   if (error === 'disk-full') problems.push("The ATEM's recording disk is full.");
-  // The time a service needs is for before it starts: once the switcher records, the time left
-  // shrinks below it as the service plays, which is no problem.
-  else if (recording.state === 'idle' && time !== null && time < LEAST_RECORDING_SECONDS) problems.push(`Only ${duration(time)} of recording is left on the disk, under the ${duration(LEAST_RECORDING_SECONDS)} a service needs.`);
+  else if (!isUnformatted && recording.state === 'idle' && time !== null && time < LEAST_RECORDING_SECONDS)
+    problems.push(`Only ${duration(time)} of recording is left on the disk, under the ${duration(LEAST_RECORDING_SECONDS)} a service needs.`);
   problems.push(...isoLine);
   return problems;
 }
```
**Remediation brief**
- **Design intent:** `recordingCheck` gives each distinct pre-service problem one clear sentence without duplicating a zero-time warning for a disk that cannot record because it is full or unformatted, and falls back to the unnamed phrasing when a disk reports an empty volume name.
- **Full surface:** `src/server/atem.ts:581-599` (`recordingCheck`).
- **Must preserve:** Named unformatted disk still includes its name (`test/atem.test.ts:1655,1696`); ISO off is still appended alongside unformatted (`test/atem.test.ts:1683`); spare unformatted disk is still ignored when a working disk is present (`test/atem.test.ts:1701`); `disk-error` with low time still reports low time; all `test/atem.test.ts` pre-service check tests pass.
- **Do not touch:** `duration()` and the 90-minute boundary (`LEAST_RECORDING_SECONDS`, Dismissed: Attack 9 held).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/break-4-unformatted-empty-name.ts`

### 5. Top-bar recording counter ignores a late `elapsed` report after connect and retains the old start time on `stopping -> recording` — LOW
- **Location:** `src/server/atem.ts:284-286`
- **Attribution:** introduced — `git log --oneline --reverse -S'recordingSince' e86e7e7..HEAD` shows `0eae9ee` (`setlist-controller#305 The ATEM row's top bar counts the recording up each second, from the switcher's own time after a restart`) added `recordingSince`.
- **Real-world trigger:** LOW, capped: no confirmed real-hardware path — on 2026-12-18 the Pro ISO sent `RecordingDurationUpdateCommand` (`RMDR`) inside the initial connect burst before `InitCompleteCommand`, and typically transitions `stopping -> idle -> recording`. Upgrade to MEDIUM if the bench check (`setlist-controller#306`) observes `RMDR` arriving after `InitCompleteCommand` or a direct `stopping -> recording` transition.
**Evidence** — `src/server/atem.ts:281-286`:
```ts
    const before = lastState;
    lastState = recording?.state ?? null;
    // A recording seen at connect has run for the time the switcher says; one that starts while
    // connected starts now.
    if (recording?.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
    if (!recording || recording.state === 'idle') recordingSince = null;
```
**Failure mode** — Executed in `break-5-late-elapsed-indicator.ts`: (1) if the switcher connects with `state: 'recording', elapsed: null` and sends `elapsed: 600` in the next packet, `recordingSince` was already set to `clock.now()` so the indicator stays at `Recording 0:00` instead of `Recording 10:00`; (2) if the switcher transitions `recording` → `stopping` → `recording` without an intermediate `idle` report, `recordingSince` was never cleared on `stopping`, so the new recording continues from the previous recording's elapsed time instead of `Recording 0:00`.
**Recommended fix** — Clear `recordingSince` whenever `recording.state !== 'recording'`, and track whether the connect-time recording has already received an `elapsed` value (`awaitingElapsed`) so a single follow-up `elapsed` report after connect anchors `recordingSince` accurately:
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -237,6 +237,7 @@
   // of a recording, less the time the switcher says it has run. Null while it is not recording or
   // stopping. The count ticks each second while it records.
   let recordingSince: number | null = null;
+  let awaitingElapsed = false;
   let stopTicking: (() => void) | null = null;
   const tickWhileRecording = (recording: boolean) => {
     if (recording && !stopTicking) stopTicking = clock.every(1000, show);
@@ -281,8 +282,16 @@
     lastState = recording?.state ?? null;
     // A recording seen at connect has run for the time the switcher says; one that starts while
     // connected starts now.
-    if (recording?.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
-    if (!recording || recording.state === 'idle') recordingSince = null;
+    if (recording?.state === 'recording') {
+      if (recordingSince === null) {
+        recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
+        awaitingElapsed = before === null && recording.elapsed === null;
+      } else if (awaitingElapsed && recording.elapsed !== null) {
+        recordingSince = clock.now() - recording.elapsed * 1000;
+        awaitingElapsed = false;
+      }
+    } else {
+      recordingSince = null;
+      awaitingElapsed = false;
+    }
     tickWhileRecording(recording?.state === 'recording');
```
**Remediation brief**
- **Design intent:** `recordingSince` anchors the top-bar live counter (`Recording M:SS` / `Recording H:MM:SS`) to when the current recording started. A recording already running at connect uses the switcher's `elapsed` seconds (even if `elapsed` arrives in the first update after connect), while any recording that starts after connect starts from `0:00`. Leaving `'recording'` (to `'stopping'`, `'idle'`, or offline) clears `recordingSince` and `awaitingElapsed`.
- **Full surface:** `src/server/atem.ts:239` (`recordingSince` / `awaitingElapsed`), `src/server/atem.ts:284-286` (`takeRecordingReport`), `src/server/atem.ts:294-298` (`forgetRecording` should also reset `awaitingElapsed = false`).
- **Must preserve:** Recording started while connected ignores a stale `elapsed` from the previous stop (`test/atem.test.ts:1417`, where `before !== null`); recording under way at connect with `elapsed: 600` immediately shows `Recording 10:00` and ticks to `10:01` (`test/atem.test.ts:1442`); `stopping` still shows `'Stopping recording'` (`indicatorOf` checks `state === 'stopping'` before `recordingSince`, `src/server/atem.ts:535`).
- **Do not touch:** `indicatorOf()` formatting (`src/server/atem.ts:534-542`) and `atem-switcher.ts` `elapsed` calculation (`src/server/atem-switcher.ts:198`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/break-5-late-elapsed-indicator.ts`

## Reviewed and Dismissed
- held: Attack 6 (`HoldRowButton` across 1-second indicator ticks and narrow 412 px viewport) — Playwright Chromium held `Stop recording` for 1.3 s across a live `Recording 1:02:05` tick; `send` in `web/src/App.tsx:588` is memoized with `useCallback(..., [])`, so the hold completed cleanly and sent `['stop']`, and `scrollWidth <= clientWidth` held on `.connection-indicator`, `.connection-button.hold-required`, and `.connection-state li`.
- held: Attack 7 (`connections.ts` direct `run-button` commands) — sending `run-button` for a greyed `stop-recording`, an unknown button ID, and while offline logged and rejected all three with `recordingCommands: []`.
- held: Attack 8 (`atemSwitcher` real `atem-connection` binary deserialization) — deserialized 4-byte `RTMS` (`recordingTimeAvailable: -1` → `timeLeft: null`), combined disk status flags `Unformatted | Active` (`'unformatted'`), and disk removal flag `1 << 5` (disk deleted from list) all mapped accurately.
- held: Attack 9 (`duration` and 90-minute threshold boundaries) — `5399` s flagged as `1 h 29 min` under `1 h 30 min`, `5400` s passed, `3599` s formatted as `59 min`, and `3600` s formatted as `1 h 0 min`.
- cleared: Attack 10 (`atem-connection` emitting `stateChanged` before `connected`) — `node_modules/atem-connection/dist/atem.js:183` gates `stateChanged` on `this._status === AtemConnectionStatus.CONNECTED`, which is set only after `InitCompleteCommand` emits `connected`, so `atemSwitcher`'s `connected` flag is already true whenever `recordingListeners` fire.
- cleared: Attack 11 (`connections.ts` `set()` equality check omitting `buttons`) — `src/server/connections.ts:1036` calls `onChange()` unconditionally after `runButton`, and every other transition of `atemTarget.buttons` (`src/server/atem.ts:467-472`) coincides with a `state` or `connection` change that already passes `set()`.
- cleared: Attack 12 (`SwitcherClient` and `Connection` contract with callers) — `git grep` across `src/`, `web/`, `test/`, and `e2e/` verified every `SwitcherClient` implementer (`src/server/atem-switcher.ts`, `src/check-config/main.ts`, `test/fake-switcher.ts`) and `Connection` fixture (`test/pages.test.ts`) was updated, and `pnpm typecheck` plus `pnpm check:config` passed.

## Verdict
**Not ready to merge:** 3 MEDIUM merge blockers (Findings 1, 2, 3) and 2 LOW follow-ups (Findings 4, 5). Fix Findings 1–3 before opening or merging the PR; Findings 4 and 5 can ship as follow-ups or in the same remediation pass.
