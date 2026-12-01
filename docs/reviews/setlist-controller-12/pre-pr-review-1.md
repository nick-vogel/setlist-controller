# Pre-PR review: setlist-controller#12 build-set edit --key (native key swap and Complex Pro pitch shift)

**Branch:** `setlist-controller-12-change-song-key` vs `origin/main` (merge-base `1dd4775`, "Merge pull request #41 from nick-vogel/setlist-controller-archive-605-metronome-first-press")
**Reviewed at:** HEAD `704346c` ("setlist-controller#14 code review: native key match on title, artist and BPM, one rule per test"), clean tree (0 files with uncommitted changes, 0 untracked files before this doc and its `repro/`), 15 files changed, +905 / -57, 2 commits `15ec403..704346c`
**Reviewed against:** issue not read: no network; judged against commit messages (`15ec403`, `704346c`), `docs/HANDOFF-setlist-controller-12.md`, `README.md`, `.claude/skills/build-set/SKILL.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, and Approach decisions in `docs/reviews/setlist-controller-13/pre-pr-review-1.md` and `pre-pr-review-2.md`
**Date:** 2026-12-01
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | exit 0 |
| Lint | `pnpm lint` | exit 0 |
| New key-edit tests (`test/set-builder-edit-key.test.ts`) | `pnpm exec vitest run test/set-builder-edit-key.test.ts` | 20 of 23 passed; 3 failed on sandbox `EPERM` connecting to `127.0.0.1` (`relabels the Eos song cues...`, `a pitch shift bumps chartRevision...`, `a native key folder bumps chartRevision...`). Those 3 live-socket tests are recorded as not run against sockets here |
| Existing set-builder unit suites (no sockets / no `pnpm` subshell) | `pnpm exec vitest run test/set-builder.test.ts test/set-builder-pad.test.ts test/set-builder-overlap.test.ts test/set-builder-durations.test.ts test/set-builder-stop-rules.test.ts test/readme.test.ts test/build-set-skill-quotes.test.ts` | all 7 files passed (100%) |
| CLI/socket suites (`set-builder-command.test.ts`, `set-builder-charts.test.ts`, `set-builder-edit.test.ts`, `build-set-skill.test.ts`, `build-set-skill-examples.test.ts`) | `pnpm exec vitest run` in sandbox | blocked by sandbox: `pnpm` subshell prints `EPERM` on `~/.npmrc` to stderr and fake local servers fail with `EPERM` on `127.0.0.1`; non-socket tests in `set-builder-edit.test.ts` (24/33) and `build-set-skill.test.ts` (89/133, including traces coverage) passed |
| Playwright (`pnpm test:e2e`) | not run | requires browser and local server outside sandbox; branch touches no UI files |
| Private terms (`pnpm check:private --range origin/main..HEAD`) | attempted in sandbox | blocked by sandbox (`EPERM` opening `~/.config/setlist-controller/private-terms.txt`); manually read all added lines, fixtures, and commit messages for org, person, sermon, network, or home-folder leaks: none found |
| Commit authors | `git log --format="%h %ae \| %ce" 1dd4775..HEAD` | GitHub noreply address only on both commits (`15ec403`, `704346c`) |
| Em-dashes and en-dashes | searched added lines in `git diff 1dd4775` for U+2013 and U+2014 | none |
| Shared pure-function differential check (`songKey`, `stemMapShape`) | `git show 1dd4775` copies vs HEAD in `mktemp -d` over 15 folder names and 11 non-`_unpitched` stem maps | 15/15 `songKey` byte-identical; 11/11 `stemMapShape` byte-identical (no scope leak) |
| Live-edit, overlap, trailing-pad, and chart preservation checks | executed real `buildSet` + `editSet` script in `mktemp -d` | verified clip gain (`SampleVolume: 0.77`) preserved on pitch shift, overlap ringing clip warp markers match exact `LoopEnd` (`157.9591836734694` s), trailing untyped pad swaps to `B.wav` / `Bb.wav`, and Planning Center `chartKey`/`chartText` survive both pitch shift and native swap |
| Tautology audit (base checkout execution) | not run | no `git worktree add` in non-Claude review; static check confirms `test/set-builder-edit-key.test.ts` imports new exports (`warpForPitch`, `readStemMapParts`, `stemMapParts`) and `test/readme.test.ts` adds `--down`, `--key`, `--up`, so both fail at `1dd4775`. All 23 tests in `test/set-builder-edit-key.test.ts` were read against the 6 tautology shapes: 0 tautologies found |
| Confirmed findings repro (`docs/reviews/setlist-controller-12/repro/review-1-findings.mts`) | `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts` | exit 1: all 4 findings reproduce as reported |
| Ableton Live 12 playback of warped pitch-shifted clips | not run | Live is not available here; explicitly deferred to Nick's check in Live (`docs/HANDOFF-setlist-controller-12.md:9,33`, Needs Further Investigation A) |

**Overall:** The core design of `build-set edit --key` holds up well. Native folder swaps, Complex Pro warp-marker tempo math (including overlaps and tempo ramps), `_unpitched` filtering, recipe persistence across later edits, pad-key following, and chart/manifest updates all work together cleanly with zero scope leak into `songKey` or `stemMapShape`. Zero CRITICAL or HIGH defects were found; one capped MEDIUM guard gap (empty `"_unpitched": []` shifts click and guide), three LOW edge-case/diagnostic bugs, and a two-line comment-hygiene batch are confirmed and proved by execution. Before opening the PR, Nick's live check in Ableton Live 12 (Needs Further Investigation A) and running the socket-backed suites and `pnpm check:private` outside the sandbox remain required; findings 1 through 5 are small and clean to remediate first.

## Approach decisions
Carried forward from `docs/reviews/setlist-controller-13/pre-pr-review-1.md` and `pre-pr-review-2.md`, all held by this branch:
- **Which folder an edit writes:** refuses any folder other than `setFolder(dirname(folder), recipe.date)`.
- **What survives an edit's folder swap:** `carryOver` clones untouched top-level entries and keeps the replaced `.als` in `Backup/`.
- **Locators of untouched songs:** carried verbatim by `placed.offset - oldStart` with leading song number updated; boundary End-region merging runs only on a song before the edited position whose placed transition is a pad or changed. A pitch-shifted song keeps the same folder and audio placement, so it stays in `untouched` with empty `boundary`; a native key folder swap excludes the song from `untouched` and uses `boundaryBefore(position, placed, placed)`.
- **Explicit pad keys across edits:** preserved, never dropped, and warned via `planEdit`'s `warnings` list (covering both `position - 1` and, on the last song, `position` via shared `typedPads`).
- **Atomic JSON writes and `LIGHTS_UNRECORDED`:** preserved as recorded in #13.

Settled with Nick on 2026-12-01 (`docs/HANDOFF-setlist-controller-12.md`):
- **Unpitched stems:** `config/stem-map.json` holds `"_unpitched"` listing group names or single stem names that a pitch shift never warps or transposes (`["DRUMS", "GUIDE", "MT CLICK", "Shaker", "Aux Drums"]`).
- **Native folder match:** matches the song's title, artist, and BPM with only the key changed (`songFolderParts` + `sameKey`); a folder at another BPM is treated as a different arrangement and falls back to pitch shift.
- **Warp markers for Complex Pro:** follow the set's stitched tempo map (`secondsThrough`), with markers at clip start, every interior tempo event, every whole beat inside a tempo ramp, and clip end, pending Nick's verification in Live 12.
- **An empty `_unpitched` list (remediation 2026-12-01):** `shiftProblems` treats `"_unpitched": []` the same as a missing list and refuses only when a song shifts; `stemMapParts` keeps accepting `[]`, so a build with no shift still runs. Mirrors the existing missing-list check, with the same message.

## Confirmed Issues

### 1. An empty `"_unpitched": []` list bypasses `shiftProblems` and pitch-shifts the Click Track and Guide : MEDIUM (capped)
- **Location:** `src/set-builder/build-set.ts:251-256`
- **Attribution:** introduced, in `15ec403` ("setlist-controller#14 build-set edit --key: native key folder first, Complex Pro pitch shift otherwise"). `git show 1dd4775:src/set-builder/build-set.ts` has no `shiftProblems`.
- **Real-world trigger:** editing `config/stem-map.json` or a custom stem map file to `"_unpitched": []` (for instance, adding the key as an empty placeholder or clearing it while editing the map) and running `build-set edit --key` on a song with no native folder. `stemMapParts` accepts `[]` and returns `unpitched: []`, `shiftProblems` treats any defined array as satisfied, and `writeSet` warps and transposes every stem, including `Click Track`, `Guide`, and `Drums`, with no error or warning. Capped at MEDIUM: the committed `config/stem-map.json` already populates `_unpitched` with 5 entries, so there is no plausible user path against the committed config today. Upgrade to HIGH if any custom stem map or saved recipe in use holds `"_unpitched": []` (check via `grep -rn '"_unpitched"\s*:\s*\[\s*\]' config/` and the sets output root).

**Evidence**
```ts
// A pitch shift needs the stem map's unpitched list: without it, every stem would shift, the click and the guide too.
function shiftProblems(songs: Song[], unpitched: string[] | undefined): string[] {
  if (unpitched !== undefined) return [];
  return [...new Set(songs.filter((song) => song.shift !== undefined).map((song) => song.title))].map(
    (title) => `The stem map marks no unpitched stems with "_unpitched", so a pitch shift of ${title} would shift its click and guide too.`,
  );
}
```

**Failure mode:** executed via `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 1`, exit 1:
```
FAIL [finding 1] empty _unpitched: [] must be refused on a pitch shift: editSet succeeded with _unpitched: [] and shifted Guide(warped=true,pitch=2), Click Track(warped=true,pitch=2)
```
When the stem map sets `"_unpitched": []`, `editSet` returns `ok: true` and writes `IsWarped="true"` and `PitchCoarse="2"` onto both `Guide` and `Click Track`.

**Recommended fix**
```diff
 function shiftProblems(songs: Song[], unpitched: string[] | undefined): string[] {
-  if (unpitched !== undefined) return [];
+  if (unpitched !== undefined && unpitched.length > 0) return [];
   return [...new Set(songs.filter((song) => song.shift !== undefined).map((song) => song.title))].map(
     (title) => `The stem map marks no unpitched stems with "_unpitched", so a pitch shift of ${title} would shift its click and guide too.`,
   );
 }
