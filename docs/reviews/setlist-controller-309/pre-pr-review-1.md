# Pre-PR review: setlist-controller#309 ATEM recording log

**Branch:** `setlist-controller-309-recording-log` vs `origin/main` (merge-base `e067887818944bcfd158845e8f59b368283093ac`, "Merge pull request #308 from nick-vogel/setlist-controller-305-atem-recording")
**Reviewed at:** HEAD `9fe46d76d5752b24b100fd42f935a3afd3d029fe` (`setlist-controller#309 The server logs the ATEM's recording: its starts and stops by name, a line a minute with the time left, each error and its clearing, and a drop while it records`) + 0 files with uncommitted changes, 0 untracked files at start, 6 files total, +232 / −10
**Reviewed against:** `nick-vogel/setlist-controller#309`, parent epic `nick-vogel/setlist-controller#262`, `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`, `~/.claude/rules/tests-can-go-red.md`, `~/.claude/rules/measured-claims.md`, `~/.claude/docs/review/rules/*`, and the Fowler smell baseline (`~/.claude/skills/code-review/SKILL.md`)
**Date:** 2026-12-20
**Reviewer:** Gemini Neon (High), two-axis `/code-review` (Standards + Spec, run inline as a delegated review sub-agent) + verification pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (`tsc`, exit 0) |
| Lint | `pnpm lint` | Pass (`eslint .`, exit 0) |
| Stage config validation | `pnpm check:config` | Pass (`connections-production.json`, `connections-dev.json`, `pedal.json`) |
| Public repository private-terms guard | `pnpm check:private`, `pnpm check:private --range e067887818944bcfd158845e8f59b368283093ac..HEAD`, `gh pr view 310 ... \| pnpm check:private --stdin`, author/committer check | Pass; commit `9fe46d7` author & committer use GitHub noreply email |
| Red-check on new tests | `~/.claude/bin/red-check e067887818944bcfd158845e8f59b368283093ac` | Pass (`7 new tests, all red on e067887818944bcfd158845e8f59b368283093ac`, exit 0) |
| ATEM & caller test suites | `pnpm -s vitest run test/atem-switcher-restart.test.ts test/atem-switcher-signals.test.ts test/atem-switcher.test.ts test/atem.test.ts test/check-config.test.ts test/connections.test.ts test/contract-imports.test.ts test/native-loaders.test.ts test/start-up.test.ts` | Pass (9 files, 281 passed, 1 skipped in 10.62s) |
| Drop-while-recording stream check | `pnpm -s vitest run test/atem.test.ts -t "logs a drop of the connection while the switcher records"` + `src/install/server-job.ts:38,77` | Pass (`['error', ...]` → `server.error.log`); exposed doc mismatch in `docs/install.md:162` (Confirmed Issue 1) |
| Edge-case Node probes (name-only change, `stopping -> idle`, `name: null`, empty library `filename`, all 6 errors + error-to-error + clear, original ATEM Mini `recording: null`) | `node --input-type=module -e ...` driving `atemKind`, `atemSwitcher`, `fakeSwitcher`, `manualClock` | All runtime behaviours held; name-only change emits nothing, confirming comment inaccuracy at `src/server/atem.ts:280` (Confirmed Issue 2) |
| Full `pnpm test` (136 files) | Started `pnpm test`, stopped at 106s (1098 passed in 7 files, 0 failed) while unrelated `propresenter` and `set-builder` suites were still running | Not run to completion (left to CI / lane verification; all 9 suites touching ATEM, switcher client, connections, config, startup, and import contracts passed) |

**Overall:** The implementation cleanly satisfies every functional requirement of `nick-vogel/setlist-controller#309`: starts and stops by name (from the controller, at the switcher, and already running at connect), once-a-minute progress with time left on the injected clock, deduplicated error logging to `server.error.log` with clearing to `server.log`, connection-drop logging while recording, silence on idle/repeated reports and on an original ATEM Mini, and red-verified rig tests. No functional defect was found; two LOW issues were confirmed (a log-file discrepancy in `docs/install.md:162` for connection drops while recording, and a slightly inaccurate comment at `src/server/atem.ts:280`).

## Standards

- **Hard violations:**
  1. `docs/install.md:162` vs `src/server/atem.ts:513` (`whole-surface-of-a-change.md` / factual operational doc accuracy) — `docs/install.md:162` groups "a drop of the connection while it records" in the sentence about `server.log` while naming `server.error.log` only for recording errors the switcher reports, whereas `src/server/atem.ts:513` writes the drop line with `console.error(...)` (`server.error.log`). Reported as Confirmed Issue 1 (LOW).
  2. `src/server/atem.ts:280` (`~/.claude/docs/review/rules/comments-must-be-load-bearing.md`, "a comment that no longer matches the code beside it") — the comment states `a report that repeats the state, the error and the name logs nothing`, implying a name change logs, whereas `logReport` (`src/server/atem.ts:297-307`) logs only state and error changes and emits nothing on a name-only change. Reported as Confirmed Issue 2 (LOW).
