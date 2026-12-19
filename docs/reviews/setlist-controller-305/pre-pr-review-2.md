# Pre-PR review: setlist-controller#305 ATEM Mini Pro ISO recording (adversarial)

**Branch:** `setlist-controller-305-atem-recording` vs `origin/main` (merge-base `e86e7e78d025f5a3d065938aa6a5e40b75c116cc`)
**Reviewed at:** HEAD `9ebf11535378a14506c56fa4f07c6550b2a86def` (setlist-controller#305 Review fixes: an online row with a problem turns red, a Start still naming its recording yields to a newer press or a drop, and a drop forgets the recording asked for) + 0 files with uncommitted changes, 25 files total, +2140 / −71
**Reviewed against:** `nick-vogel/setlist-controller#305`, parent epic `nick-vogel/setlist-controller#262`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-18
**Reviewer:** Gemini Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Unit & rig suite (`pnpm test`) | Executed from repo root | Passed (136 files, 3705 passed, 7 skipped) |
| Typecheck, lint, config & privacy checks | `pnpm typecheck && pnpm lint && pnpm check:config && pnpm check:private --range e86e7e78d025f5a3d065938aa6a5e40b75c116cc..HEAD` | Passed |
| Playwright ATEM e2e (`e2e/atem.spec.ts`) | `pnpm build && pnpm exec playwright test e2e/atem.spec.ts --project=webkit-ipad` | Passed (3/3) |
| Attack 1: Stop recording held while recording swallows error on stop and hides active `dropping-frames` | Executed `node docs/reviews/setlist-controller-305/repro/pass2-break-1-stop-swallows-error.ts` | **Broke** |
| Attack 2: Start recording pressed while `stopping` silently drops the Start and never turns the row red | Executed `node docs/reviews/setlist-controller-305/repro/pass2-break-2-start-while-stopping.ts` | **Broke** |
| Attack 3: Start recording still sends `startRecording()` after `nameRecording()` resolves even if already recording | Executed `node docs/reviews/setlist-controller-305/repro/pass2-break-3-start-after-naming-while-recording.ts` | **Broke** |
| Attack 4: Rejected Stop recording while cancelling a failed Start leaves row red with Stop disabled | Executed `node docs/reviews/setlist-controller-305/repro/pass2-break-4-stop-reject-disables-stop.ts` | **Broke** |
| Attack 5: `recordingCheck()` and `recordingLine()` misreport `error` vs `disks.length` mismatches | Executed `node docs/reviews/setlist-controller-305/repro/pass2-break-5-error-vs-disks-mismatch.ts` | **Broke** |
| Attack 6: `connections.ts` disabled-button gate, `onChange()` broadcast, double-tap Start race, offline clear | Executed probe script against `startConnections` + `atemKind` | Held |
| Attack 7: Check boundary times (`5399` s vs `5400` s), indicator hour rollover (`59:59` -> `1:00:00`), non-recording switcher | Executed probe script against `startConnections` + `atemKind` | Held |
| Attack 8: `HoldRowButton` hold across 1-second `indicator` ticks, tap rejection, `.connection.problem` red border | Executed `e2e/atem.spec.ts` on `webkit-ipad` + inspected `web/src/App.tsx:588` (`send` memoization) | Held |
| Attack 9: `atemSwitcher` mapping against real `atem-connection` recording commands and mask flags | Executed probe script using `atem-connection` `Commands` and `Enums` | Held |
| Attack 10: `workingTimeLeft()` ignoring non-working disk when `recording.timeLeft` is `null` | Executed probe + inspected `src/server/atem.ts:552-554` and `test/atem.test.ts:1735,1797,1814` | Cleared |
| Attack 11: `takeRecordingReport()` ignoring `elapsed` after connect (`before !== null` / `recordingSince !== null`) | Executed probe + inspected `src/server/atem.ts:65-67,283-286` and `node_modules/atem-connection/dist/atem.js:179-185` | Cleared |
| Attack 12: Synchronous throw from `nameRecording`/`startRecording`/`stopRecording` | Inspected `src/server/atem-switcher.ts:183-185` and `node_modules/atem-connection/dist/atem.js:248` | Cleared |
| Attack 13: `atemSwitcher` firing `onRecording` on `stateChanged` while disconnected | Inspected `node_modules/atem-connection/dist/atem.js:183` and `src/server/atem-switcher.ts:141` | Cleared |
| Attack 14: `.connection.problem` side effects on Eos/ProPresenter and CSS truncation on narrow viewports | Inspected `src/server/eos.ts`, `src/server/propresenter.ts`, `web/src/styles.css` | Cleared |
| Attack 15: Public-repository config/docs privacy rules | `pnpm check:config` and `pnpm check:private` | Cleared |

**Overall:** Core recording control, library command mapping, disabled-button enforcement, press-and-hold behavior across 1-second timer ticks, and non-recording switcher compatibility all hold under test. Five defects were proved by execution in `src/server/atem.ts`'s recording state machine and check/line helpers: two **MEDIUM** merge blockers (holding Stop while recording eagerly clears `recordingWanted` and swallows recording errors; pressing Start while `stopping` silently drops the Start and never turns the row red) and three **LOW** follow-ups. Fix findings 1 and 2 before merging.

## Confirmed Issues

### 1. Holding Stop recording while recording eagerly clears `recordingWanted`, swallowing a disk error on stop and hiding an active `dropping-frames` warning — MEDIUM

- **Location:** `src/server/atem.ts:335`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` has no `recordingWanted` or `record()`; added in `4671bb8` (setlist-controller#305 The ATEM row starts and stops the Pro ISO's recording and shows it) and modified in `9cd7e7c`, `ab9c4a4`, `2c0fde5`, and `9ebf115`.
- **Real-world trigger:** While the Pro ISO is recording, the producer holds Stop recording at the end of a service (or after seeing a red `dropping-frames` warning). If the switcher transitions directly from `recording` to `idle` with an error (`disk-error`, `disk-full`, or `no-disk`, e.g., a disk fault or bumped USB cable while finishing), or while it is still `recording` with `dropping-frames` before Stop takes effect, the row fails to show (or immediately clears) the red recording error.

**Evidence** — `src/server/atem.ts:331-336` and `src/server/atem.ts:262`:
```ts
  const record = (command: RecordingCommand) => {
    const recording = switcher.recording();
    if (!recording) return;
    pressProblem = null;
    recordingWanted = command === 'start';
    cancelStartCheck();
```
```ts
    const problem = pressProblem?.problem ?? (recording && recordingWanted ? recordingProblem(recording) : null);
```

**Failure mode** — When `recording.state === 'recording'`, holding `stop-recording` sets `recordingWanted = false` and calls `show()` immediately before the switcher confirms a clean stop. (a) If the switcher next reports `{ state: 'idle', error: 'disk-error' }`, `takeRecordingReport()` leaves `recordingWanted` as `false`, so `show()` computes `problem = null` and the row stays neutral instead of turning red with `"The ATEM stopped recording: its disk reports an error."` (by contrast, a transition through `stopping` sets `recordingWanted = true` at line 290 and does turn the row red). (b) If the switcher is reporting `{ state: 'recording', error: 'dropping-frames' }`, `show()` at line 362 immediately clears the red `"The ATEM is dropping frames while it records."` warning while the switcher is still recording. Proved by `node docs/reviews/setlist-controller-305/repro/pass2-break-1-stop-swallows-error.ts` (exits 1: `actual: []`, `expected: ['The ATEM stopped recording: its disk reports an error.']`).

**Recommended fix** — Only clear `recordingWanted` immediately on `command === 'stop'` when the switcher is already `idle` (handing back a Start that never started). While the switcher is `recording` or `stopping`, let `takeRecordingReport()` clear `recordingWanted` once the switcher confirms a clean stop (`state === 'idle'` with `error === null`):
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -332,7 +332,8 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
     const recording = switcher.recording();
     if (!recording) return;
     pressProblem = null;
-    recordingWanted = command === 'start';
+    if (command === 'start') recordingWanted = true;
+    else if (recording.state === 'idle') recordingWanted = false;
     cancelStartCheck();
     press += 1;
```

**Remediation brief**
- **Design intent:** `recordingWanted` tracks whether a recording was asked for or observed running and has not ended cleanly, so recording errors turn the row red while idle pre-service disk errors stay in the pre-service check. Clearing `recordingWanted` on `stop-recording` is needed when `recording.state === 'idle'` so Stop hands back a failed Start; while a recording is still `recording` or `stopping`, `takeRecordingReport()` (line 291) already clears `recordingWanted` on a clean transition to `idle` with `error === null`.
- **Full surface:** `src/server/atem.ts:335` (read by `src/server/atem.ts:262`, `src/server/atem.ts:367`, `src/server/atem.ts:502`; updated by `src/server/atem.ts:290-291`, `src/server/atem.ts:302`).
- **Must preserve:** Holding Stop on an idle switcher with a failed Start (or idle error after Start) still clears `recordingWanted`, clears the red problem, and disables Stop (`test/atem.test.ts:1516,1693`); holding Stop while `recording` or `stopping` followed by a clean `idle` report still clears `recordingWanted` and disables Stop (`test/atem.test.ts:1476,1501`); a `stopRecording()` rejection still turns the row red via `pressProblem` (`test/atem.test.ts:1664`). If combined with Finding 2, `awaitingStart = false` must still be cleared on `command === 'stop'` regardless of `recording.state`.
- **Do not touch:** Do not alter the clean-stop check in `takeRecordingReport()` when `recording.error !== null`, and do not change idle pre-service error suppression before a Start is pressed (`test/atem.test.ts:1693,1724`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass2-break-1-stop-swallows-error.ts` (must fail red before the fix and exit 0 after).

---

### 2. Pressing Start recording while the switcher is `stopping` silently drops the Start and never turns the row red — MEDIUM

- **Location:** `src/server/atem.ts:289-291`, `src/server/atem.ts:331-370`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` has no recording state machine; added in `4671bb8`, `071a080`, `ab9c4a4`, and `9ebf115`.
- **Real-world trigger:** Right before the service, the producer stops a test or rehearsal recording (the Pro ISO stays in `Stopping recording` for several seconds while finalizing ISO files to USB) and immediately presses `Start recording` (which is enabled). If the switcher ignores Start while stopping and finishes stopping to `Not recording`, the row never turns red after 5 seconds and silently sits on `Not recording`, risking a missed service recording.

**Evidence** — `src/server/atem.ts:289-291` and `src/server/atem.ts:364-370`:
```ts
    if (pressProblem && pressProblem.state !== recording.state) pressProblem = null;
    if (recording.state !== 'idle') recordingWanted = true;
    else if (recording.error === null && before !== null && before !== 'idle') recordingWanted = false;
```
```ts
  const checkStart = () => {
    cancelStartCheck();
    const recording = switcher.recording();
    if (!recording || recording.state !== 'idle' || !recordingWanted || pressProblem || recordingProblem(recording)) return;
    pressProblem = { problem: `The ATEM has not started recording ${START_CHECK_MS / 1000} seconds after Start recording.`, state: 'idle' };
    show();
  };
```

**Failure mode** — Both timings fail when `Start recording` is pressed while `recording.state === 'stopping'`: (a) If the switcher ignores Start and finishes stopping to `{ state: 'idle', error: null }` within 5 seconds (e.g., at 1 s), `takeRecordingReport()` sees `before === 'stopping'` (`!== 'idle'`) and sets `recordingWanted = false`, disabling Stop and causing `checkStart()` at 5 s to bail on `!recordingWanted` with no red problem. (b) If the switcher is still `stopping` at 5 seconds, `checkStart()` bails on `recording.state !== 'idle'`, cancels the timer, and never fires; when stopping finishes at 6 s, `takeRecordingReport()` sets `recordingWanted = false` and the row stays neutral. Proved by `node docs/reviews/setlist-controller-305/repro/pass2-break-2-start-while-stopping.ts` (exits 1: `actual: []`, `expected: ['The ATEM has not started recording 5 seconds after Start recording.']`).

**Recommended fix** — Track `awaitingStart` (set on a Start press when not already recording; cleared when the switcher enters `'recording'`, on Stop, or on disconnect) and tag `pressProblem` with `command: RecordingCommand` so a Start failure clears only once the switcher reports `'recording'`, never on `stopping -> idle`:
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -232,6 +232,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
   // A Start that never ran stays wanted until a Stop, even once the disk is fixed, since the producer asked for a recording that is not running.
   let recordingWanted = false;
+  let awaitingStart = false;
   // The state the switcher last reported, or null before a report and while it reports none.
   let lastState: SwitcherRecording['state'] | null = null;
@@ -249,7 +250,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
   // What went wrong with the producer's last Start or Stop: it could not be sent, or the switcher
   // had not started 5 seconds after a Start, with the state the switcher reported then. It holds until
   // the next press, or until the switcher reports another state.
-  let pressProblem: { problem: string; state: SwitcherRecording['state'] | null } | null = null;
+  let pressProblem: { command: RecordingCommand; problem: string; state: SwitcherRecording['state'] | null } | null = null;
@@ -286,9 +287,13 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
     if (recording?.state !== 'recording') recordingSince = null;
     tickWhileRecording(recording?.state === 'recording');
     if (!recording) return;
-    if (pressProblem && pressProblem.state !== recording.state) pressProblem = null;
+    if (recording.state === 'recording') {
+      awaitingStart = false;
+      cancelStartCheck();
+    }
+    if (pressProblem && (pressProblem.command === 'start' ? recording.state === 'recording' : pressProblem.state !== recording.state)) pressProblem = null;
     if (recording.state !== 'idle') recordingWanted = true;
-    else if (recording.error === null && before !== null && before !== 'idle') recordingWanted = false;
+    else if (recording.error === null && before !== null && before !== 'idle' && !awaitingStart) recordingWanted = false;
   };
@@ -300,6 +305,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
     recordingSince = null;
     tickWhileRecording(false);
     recordingWanted = false;
+    awaitingStart = false;
     pressProblem = null;
     cancelStartCheck();
     press += 1;
@@ -333,6 +339,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
     if (!recording) return;
     pressProblem = null;
     if (command === 'start') recordingWanted = true;
     else if (recording.state === 'idle') recordingWanted = false;
+    awaitingStart = command === 'start' && recording.state !== 'recording';
     cancelStartCheck();
@@ -354,7 +361,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
         failed(`${command} recording`)(error);
         const state = switcher.recording()?.state ?? null;
         if (!current() || (command === 'start' && state === 'recording')) return;
-        pressProblem = { problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state };
+        pressProblem = { command, problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state };
         show();
       });