```

**Remediation brief**
- **Design intent:** a pitch shift must never run unless the stem map identifies at least one unpitched group or stem; otherwise the click track and vocal guide are pitch-shifted alongside pitched instruments. Non-shifted builds must still succeed whether `_unpitched` is omitted or empty, because `songs.filter((song) => song.shift !== undefined)` is empty when no song shifts.
- **Full surface:** `src/set-builder/build-set.ts:251-256`; add a regression test in `test/set-builder-edit-key.test.ts` beside the existing missing-`_unpitched` test (`test/set-builder-edit-key.test.ts:429-444`).
- **Must preserve:** non-shifted builds with `unpitched: undefined` or `unpitched: []` succeed (`test/set-builder.test.ts`, `test/set-builder-edit.test.ts`); shifted builds with a non-empty `unpitched` list continue to shift only pitched stems (`test/set-builder-edit-key.test.ts`); `stemMapParts` still accepts `"_unpitched": []` for non-shifted builds (`src/set-builder/recipe.ts:376-393`).
- **Do not touch:** `src/set-builder/recipe.ts:376-393` (`stemMapParts` should not reject `"_unpitched": []` on normal builds that never pitch-shift) and `config/stem-map.json` (Reviewed and Dismissed: `_unpitched` entries are settled with Nick).
- **Proof:** `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 1` exits 1 now and must exit 0 after.

### 2. `songFolderParts` leaves surrounding whitespace on `key`, so `nativeFolder` misses folders that `songKey` and `songNoteKey` accept : LOW
- **Location:** `src/set-builder/pads.ts:45-54` and `src/set-builder/edit-set.ts:371-384`
- **Attribution:** introduced, in `704346c` ("setlist-controller#14 code review: native key match on title, artist and BPM, one rule per test"). `git show 1dd4775:src/set-builder/pads.ts` had no `songFolderParts` and trimmed the key directly inside `songKey`; `704346c` extracted `songFolderParts` without trimming `key`, leaving `.trim()` only in `songKey`.
- **Real-world trigger:** Nick renames or downloads a song folder in Finder with a stray space next to the key hyphen, such as `Goodness of God-Victory- Bb -63.00bpm` or `Goodness of God-Victory-Bb -63.00bpm`. Every other set-builder path (`songKey`, `songNoteKey`, `--list`, `--plan`, `--pad`, `set-manifest.json`) trims the key token and accepts the folder as `Bb`, but `nativeFolder` passes the untrimmed `parts.key` / `other.key` to `sameKey`, which fails `isKey` and returns `false`. `build-set edit --key` then silently pitch-shifts the original folder with Complex Pro instead of playing the native library folder (and if the current folder itself has a space around its key, targeting its own key fails the self-match shortcut at `edit-set.ts:374`). Capped at LOW because standard MultiTracks exports have no spaces around hyphens, so triggering requires a hand-edited folder name.

**Evidence**
```ts
// src/set-builder/pads.ts:45-54
export function songFolderParts(folder: string): { name: string; key: string; bpm: string } | undefined {
  const [, name, key, bpm] = /^(.*)-([^-]+)-(\d+(?:\.\d+)?bpm)$/i.exec(folder) ?? [];
  return name === undefined || key === undefined || bpm === undefined ? undefined : { name, key, bpm };
}

