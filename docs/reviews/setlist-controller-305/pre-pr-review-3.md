# Pre-PR review: setlist-controller#305 ATEM Mini Pro ISO recording (adversarial)

**Branch:** `setlist-controller-305-atem-recording` vs `origin/main` (merge-base `e86e7e78d025f5a3d065938aa6a5e40b75c116cc`, Merge pull request #303 from nick-vogel/slide-timing-start-after-downbeat)
**Reviewed at:** HEAD `1a17e4c10e679b52f4518bf063f1d510777f1ecc` (setlist-controller#305 Review fixes: a Stop keeps an error the recording stops on, a Start pressed while stopping turns red when it never starts, and a failed Stop on an idle switcher shows nothing) + 0 files with uncommitted changes, 31 files total (19 non-review files), +2920 / −73
**Reviewed against:** `nick-vogel/setlist-controller#305`, parent epic `nick-vogel/setlist-controller#262`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-18
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck, lint, unit tests, config check | `pnpm typecheck && pnpm lint && pnpm test && pnpm check:config` | Passed (136 test files, 3713 passed, 7 skipped) |
| Public repository terms check | `pnpm check:private --range origin/main..HEAD` | Passed |
| Playwright ATEM e2e suite | `pnpm build && pnpm exec playwright test e2e/atem.spec.ts --project=webkit-ipad` | Passed (3/3) |
| Attack 1: Post-error disk swap on idle switcher (`src/server/atem.ts`) | Executed `node docs/reviews/setlist-controller-305/repro/pass3-break-1-post-error-recovery-stays-wanted.ts` | **Broke** (Finding 1, MEDIUM) |
| Attack 2: Switcher error arriving after 5-second Start timeout (`src/server/atem.ts`) | Executed `node docs/reviews/setlist-controller-305/repro/pass3-break-2-timeout-masks-later-error.ts` | **Broke** (Finding 2, MEDIUM) |
| Attack 3: Switcher stops reporting recording (`null`) while online (`src/server/atem.ts`) | Executed `node docs/reviews/setlist-controller-305/repro/pass3-break-3-null-recording-leaks-problem.ts` | **Broke** (Finding 3, LOW) |
| Attack 4: Double Start press while `nameRecording()` is in flight (`src/server/atem.ts`) | Executed in Node against `atemKind` + `fakeSwitcher` | **Held** |
| Attack 5: Disconnect and immediate reconnect while `nameRecording()` is in flight (`src/server/atem.ts`) | Executed in Node against `atemKind` + `fakeSwitcher` | **Held** |
| Attack 6: Lobby cuts and armed state during recording start, stop, and red errors (`src/server/atem.ts`) | Executed in Node against `atemKind` + `fakeSwitcher` | **Held** |
| Attack 7: Failed Stop keeps error across routine recording tick and clears on `stopping`/`idle` (`src/server/atem.ts`) | Executed in Node against `atemKind` + `fakeSwitcher` | **Held** |
| Attack 8: `atem-connection` binary wire deserialization and combined recording/program packet (`src/server/atem-switcher.ts`) | Executed in Node against real `Atem` + `Commands.*.deserialize` | **Held** |
| Attack 9: Pre-service check boundaries (`5399s` vs `5400s`, `disk-error` with `timeLeft: 0`, untrimmed disk name) (`src/server/atem.ts`) | Executed in Node against `atemKind` + `fakeSwitcher` | **Held** |
| Attack 10: Stale `elapsed` at connect on new recording vs late `elapsed` after connect (`src/server/atem.ts`) | Executed in Node against `atemKind` + `fakeSwitcher`; inspected `atem-connection` `InitCompleteCommand` | **Held / Cleared** |
| Attack 11: `startConnections` disabled+blanks button, offline indicator, and `run-button` `onChange` (`src/server/connections.ts`) | Executed in Node against `startConnections` | **Held** |
| Attack 12: `HoldRowButton` across 1-second `indicator` ticks, mid-hold disable, and keyboard tap vs hold (`web/src/ConnectionsPanel.tsx`, `web/src/hold.ts`) | Executed in WebKit Playwright against `startE2eRig` | **Held** |
| Cleared static checks across all changed units | Code inspection of `atem-switcher.ts`, `atem.ts`, `connections.ts`, `ConnectionsPanel.tsx`, `styles.css`, `check-config/main.ts`, `config/` | **Cleared** |

**Overall:** The core recording path, `atem-connection` wire mapping, concurrency guards around `nameRecording`, lobby-cut isolation, `connections.ts` disabled-button/indicator handling, and Playwright press-and-hold interactions all hold under attack. Two MEDIUM state-machine breaks remain in `src/server/atem.ts`: recovering to a healthy idle disk after a recording error leaves `recordingWanted` stuck `true` (keeping Stop recording enabled and flagging later idle disk removals as red-row errors), and a switcher recording error arriving after the 5-second Start timeout stays masked by the generic timeout message. A third LOW break (no known `atem-connection` user path) leaves stale recording problems and pending Starts alive if a switcher stops reporting a recording while staying online. Fix Findings 1 and 2 before opening the PR.

## Confirmed Issues

### 1. Post-error recovery to a healthy idle disk leaves `recordingWanted` stuck `true` — MEDIUM
- **Location:** `src/server/atem.ts:302`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` contains no recording state; `recordingWanted` was introduced in `4671bb8` (setlist-controller#305 The ATEM row starts and stops the Pro ISO's recording and shows it) and its guard at line 302 was modified in `1a17e4c` (setlist-controller#305 Review fixes: a Stop keeps an error the recording stops on, a Start pressed while stopping turns red when it never starts, and a failed Stop on an idle switcher shows nothing).
- **Real-world trigger:** A running service recording stops on a disk error or full disk (either mid-service or after the producer holds Stop recording), turning the row red. The producer swaps in a fresh formatted USB disk, so the switcher reports `state: 'idle', error: null` with no Start waiting. Because `before` is already `'idle'` from the error-stop report, `recordingWanted` stays `true`: Stop recording remains enabled on an idle healthy switcher, and any later idle disk removal (with no Start pressed) turns the row red instead of leaving it to the pre-service check.

**Evidence** — `src/server/atem.ts:286-303`:
```ts
  const takeRecordingReport = () => {
    const recording = switcher.recording();
    const before = lastState;
    lastState = recording?.state ?? null;
    if (recording?.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
    if (recording?.state !== 'recording') recordingSince = null;
    tickWhileRecording(recording?.state === 'recording');
    if (!recording) return;
    if (recording.state === 'recording') {
      awaitingStart = false;
      cancelStartCheck();
    }
    if (pressProblem && (pressProblem.command === 'start' ? recording.state === 'recording' : pressProblem.state !== recording.state)) pressProblem = null;
    if (recording.state !== 'idle') recordingWanted = true;
    else if (recording.error === null && before !== null && before !== 'idle' && !awaitingStart) recordingWanted = false;
  };
```

**Failure mode** — `state: 'recording'` (with or without Stop pressed) → `state: 'idle', error: 'disk-full'` (or `'disk-error'`) sets `lastState = 'idle'` while keeping `recordingWanted = true` → disk swapped to `state: 'idle', error: null` hits `before === 'idle'`, skipping `recordingWanted = false`. `target.buttons` still returns `stop-recording` without `disabled: true`, and a subsequent `state: 'idle', error: 'no-disk'` reports `'The ATEM is not recording: no disk is plugged in.'` on the row. Executed repro `pass3-break-1-post-error-recovery-stays-wanted.ts` exits 1 with `AssertionError: disk-full recovery: Stop recording should be disabled on idle healthy switcher after recovery, got {"id":"stop-recording","label":"Stop recording","hold":true}`.

**Recommended fix** — `src/server/atem.ts:302`:
```diff
     if (recording.state !== 'idle') recordingWanted = true;
-    else if (recording.error === null && before !== null && before !== 'idle' && !awaitingStart) recordingWanted = false;
+    else if (recording.error === null && !awaitingStart) recordingWanted = false;
```

**Remediation brief**
- **Design intent:** `recordingWanted` stays `true` only while a recording is running or stopping, while an error from that recording is still reported on the idle switcher, or while a producer's Start is still waiting (`awaitingStart === true`). Once the switcher is idle with no error and no Start is waiting (`!awaitingStart`), nothing is wanted or stoppable, so `recordingWanted` clears, Stop recording greys out, and future idle disk issues stay in the pre-service check. Because clearing `recordingWanted` after an error coincides with `recordingProblem(recording)` transitioning from non-null to `null`, `show()` calls `reporter.problem(null)` and `connections.ts` publishes the rebuilt disabled Stop button.
- **Full surface:** `src/server/atem.ts:302` (`takeRecordingReport`), `src/server/atem.ts:283-285` (update the doc comment on `takeRecordingReport` to reflect that `!awaitingStart` guards an idle report after Start and an error-free idle report clears a finished recording), and `test/atem.test.ts` (add regression test beside line 1810).
- **Must preserve:**
  - An idle disk-time report arriving between a Start press and the switcher's answer still leaves `recordingWanted = true` because `awaitingStart` is `true` (`test/atem.test.ts`: `keeps the row red for an error the switcher reports after a Start, even when an idle report with no error comes between`).
  - A Start pressed while `stopping` still keeps `recordingWanted = true` when the switcher finishes stopping cleanly because `awaitingStart` is `true` (`test/atem.test.ts`: `turns the row red 5 seconds after a Start pressed while the switcher was stopping, when it stops without starting`).
  - A Start that never ran stays wanted until Stop even if the disk error clears, because `awaitingStart` remains `true` until a recording starts, Stop is pressed, or the ATEM drops.
  - A Stop pressed while recording still keeps `recordingWanted = true` while the switcher stops on an error (`test/atem.test.ts`: `turns the row red when the switcher stops on a disk error after Stop recording`).
  - `before` at `src/server/atem.ts:288` is still used at `src/server/atem.ts:292` to distinguish a recording seen at connect from one started while connected; keep `before`.
- **Do not touch:** Do not clear `awaitingStart` on an error-free idle report; `awaitingStart` is cleared only when `recording.state === 'recording'`, on Stop, or on drop (`forgetRecording`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass3-break-1-post-error-recovery-stays-wanted.ts` (exits 1 against HEAD; must exit 0 after fix), plus `pnpm test test/atem.test.ts`.

### 2. Switcher recording error arriving after the 5-second Start timeout is permanently masked by the timeout message — MEDIUM
- **Location:** `src/server/atem.ts:259, 300, 384`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` contains no recording state; `checkStart` and `pressProblem` were introduced in `ab9c4a4` (setlist-controller#305 Review fixes: a Start that never records turns the row red, Stop always reaches the switcher, and a recording error at connect stays on the row) and modified in `1a17e4c`.
- **Real-world trigger:** Producer presses Start recording on a slow or failing USB disk; the switcher does not report `recording` or an error within 5 seconds, so `checkStart()` sets the generic 5-second timeout message. One second later the switcher reports the actual cause (`disk-error`, `no-disk`, `unformatted`, or `disk-full`). Because `takeRecordingReport()` only clears a `'start'` `pressProblem` when `recording.state === 'recording'`, and `show()` prefers `pressProblem?.problem` over `recordingProblem(recording)`, the row permanently hides the real disk fault behind `"The ATEM has not started recording 5 seconds after Start recording."`.

**Evidence** — `src/server/atem.ts:269, 300, 380-386`:
```ts
    const problem = pressProblem?.problem ?? (recording && recordingWanted ? recordingProblem(recording) : null);
```
```ts
    if (pressProblem && (pressProblem.command === 'start' ? recording.state === 'recording' : pressProblem.state !== recording.state)) pressProblem = null;
```
```ts
  const checkStart = () => {
    cancelStartCheck();
    const recording = switcher.recording();
    if (!recording || recording.state === 'recording' || !recordingWanted || pressProblem || recordingProblem(recording)) return;
    pressProblem = { command: 'start', problem: `The ATEM has not started recording ${START_CHECK_MS / 1000} seconds after Start recording.`, state: recording.state };
    show();
  };
```

**Failure mode** — `state: 'idle', error: null` → `runButton('start-recording')` → `clock.advance(5000)` sets `pressProblem` to the 5-second message → `switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: 'disk-error' })` leaves `pressProblem` set and displays `'The ATEM has not started recording 5 seconds after Start recording.'` instead of `'The ATEM stopped recording: its disk reports an error.'`. Executed repro `pass3-break-2-timeout-masks-later-error.ts` exits 1 with `AssertionError: Expected switcher's actual error to replace 5-second timeout, got: "The ATEM has not started recording 5 seconds after Start recording."`.

**Recommended fix** — `src/server/atem.ts:259, 300, 384`:
```diff
-  let pressProblem: { command: RecordingCommand; problem: string; state: SwitcherRecording['state'] | null } | null = null;
+  let pressProblem: { command: RecordingCommand; problem: string; state: SwitcherRecording['state'] | null; timeout?: true } | null = null;
```
```diff
-    if (pressProblem && (pressProblem.command === 'start' ? recording.state === 'recording' : pressProblem.state !== recording.state)) pressProblem = null;
+    if (pressProblem && (pressProblem.command === 'start' ? recording.state === 'recording' || (pressProblem.timeout && recordingProblem(recording) !== null) : pressProblem.state !== recording.state)) pressProblem = null;
```
```diff
-    pressProblem = { command: 'start', problem: `The ATEM has not started recording ${START_CHECK_MS / 1000} seconds after Start recording.`, state: recording.state };
+    pressProblem = { command: 'start', problem: `The ATEM has not started recording ${START_CHECK_MS / 1000} seconds after Start recording.`, state: recording.state, timeout: true };
```

**Remediation brief**
- **Design intent:** The 5-second Start timeout is only a fallback when the switcher gave no error of its own (`checkStart()` already yields to `recordingProblem(recording)` when an error is present at 5 seconds). Marking timeout problems with `timeout: true` lets any subsequent switcher recording error replace the generic timeout message symmetrically whether the error arrived before or after 5 seconds, while keeping transport send rejections (`The ATEM could not start recording: ...`) intact until the switcher records or the producer presses Stop.
- **Full surface:** `src/server/atem.ts:259` (`pressProblem` type), `src/server/atem.ts:300` (`takeRecordingReport`), `src/server/atem.ts:384` (`checkStart`), and `test/atem.test.ts` (add regression test beside line 1599).
- **Must preserve:**
  - A Start pressed while `stopping` that times out at 5 seconds still keeps the 5-second timeout message when the switcher finishes stopping cleanly (`error: null`), because `recordingProblem(recording)` is `null` (`test/atem.test.ts`: `keeps the row red for a Start pressed while the switcher was stopping, when it stops after the 5 seconds without starting`).
  - A Start whose switcher error is already present before 5 seconds still shows the switcher's own reason (`test/atem.test.ts`: `keeps the switcher's own reason over the 5 second line when it reports an error after a Start`).
  - A failed Stop (`command: 'stop'`) still keeps its send failure across routine `recording` updates and clears only when `recording.state !== pressProblem.state` (`test/atem.test.ts`: `turns the row red on a Stop that cannot be sent`).
- **Do not touch:** Do not clear non-timeout `pressProblem` entries (rejected `startRecording` / `stopRecording` promises) on `recordingProblem(recording)`.
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass3-break-2-timeout-masks-later-error.ts` (exits 1 against HEAD; must exit 0 after fix), plus `pnpm test test/atem.test.ts`.

### 3. Switcher ceasing to report a recording while online leaves stale red problem and pending Start active — LOW
- **Location:** `src/server/atem.ts:295`
- **Attribution:** Introduced — `git show e86e7e78d025f5a3d065938aa6a5e40b75c116cc:src/server/atem.ts` contains no recording state; `takeRecordingReport` was introduced in `4671bb8` and modified through `1a17e4c`.
- **Real-world trigger:** LOW, capped: no known real-world trigger on `atem-connection` 3.10.3, because `atem-connection` initializes `state.recording` on `RecordingSettingsUpdateCommand` and clears `state` only on disconnect (`_state = undefined`). Reachable through the `SwitcherClient` contract tested at `test/atem.test.ts:1290` (`switcher.setRecording(null)` while online). Upgrade to MEDIUM if a switcher client or firmware ever clears `recording()` while staying online; check via `grep -rn 'recording\s*=\s*undefined\|delete.*recording' node_modules/atem-connection/dist/`.

**Evidence** — `src/server/atem.ts:286-295`:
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

**Failure mode** — Online switcher with recording → Start fails (`pressProblem` set) or `nameRecording()` is in flight → `switcher.setRecording(null)` while still online → `takeRecordingReport()` returns early at line 295 without calling `forgetRecording()`. `buttons` drops `Stop recording`, yet `show()` still publishes `pressProblem.problem` (leaving the row permanently red with no Stop button to dismiss it), and an in-flight `nameRecording()` resolves into `switcher.recording()?.state !== 'recording'` (`undefined !== 'recording'`, `true`) and sends `startRecording()` to a switcher reporting no recording. Executed repro `pass3-break-3-null-recording-leaks-problem.ts` exits 1 with `AssertionError: Red recording problem remained stuck with no Stop button: "The ATEM could not start recording: Socket process is not open."`.

**Recommended fix** — `src/server/atem.ts:286-295`:
```diff
   const takeRecordingReport = () => {
     const recording = switcher.recording();
+    if (!recording) {
+      forgetRecording();
+      return;
+    }
     const before = lastState;
-    lastState = recording?.state ?? null;
-    if (recording?.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
-    if (recording?.state !== 'recording') recordingSince = null;
-    tickWhileRecording(recording?.state === 'recording');
-    if (!recording) return;
+    lastState = recording.state;
+    if (recording.state === 'recording' && recordingSince === null) recordingSince = clock.now() - (before === null ? (recording.elapsed ?? 0) : 0) * 1000;
+    if (recording.state !== 'recording') recordingSince = null;
+    tickWhileRecording(recording.state === 'recording');
```

**Remediation brief**
- **Design intent:** When `switcher.recording()` is `null`, the switcher reports no recording capability or state, so every piece of recording tracking (`lastState`, `recordingSince`, tick timer, `recordingWanted`, `awaitingStart`, `pressProblem`, `startCheck`, and in-flight `press` generation) must reset via `forgetRecording()`. The subsequent `show()` call then clears `shownRecordingProblem` without touching any connection problem.
- **Full surface:** `src/server/atem.ts:286-295` (`takeRecordingReport`), and `test/atem.test.ts` (extend or add test beside line 1290).
- **Must preserve:**
  - Connecting to an original ATEM Mini (`recording() === null`) keeps `shownRecordingProblem` `null`, drops no connection problem, and shows `CUT_BUTTONS` alone (`test/atem.test.ts`: `shows the ATEM configured with its Pro and Camera buttons and Pro on program`).
  - Dropping recording capability while online still removes the recording buttons and recording line (`test/atem.test.ts`: `offers the recording buttons once a switcher that could not record reports a recording, and drops them when it stops reporting one`).
- **Do not touch:** Do not alter `forgetRecording()` on disconnect (`src/server/atem.ts:448`) or `connectionProblem()` (`src/server/atem.ts:276`).
- **Proof:** `node docs/reviews/setlist-controller-305/repro/pass3-break-3-null-recording-leaks-problem.ts` (exits 1 against HEAD; must exit 0 after fix), plus `pnpm test test/atem.test.ts`.

## Reviewed and Dismissed

- held: Attack 4 — double-pressing `Start recording` while the first `nameRecording()` is held sends only one `startRecording()` (superseded press is ignored by the monotonic `press` counter) and leaves no red problem when the stale naming promise settles.
- held: Attack 5 — disconnecting and immediately reconnecting while `nameRecording()` is in flight bumps `press` in `forgetRecording()`, so the stale naming promise sends no `startRecording()` to the reconnected switcher and sets no problem.
- held: Attack 6 — starting, stopping, and failing recordings (including `disk-full` and `dropping-frames` red-row errors) never trigger `changedByHand`, leave the ATEM armed, and allow Count Off and manual Pro/Camera cuts to reach the switcher unchanged.
- held: Attack 7 — a failed `Stop recording` while recording preserves its red error across routine `timeLeft` updates while still `recording` and clears cleanly once the switcher reports `stopping` or `idle`.
- held: Attack 8 — real `atem-connection` binary deserialization of `RecordingSettingsUpdateCommand`, `RecordingDiskInfoUpdateCommand` (including `Active | Unformatted` priority and `Removed` delete flag), short 4-byte `RecordingStatusUpdateCommand` (`recordingTimeAvailable: -1` -> `null`, `Recording | DroppingFrames`), `RecordingDurationUpdateCommand`, and `RecordingISOCommand`, plus a combined `RTMD` + `ProgramInputUpdateCommand` packet, all map and notify listeners accurately.
- held: Attack 9 — pre-service check enforces the exact 90-minute boundary (`5399s` warns with `1 h 29 min`, `5400s` passes); noted that `error: 'disk-error'` with `timeLeft: 0` also prints the low-time line and an untrimmed unformatted volume name keeps padding spaces, neither of which breaks the acceptance criteria.
- held: Attack 10a — a stale `elapsed: 3725` on an idle switcher at connect does not pollute a new recording started while connected (counts from `Recording 0:00`).
- cleared: Attack 10b — `atem-connection/dist/atem.js:179-182`, `InitCompleteCommand` emits `connected` only after all initial state dump commands (including `RTMR`) have applied, and the client never calls `requestRecordingDuration()`, so a late `RTMR` packet updating `elapsed` from `null` after `connected` has no trigger on `atem-connection`.
- held: Attack 11 — `startConnections` ignores `indicator` reports while offline, clears `indicator` on disconnect, refuses `disabled: true` + `blanks: true` buttons without invoking `runButton`, and calls `onChange()` after `run-button` so button-only changes publish.
- held: Attack 12 — in WebKit Playwright, holding `Stop recording` across 1-second `Recording 0:00` → `0:01` ticks completes the stop (stable `send` callback at `web/src/App.tsx:588` prevents `useHold` reset), disabling the button mid-hold cancels the hold timer with no stop sent, and a keyboard Enter tap sends nothing while a 1-second Enter hold stops.
- cleared: `src/server/atem-switcher.ts:183-185` — `setRecordingSettings({ filename })` sets only the `filename` mask bit (`1 << 0` in `RecordingSettingsCommand.MaskFlags`), leaving working-set disk IDs and camera-recording flags untouched on the switcher.
- cleared: `src/server/atem-switcher.ts:88, 106` & `node_modules/atem-connection/dist/atem.js:61-62` — stale `Atem` instances are gated by `live()`, and `_rejectAllCommands()` on disconnect runs immediately before synchronous `disconnected` (which bumps `press` in `forgetRecording()` before rejected microtasks execute).
- cleared: `web/src/styles.css:1257-1386` — `.connection` and `.connection-buttons` use `flex-wrap: wrap` with no `text-overflow: ellipsis` or clipping on the recording indicator or buttons.
- cleared: `config/connections-dev.json`, `config/connections-production.json`, `src/check-config/main.ts` — `192.168.10.117` is RFC 1918 and verified by `pnpm check:config` and `pnpm check:private`; `neverConnects` implements all new `SwitcherClient` methods.

## Verdict

**Not ready to open PR** — 2 MEDIUM merge blockers and 1 LOW follow-up proved by execution:

- **Merge blockers (MEDIUM):** Finding 1 (`src/server/atem.ts:302`, post-error recovery leaves `recordingWanted` stuck `true`) and Finding 2 (`src/server/atem.ts:259, 300, 384`, 5-second Start timeout masks a switcher error arriving later).
- **Follow-up (LOW):** Finding 3 (`src/server/atem.ts:295`, `recording()` becoming `null` while online leaves stale recording problem and pending Start active; capped LOW with no known `atem-connection` user path).

## Remediation

Findings 1 and 2 follow their recommended fixes. Each has a test in `test/atem.test.ts` that failed against `1a17e4c`, and both repro scripts exit 0. Finding 3 is LOW, with no path on atem-connection 3.10.3, and it goes to the end report.

Review pass 3 also asked for these, done in the same commit:
- A test the last fix had made meaningless now tests its guard directly: a Start's failure that comes after the switcher reports a recording. It was seen red with the guard removed.
- Three comments in `src/server/atem.ts` now match the code.
- The log reason for a press on a greyed button of an offline target now names the target as offline.