@@ -364,8 +371,8 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
   const checkStart = () => {
     cancelStartCheck();
     const recording = switcher.recording();
-    if (!recording || recording.state !== 'idle' || !recordingWanted || pressProblem || recordingProblem(recording)) return;
-    pressProblem = { problem: `The ATEM has not started recording ${START_CHECK_MS / 1000} seconds after Start recording.`, state: 'idle' };
+    if (!recording || recording.state === 'recording' || !recordingWanted || pressProblem || recordingProblem(recording)) return;
+    pressProblem = { command: 'start', problem: `The ATEM has not started recording ${START_CHECK_MS / 1000} seconds after Start recording.`, state: recording.state };
     show();
   };
```

**Remediation brief**
- **Design intent:** Every `Start recording` press on a non-recording switcher (`idle` or `stopping`) promises that either the switcher enters `'recording'` within `START_CHECK_MS` (5 s) or the row turns red with the reason and stays red until the switcher records, the producer holds Stop, or the connection drops. An old stop completing (`stopping -> idle`) must not satisfy a Start press or clear a Start failure.
- **Full surface:** `src/server/atem.ts:234-236`, `src/server/atem.ts:252`, `src/server/atem.ts:279-306`, `src/server/atem.ts:331-370`.
- **Must preserve:** `STOPPABLE_BUTTONS` keeps `Start recording` enabled while `stopping` (`test/atem.test.ts:1501-1507`); starting straight from `stopping` to `recording` restarts the count at `0:00` and clears any pending Start check (`test/atem.test.ts:1435`); a normal `recording -> stopping -> idle` clean stop without a pending Start still clears `recordingWanted` and disables Stop (`test/atem.test.ts:1476,1501`); a drop still resets `awaitingStart`, `recordingWanted`, `pressProblem`, and `startCheck` (`test/atem.test.ts:1390,1406`). Also audit the failure case of the fix itself: if `Start` is pressed while `stopping` and then the producer holds `Stop` before 5 s, `awaitingStart` resets to `false` and `cancelStartCheck()` runs, so the subsequent `stopping -> idle` clean stop properly clears `recordingWanted`.
- **Do not touch:** Do not disable `Start recording` in `buttons` (pinned by `STOPPABLE_BUTTONS` in `test/atem.test.ts:1495,1506`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass2-break-2-start-while-stopping.ts` (must fail red before the fix and exit 0 after).