export function songKey(folder: string): string | undefined {
  return songFolderParts(folder)?.key.trim() || undefined;
}
```

**Failure mode:** executed via `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 2`, exit 1:
```
FAIL [finding 2] nativeFolder must match a library folder with spaces around its key token: expected native folder Goodness of God-Victory- Bb -63.00bpm with no shift, got folder=Goodness of God-Victory-A-63.00bpm shift={"key":"Bb","semitones":1}
```

**Recommended fix**
```diff
 export function songFolderParts(folder: string): { name: string; key: string; bpm: string } | undefined {
-  const [, name, key, bpm] = /^(.*)-([^-]+)-(\d+(?:\.\d+)?bpm)$/i.exec(folder) ?? [];
-  return name === undefined || key === undefined || bpm === undefined ? undefined : { name, key, bpm };
+  const [, name, rawKey, bpm] = /^(.*)-([^-]+)-(\d+(?:\.\d+)?bpm)$/i.exec(folder) ?? [];
+  const key = rawKey?.trim();
+  return name === undefined || !key || bpm === undefined ? undefined : { name, key, bpm };
 }
 
 export function songKey(folder: string): string | undefined {
-  return songFolderParts(folder)?.key.trim() || undefined;
+  return songFolderParts(folder)?.key;
 }
