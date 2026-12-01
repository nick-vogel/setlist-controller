# Pre-PR review: setlist-controller-archive#605 The metronome turns on at the first press after a set loads

**Branch:** `setlist-controller-archive-605-metronome-first-press` vs `origin/main` (merge-base `1b3e9a3`, "Merge pull request #40 from nick-vogel/setlist-controller-archive-569-plain-play-button")
**Reviewed at:** HEAD `519317e` (setlist-controller-archive#605 The contract check covers the metronome message) + 0 files with uncommitted changes, 0 untracked files, 11 files total, +252 / −10
**Reviewed against:** issue `nick-vogel/setlist-controller-archive#605` (open; parent epic `#40`), `docs/HANDOFF-setlist-controller-archive-605.md`, `.claude/rules/public-repository.md`, `docs/merge-rules.md`, and the global rules in `~/.claude/rules/`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, or ADRs. Run with `--fresh`.
**Date:** 2026-11-30
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `tsserver`, `vite`, `vitest`) |
| Private terms check | `pnpm check:private` and `pnpm check:private --range origin/main..HEAD` | pass (0 hits on tree and commit range) |
| Lint, typecheck, build | `pnpm lint && pnpm typecheck && pnpm build` | pass (`vite build` 99 ms) |
| Targeted unit/integration suites (batch 1) | `pnpm exec vitest run test/metronome.test.ts test/contract.test.ts test/cue-lateness.test.ts test/play-from-start-window.test.ts test/transport.test.ts test/count-in.test.ts test/count-in-cues.test.ts test/count-in-change.test.ts test/count-in-loop.test.ts test/fake-live-start-listen.test.ts test/fake-live-transport.test.ts test/live-connection.test.ts test/reconnect.test.ts test/start-up.test.ts test/readme.test.ts test/safe-mode.test.ts test/fade-out.test.ts test/check-private-terms.test.ts` | pass: 18 files, 293 passed (39.35 s) |
| Remaining `live.received` unit suites (batch 2) | `pnpm exec vitest run test/section-navigation.test.ts test/pedal.test.ts test/jump.test.ts test/loop.test.ts test/setlist.test.ts test/producer.test.ts` | pass: 6 files, 124 passed (5.98 s) |
| Full `pnpm test` and Playwright E2E | not run | not needed for scope (branch touches no `web/` or `e2e/` files; all 24 Live/server/contract/README suites and full `tsc`/`eslint`/`vite build` passed) |
| Real Live contract check (`src/contract/main.ts run --target live`) | not run | Ableton Live is open on this Mac and running against `--target live` plays Live; left for human verification on `Contract Check.als` |
| Tautology audit — base checkout run | not run (full `$BASE` worktree checkout is out of scope for non-Claude review runs without `git worktree add`) | audited all 8 new tests statically against `$BASE` (`git show 1b3e9a3:<path>`) and code paths: 0 tautologies found |
| `metronomeStep` with metronome already on + dropped `set/metronome` repro | executed against `runContractCheck` + `startFakeLive({ ..., metronome: true })` behind a UDP proxy dropping `/live/song/set/metronome` in `mktemp -d` | **confirmed Finding 1**: both `/live/song/set/metronome [1]` sends were dropped, `warnings` was `[]`, and `observations` read `{ 'reply types': 'T', 'reads back on': 'yes', 'set back as it was': 'yes' }` |
| `metronomeStep` non-boolean reply repro | executed against `runContractCheck` + UDP proxy rewriting `/live/song/get/metronome` reply to int32 `0` in `mktemp -d` | confirmed minor/nit: `observations['reply types']` recorded `'unobserved'` and note read `"No metronome read within 2000 ms, so it was not set."` despite receiving `,i 0` |
| Controller edge-case checks | executed against `startRig` in `mktemp -d` (refused `count-in`/`play-from-start` before first real start; `count-in` to Intro via `startFromTop`; `play` while disconnected then `/live/startup` as first word) | pass: refused and disconnected commands left `metronomeDue` armed; first real start sent `/live/song/set/metronome 1` before transport start and set `live.metronome() === true` |

