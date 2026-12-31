# Pre-PR review: setlist-controller clone set audio (adversarial)

**Branch:** `clone-set-audio` vs `origin/main` (merge-base `9c2e4cb1f313abb57c23cec2154bb9041ca597c7`, “Merge pull request #288 … jump-grid-across-audio-tail-122”)
**Reviewed at:** HEAD `c9476bf3e790b2fbed34e4aae0728a029a763239` (“Fail on two files bound for one place instead of replacing the first”), 0 uncommitted and 0 untracked files at start, 3 files total, +350 / -15
**Files:** `docs/reviews/clone-set-audio/brief.md` +37, `src/set-builder/audio.ts` +88 / -15, `test/set-builder-clone.test.ts` +225
**Reviewed against:** `docs/reviews/clone-set-audio/brief.md` (no issue), `AGENTS.md`, `public-repository`, `testing`, `whole-surface-of-a-change`, `test-every-fallback-path`, `tests-can-go-red`
**Date:** 2026-12-31
**Reviewer:** GPT-6.3 Astra (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Checkout and scope | Checked origin, project instructions, review source, merge-base, commit objects, diff and initial status | Correct branch, clean start, brief only |
| Branch suite | `pnpm test` on macOS, Node v26.3.0, non-root | 156 files passed, 3,609 tests passed, 6 skipped |
| Focused suite | `pnpm exec vitest run test/set-builder-clone.test.ts test/set-builder-edit-failures.test.ts --maxWorkers=1` | 30 passed |
| Base comparison | Loaded the merge-base audio module from a temporary folder with imports pointed back to the unchanged sibling modules. Ran the same collision and error probes | Both link replacements reproduced on base. Base kept the first file in both ordering cases and named the unreadable stem |
| 1. Link over link | Existing destination, two APFS-equivalent names and a full build from a temporary copy of the song fixture | Broke, #1 |
| 2. First claimant across batches | Link before a plain file, then interleaved plain files under two spellings of the same folder | Broke, #2 |
| 3. Unreadable stem in a multiline path | Denied read access below a directory with a line feed | Broke, #3 |
| 4. Concurrent writers | Ten pairs of simultaneous plain-file copies to the same path | Held, exactly one success per pair and its bytes survived |
| 5. Recursive carry | Compared bytes, modes and whole-second mtimes for seven names including hidden, Unicode, shell punctuation and option-like names. Included an empty directory and dangling link | Held |
| 6. Pad and analysis routing | Repeated a pad with an analysis file, then renamed a WAV with its analysis file | Held, one pad without analysis, both renamed files matched source metadata and bytes |
| 7. Batch boundaries | Copied 201 Unicode filenames through four 190-character path components and read each result | Held |
| 8. Clone identity | Ran the build and spoken-cue edit clone ID comparisons in `test/set-builder-clone.test.ts:55-77` | Held, source and destination IDs matched |
| 9. Locked source and partial failure | Ran the replacement, unreadable batch, cleanup and normal CLI error tests at `test/set-builder-clone.test.ts:79-96,157-170` | Held |
| 10. Missing source after a valid stem | Called `replaceFolder` with a real set and a missing second stem | Held, ENOENT named the stem, original bytes survived, no staging folder |
| 11. Off-Mac copy routing | Traced both file lists, the platform guard and the recursive walker | Cleared by code inspection. No Linux runtime exercised |
| 12. Backup, project info and shell boundaries | Traced callers and checked the two unchanged copies, command arguments and retry tests | Cleared |

**Overall:** A build can succeed with two different linked stems playing the same audio. The branch also changes which file survives a rejected copy and can lose the filename from a read error. Resolve the silent replacement before merge.

## Confirmed Issues

### 1. Two linked stems can silently play the same audio — MEDIUM

- **Location:** `src/set-builder/audio.ts:55-74,83-96,141-148`
- **Attribution:** Pre-existing, untouched. The brief explicitly promises refusal on occupied paths. The merge-base at lines 77-86 used the same copy options and copied links through `fs.cp`. Both link probes also returned success with the second target on that version. The history search for `await cp(from, to, COPY)` points to HEAD, which still delegates these collisions to that operation.
- **Real-world trigger:** A Live song refers to different linked stems in separate subfolders. Flattening puts both under one song title. On the tested case-insensitive APFS disk, `STRASSE.wav` and `Straße.wav` identify one destination while the builder's check admits both. This requires an unusual pair of linked names, but the normal build accepted the song and published wrong audio.

**Evidence**

```ts
const free = !claimed.has(onDisk(to)) && !(await isThere(to));
claimed.add(onDisk(to));
const clone = process.platform === 'darwin' && free && basename(from) === basename(to) && (await isPlainFile(from));
(clone ? clones : others).push({ from, to });
```

**Failure mode**  
Both links reach the fallback. The second replaces the first link without an error. The full build returned `ok: true`. Reading the drum and bass paths each returned `Bass`. The same operation replaced an existing link even with identical spelling.

**Recommended fix**  
Reject occupied fallback destinations at the point of writing, including dangling links. Check the actual directory entry after earlier writes, treating only ENOENT as absence. On Mac, create a source link exclusively with its target resolved relative to the source parent, so a competing link cannot be removed. Keep the Linux copy route and guard it against an existing link. Add both link cases to the collision tests.

**Remediation brief**

- **Design intent:** The builder flattens each song's audio into one folder. The path recorded in each clip must still identify its own source. The disk has the final say on whether two names coincide. A failed copy must leave the first entry intact and stop publication.
- **Full surface:** Change the shared fallback in `src/set-builder/audio.ts:83-101` and extend `test/set-builder-clone.test.ts:100-144,172-182`. Check the mapping and validation at `audio.ts:29-74`, callers at `audio.ts:141-156,184-197`, `build-set.ts:177,197-205,410` and `remake-cues.ts:62-72` under `src/set-builder/`. An early name check alone misses the executed case.
- **Must preserve:** Relative links must still resolve to their source, ordinary files must still clone, pads must deduplicate, and errors must reach both cleanup paths at `build-set.ts:209-218,442-455`. If inspecting or creating a link fails, propagate the error without removing the occupant or retrying over it. Keep the clone and edit-failure suites green.
- **Do not touch:** The backup retry and project-info copy in check 12.
- **Proof:** Run from the repo root on case-insensitive APFS. Each fails now and should pass after the fix.

```bash
node docs/reviews/clone-set-audio/repro/build-links.mjs
node docs/reviews/clone-set-audio/repro/collision.mjs links
node docs/reviews/clone-set-audio/repro/collision.mjs existing
```

### 2. A rejected batch can leave the second file in the first file's place — LOW

- **Location:** `src/set-builder/audio.ts:83-96`
- **Attribution:** Introduced. The merge-base loop at lines 83-87 copied in encounter order. Both probes kept the first file there. The history search for `Map.groupBy(clones` points to HEAD.
- **Real-world trigger:** The same APFS naming overlap as #1, with a link first and a plain stem second. An earlier unrelated file can also move a later plain file forward when song folders differ in case. The build rejects and normally removes the partial project, limiting the observable impact to the copy contract.

**Evidence**

```ts
for (const [folder, inFolder] of Map.groupBy(clones, ({ to }) => dirname(to))) await cloneFiles(inFolder.map(({ from }) => from), folder);
for (const { from, to } of others) await cp(from, to, COPY);
```

**Failure mode**  
The mixed case returned EEXIST with the second file's bytes and no link. With an intro in `Songs/X`, a first stem in `Songs/x` and a second stem in `Songs/X`, grouping copied the second stem first. The error was ERR_FS_CP_EEXIST and the second bytes survived. The base retained the first bytes in both cases.

**Recommended fix**  
Batch only consecutive cloneable entries in the same destination folder. Flush the pending batch before a fallback, a folder change or the end of the list. Apply #1's occupancy check after flushing. Let the disk reject aliases within a batch.

**Remediation brief**

- **Design intent:** Preserve the order of the input list even across names the in-memory key distinguishes and the disk equates. An occupied destination fails after the first write succeeds.
- **Full surface:** Change `src/set-builder/audio.ts:83-96`, retain the batch controls at lines 111-124 and verify the producers at lines 141-156 and 190-197. Add the combined cases to `test/set-builder-clone.test.ts:111-144`. The normal build and cue edit consume this through `src/set-builder/build-set.ts:198-204` and `src/set-builder/remake-cues.ts:64`.
- **Must preserve:** Keep renamed copies, link targets, no-overwrite errors, 100-file limit, locked-file cleanup and the Linux path. A failed flush must still unlock its partial copies, report the original failure and stop before executing later entries. Keep the clone and edit-failure suites green.
- **Do not touch:** Pad deduplication or analysis naming from check 6. Keep the metadata and batching behavior from checks 5 and 7.
- **Proof:** Run both on case-insensitive APFS.

```bash
node docs/reviews/clone-set-audio/repro/collision.mjs mixed
node docs/reviews/clone-set-audio/repro/collision.mjs folders
```

### 3. A newline in the library path hides the unreadable stem and its error — LOW

- **Location:** `src/set-builder/audio.ts:115-123,131-135`
- **Attribution:** Introduced. The base error included the full filename and permission failure across two lines. The history search for `stderr?.split(` leads to `1ce5b665` (“Clone the audio of a built set on a Mac instead of copying it”). The branch loses the diagnostic after the first line feed.
- **Real-world trigger:** An unreadable file under a library directory with a literal line feed in its name. This unusual directory name is accepted by the filesystem. The build still stops.

**Evidence**

```ts
const line = stderr?.split('\n')[0];
if (line) return new Error(line);
```

**Failure mode**  
The error ended at `Library`. Both `Bass.wav` and the reason for the failure fell on the discarded line.

**Recommended fix**  
Pass the batch's paths into the diagnostic formatter. Escape line breaks inside known paths before selecting the first diagnostic, including destination paths. Keep ordinary messages unchanged and avoid printing the full command.

**Remediation brief**

- **Design intent:** One short diagnostic should identify the failed file and explain the error without listing unrelated stems. An embedded newline in a name belongs to the path.
- **Full surface:** Change `src/set-builder/audio.ts:115-135`, extend `test/set-builder-clone.test.ts:157-170` and verify both CLI handlers at `src/set-builder/main.ts:361,712`. The formatter serves builds, pads and carry-over.
- **Must preserve:** Keep silent exit 1 mapped to ERR_FS_CP_EEXIST, signal and spawn-error reporting, and cleanup before rethrow. If no known path matches, retain the first available diagnostic. Keep unrelated filenames out of the message.
- **Do not touch:** The command execution and backup paths in check 12.
- **Proof:** Run as a non-root user on macOS.

```bash
node docs/reviews/clone-set-audio/repro/unreadable.mjs
```

## Reviewed and Dismissed

- held: 4. Ten simultaneous plain-file races each left the successful writer's bytes.
- held: 5. Recursive carry preserved the tested modes, bytes, times, names, empty folder and dangling link.
- held: 6. Repeated pad paths produced one file without analysis. A renamed WAV and its analysis kept their contents and metadata.
- held: 7. All 201 files under the long prefix arrived with the correct bytes.
- held: 8. The Mac clone ID tests passed for the build and cue edit.
- held: 9. The locked source, failed batch, cleanup and ordinary unreadable-file tests passed.
- held: 10. A missing stem after a valid one surfaced ENOENT and left the previous set alone.
- cleared: 11. `src/set-builder/audio.ts:92-96,190-197` routes every non-Darwin file through the existing copy operation. Linux execution remains unverified here.
- cleared: 12. `src/set-builder/audio.ts:103-122,174-179,201-214` uses direct executable paths and bounded argument arrays. Project info and the backup retry retain their original calls.

## Verdict

One MEDIUM merge blocker (#1) and two LOW follow-ups (#2 and #3). Zero CRITICAL and zero HIGH. Hold the merge until a link collision rejects without replacing the first link and the full build can no longer publish two paths to the wrong stem.

## Remediation — 2026-12-31
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `4012727e` Pre-PR review 1 finding 1: two linked stems could silently play the same audio | red→green on macOS: `node docs/reviews/clone-set-audio/repro/build-links.mjs`, `collision.mjs links`, `collision.mjs existing`, and `pnpm exec vitest run test/set-builder-clone.test.ts`. `pnpm test`: 156 files and 3,614 tests passed, 6 skipped. Typecheck and lint passed | 2 in `audio.ts` (why `fs.cp` is not enough for a link, where the error code comes from), 2 in the test | proved by execution |
| 2 (LOW) | — skipped | `collision.mjs mixed` and `folders` still fail | — | deferred: LOW, out of the fix brief |
| 3 (LOW) | — skipped | — | — | deferred: LOW, out of the fix brief |

The Linux route (the place check, then `fs.cp`) was not run on Linux. The late-link test covers the Mac route only: on
Linux `fs.cp` can still replace a link that another process makes after the check.

## Approach decisions
- A file already at a copy's place: `copyOne` checks the entry with `lstat` right before it writes, and only ENOENT counts as free. It fails with `ERR_FS_CP_EEXIST`, the code `cloneFiles` already gave a file in the way.
- A link on a Mac: made with `symlink`, which fails on any entry, in the way `copyCues` writes with `wx`. Linux keeps `fs.cp`, as the brief asks.