- **Passes checked:**
  - `AGENTS.md` / `src/server/flags.ts`: no feature flags added; parent epic `#262` explicitly specifies no release flag and no behaviour change on an original ATEM Mini (`recording: null`).
  - `.claude/rules/public-repository.md`: `pnpm check:private` (tree, `--range`, and PR #310 `--stdin`) all exit 0; author/committer email is GitHub noreply; only generic stand-ins used (`"2026-12-20 Service"`, `"Service"`, `"Rehearsal"`, `"Untitled"`, `"Disk 1"`).
  - `.claude/rules/testing.md`: tests run in-process through the rig with `fakeSwitcher` and injected `manualClock`, no real-time sleeps, no filesystem churn.
  - `~/.claude/rules/tests-can-go-red.md`: `~/.claude/bin/red-check e067887818944bcfd158845e8f59b368283093ac` reports all 7 new tests red on `origin/main`; the 1 body-edited test in `test/atem-switcher.test.ts:611` also asserts the new `name` field.
  - `~/.claude/rules/measured-claims.md`: no measured stats or savings claims introduced.
  - `~/.claude/docs/review/rules/nearest-in-repo-precedent.md`: mirrors `"Setlist server: ..."` `console.log`/`console.error` convention, reuses `workingTimeLeft`/`duration`, extracts `clockTime` from `indicatorOf`, and shares `tickWhileRecording` for `stopLogging`.
  - `~/.claude/docs/review/rules/test-every-fallback-path.md`: no new `catch`, retry, or fallback path added.
- **Judgement calls (Fowler smell baseline):**
  - Possible **Duplicated Code** (minor/nit only, test helpers): `proIso` and `shows` in `test/atem.test.ts:1878-1879` repeat `test/atem.test.ts:1280-1281` verbatim across adjacent `describe` blocks (where `timeLeft` at line 1272 was hoisted to file scope). Not elevated to a confirmed issue.

## Spec

- **Missing or partial requirements (`nick-vogel/setlist-controller#309`):** None.
  - Start/stop from controller or switcher with recording's name: implemented (`src/server/atem.ts:297-301`, `src/server/atem-switcher.ts:201`), verified in `test/atem.test.ts:1894-1933` and Node probe (`stopping -> idle` logs stop once).
  - Each error the switcher reports (`dropping-frames`, `no-disk`, `disk-full`, `disk-error`, `unformatted`, plus `unknown`) logged once to `server.error.log` and clearing logged to `server.log`: implemented (`src/server/atem.ts:166-173,302-306`), verified in `test/atem.test.ts:1961-1996` and Node probe covering all 6 error kinds.
  - One line a minute while recording with time left on disk on injected clock: implemented (`src/server/atem.ts:163,267,291-295`), verified in `test/atem.test.ts:1935-1959`.
  - Connection drop while recording: implemented (`src/server/atem.ts:513`), verified in `test/atem.test.ts:1998-2021` (with doc clarification tracked in Confirmed Issue 1).
  - Idle switcher or repeated reports log nothing: implemented (`src/server/atem.ts:297-306`), verified in `test/atem.test.ts:1902-1906,1971`.
  - Rig tests on fake switcher with injected clock: present in `test/atem.test.ts:1877-2022`.
- **Scope creep:** None. (Extracting `clockTime` from `indicatorOf` and updating `docs/install.md` are direct supporting cleanup/docs for `#309`.)
- **Wrong implementations:** None in runtime code; `docs/install.md:162` misstates which log file receives a connection drop while recording (Confirmed Issue 1).
- **Flag checks (d/e):**
  - (e) No feature flags added in the diff (`src/server/flags.ts` unchanged).
  - (d) Parent epic `nick-vogel/setlist-controller#262` states: *"No release flag: the work is one ticket, and the buttons show only on a switcher that can record, so production on the original ATEM Mini shows no change."* Verified by Node probe that an original ATEM Mini (`recording: null`) writes zero log lines on connect, disconnect, and reconnect.

**Two-axis summary:** Standards: 2 LOW hard violations (`docs/install.md:162`, `src/server/atem.ts:280`), worst LOW; Spec: 0 functional defects (1 LOW doc mismatch at `docs/install.md:162` shared with Standards), worst LOW.

## Confirmed Issues

### 1. docs/install.md groups connection drops while recording under server.log instead of server.error.log — LOW
- **Location:** `docs/install.md:162` (against `src/server/atem.ts:513` and `src/install/server-job.ts:38,77`)
- **Attribution:** introduced — `git show e067887818944bcfd158845e8f59b368283093ac:docs/install.md` had no ATEM recording log paragraph; commit `9fe46d7` (`setlist-controller#309 The server logs the ATEM's recording: ...`) added both `docs/install.md:162` and `src/server/atem.ts:513`.
- **Real-world trigger:** After a service where the ATEM connection drops mid-recording, an operator reading `docs/install.md` section 4 opens `~/Library/Logs/setlist-controller/server.log` expecting the drop line alongside the start, once-a-minute, and stop lines; `server.log` contains only the gap and the reconnect line, while `lost the ATEM while it was recording ...` is in `server.error.log`.
**Evidence** — `docs/install.md:160-162` and `src/server/atem.ts:513`:
```markdown
The server's output goes to `~/Library/Logs/setlist-controller/server.log`, and its errors to `server.error.log` in the same folder. ...

The server's log follows the ATEM's recording on a switcher that can record: each start and stop with the recording's name, a line a minute while it records with the time left on the disk, and a drop of the connection while it records. Each recording error the switcher reports, such as dropping frames or a full disk, goes to `server.error.log` once, and `server.log` notes when it clears.
```
```ts
if (lastState === 'recording') console.error(`Setlist server: lost the ATEM while it was recording ${named()}, ${running(recordingSince)} in. The switcher keeps its own recording running.`);
```
**Failure mode** — `src/install/server-job.ts:38,77` maps stdout (`console.log`) to `server.log` and stderr (`console.error`) to `server.error.log`. Running `pnpm -s vitest run test/atem.test.ts -t "logs a drop of the connection while the switcher records"` passes asserting `['error', 'Setlist server: lost the ATEM while it was recording "Service", 0:30 in. The switcher keeps its own recording running.']` (`test/atem.test.ts:2018`), and the Node probe confirmed the drop writes to stderr (`error`), not stdout (`out`). Because `docs/install.md:162` puts the drop in the first sentence ("The server's log follows...") and singles out only "Each recording error the switcher reports" for `server.error.log` in the second sentence, it implies the drop is in `server.log`.
**Recommended fix** — Move "a drop of the connection while it records" into the `server.error.log` sentence in `docs/install.md:162`:
```diff
--- a/docs/install.md
+++ b/docs/install.md
@@ -159,7 +159,7 @@ A force quit skips the dialog, so the server keeps running with no app open. To
 
 The server's output goes to `~/Library/Logs/setlist-controller/server.log`, and its errors to `server.error.log` in the same folder. The log shows the Bonjour advertisement too, such as "Bonjour: advertising setlist.local at 192.0.2.20, port 8080". Each line opens with the Mac's local time when the server wrote it, to the millisecond with the offset from UTC, such as `2026-12-01T09:14:03.512-05:00`, and each line of a stack trace carries the time too. A crash shows as a "Setlist server: crashed" line with its stack trace, before launchd starts the server again. A warning that the MIDI library prints by itself, such as "MidiInCore::getPortName", has no time, and the server's own line about the same problem follows it with one. `pnpm dev:server` and `pnpm start` print the same times in the terminal.
 
-The server's log follows the ATEM's recording on a switcher that can record: each start and stop with the recording's name, a line a minute while it records with the time left on the disk, and a drop of the connection while it records. Each recording error the switcher reports, such as dropping frames or a full disk, goes to `server.error.log` once, and `server.log` notes when it clears.
+The server's log follows the ATEM's recording on a switcher that can record: `server.log` notes each start and stop with the recording's name, and a line a minute while it records with the time left on the disk. Each recording error the switcher reports, such as dropping frames or a full disk, and a drop of the connection while it records go to `server.error.log` once, and `server.log` notes when a recording error clears.
 
 The server also measures how late each cue reaches each connection target, and writes it to `cue-lateness.log` in the same folder, beside `server.log`. The server's log names the file at start, as `Lateness log at <path>`. Each cue handed to a target is one JSON line, measured or not. A cue the target does not act on gets no line: the ATEM acts on a Count Off only, so it gets one line per Count Off and none for any other section or a song's End. The lights act only on the song cue they fire, on the song's Count Off (section 9), so each time the song cue fires on playback, the lights get one line, and no other cue gets one. That line's `section` names the section the song cue fired on. Fire again fires the song cue but writes no lights line. Each line has these fields:
```
**Remediation brief**
- **Design intent:** `server.log` holds normal recording lifecycle lines (start, already-running on connect, once-a-minute status, stop, error cleared) written via `console.log`; `server.error.log` holds fault lines (recording errors reported by the switcher, and losing the ATEM while it is recording) written via `console.error`. `docs/install.md` section 4 must tell operators accurately which file holds each line.
- **Full surface:** `docs/install.md:162`. (`src/server/atem.ts:513` and `test/atem.test.ts:2018` already agree on `console.error` / `server.error.log`.)
- **Must preserve:** All runtime logging behaviour in `src/server/atem.ts` and `test/atem.test.ts` (specifically `pnpm -s vitest run test/atem.test.ts -t "the ATEM's recording in the server's log"`).
- **Do not touch:** `src/server/atem.ts:513` (logging a mid-recording drop to `server.error.log` is intentional and matches the rest of the server's error logging).
- **Proof:** Verify `docs/install.md:162` matches `src/server/atem.ts:513` and run `pnpm -s vitest run test/atem.test.ts -t "logs a drop of the connection while the switcher records"`.

### 2. Comment hygiene — LOW
- `src/server/atem.ts:280` — `a report that repeats the state, the error and the name logs nothing.` → `a report that repeats the state and the error logs nothing.` (Proved with `node --input-type=module` driving `atemKind` + `fakeSwitcher`: `sw.setRecording({ ...PRO_ISO_RECORDING, name: 'Renamed While Idle' })` produced `[]` and renaming while recording emitted no extra line, because `logReport` at `src/server/atem.ts:297-307` only compares `recording.state` against `before` and `recording.error` against `loggedError`.)

## Reviewed and Dismissed

- `stopping -> idle` stop-line deduplication (`src/server/atem.ts:301`) — verified by Node probe: transitioning `recording -> stopping -> idle` logs `"stopped recording ..."` once (on `recording -> stopping`) and nothing on `stopping -> idle`.
- `lastName` across disconnect/reconnect (`src/server/atem.ts:284,298,371,513`) — cleared by inspection and Node probe: `forgetRecording()` does not reset `lastName`, but every read either follows `lastName = recording.name` in `logReport` or is guarded by `lastState === 'recording'` / `recording?.state === 'recording'`, which requires `logReport` to have run for the current session.
- Empty filename from `atem-connection` (`src/server/atem-switcher.ts:201`, `src/server/atem.ts:285`) — verified by Node probe against `atemSwitcher` and `atemKind`: `properties.filename === ''` maps to `name: null` and logs `"unnamed"`.
- All 6 `RecordingError` variants and error-to-error transitions (`src/server/atem.ts:166-173,302-306`) — verified by Node probe: `no-disk`, `unformatted`, `disk-error` (while stopping), `disk-full`, `dropping-frames` (while recording), `unknown`, and clearing all log cleanly without repeating unchanged errors.
- Original ATEM Mini (`recording: null`) silence (`src/server/atem.ts:352-355,513`) — verified by Node probe: connecting, disconnecting, and reconnecting a switcher with `recording: null` produces `[]`.
- `left(recording)` when `noDisk(recording)` is true (`src/server/atem.ts:287-290` vs `668-675`) — `left()` is called only while `recording.state === 'recording'`, where a real switcher stops recording on disk removal rather than staying in `'recording'` with `disks: []`; not a practical failure mode.

## Minor / nits

- `test/atem.test.ts:1878-1879` duplicates the one-line `proIso` and `shows` helpers from `test/atem.test.ts:1280-1281` (whereas `timeLeft` at line 1272 is already shared at module scope).
- Untested edge branches that passed our Node probes: `properties.filename === ''` → `name: null` in `test/atem-switcher.test.ts`, and `stopping -> idle` / `name: null` (`"unnamed"`) in `test/atem.test.ts`.

## Test quality

Tests added/renamed: 7 (`red-check` verified 6 new in `test/atem.test.ts:1877-2022` + 1 renamed in `test/atem-switcher.test.ts:640`, plus 1 body-updated assertion in `test/atem-switcher.test.ts:611`) · green against `e067887818944bcfd158845e8f59b368283093ac`: 0 (`~/.claude/bin/red-check e067887818944bcfd158845e8f59b368283093ac` exited 0: `7 new tests, all red`) · tautology shapes found: 0. Every test drives `atemKind` through `startRig` on `fakeSwitcher` with `manualClock` and observes real `console.log`/`console.error` output against literal expected strings.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm check:config`, `pnpm check:private --range e067887818944bcfd158845e8f59b368283093ac..HEAD`, and all 9 ATEM/connection/config/startup/contract suites (281 passed, 1 skipped) pass; full `pnpm test` is left to CI.
- **Commit hygiene:** Clean single commit `9fe46d7` on `setlist-controller-309-recording-log` with GitHub noreply author/committer. Fix the two LOW doc/comment items in a small follow-up commit if desired before merge.
- **Likely reviewer asks:** None beyond the two LOW wording fixes above.

## Verdict

Ready with follow-ups — **0 CRITICAL, 0 HIGH, 0 MEDIUM, 2 LOW** (both doc/comment accuracy fixes; no functional defects or merge blockers).