**Overall:** The runtime feature (`3c3e4b8`) matches `setlist-controller-archive#605` cleanly: `startFromStopped` turns Live's metronome on with `/live/song/set/metronome 1` before `start_playing` or `continue_playing` on the first `Play`, `Play from start`, or `Count in` after a set load (`/live/startup`) or a reconnect (`connection`), leaves it untouched on subsequent presses, and preserves every existing transport guard and timer. There are zero CRITICAL, HIGH, or MEDIUM defects. Two LOW findings remain in the contract-check addition (`519317e`) and its docs: when Live's metronome is already on, `metronomeStep` sends `setMetronome(true)` twice without toggling it off first so a broken `set/metronome` still reports green, and two doc/comment summaries of the contract check omit the new metronome step.

## Approach decisions
- **Contract-check boolean write verification (`src/contract/run.ts`):** when `metronomeStep` reads Live's metronome as already on (`was === true`), turn it off first and verify it read back `false` before turning it on again, keeping the same observation keys (`reply types`, `reads back on`, `set back as it was`) so `compare` against `fake.json` still matches when working and diverges when `set/metronome` fails.

## Confirmed Issues

### 1. Contract check's `metronome` step passes without testing `/live/song/set/metronome` when Live's metronome is already on — LOW
- **Location:** `src/contract/run.ts:413-435`
- **Attribution:** introduced (`519317e`, "setlist-controller-archive#605 The contract check covers the metronome message"). `git show 1b3e9a3:src/contract/run.ts` has no `metronomeStep`; `git log --oneline --reverse -S"metronomeStep" 1b3e9a3..HEAD` attributes it solely to `519317e`.
- **Real-world trigger:** The operator opens `Contract Check.als` in Live, tests the setlist controller against it (which turns the metronome on at the first press) or toggles Live's metronome on at the laptop, stops the server, and runs `node src/contract/main.ts run --target live --out ~/contract-check/live` without reopening the set. `docs/install.md:195-200` does not ask for the metronome to be off in the test-set setup checklist. Rated LOW because it is a manual developer verification script and a freshly opened `Contract Check.als` starts with the metronome off (`was === false`).

**Evidence** — `src/contract/run.ts:421-435`
```ts
  const was = before.args[0];
  run.savedMetronome = was;

  run.send(abletonosc.setMetronome(true));
  await run.sleep(SETTLE_MS);
  const on = await read();
  current.observations['reply types'] = on?.types ?? UNOBSERVED;
  current.observations['reads back on'] = yesNo(on?.args[0] === true);

  run.send(abletonosc.setMetronome(was));
  await run.sleep(SETTLE_MS);
  const back = await read();
  run.savedMetronome = undefined;
  current.observations['set back as it was'] = yesNo(back?.args[0] === was);
```

**Failure mode** — When `before.args[0]` is `true`, `metronomeStep` sends `setMetronome(true)` (a no-op), reads `true`, sends `setMetronome(true)` again (a no-op), and reads `true`. No state transition occurs, and no warning is pushed to `run.record.warnings`. Executed against `runContractCheck` with `startFakeLive({ ..., metronome: true })` behind a UDP proxy that silently dropped every `/live/song/set/metronome` packet: both sends were dropped (`['/live/song/set/metronome [1]', '/live/song/set/metronome [1]']`), `record.warnings` stayed `[]`, and `metronome` recorded `{ 'reply types': 'T', 'reads back on': 'yes', 'set back as it was': 'yes' }`, which compares equal (`No differences`) to `fake.json`.

**Recommended fix**
```diff
   const was = before.args[0];
   run.savedMetronome = was;
 
+  let cleared = !was;
+  if (was) {
+    run.send(abletonosc.setMetronome(false));
+    await run.sleep(SETTLE_MS);
+    const off = await read();
+    cleared = off?.args[0] === false;
+  }
+
   run.send(abletonosc.setMetronome(true));
   await run.sleep(SETTLE_MS);
   const on = await read();
   current.observations['reply types'] = on?.types ?? UNOBSERVED;
-  current.observations['reads back on'] = yesNo(on?.args[0] === true);
+  current.observations['reads back on'] = yesNo(cleared && on?.args[0] === true);
 
   run.send(abletonosc.setMetronome(was));
   await run.sleep(SETTLE_MS);
```