```

**Remediation brief**
- **Design intent:** `songFolderParts` is the single parser shared by `songKey` and `nativeFolder` (`704346c`), so both must see the same trimmed key token and both must treat a whitespace-only key token (`Song- -72.00bpm`) as absent (`undefined`).
- **Full surface:** `src/set-builder/pads.ts:42-54` (update the doc comment at line 43 from "the key token as written" to "the key token, trimmed", plus the two function bodies). Callers verified via `git grep songFolderParts`: `src/set-builder/pads.ts:53` and `src/set-builder/edit-set.ts:372,379` (no change needed in `edit-set.ts` once `songFolderParts` trims `key`). Add a test in `test/set-builder-edit-key.test.ts`.
- **Must preserve:** `songKey` returns `undefined` for whitespace-only key tokens (`Song- -72.00bpm`), `No Key-72.00bpm`, and `A-72.00bpm`, and returns trimmed keys for `Song- Bb -72.00bpm` (`test/set-builder-pad.test.ts`, `test/set-builder-plan-folders.test.ts`, `test/set-builder-edit-key.test.ts`).
- **Do not touch:** `sameKey` and `isKey` in `src/set-builder/pads.ts:58-60,173-178` (`isKey` is also used by CLI flag validation where surrounding whitespace should remain rejected).
- **Proof:** `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 2` exits 1 now and must exit 0 after.

### 3. `planKey` misreports a folder whose key token is not a note name as having "no key before its BPM" : LOW
- **Location:** `src/set-builder/edit-set.ts:308-309`
- **Attribution:** introduced, in `15ec403` ("setlist-controller#14 build-set edit --key: native key folder first, Complex Pro pitch shift otherwise"). `git show 1dd4775:src/set-builder/edit-set.ts` has no `planKey`.
- **Real-world trigger:** Nick runs `build-set edit --key` on a song whose library folder has a non-note-name key token before its BPM (such as `Goodness of God-Victory-Gmaj-63.00bpm` or `Goodness of God-Victory-Flat-63.00bpm`; such songs build cleanly whenever no untyped pad reads their key). `songNoteKey` returns `{ ok: false, written: 'Gmaj' }`, yet `planKey` ignores `own.written` and prints `Goodness of God-Victory-Gmaj-63.00bpm: the folder name has no key before its BPM, so Goodness of God cannot change key.`, departing from the nearest in-repo precedent in `src/set-builder/pads.ts:141-144` and `src/set-builder/plan-folders.ts:68` (global rule `nearest-in-repo-precedent`). LOW: the edit still stops cleanly and leaves files untouched; only the error message misleads.

**Evidence**
```ts
// src/set-builder/edit-set.ts:308-309
const own = songNoteKey(song.folder);
if (!own.ok) return { ok: false, problems: [`${song.folder}: the folder name has no key before its BPM, so ${song.title} cannot change key.`] };
```

**Failure mode:** executed via `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 3`, exit 1:
```
FAIL [finding 3] planKey must report a non-note-name key token instead of saying the folder has no key: got misleading message: Goodness of God-Victory-Gmaj-63.00bpm: the folder name has no key before its BPM, so Goodness of God cannot change key.
```

**Recommended fix**
```diff
   const own = songNoteKey(song.folder);
