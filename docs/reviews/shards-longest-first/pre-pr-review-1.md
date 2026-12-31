# Pre-PR review: setlist-controller Start each shard's longest file first (adversarial)

**Branch:** `shards-longest-first` vs `origin/main` (merge-base `9c2e4cb1f313abb57c23cec2154bb9041ca597c7`, Merge pull request #288 from Aschenbath/fix/jump-grid-across-audio-tail-122)
**Reviewed at:** HEAD `f84f4901f8c9a597e58a5be28dbe62f015ddfe68` (Weigh a new test file by the whole suite's median in a shard's order too), clean tree at start, 6 files total, +273 / -151
**Reviewed against:** `docs/reviews/shards-longest-first/brief.md` (no issue), `AGENTS.md`, `testing`, `public-repository` and the global review rules
**Date:** 2026-12-31
**Reviewer:** GPT-6.3 Astra (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Checkout and scope | Checked origin, repository instructions, review source, merge-base and status. Read the diff and searched callers. | The brief (+31), cue-clip-names.test.ts (+8/-2), shard-plan.test.ts (+66/-1), shard-plan.ts (+12/-6), shard-sequencer.ts (+20/-6) and shard-timings.json (+136/-136). No change to application code or CI. |
| Local suite | `pnpm test` | First run had 3 failures in 2 unchanged ProPresenter files, 3,593 passes and 6 skips. The errors included 8 s snapshot waits and directory cleanup failures. |
| Failure isolation | `pnpm test test/propresenter.test.ts test/propresenter-pause.test.ts test/cue-clip-names.test.ts test/shard-plan.test.ts --maxWorkers=1` | All 102 passed. |
| Full retry | `pnpm test` | 155 files passed, 3,596 tests passed and 6 skipped. The initial failures did not recur. |
| Runner contract | Checked [Vitest sequencing](https://vitest.dev/config/sequence#sequence-sequencer) and the installed runner's call order. | Sharding receives the full list before sorting receives the selected files. |
| 1. Diverging job inputs | Asked six sequencers concurrently to shard rotated and reversed lists of the same 155 paths. Compared assignments with the base planner using the refreshed times and checked descending weights and stable ties. | Held. Counts 19, 28, 27, 27, 27, 27. Every path once. |
| 2. Timing provenance | Checked [run 52895993641](https://github.com/nick-vogel/setlist-controller/actions/runs/52895993641), downloaded its six timing artifacts and merged them in memory. Compared the bytes and the default suite's paths. | Held. Successful run on 2026-12-31, 155 distinct paths, exact match. |
| 3. Obsolete timing rows | Renamed two paths in memory, keeping the checked-in seconds constant across both revisions. Compared six-way assignments with and without the two old rows. | Broke. HEAD moved 74 of 155 paths. Base moved zero. |
| 4. No times in the selected suite | Sharded the three skill paths two ways and compared each order with BaseSequencer and the assignments with the base planner. | Held. Two files and one file, same order. |
| 5. Local cache | Compared an unsharded run against BaseSequencer on 155 specifications with cached durations, a prior failure and no timing file. | Held. Identical order. |
| 6. Bad timing input | Tried an absent file and truncated JSON at a scratch root. | Held. The sharded read surfaced ENOENT and SyntaxError respectively. |
| 7. Empty inputs | Sent an empty map with equal weights, then an empty list, through shard and sort. | Held. Order preserved and empty list returned. |
| 8. Missing and equal weights | Mixed zero, decimal seconds, a Unicode path and a new path on two shards. | Held. The new path tied with the 0.9 s median, ahead of 0.1 s and zero. |
| 9. Regression sensitivity | Ran the four new sequencing tests with base modules substituted by a temporary test transform, then with HEAD. Disabled the module cache for the HEAD comparison after a first attempt reused base transforms. | Held. Four assertion failures on base and four passes on HEAD. |
| 10. Late track names | Delayed the fake Live track-names reply 200 ms for the four affected tests. | Held. All four failed on base and passed on HEAD. |
| 11. Missing loss record | Suppressed the fake Live loss record while keeping the packet drop. | Held. All four waits failed on the missing record. |
| 12. Boundaries of the change | Checked the workflow matrix, the original cue expectations, performance claims and the write path for timing files. | Cleared. Six shards, original behavioral checks retained, no speedup claimed. No concurrent writer in the CI checkout. |

**Overall:** The six jobs agree on the current suite and the timing artifacts match. The split changes when a new path and obsolete timings coexist. This is a replay of file assignments, with no measured change in CI duration.

## Confirmed Issues

### 1. Removed files still count toward the median used to split the suite (LOW)

- **Location:** `test/shard-plan.ts:10-12,26-33`, `test/shard-sequencer.ts:9-13,19-23`.
- **Attribution:** Introduced. `git show 9c2e4cb1:test/shard-plan.ts` line 11 collected recorded values only for paths in the input. `git log --oneline --reverse -S'Object.values(seconds)' 9c2e4cb1..HEAD` identifies `f84f4901` (Weigh a new test file by the whole suite's median in a shard's order too).
- **Real-world trigger:** A contributor renames two tests before the next timing refresh. CI discovers both new names while the timing file still contains the old ones. This changes scheduling only. No file disappeared or ran twice.

**Evidence**

```ts
const weight = weigh(seconds);
const recorded = Object.values(seconds).sort((a, b) => a - b);
```

**Failure mode**

The helper has no list of active files. Renaming `test/atem.test.ts` and `test/bar-seek.test.ts` in the input leaves 153 matching rows with an upper median of 0.4 s. Counting the obsolete rows gives 0.5 s. The renamed files go to shards 4 and 5 with the obsolete rows, and 2 and 3 without them. Holding the new timing data constant isolates the change to the splitting rule protected by brief line 26.

**Recommended fix**

Calculate the upper median from recorded paths in the full input to `shard`, before selecting one job's files. Give the planner and that job's subsequent sort the same weight function. Keep the standalone planner able to compute weights directly from its input. Retain the current timing-table fallback for direct calls to sort without a preceding shard call.

**Remediation brief**

- **Design intent:** The split assigns the longest remaining file to the lightest shard. A newly discovered file gets the same estimated duration for placement and start order. A path absent from the run has no vote in that estimate.
- **Full surface:** Restore the input restriction at `test/shard-plan.ts:10-12,26-33`. Carry the weight function from `test/shard-sequencer.ts:9-13` into `sort` at lines 19-23 for that selection only. Recompute on each new shard input. Add a fixed stale-row example at `test/shard-plan.test.ts:39-46` and pass a complete suite through shard then sort at lines 124-140. The latter needs an active median distinct from both the shard median and the stale table median.
- **Must preserve:** Keep integer milliseconds, the upper median for even counts, zero for no matching records, path tie-breaking, the fewer-files rule and one assignment per file. Preserve the stable order for ties and unrecorded suites, the unsharded early return and the direct-sort cases at `test/shard-plan.test.ts:109-128`. A failed read or parse must still fail the job without reusing weights from another selection. Checks 4-8 above cover the boundaries.
- **Do not touch:** The verified timing data and its generator (check 2), cue behavior and waits (checks 10-11), application code, or the six-job workflow (check 12).
- **Proof:** Run `node docs/reviews/shards-longest-first/repro/renamed-files.mjs` from the repository root. HEAD fails with `74 !== 0`. The same probe using the merge-base planner passes. Require zero movements and rerun `pnpm test test/shard-plan.test.ts`.

## Reviewed and Dismissed

- held: 1. Six differently ordered inputs produced one complete partition, with descending seconds inside each shard and stable ties.
- held: 2. All six artifacts from one successful CI run reproduced the committed file byte for byte.
- held: 4. The two skill shards retained their previous membership and Vitest order.
- held: 5. Local ordering matched the built-in sequencer with cached results and no timing file.
- held: 6. Missing and malformed timing files failed explicitly.
- held: 7. Empty timing data and an empty selection preserved their inputs.
- held: 8. With no obsolete rows, an unknown path took the median among active timings, with zero treated as a recording.
- held: 9. All four new sequencing checks caught the old ordering.
- held: 10. Delaying the reply reproduced all four old failures and passed with the new waits.
- held: 11. The waits still rejected a missing loss record in all four tests.
- cleared: 12. `.github/workflows/ci.yml:37-58` keeps six isolated checkouts and writes new timings under `dist`. `test/cue-clip-names.test.ts:209-270` preserves the outcome checks. The brief at lines 7-11 describes prior timings only.

## Verdict

One LOW follow-up, zero MEDIUM, HIGH or CRITICAL breaks. No adversarial merge blocker.