---

### 3. Start recording still sends `startRecording()` after `nameRecording()` resolves even if the switcher already started recording — LOW

- **Location:** `src/server/atem.ts:346-349`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` has no `nameRecording`; added in `fa3778c` (setlist-controller#305 Start recording names the recording by the day's date first, and starts it even when the name fails) and updated in `9ebf115`.
- **Real-world trigger:** Producer presses `Start recording` on the controller at the same moment an operator starts recording at the switcher or in ATEM Software Control while `setRecordingSettings` is awaiting network acknowledgment. Once `nameRecording()` settles, the controller sends a duplicate `startRecording()` to an already-recording switcher.

**Evidence** — `src/server/atem.ts:344-350`:
```ts
      const asked =
        command === 'start'
          ? switcher
              .nameRecording(recordingName(new Date()))
              .catch(failed('name the recording'))
              .then(() => (current() ? switcher.startRecording() : undefined))
          : switcher.stopRecording();
```

**Failure mode** — `record('start')` refuses to send `startRecording()` when `recording.state === 'recording'` at press time (line 340), and `asked.catch` anticipates the switcher starting recording while the Start is in flight (line 356), yet line 349 checks only `current()` and not `switcher.recording()?.state !== 'recording'`. When `setRecording({ ...PRO_ISO_RECORDING, state: 'recording' })` arrives while `nameRecording()` is still pending, releasing `nameRecording()` still invokes `switcher.startRecording()`. Proved by `node docs/reviews/setlist-controller-305/repro/pass2-break-3-start-after-naming-while-recording.ts` (exits 1: `actual: ['start']`, `expected: []`).

**Recommended fix** — Re-check the switcher's recording state before sending `startRecording()` after `nameRecording()` settles:
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -346,7 +346,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
           ? switcher
               .nameRecording(recordingName(new Date()))
               .catch(failed('name the recording'))
-              .then(() => (current() ? switcher.startRecording() : undefined))
+              .then(() => (current() && switcher.recording()?.state !== 'recording' ? switcher.startRecording() : undefined))
           : switcher.stopRecording();
```