-  if (!own.ok) return { ok: false, problems: [`${song.folder}: the folder name has no key before its BPM, so ${song.title} cannot change key.`] };
+  if (!own.ok) {
+    return {
+      ok: false,
+      problems: [
+        own.written === undefined
+          ? `${song.folder}: the folder name has no key before its BPM, so ${song.title} cannot change key.`
+          : `${song.folder}: the folder name's key, "${own.written}", is not a note name, so ${song.title} cannot change key.`,
+      ],
+    };
+  }
```

**Remediation brief**
- **Design intent:** `songNoteKey` specifically returns `written` on failure so callers distinguish a missing key token (`undefined`) from a present token that is not a note name (`"Gmaj"`), matching `src/set-builder/pads.ts:143-144`.
- **Full surface:** `src/set-builder/edit-set.ts:308-309` only; add a test in `test/set-builder-edit-key.test.ts`.
- **Must preserve:** the missing-key message when `own.written === undefined` stays byte-identical; `test/set-builder-edit-key.test.ts` and `test/build-set-skill-quotes.test.ts` stay green.
- **Do not touch:** `src/set-builder/pads.ts:68-71` (`songNoteKey` already returns the right shape).
- **Proof:** `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 3` exits 1 now and must exit 0 after.

### 4. Targeting an enharmonic twin of a folder's key with a typed pad prints contradictory key names in the summary : LOW
- **Location:** `src/set-builder/edit-set.ts:320-322`, `:333`, and `:349`
- **Attribution:** introduced, in `15ec403` and refactored in `704346c` (`git log --oneline -S'is now in' 1dd4775..HEAD`). `git show 1dd4775:src/set-builder/edit-set.ts` has no `planKey`.
- **Real-world trigger:** a set holds a song whose folder is named in `F#` (with a typed pad `--pad 1=D` before it), and Nick runs `build-set edit --key <song> Gb` (or requests `A#` when the library holds a native `Bb` folder). Because `sameKey('F#', 'Gb')` is `true`, the song stays in its `F#` folder unshifted and `set-manifest.json` writes `stemsKey: 'F#'`, while `padWarnings` interpolates the requested spelling `wanted` (`Gb`), printing two adjacent lines that disagree (`Song 2 is back in F#, its folder's own key.` followed by `The pad after song 1 keeps its own key, D, and Goodness of God is now in Gb.`). LOW: summary wording contradiction only; audio, pad, and manifest remain consistent.

**Evidence**
```ts
// src/set-builder/edit-set.ts:320-322
const padWarnings = typedPads(transitions, position, position === songs.length).map(
  ({ at, key }) => `The pad after song ${at} keeps its own key, ${key}, and ${song.title} is now in ${wanted}.`,
);
```

**Failure mode:** executed via `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 4`, exit 1:
```
FAIL [finding 4] enharmonic twin key with typed pad must not contradict the key the song stays in: manifest stemsKey=F#, warnings=["Song 2 is back in F#, its folder's own key.","The pad after song 1 keeps its own key, D, and Goodness of God is now in Gb."]
```

