# Pre-PR review: count-words-together Ask for a cue's count words together with its name (adversarial)

**Branch:** `count-words-together` vs `origin/main` (merge-base `9c2e4cb1f313abb57c23cec2154bb9041ca597c7`, Merge pull request #288 from Aschenbath/fix/jump-grid-across-audio-tail-122)
**Reviewed at:** HEAD `e1cd389769bbdd7a8e36aa4eb8818d685901bcf9` (Make the cue failure tests fail on the old code too, and state the saving as a ceiling), working tree clean, 3 files total (`docs/reviews/count-words-together/brief.md`, `src/set-builder/cue-voice.ts`, `test/cue-voice.test.ts`), +111 / -6
**Reviewed against:** `docs/reviews/count-words-together/brief.md`, `AGENTS.md`, `.claude/rules/testing.md`, `.claude/rules/public-repository.md`, global rules `tests-can-go-red`, `measured-claims`, and `comments-must-be-load-bearing`
**Date:** 2026-12-31
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Cue and set-builder test suites on branch HEAD | `pnpm exec vitest run test/cue-voice.test.ts test/set-builder-cues.test.ts test/set-builder-edit-cues.test.ts test/set-builder-plan-order.test.ts` | Pass (4 files, 50 passed, 0 failed) |
| Typecheck on branch HEAD | `pnpm typecheck` | Pass |
| Lint on branch HEAD | `pnpm lint` | Pass |
| Stage config check on branch HEAD | `pnpm check:config` | Pass |
| Public-repo private terms and IP check | `pnpm check:private --range origin/main..HEAD` | Pass |
| Attack 1: `src/set-builder/cue-voice.ts` failure path when `voice.word` throws synchronously during `countWords(code).map(spoken)` | Executed `node docs/reviews/count-words-together/repro/sync-throw-voice.ts` against HEAD and `$BASE` | Broke (HEAD rejects with `runningAtReject: 1`, `nameStartedAfterReject: true`, `unhandledCount: 1`, unwrapped error; `$BASE` had `0`, `false`, `0`) |
| Attack 2: `src/set-builder/cue-voice.ts` reverse failure paths (count word `"2"` rejecting immediately while section name or corrupt override `afconvert` is still running) | Node script testing 3 cases (name resolves slower, name rejects slower, corrupt `Chorus.wav` via macOS `afconvert`) with `running` and `spoken-cue-*` tmpdir checks | Held (all 3 wait until `running === 0`, surface `"Chorus"` or the recording path when the name fails, and leak 0 temp folders) |
| Attack 3: `src/set-builder/cue-voice.ts` concurrency, temp cleanup, audio output, and timing with real macOS `sayVoice()` | Node script running 12 section names concurrently in 4/4 (15 concurrent `say` calls) at HEAD vs `$BASE`, plus mixed meters including 7/8 (18 concurrent `say` calls) | Held (HEAD 4520 ms vs `$BASE` 7398 ms, peak 15 / 18, all 4 beats audible in every 96000-frame 48 kHz WAV, 0 leaked `spoken-cue-*` folders) |
| Attack 4: `src/set-builder/cue-voice.ts` multi-cue concurrency and deduplication under staggered out-of-order latencies | Differential Node script running 5 concurrent multi-meter cues against HEAD and `$BASE` with deterministic fake voice | Held (byte-identical WAVs for all 5 cues, each distinct word asked once) |
| Attack 5: `src/set-builder/cue-voice.ts` edge inputs (section name `"2"` with and without `2.wav` override, 1/4 meter, 1/1 meter, 7/8, 5/4, empty name, unicode) | Differential Node script comparing HEAD vs `$BASE` (plus macOS `afconvert` for `2.wav` override) | Held (byte-identical WAVs across all edge cases; `"2"` spoken once even when section name is `"2"`) |
| Attack 6: `src/set-builder/cue-voice.ts` override folder failure paths (`ENOTDIR` file, `EACCES` `0o000` dir, subdirectory named `Chorus.wav`) | Differential Node script comparing HEAD vs `$BASE` | Held (all 3 fall back to `spoken(name)` cleanly with byte-identical WAVs) |
| Attack 7: `src/set-builder/cue-voice.ts` all 15 non-empty failure subsets of `[Chorus, "2", "3", "4"]` under reversed rejection timing | Exhaustive differential Node script (`mask = 1..15`, rejecting `"4"` at 1 ms, `"3"` at 5 ms, `"2"` at 10 ms, `"Chorus"` at 15 ms) comparing HEAD vs `$BASE` | Held (exact error message parity with `$BASE` on all 15 subsets, `running === 0` on all 15) |
| Attack 8: `test/cue-voice.test.ts` promise (`tests-can-go-red`) on the 3 new tests | Executed all 3 new test bodies against `$BASE`, a `Promise.all` mutation, and HEAD | Held (all 3 fail on `$BASE`, both failure tests fail on `Promise.all`, all 3 pass on HEAD) |
| Attack 9: `src/set-builder/build-set.ts` (`speakCues`) and `src/set-builder/remake-cues.ts` caller contract under multi-song failures | Node script calling `speakCues` when all words fail (counts reject before names) and when only `"3"` fails across mixed 6/8 and 4/4 cues | Held (names `"1 - Intro"` / `"Intro"` when all fail, names `"1 - Chorus"` / `"3"` when only `"3"` fails, `running === 0`) |
| Attack 10: `src/set-builder/cue-voice.ts` real child-process failure and temp cleanup via `sayVoice()` | Node script placing a `say` shim on `PATH` that exits 1 immediately for `"Chorus"` while `"2"`, `"3"`, `"4"` sleep 150 ms | Held (all 3 child processes exit before rejection, error names `"Chorus"`, 0 `spoken-cue-*` temp folders leaked) |
| Attack 11: `src/set-builder/cue-voice.ts` shared `words` cache reuse after a count word rejects | Node script running a 6/8 + 4/4 batch where `"3"` fails, then a subsequent 4/4 cue on the same renderer | Held (6/8 cue succeeds, subsequent 4/4 cue reuses cached rejection without re-asking `"3"`, `running === 0`, 0 unhandled rejections) |
| Static clearances (non-throwing `countWords` / `word!`, diff scope and caller order audit, rules conformance) | Code inspection, `git diff --name-only "$BASE"`, `git grep` | Cleared (3 checks cleared) |

**Overall:** Ten of eleven executed attacks held and all three static checks cleared, confirming that concurrent name and count-word rendering, error priority, child-process draining, temp-folder cleanup, audio output, and red-before-green test coverage all satisfy `docs/reviews/count-words-together/brief.md`. One executed attack broke at LOW severity: if a custom `Voice` implementation throws synchronously from `voice.word(text)` while rendering a count word, `countWords(code).map(spoken)` aborts before `Promise.allSettled` attaches handlers, leaving `nameWord` and earlier count renders running and allowing an unhandled rejection. Because the only production `Voice` (`sayVoice()`) is asynchronous via `inTempFolder` and cannot throw synchronously, there is no current user path and no merge blocker; the branch is ready to merge with this LOW finding tracked as a follow-up.

## Confirmed Issues

### 1. Synchronous throw from `voice.word` leaks in-flight renders and can emit an unhandled rejection — LOW
- **Location:** `src/set-builder/cue-voice.ts:94-99` and `src/set-builder/cue-voice.ts:118`
- **Attribution:** Pre-existing, exposed — `git show 9c2e4cb1f313abb57c23cec2154bb9041ca597c7:src/set-builder/cue-voice.ts` shows `spoken` (lines 94-99) already invoked `voice.word(text).catch(...)` directly without guarding a synchronous throw. At `$BASE`, sequential `await` ensured `nameWord(name)` and prior count words had already settled before a later `spoken(text)` ran (`runningAtReject: 0`, `nameStartedAfterReject: false`, `unhandledCount: 0`). Commit `10de8b23` (`Ask for a cue's count words together with its name`) changed line 118 to `Promise.allSettled([nameWord(name), ...countWords(code).map(spoken)])`, exposing the unguarded call so a synchronous throw in `countWords(code).map(spoken)` now abandons already-started `nameWord` and earlier count promises before `Promise.allSettled` runs.
- **Real-world trigger:** No current production user path. `sayVoice()` (`src/set-builder/cue-voice.ts:23-29`), the sole production `Voice` (`src/set-builder/build-set.ts:321`), wraps its work inside `async function inTempFolder` and cannot throw synchronously, and all current test `Voice` objects are `async` or return `Promise.resolve`/`Promise.reject`. A custom or test caller implementing the exported `Voice` type (`(text: string) => Promise<Pcm>`) with a non-`async` function that throws synchronously hits this. Capped at LOW: upgrade to MEDIUM if any production `Voice` implementation can throw synchronously before returning a Promise (check via `git grep -n 'cueRenderer\|voice:' src/`).
**Evidence** — `src/set-builder/cue-voice.ts:94-99,118`
```ts
  const spoken = (text: string) => {
    if (!words.has(text)) words.set(text, voice.word(text).catch((error: unknown) => {
      throw new Error(`the word "${text}" could not be spoken: ${reason(error)}`);
    }));
    return words.get(text) as Promise<Pcm>;
  };
```
```ts
    const settled = await Promise.allSettled([nameWord(name), ...countWords(code).map(spoken)]);
```
**Failure mode** — Passing a `Voice` whose `word('3')` throws synchronously (`new Error('sync boom')`) while `word('2')` returns a pending promise that later rejects (`late reject 2`) and `word('Chorus')` runs after `readdir(overrides)` causes `[nameWord('Chorus'), ...countWords(201).map(spoken)]` to throw before `Promise.allSettled` is called. Executed proof (`node docs/reviews/count-words-together/repro/sync-throw-voice.ts`): `render('Chorus', 120, 201)` rejects immediately with unwrapped `'sync boom'` while `runningAtReject === 1` (`spoken('2')` still running), `nameWord('Chorus')` subsequently calls `voice.word('Chorus')` after `render()` already rejected (`nameStartedAfterReject === true`), and `spoken('2')`'s later rejection triggers `unhandledRejection` (`unhandled.length === 1`).
**Recommended fix** — Wrap the `voice.word(text)` invocation inside an immediately invoked `async` arrow function so a synchronous throw becomes a rejected promise cached in `words` and handled by `.catch` and `Promise.allSettled`:
```diff
--- a/src/set-builder/cue-voice.ts
+++ b/src/set-builder/cue-voice.ts
@@ -92,7 +92,7 @@
 export function cueRenderer(voice: Voice, overrides: string): (name: string, tempo: number, code: number) => Promise<Buffer> {
   const words = new Map<string, Promise<Pcm>>();
   const spoken = (text: string) => {
-    if (!words.has(text)) words.set(text, voice.word(text).catch((error: unknown) => {
+    if (!words.has(text)) words.set(text, (async () => voice.word(text))().catch((error: unknown) => {
       throw new Error(`the word "${text}" could not be spoken: ${reason(error)}`);
     }));
     return words.get(text) as Promise<Pcm>;
```
**Remediation brief**
- **Design intent:** `cueRenderer` starts the section name (`nameWord`) and all meter count words (`countWords(code).map(spoken)`) together and uses `Promise.allSettled` so every started word render finishes before any failure is thrown and the first failure in `[name, ...counts]` order is reported. Because `nameWord` is `async`, it always returns a Promise; `spoken` must uphold the same guarantee even when an injected `Voice.word` throws synchronously, while still invoking `voice.word(text)` synchronously on the calling turn and caching one Promise per distinct word in `words`. If `reason(error)` itself throws inside `.catch`, the rejection remains inside the cached Promise and is still drained by `Promise.allSettled` with no leaked renders or unhandled rejections.
- **Full surface:** `src/set-builder/cue-voice.ts:94-99` (`spoken`). Verified via `git grep -n 'cueRenderer\|sayVoice\|readRecording' src/` that `nameWord` (`src/set-builder/cue-voice.ts:102`) and `readRecording` (`src/set-builder/cue-voice.ts:32`) are already `async` functions, and `speakCues` (`src/set-builder/build-set.ts:321`) is the only production caller of `cueRenderer` (used by `renderCues` at `src/set-builder/build-set.ts:303` and `remakeCues` at `src/set-builder/remake-cues.ts:48`). Add a regression unit test in `test/cue-voice.test.ts`.
- **Must preserve:** Synchronous launch of `voice.word(text)` during `spoken(text)` (do not defer behind `Promise.resolve().then(...)` if any timing expectation relies on immediate dispatch), single-render deduplication per distinct word in `words`, error wrapping (`the word "${text}" could not be spoken: ${reason(error)}`), word-order error priority (`[name, ...counts]`), and `ES2024` `tsconfig.json` lib compatibility (do not use ES2025 `Promise.try`). Pinned by `pnpm exec vitest run test/cue-voice.test.ts test/set-builder-cues.test.ts test/set-builder-edit-cues.test.ts test/set-builder-plan-order.test.ts`, `pnpm typecheck`, and `pnpm lint`.
- **Do not touch:** `Promise.allSettled` and the `settled.map` error-priority loop at `src/set-builder/cue-voice.ts:118-123` (verified by Attacks 2, 7, 8, and 10), `countWords` and `composeCue` (verified by Attacks 5 and 12), and `speakCues` in `src/set-builder/build-set.ts` (outside brief scope and verified by Attack 9).
- **Proof:** `node docs/reviews/count-words-together/repro/sync-throw-voice.ts` (fails on HEAD with `AssertionError [ERR_ASSERTION]: expected 0 renders running on reject, got 1`; exits 0 after the fix).

## Reviewed and Dismissed

- held: Attack 2 (`src/set-builder/cue-voice.ts`, reverse failure directions): when count word `"2"` rejects immediately while `"Chorus"` (or a corrupt `Chorus.wav` override read by macOS `afconvert`) is still running, `cueRenderer` waits until `running === 0`, names `"Chorus"` (or the recording path) whenever the name also fails, and leaves 0 `spoken-cue-*` temp folders behind.
- held: Attack 3 (`src/set-builder/cue-voice.ts`, real macOS `sayVoice()` concurrency, temp cleanup, audio, and timing): 12 distinct section names rendered concurrently in 4/4 finished in 4520 ms at HEAD vs 7398 ms at `$BASE` (peak 15 concurrent `say` calls vs 12), every cue was a valid 96000-frame 48 kHz WAV with audible audio on all 4 beats, mixed meters including 7/8 peaked at 18 concurrent `say` calls, and 0 `spoken-cue-*` temp folders leaked.
- held: Attack 4 (`src/set-builder/cue-voice.ts`, concurrent multi-cue differential check): 5 concurrent cues across 4/4, 3/4, 6/8, and 7/8 with staggered out-of-order word latencies produced byte-identical WAVs against `$BASE` and asked each distinct word exactly once.
- held: Attack 5 (`src/set-builder/cue-voice.ts`, edge inputs): section name `"2"` (without override and with a real `2.wav` override via `afconvert`), 1-beat meters (`1/4` code 198, `1/1` code 0), 7/8 (code 303), 5/4 (code 202), empty name `""`, and unicode `"Chœur 🎵"` all produced byte-identical WAVs against `$BASE` and spoke `"2"` only once.
- held: Attack 6 (`src/set-builder/cue-voice.ts`, override directory errors): an `overrides` path pointing to a regular file (`ENOTDIR`), an unreadable `0o000` directory (`EACCES`), or a directory holding a subdirectory named `Chorus.wav` all fell back to `spoken('Chorus')` cleanly with byte-identical WAVs against `$BASE`.
- held: Attack 7 (`src/set-builder/cue-voice.ts`, all 15 non-empty failure subsets): rejecting `"4"` at 1 ms, `"3"` at 5 ms, `"2"` at 10 ms, and `"Chorus"` at 15 ms across all 15 failure combinations produced the exact same error message as `$BASE` and left `running === 0` in every case.
- held: Attack 8 (`test/cue-voice.test.ts`, `tests-can-go-red` promise): executing all 3 new test bodies against `$BASE` failed all 3, executing against a `Promise.all` mutation failed both failure tests (`namesSection` threw `"2"` and `noRunning` left `running === 3`), and all 3 passed on HEAD.
- held: Attack 9 (`src/set-builder/build-set.ts` and `src/set-builder/remake-cues.ts`, caller contract): multi-song `speakCues` when all words fail (counts rejecting before names) reported `"1 - Intro"` / `the word "Intro"` with `running === 0`, and when only `"3"` failed across a 6/8 `"1 - Intro"` and 4/4 `"1 - Chorus"` reported `"1 - Chorus"` / `the word "3"` with `running === 0`.
- held: Attack 10 (`src/set-builder/cue-voice.ts`, real child-process failure via `sayVoice()`): with a `PATH` `say` shim failing immediately on `"Chorus"` while `"2"`, `"3"`, and `"4"` slept 150 ms, all 3 count child processes completed before rejection, the error named `"Chorus"`, and 0 `spoken-cue-*` temp folders leaked.
- held: Attack 11 (`src/set-builder/cue-voice.ts`, cached rejection reuse): after a 6/8 + 4/4 concurrent batch where `"3"` rejected, the 6/8 cue succeeded and a later 4/4 cue on the same renderer reused the cached rejected `"3"` without re-asking `voice.word('3')`, waited for its own name render (`running === 0`), and emitted 0 unhandled rejections.
- cleared: `src/set-builder/cue-voice.ts:59-61,118-123` (`countWords` edge codes and `word!` non-null assertion): `decode` and `mainBeats` (`src/set-builder/meter.ts:9-11,26-30`) perform pure arithmetic that never throws for any `number`, `Array.from({ length })` safely returns `[]` for `<= 0` or `NaN`, and `settled` always has `nameWord(name)` at index 0, so `word!` cannot be `undefined`.
- cleared: `docs/reviews/count-words-together/brief.md:27` scope promise and caller ask-order contract: `git diff --name-only 9c2e4cb1f313abb57c23cec2154bb9041ca597c7` lists only `docs/reviews/count-words-together/brief.md`, `src/set-builder/cue-voice.ts`, and `test/cue-voice.test.ts`, and `git grep` confirmed no test or caller outside `test/cue-voice.test.ts` asserts the ask order of `voice.word`.
- cleared: `comments-must-be-load-bearing`, `measured-claims`, `.claude/rules/public-repository.md`, and `.claude/rules/testing.md`: `src/set-builder/cue-voice.ts:116-117` explains why `Promise.allSettled` and word-order throwing are used instead of `Promise.all`, the brief scopes its timing claim as a ceiling ("at most about 2.2 seconds on a set of 12 section names, as measured on one Mac") and states what remains, and `pnpm check:private --range origin/main..HEAD` passes with no private terms or disallowed identifiers.

## Verdict

Ready to merge with 1 LOW follow-up. Zero merge blockers (0 CRITICAL, 0 HIGH, 0 MEDIUM) and 1 LOW follow-up (Finding 1: guard synchronous throws from `voice.word` inside `spoken`).