**Remediation brief**
- **Design intent:** `Start recording` must never send `startRecording()` to a switcher that already reports itself recording (`src/server/atem.ts:324,340`, `docs/install.md:705`), including when recording begins at the switcher during the async `nameRecording()` step.
- **Full surface:** `src/server/atem.ts:349`.
- **Must preserve:** When `nameRecording()` fails while the switcher is still not recording, `startRecording()` still runs (`test/atem.test.ts:1319,1335`); when Stop or a newer Start or a drop arrives during `nameRecording()`, `current()` is `false` and `startRecording()` does not run (`test/atem.test.ts:1362`).
- **Do not touch:** Keep the `state === 'recording'` guard in `asked.catch` (`src/server/atem.ts:356`), which still covers a `startRecording()` call that was already sent before the switcher reported recording (`test/atem.test.ts:1375`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass2-break-3-start-after-naming-while-recording.ts` (must fail red before the fix and exit 0 after).

---

### 4. Stop recording rejecting while handing back a failed Start leaves the row red while disabling Stop recording — LOW

- **Location:** `src/server/atem.ts:335`, `src/server/atem.ts:353-359`, `src/server/atem.ts:502`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` has no recording buttons or `pressProblem`; added in `ab9c4a4`, `2c0fde5`, and `9ebf115`.
- **Real-world trigger:** After a Start recording that the switcher never acted on (row red after 5 s, Stop recording enabled so the producer can hand it back), the producer holds Stop recording while the socket command rejects (`Socket process is not open`) without a disconnect following immediately. The row turns red with `"The ATEM could not stop recording: ..."` while `Stop recording` becomes greyed out and cannot be retried.

**Evidence** — `src/server/atem.ts:335`, `src/server/atem.ts:357-358`, and `src/server/atem.ts:499-504`:
```ts
    recordingWanted = command === 'start';
```
```ts
        pressProblem = { problem: `The ATEM could not ${command} recording: ${sentence(error)}`, state };
        show();
```
```ts
    get buttons() {
      const recording = switcher.recording();
      if (!recording) return CUT_BUTTONS;
      const nothingToStop = recording.state === 'idle' && !recordingWanted;
      return [...CUT_BUTTONS, ...RECORDING_BUTTONS.map((button) => (button.id === 'stop-recording' && nothingToStop ? { ...button, disabled: true } : button))];
    },
```

**Failure mode** — Holding Stop on an idle switcher with `recordingWanted === true` immediately sets `recordingWanted = false`, so `nothingToStop` becomes `true` and disables `stop-recording`. When `switcher.stopRecording()` then rejects, `pressProblem` turns the row red with `"The ATEM could not stop recording: Socket process is not open."`, yet `stop-recording` stays disabled (`disabled: true`), preventing the producer from retrying Stop. Proved by `node docs/reviews/setlist-controller-305/repro/pass2-break-4-stop-reject-disables-stop.ts` (exits 1: `stop-recording` has `disabled: true`).

**Recommended fix** — Keep `Stop recording` enabled while `pressProblem` is non-null on an idle switcher (so a failed Stop can be retried; `show()` sets the problem and triggers `onChange()` in `connections.ts`, broadcasting the updated button state):
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -499,7 +499,7 @@ function atemTarget(switcher: SwitcherClient, clock: Pick<Clock, 'now' | 'every'
     get buttons() {
       const recording = switcher.recording();
       if (!recording) return CUT_BUTTONS;
-      const nothingToStop = recording.state === 'idle' && !recordingWanted;
+      const nothingToStop = recording.state === 'idle' && !recordingWanted && pressProblem === null;
       return [...CUT_BUTTONS, ...RECORDING_BUTTONS.map((button) => (button.id === 'stop-recording' && nothingToStop ? { ...button, disabled: true } : button))];
     },
```

**Remediation brief**
- **Design intent:** `Stop recording` is disabled only when the switcher is idle with nothing to stop and no active press failure; when a Stop attempt itself failed to send, offering Stop lets the producer retry it cleanly, and a subsequent successful Stop clears `pressProblem` and disables Stop again.
- **Full surface:** `src/server/atem.ts:502` (read via `src/server/connections.ts:947,1029`).
- **Must preserve:** On an idle switcher with no Start waiting and no failure, `Stop recording` stays disabled and ignored by the server (`test/atem.test.ts:1516`, `e2e/atem.spec.ts:43`); a successful Stop on an idle switcher clears `recordingWanted` and `pressProblem` and disables `Stop recording` (`test/atem.test.ts:1516,1693`); a disconnect clears `pressProblem` via `forgetRecording()` (`test/atem.test.ts:1406`).
- **Do not touch:** Do not alter `src/server/connections.ts:1029-1037` (the server's disabled-button gate already broadcasts via `onChange()` and `show()` broadcasts when `pressProblem` changes `entry.problems`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass2-break-4-stop-reject-disables-stop.ts` (must fail red before the fix and exit 0 after).

---

### 5. `recordingCheck()` and `recordingLine()` misreport `error` vs `disks.length` mismatches — LOW

- **Location:** `src/server/atem.ts:580`, `src/server/atem.ts:616`, `src/server/atem.ts:630`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` has neither helper; added in `4671bb8`, `1ec008d`, and `f78f6eb`.
- **Real-world trigger:** If a Pro ISO reports `status.error` as `MediaUnformatted`, `MediaError`, or `MediaFull` when no mounted volume appears in `state.recording.disks` (`disks: []`), the pre-service check reports `"No recording disk is plugged into the ATEM."` instead of naming the format/disk error (sending the operator to check the cable rather than formatting or replacing the disk). Symmetrically, if `status.error` reports `NoMedia` (`'no-disk'`) while a disk entry is still listed in `disks`, the pre-service check says no disk while the row's state line shows `"Not recording, 3 h 0 min left on the disk"`. Note: whether firmware 10.3 ever sends `MediaUnformatted`/`MediaError` with an empty `disks` map is unverified until the bench check with an unformatted/faulty USB disk; severity stays LOW because the check still flags a problem rather than silently passing.

**Evidence** — `src/server/atem.ts:578-583` and `src/server/atem.ts:613-631`:
```ts
function recordingLine(recording: SwitcherRecording): string {
  const time = workingTimeLeft(recording);
  const shownTime = recording.disks.length === 0 ? ', no disk plugged in' : time === null ? '' : `, ${duration(time)} left on the disk`;
  const named = { recording: 'Recording', stopping: 'Stopping recording', idle: 'Not recording' }[recording.state];
  return `${named}${shownTime}`;
}
```
```ts
function recordingCheck(recording: SwitcherRecording): string[] {
  const { error, iso, disks } = recording;
  const isoLine = iso === false ? ['ISO recording is off, so the ATEM records the program alone. Turn it on in ATEM Software Control.'] : [];
  if (error === 'no-disk' || disks.length === 0) return ['No recording disk is plugged into the ATEM.', ...isoLine];
```

**Failure mode** — (a) For `{ disks: [], error: 'unformatted', timeLeft: 0 }`, `recordingCheck()` returns `['No recording disk is plugged into the ATEM.']` at line 616 before reaching line 624 (`if (unformatted.length === 0 && error === 'unformatted')`), and the same happens for `disk-error` and `disk-full` when `disks` is empty. (b) For `{ disks: [Disk 1], error: 'no-disk' }`, `recordingCheck()` reports `'No recording disk is plugged into the ATEM.'` while `recordingLine()` ignores `error === 'no-disk'` and displays `'Not recording, 3 h 0 min left on the disk'`. Proved by `node docs/reviews/setlist-controller-305/repro/pass2-break-5-error-vs-disks-mismatch.ts` (exits 1: `actual: ['No recording disk is plugged into the ATEM.']`, `expected: ["The ATEM's recording disk is not formatted. Format it in ATEM Software Control."]`).

**Recommended fix** — Treat `disks.length === 0` as no disk only when `error` is not a specific disk fault (`unformatted`, `disk-error`, `disk-full`), guard `disk-error` from adding a redundant `"Only 0 min..."` line, and have `recordingLine()` honour `error === 'no-disk'` while omitting time on empty `disks` with a disk fault:
```diff
--- a/src/server/atem.ts
+++ b/src/server/atem.ts
@@ -577,7 +577,11 @@ function indicatorOf(state: SwitcherRecording['state'], since: number | null, no
 // the switcher still reports is the last disk's, so the line names no disk in its place.
 function recordingLine(recording: SwitcherRecording): string {
   const time = workingTimeLeft(recording);
-  const shownTime = recording.disks.length === 0 ? ', no disk plugged in' : time === null ? '' : `, ${duration(time)} left on the disk`;
+  const noDisk = recording.error === 'no-disk' || (recording.disks.length === 0 && recording.error !== 'unformatted' && recording.error !== 'disk-error' && recording.error !== 'disk-full');
+  const shownTime = noDisk
+    ? ', no disk plugged in'
+    : recording.disks.length === 0 || time === null
+      ? ''
+      : `, ${duration(time)} left on the disk`;
   const named = { recording: 'Recording', stopping: 'Stopping recording', idle: 'Not recording' }[recording.state];
   return `${named}${shownTime}`;
 }
@@ -613,7 +617,7 @@ function switcherRecordingCheck(switcher: SwitcherClient): string[] {
 function recordingCheck(recording: SwitcherRecording): string[] {
   const { error, iso, disks } = recording;
   const isoLine = iso === false ? ['ISO recording is off, so the ATEM records the program alone. Turn it on in ATEM Software Control.'] : [];
-  if (error === 'no-disk' || disks.length === 0) return ['No recording disk is plugged into the ATEM.', ...isoLine];
+  if (error === 'no-disk' || (disks.length === 0 && error !== 'unformatted' && error !== 'disk-error' && error !== 'disk-full')) return ['No recording disk is plugged into the ATEM.', ...isoLine];
   const problems: string[] = [];
   const working = disks.filter((disk) => disk.working);
   const time = workingTimeLeft(recording);
@@ -627,7 +631,7 @@ function recordingCheck(recording: SwitcherRecording): string[] {
   // The time a service needs is for before it starts: once the switcher records, the time left
   // shrinks below it as the service plays, which is no problem.
   // An unformatted disk's time is no time to record in, so the format line stands alone.
-  else if (recording.state === 'idle' && unformatted.length === 0 && error !== 'unformatted' && time !== null && time < LEAST_RECORDING_SECONDS) problems.push(`Only ${duration(time)} of recording is left on the disk, under the ${duration(LEAST_RECORDING_SECONDS)} a service needs.`);
+  else if (recording.state === 'idle' && unformatted.length === 0 && error !== 'unformatted' && error !== 'disk-error' && time !== null && time < LEAST_RECORDING_SECONDS) problems.push(`Only ${duration(time)} of recording is left on the disk, under the ${duration(LEAST_RECORDING_SECONDS)} a service needs.`);
   problems.push(...isoLine);
   return problems;
 }
```

**Remediation brief**
- **Design intent:** `recordingCheck()` and `recordingLine()` should agree on when no disk is plugged in: `error === 'no-disk'` always means no disk, `disks.length === 0` with `error === null` (a pulled disk whose `RTMD` delete cleared `disks`) also means no disk, and explicit disk faults (`unformatted`, `disk-error`, `disk-full`) report the disk fault rather than `"No recording disk is plugged into the ATEM."` even when `disks` is empty.
- **Full surface:** `src/server/atem.ts:578-583`, `src/server/atem.ts:613-633`.
- **Must preserve:** `disks: []` with `error: null` still shows `, no disk plugged in` on the row (`test/atem.test.ts:1639`) and `'No recording disk is plugged into the ATEM.'` (plus ISO off when applicable) in the check (`test/atem.test.ts:1767,1802`); all existing `recordingCheck` cases in `test/atem.test.ts:1766-1824` keep their exact wording.
- **Do not touch:** Do not alter `workingTimeLeft()` (`src/server/atem.ts:552-554`), which intentionally uses only the working disk or the switcher's own `timeLeft` (`test/atem.test.ts:1735,1797`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass2-break-5-error-vs-disks-mismatch.ts` (must fail red before the fix and exit 0 after).

## Reviewed and Dismissed

- held: `connections.ts` disabled-button gate, `onChange()` broadcast on Start/Stop, double-tap Start race while `nameRecording()` is held, and offline clear of `indicator` and recording buttons — executed probe against `startConnections` + `atemKind` passed all assertions.
- held: pre-service check boundary times (`5399` s flagged as `1 h 29 min`, `5400` s passing), indicator hour rollover (`59:59` to `1:00:00`), and non-recording switcher (`recording: null`) hiding recording buttons, line, and indicator — executed probe passed.
- held: `HoldRowButton` press-and-hold across 1-second `indicator` ticks, tap rejection, disabled Stop state, and `.connection.problem` red border — executed `pnpm exec playwright test e2e/atem.spec.ts --project=webkit-ipad` (3/3 passed) and confirmed `send` in `web/src/App.tsx:588` is memoized with `useCallback(..., [])`.
- held: `atemSwitcher` mapping of real `atem-connection` recording commands (`RecordingSettingsUpdateCommand`, `RecordingDiskInfoUpdateCommand` add and `DeleteStatusFlag` delete, `RecordingStatusUpdateCommand` bitmask `Recording | None | DroppingFrames`, `RecordingDurationUpdateCommand`, `RecordingISOCommand`) — executed probe passed.
- cleared: `workingTimeLeft()` ignoring a non-working disk's `timeLeft` when `recording.timeLeft` is `null` — `src/server/atem.ts:552-554` and `test/atem.test.ts:1735,1797,1814` explicitly define the working disk alone (falling back to the switcher's own `timeLeft`, never a spare disk) as the source of truth.
- cleared: `takeRecordingReport()` ignoring `recording.elapsed` after initial connect (`before !== null` or `recordingSince !== null`) — `src/server/atem.ts:65-67,283-286` and `node_modules/atem-connection/dist/atem.js:179-185`: `atem-connection` applies initial `RTMS` and `RTMR` before emitting `connected`, and on the Pro ISO `duration` retains the previous recording's elapsed time until the next stop, so ignoring `elapsed` on `idle -> recording` prevents a new recording from counting from the prior recording's duration.
- cleared: synchronous throw from `nameRecording()`, `startRecording()`, or `stopRecording()` bypassing `asked.catch` — `src/server/atem-switcher.ts:183-185` delegates to `atem-connection` methods that call `async sendCommand()` (`node_modules/atem-connection/dist/atem.js:248`), so the production client always returns a Promise.
- cleared: `atemSwitcher` calling `onRecording` on `stateChanged` while disconnected — `node_modules/atem-connection/dist/atem.js:183` emits `stateChanged` only while `this._status === AtemConnectionStatus.CONNECTED`, and `src/server/atem-switcher.ts:141` gates `state()` on `connected`.
- cleared: `.connection.problem` side effects on other online targets and CSS truncation of recording text — `src/server/eos.ts:788,837,932` and `src/server/propresenter.ts:549,577` clear their problem on connect; `web/src/styles.css:1257-1269,1382-1386,1476-1481` uses `flex-wrap: wrap` with no `overflow: hidden` or `text-overflow: ellipsis` on `.connection`, `.connection-indicator`, `.connection-state`, or `.connection-problems`.
- cleared: public-repository config/docs privacy rules — `pnpm check:config` and `pnpm check:private --range e86e7e78d025f5a3d065938aa6a5e40b75c116cc..HEAD` both pass with RFC 1918 addresses only (`192.168.10.117`).

## Verdict

**Not ready to merge** — 5 proven breaks: **0 CRITICAL, 0 HIGH, 2 MEDIUM, 3 LOW**.

- **Merge blockers (MEDIUM):** Findings 1 and 2 (`src/server/atem.ts`).
- **Follow-ups (LOW):** Findings 3, 4, and 5 (`src/server/atem.ts`).

## Remediation

All five findings are fixed, each with a test in `test/atem.test.ts` that failed against `9ebf115`.

- Findings 1, 2, 3 and 5 follow their recommended fixes. Their repro scripts exit 0.
- Finding 4 is fixed another way. A Stop that cannot be sent now turns the row red only while the switcher still records. An idle or stopping switcher has nothing left to stop, so handing back a Start the switcher never ran leaves the row clear with Stop greyed. This also covers the symmetric guard on a late Stop rejection that review pass 2 named. `pass2-break-4-stop-reject-disables-stop.ts` asserts the red row its own fix would keep, so it still fails, on purpose.