**Recommended fix**
```diff
-  const padWarnings = typedPads(transitions, position, position === songs.length).map(
-    ({ at, key }) => `The pad after song ${at} keeps its own key, ${key}, and ${song.title} is now in ${wanted}.`,
-  );
+  const padWarnings = (newKey: string) =>
+    typedPads(transitions, position, position === songs.length).map(
+      ({ at, key }) => `The pad after song ${at} keeps its own key, ${key}, and ${song.title} is now in ${newKey}.`,
+    );
 
   if (native.folder !== undefined && native.folder !== song.folder) {
     const nextSongs = songs.map((entry, index) => (index + 1 === position ? { ...kept, folder: native.folder!, title: songTitle(native.folder!) } : entry));
     const placed = { transitions, count: songs.length };
+    const nativeKey = songNoteKey(native.folder);
+    const actualKey = nativeKey.ok ? nativeKey.key : wanted;
     return {
       ok: true,
       songs: nextSongs,
       transitions: { ...transitions },
       untouched: everyOther(position),
       boundary: boundaryBefore(position, placed, placed),
-      warnings: [`Song ${position} is now ${native.folder}, the library's own ${wanted}.`, ...padWarnings],
+      warnings: [`Song ${position} is now ${native.folder}, the library's own ${actualKey}.`, ...padWarnings(actualKey)],
     };
   }
 
   const semitones = native.folder === song.folder ? 0 : shiftBetween(own.key, wanted, action.direction);
   const shift: Transposition | undefined = semitones === 0 ? undefined : { key: wanted, semitones };
   const nextSongs = songs.map((entry, index) => (index + 1 === position ? { ...kept, ...(shift === undefined ? {} : { shift }) } : entry));
   const warnings =
     shift === undefined
       ? [`Song ${position} is back in ${own.key}, its folder's own key.`]
       : [
           `Song ${position} is shifted ${semitones > 0 ? 'up' : 'down'} ${Math.abs(semitones)} ${Math.abs(semitones) === 1 ? 'semitone' : 'semitones'}, from ${own.key} to ${wanted}, on its pitched stems: the library has no ${song.title} in ${wanted}.`,
           ...(Math.abs(semitones) > MAX_NATURAL_SHIFT
             ? [`Song ${position} is shifted ${Math.abs(semitones)} semitones, which can sound unnatural. Check it in Live before the service.`]
             : []),
         ];