**Remediation brief**
- **Design intent:** `metronomeStep` verifies that `/live/song/set/metronome` actually changes Live's metronome state and that the run restores Live's starting state on both normal completion and interruption. When Live's metronome starts off (`was === false`), `setMetronome(true)` then `setMetronome(false)` already proves both transitions; when it starts on (`was === true`), the step must first turn it off and observe `false` before turning it back on so a silent no-op cannot pass `reads back on: 'yes'`. Because `run.savedMetronome = was` is recorded before `setMetronome(false)`, an interrupt during the off-settle or off-read still triggers `finally` (`src/contract/run.ts:117`) to flush `setMetronome(true)` and restore the starting state. If `setMetronome(false)` or its read fails/times out, `cleared` stays `false`, `reads back on` records `'no'`, and the restore at the end (and `finally` on abort) still sets `was` back.
- **Full surface:** `src/contract/run.ts:421-435`, plus a test in `test/contract.test.ts` covering `metronome: true` (both the working case where it toggles off then on and leaves it on, and the failure case where `set/metronome` is dropped/ignored and `reads back on` becomes `'no'`). Checked `src/contract/report.ts`, `src/contract/compare.ts`, and `src/contract/main.ts` — none hardcode `metronomeStep` internals or extra observation keys.
- **Must preserve:** Exact 5-message sequence `[[GET_METRONOME], [SET_METRONOME, 1], [GET_METRONOME], [SET_METRONOME, 0], [GET_METRONOME]]` and observations `{ 'reply types': 'T', 'reads back on': 'yes', 'set back as it was': 'yes' }` when the target starts with `metronome: false`, plus interrupt clean-up restoring `was`, pinned by `test/contract.test.ts` (`covers the metronome message, and leaves the metronome as it found it` and `turns the metronome back off when it is interrupted after it turned it on`).
- **Do not touch:** `src/contract/run.ts:117` (the `finally` flush already restores `run.savedMetronome` for both `true` and `false`) and `src/fake-live/fake-live.ts:141` (fake Live's default `metronome = false` matches Live opening a set).
- **Proof:** Add a test in `test/contract.test.ts` that runs `runContractCheck` against `startFakeLive({ ..., metronome: true })` with `loseNext(SET_METRONOME)` (or a UDP proxy dropping `SET_METRONOME`) and asserts `metronome` step's `reads back on` is `'no'` (currently `'yes'`), plus a companion test without dropping asserting `reads back on` is `'yes'` and `live.metronome()` stays `true`; run `pnpm exec vitest run test/contract.test.ts`.

---

### 2. Comment hygiene — LOW (aggregated)
- `docs/install.md:189` — `It covers every message the controller sends: the version probe, \`get/cue_points\`, the \`start_listen\` registrations, \`cue_point/jump\` while stopped and while playing, \`start_playing\`, \`continue_playing\`, \`set/loop_start\`, \`set/loop_length\`, \`set/loop\` and \`stop_playing\`, and the fade's \`get/track_data\`, \`track/get/volume\` and \`track/set/volume\`. It sets each track's volume and then sets it back to the volume it read, so a run, an interrupted one included, leaves every fader where it found it.` → include `get/metronome` and `set/metronome` in the message list and note that a run, an interrupted one included, also leaves the metronome as it found it.
- `src/contract/run.ts:227-228` — `// Each run leaves Live stopped, with the loop off, the test set's brace and every volume as it` / `// found it.` → `// Each run leaves Live stopped, with the loop off, the test set's brace, every volume and the` / `// metronome as it found them.` (matching the third sentence on lines 229–230).

## Needs Further Investigation
### A. Real Ableton Live contract check against `Contract Check.als` — run `node src/contract/main.ts run --target live --out <path>` and `compare` against `--target fake`
Not executed here because Ableton Live is open on this Mac and running against `--target live` plays Live. `docs/HANDOFF-setlist-controller-archive-605.md` notes the same open item: running the contract check against real Live 12.4 with `Contract Check.als` open and comparing against fake Live will confirm live wire-level parity for `metronomeStep` (`reply types: T`, `reads back on: yes`, `set back as it was: yes`).

## Reviewed and Dismissed
- `Play from start` while Live is already playing (`src/server/playback-controller.ts:882-886`) not turning the metronome on or clearing `metronomeDue` — intentional: `#605` specifies turning the metronome on before Live starts from stopped, not toggling it mid-playback; leaving `metronomeDue` armed means the first start from stopped still turns it on.
- `case 'cue-points'` (`src/server/playback-controller.ts:737-757`) not resetting `metronomeDue` — intentional: editing locators in an open set (Refresh / 5-second poll) changes cue points without reloading the set or turning Live's metronome off; resetting `metronomeDue` there would fight an operator who turned the click off. Set loads emit `/live/startup` (or reconnect after `SILENT_BEFORE_LOST_MS`), both of which reset `metronomeDue = true`.
- `live-bridge.ts:143-158` emitting only `connection` (not `startup`) when `/live/startup` is Live's very first message — cleared: `playback-controller.ts:720` sets `metronomeDue = true` on `connection` as well as on `startup` (`:821`), verified by execution with `liveRunning: false` and `startLive({ startup: true })`.
- `startFromStopped` order relative to `askStart()` and `server.ts`'s `continuePlaying`/`startPlaying` (`src/server/playback-controller.ts:401-408`, `src/server/server.ts:199-215`) — cleared: `metronomeOn()` sends synchronously before `start()` and does not publish or mutate `playing`, preserving `if (!controller.snapshot().playing) waitForReport()` and `askStart()` timing.
- `Play from start` in the post-Stop window (`playing && stopWait !== null`, `src/server/playback-controller.ts:882-886`) — cleared: enters `startFromTop` -> `startFromStopped(startPlaying)`, so Live receives `stop_playing`, `jump`, `set/metronome 1` (if due), `start_playing` in order.
- `Count in` to Count Off or Intro (`rule.kind === 'play-from-start'`, `src/server/playback-controller.ts:910-913`) — cleared: routes through `startFromTop` -> `startFromStopped(startPlaying)`, verified by execution.
- Refused or disconnected commands consuming `metronomeDue` — cleared: every guard (`live !== 'connected'`, `refuses`, `!first`, `playing || countIn || startSent`, `rule.kind === 'refused'`) returns before `startFromStopped`, verified by execution.
- `fake-live.ts:186-192` `sendStartup()` not resetting `transport.metronome` — intentional: `sendStartup()` models `/live/api/reload` (which drops listeners without reloading the set), while a set load test explicitly calls `setMetronome(false)` before `sendStartup()` (`test/metronome.test.ts:86-88`).
- `fake-live.ts:303-306` type check on `/live/song/set/metronome` — cleared: mirrors `/live/song/set/loop` (`:296-300`), accepting `i`, `T`, `F` and ignoring floats (`f`), matching AbletonOSC's Python `bool` property semantics.

## Minor / nits
- `src/contract/run.ts:414-416`: when `/live/song/get/metronome` answers with a non-boolean type (e.g. `,i 0`) rather than timing out, `metronomeStep` records `observations['reply types'] = UNOBSERVED` and logs `"No metronome read within 2000 ms, so it was not set."` instead of recording `before.types` (as `trackVolumesStep:378` does). `compare` still flags a difference (`unobserved | T`) and the `.md` report's `Received:` block still prints the raw `,i 0`, so this only affects legibility on an unexpected wire-type change.
- `test/metronome.test.ts:53`: `playThenStop` reuses `from` (captured before `play`) when waiting for `stopped` after `stop`. Safe here because `stoppedRig` awaits `stopped` and `play` publishes `starting: true` immediately before `playing: true`, so no `stopped` snapshot lands between `from` and `playing`; capturing a fresh index after `playing` would make the intent self-evident.

## Test quality
tests added: 8 (6 in `test/metronome.test.ts` including 3 `it.each` press variants; 2 in `test/contract.test.ts`) · green against `$BASE` (assert nothing new): 0 · tautology shapes found: 0.
- All 6 tests in `test/metronome.test.ts` import and assert against `rig.live.metronome()` / `setMetronome()` and `/live/song/set/metronome` ordering (absent at `$BASE`), and verify real UDP messages through `startRig` + `startFakeLive` rather than mocked units. Because `startFakeLive` ignores float arguments on `/live/song/set/metronome`, `expect(rig?.live.metronome()).toBe(true)` also enforces the int32 wire type.
- Both new tests in `test/contract.test.ts` fail at `$BASE` (no `metronome` step, no `GET_METRONOME`/`SET_METRONOME` messages, no `live.metronome()`). The interrupt test (`test/contract.test.ts:173`) aborts during `SETTLE_MS` (500 ms) right after `SET_METRONOME 1` arrives, so it genuinely depends on `finally`'s `savedMetronome` clean-up (`src/contract/run.ts:117`).

## Before opening the PR
- **CI readiness:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, and 24 relevant Vitest suites (417 tests) all pass. Full `pnpm test` and Playwright E2E were already reported green in `docs/HANDOFF-setlist-controller-archive-605.md` and should be run by CI on the PR.
- **Commit hygiene:** Working tree is clean at `519317e` (only this review doc will be untracked). Run `pnpm check:private --stdin` on the PR title and body before merging per `docs/merge-rules.md`.
- **Likely reviewer asks:** Run `node src/contract/main.ts run --target live` against `Contract Check.als` and `compare` with `--target fake` when Live is free, and confirm whether to fix the two LOW findings before opening the PR or track them separately.

## Verdict
**Ready with follow-ups** — zero CRITICAL, HIGH, or MEDIUM findings. The `#605` runtime implementation (`3c3e4b8`) and its test suite (`test/metronome.test.ts`) are complete and verified. The two LOW findings (`metronomeStep` when Live's metronome starts already on, and two stale contract-check doc/comment sentences) are quick fixes you can apply via `/pr-review-remediate` before opening the PR or ship as follow-ups; no merge-blocking defects were found.

## Remediation — 2026-11-30
Remediation scope: Nick opted in to the LOW findings ("Only if they need to be fixed", on the same policy for #569): finding 1 proves nothing on a metronome that starts on, and finding 2 is comments that no longer match the code.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | `0b7b1d7` pre-PR review 1 finding 1: the contract's metronome step proves the set when the metronome starts on | red→green: `pnpm exec vitest run test/contract.test.ts -t "metronome"` (the two tests for a metronome that starts on failed before the fix) | 1 (why a metronome that is on goes off first) | proved by execution |
| 2 (LOW) | `9015b7f` pre-PR review 1 finding 2: the contract check's docs and comments name the metronome | prose, verified by reading the code each entry describes | 0 | n/a |

Finding 2's commit also carries the code review's comment items on the same lines: the step title, a `ControllerOutput` comment that restated `metronomeOn`, and the test helper renamed to `metronomeAndStarts`.

Preserve suites after the round: `pnpm lint`, `pnpm typecheck`, `pnpm test` (119 files, 3669 passed, 5 skipped), `pnpm build`, `pnpm exec playwright test` (236 passed).

Decision recorded on setlist-controller-archive#605 during the code review: only a start from the controller counts as the first press, so a start at the laptop leaves the metronome due.

### Known regressions, deferred
- None.

### Rework briefs
- None.

## Approach decisions
- A contract step that sets a Live property proves the set by a change it can read back: a value that may already hold goes to the other value first. Mirrors the track volume step, which sets a probe value no track starts at.