-  return { ok: true, songs: nextSongs, transitions: { ...transitions }, untouched: everyOther(), boundary: new Set(), warnings: [...warnings, ...padWarnings] };
+  return { ok: true, songs: nextSongs, transitions: { ...transitions }, untouched: everyOther(), boundary: new Set(), warnings: [...warnings, ...padWarnings(shift === undefined ? own.key : wanted)] };
```

**Remediation brief**
- **Design intent:** every summary warning line and `set-manifest.json`'s `stemsKey` should agree on the actual key the song lands in: the native folder's key on a native swap, `own.key` when unshifted, and `wanted` when pitch-shifted.
- **Full surface:** `src/set-builder/edit-set.ts:320-350`; add a test in `test/set-builder-edit-key.test.ts`.
- **Must preserve:** all existing `test/set-builder-edit-key.test.ts` warning assertions (when `wanted` matches the folder's spelling, every output line is unchanged) and `set-manifest.ts` `stemsKey` derivation.
- **Do not touch:** `src/set-builder/build-set.ts` (`Transposition` deliberately forbids `semitones === 0`; enharmonic respelling without shifting is out of scope).
- **Proof:** `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 4` exits 1 now and must exit 0 after.

### 5. Comment hygiene : LOW (aggregated)
- `src/set-builder/main.ts:944-946`: "each song with the bar it starts on, the tempo and meter it starts in and the transition after it, then a plan build's warnings" -> "each song with the bar it starts on, the tempo and meter it starts in, the transition after it and any pitch shift, then the build's or edit's warnings" (`summary` now renders `in <key> (up|down <n>)` and edit warnings).
- `src/set-builder/build-set.ts:189-190`: "then the audio files the songs would copy to one place." -> "then the audio files the songs would copy to one place, then a pitch shift with no `_unpitched` list in the stem map." (`readInputs` now appends `shiftProblems` at line 245).

## Needs Further Investigation

### A. Ableton Live 12 playback of warped Complex Pro clips (`warpForPitch`) is unverified in Live
`warpForPitch` (`src/set-builder/write-set.ts:96-122`) sets `IsWarped="true"`, `WarpMode="6"` (taken from the Live Object Model's `warp_mode` enum, assuming `.als` XML uses the same numbering), `PitchCoarse`, and writes `WarpMarkers` and `LoopStart`/`LoopEnd`/`OutMarker` in set-beat coordinates (so Song 2 at beat 274 gets its first warp marker at `BeatTime="274"` and `LoopStart="274"`, rather than clip-local `BeatTime="0"` and `LoopStart="0"`). This cannot be proved without Ableton Live 12. What confirms or kills it: Nick's planned check in Live 12 (`docs/HANDOFF-setlist-controller-12.md:9,33`), specifically testing a pitch-shifted song at **position 2 or later** (non-zero `CurrentStart`/`LoopStart`/`BeatTime`) AND one with an **overlap fade-out** (`setFade`), confirming that Live opens it with Complex Pro selected, stays in sync with the unwarped Click Track and Guide across tempo changes, and fades smoothly.

### B. Sandbox-blocked suites and `pnpm check:private`
In this sandboxed CLI review, localhost socket binds fail with `EPERM`, so 3 tests in `test/set-builder-edit-key.test.ts` (Eos cue relabelling and server `chartRevision` / `/api/charts` rig integration), socket-backed tests in `test/set-builder-edit.test.ts` / `test/set-builder-charts.test.ts` / `test/build-set-skill.test.ts`, and `pnpm check:private` (cannot read `~/.config/setlist-controller/private-terms.txt`) could not be executed. What confirms them: running `pnpm test`, `pnpm check:private --range origin/main..HEAD`, and `pnpm test:e2e` outside the sandbox before opening the PR (commit `704346c` and `docs/HANDOFF-setlist-controller-12.md:20` report them green on 2026-12-01).

## Reviewed and Dismissed
- **Pitch-shifted song overlapping into the next song (`cutOrRing` + `warpForPitch`, `src/set-builder/write-set.ts:76-81`):** verified by execution on `Grace` overlapping into `Goodness of God`; `warpForPitch` integrates over the stitched set tempo map, placing a warp marker on the handoff step (`248`) and landing `SecTime` at `157.9591836734694`, matching the unwarped `LoopEnd` to the last digit. Do not rewrite `warpForPitch` to use the song's own tempo map instead of the stitched set tempo map.
- **`padClip` copying a clip shape from a pitch-shifted song (`src/set-builder/write-set.ts:171-174`):** `placeClips` clones every clip via `copyClip` (`structuredClone`) before `warpForPitch`, so `holder.song.tracks[...].clips[0]` stays unwarped at pitch 0. Do not touch `padClip`.
- **Same song folder twice in one set with one position pitch-shifted (`src/set-builder/build-set.ts:227-231`):** `readInputs` clones `song` with `{ ...song, shift }` per position, `audioCopies` deduplicates identical `from -> to` copies, and `applyClipVolumes` keys by song span (`songNumber`), so one copy plays unshifted and the other shifted. Do not remove the `{ ...song, shift }` clone.
- **Clip gain (`SampleVolume`) and Planning Center chart (`chartKey`, `chartText`) preservation across `--key`:** verified by execution in `mktemp -d`; `warpForPitch` leaves `SampleVolume`, `CurrentStart`, and `RelativePath` untouched, so `applyClipVolumes` restores `0.77`, and `kept` (`src/set-builder/edit-set.ts:318`) preserves `chartKey` and `chartText` on both pitch shifts and native swaps.
- **Trailing pad (`--pad <last>`) on the last song during `--key`:** verified by execution; untyped trailing pad switches to `B.wav` on pitch shift and `Bb.wav` on native swap, and `typedPads(transitions, position, position === songs.length)` warns when keyed.
- **Keeping `SetRecipe.version` at `1` (`src/set-builder/recipe.ts:58,175`):** allows `build-set edit --key` to edit existing `version: 1` recipes built before #14; bumping and rejecting `1` would break existing built sets. Do not bump to `2` without keeping `1` readable.
- **`_unpitched` stem list choice in `config/stem-map.json:10`:** `["DRUMS", "GUIDE", "MT CLICK", "Shaker", "Aux Drums"]` was explicitly settled with Nick on 2026-12-01 (`docs/HANDOFF-setlist-controller-12.md:30`). Do not alter the list.
- **`songKey` and `stemMapShape` regression risk:** differential check against `1dd4775` passed 15/15 and 11/11 byte-identical.

## Minor / nits
- `src/set-builder/main.ts:363-365,391`: passing `--up --up` (or `--down --down`) prints `Give --up or --down, not both.` rather than saying the flag was given twice.
- `src/set-builder/edit-set.ts:380`: `same(other.bpm, parts.bpm)` compares the BPM token text (`63bpm` vs `63.00bpm` does not match, proved in scratch check), whereas comparing `Number.parseFloat(other.bpm) === Number.parseFloat(parts.bpm)` would match both spellings of the same tempo. MultiTracks exports always use two decimals (`63.00bpm`).
- `src/set-builder/edit-set.ts:342`: running `--key <song> <own-key>` on a song that was never pitch-shifted still rebuilds the set and prints `Song N is back in <key>, its folder's own key.`
- `test/set-builder-edit-key.test.ts`: no unit test covers Planning Center `chartKey`/`chartText` preservation across `--key` (native swap and pitch shift), clip-gain (`SampleVolume`) preservation across `--key`, or a trailing pad (`--pad <last>`) following `--key` (all three work in code; verified in scratch check).
- `test/set-builder-edit-key.test.ts:176-182`: the tempo-ramp test checks the marker beat positions `[0, 1, 2, 8]` and the post-ramp segment duration, not the interior ramp marker's `SecTime` at beat 1 (`10 + 2 * Math.log(1.5)`).

## Test quality
Tests added: 23 in `test/set-builder-edit-key.test.ts`; tests changed in body: 1 (`test/readme.test.ts`, adding `--down`, `--key`, `--up`). Base-checkout execution: not run (no `git worktree add` in non-Claude review); statically all 23 new tests fail to import at `1dd4775` (`warpForPitch`, `readStemMapParts`, `stemMapParts` do not exist there) and `test/readme.test.ts` fails on the 3 new flags. Tautology shapes found: 0 across all 24 tests (every test asserts real values from real execution, and the file header explicitly documents that Live playback is not covered, complying with `tests-state-a-rule`). Coverage gaps for the 4 confirmed findings (empty `_unpitched: []`, spaced key folder, non-note-name folder key, enharmonic twin + typed pad) are each paired with a red repro in `docs/reviews/setlist-controller-12/repro/review-1-findings.mts`.

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, all 7 non-socket set-builder/readme/skill-quote test files, and 20/23 tests in `test/set-builder-edit-key.test.ts` pass in the sandbox. Run full `pnpm test`, `pnpm build`, `pnpm check:private --range origin/main..HEAD`, and `pnpm test:e2e` outside the sandbox before opening the PR.
- **Commit hygiene:** 2 clean commits (`15ec403`, `704346c`), noreply author and committer. This review adds only `docs/reviews/setlist-controller-12/pre-pr-review-1.md` and `docs/reviews/setlist-controller-12/repro/review-1-findings.mts`.
- **Likely reviewer asks:** confirmation that Nick verified a pitch-shifted song (position 2+ and with overlap fade) in Ableton Live 12 (Needs Further Investigation A), and closing the empty `_unpitched: []` guard gap (finding 1).

## Verdict
**Ready with follow-ups** (zero CRITICAL or HIGH findings). Gate before opening the PR:
1. Nick completes the Ableton Live 12 playback check on a pitch-shifted song (Needs Further Investigation A).
2. Run the full unsandboxed checks (`pnpm test`, `pnpm check:private --range origin/main..HEAD`, `pnpm build`, `pnpm test:e2e`).
3. Recommended to remediate findings 1 through 5 (1 capped MEDIUM, 4 LOW) in one quick `/pr-review-remediate` pass before merge, or file findings 2 to 5 as follow-up tickets if Nick prefers to fix only finding 1 now.

## Remediation: 2026-12-01
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `4b464ca` an empty _unpitched list let a pitch shift move the click and guide | red→green: `node docs/reviews/setlist-controller-12/repro/review-1-findings.mts --finding 1`, and the new `it.each` case in `test/set-builder-edit-key.test.ts`; preserve suites `test/set-builder.test.ts`, `test/set-builder-edit.test.ts`, `test/set-builder-edit-key.test.ts` green | 0 | proved by execution |
| 2 (LOW) | not worked | n/a | n/a | deferred: LOW tail, Nick opts in |
| 3 (LOW) | not worked | n/a | n/a | deferred: LOW tail, Nick opts in |
| 4 (LOW) | not worked | n/a | n/a | deferred: LOW tail, Nick opts in |
| 5 (LOW) | not worked | n/a | n/a | deferred: LOW tail, Nick opts in |

### Known regressions, deferred
- None.

### Rework briefs
- None.
