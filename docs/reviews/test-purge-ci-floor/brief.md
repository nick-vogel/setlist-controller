# Cut the tests that guard nothing, and the shard that holds CI up

No issue: this file is the brief, and the record of what was read.

## What should change, and why

The suite was thought to be slow, flaky and half junk. Thirty days of CI runs and local agent sessions say where that
holds and where it does not.

- **CI wall time sits on one shard.** `test/set-builder-edit-lights-skip.test.ts` has no recorded seconds. It weighs the
  median, under a second, and took 25 to 31 s in six CI runs, so its shard gets a full load besides and starts it late.
- **A `vi.waitFor` gives up after 1 s.** The suite's own waits take 8 s. About 600 of the 652 calls name no limit.
- **Six tests guard nothing that another check does not hold.** The cuts of 15 and 27 to 30 December took the rest.

## How we know it works

- [ ] The recorded seconds cover every file that CI's shards run.
- [ ] A file with no recorded seconds weighs as one of the slowest tenth, in the split and in a shard's order.
- [ ] A `vi.waitFor` with no limit of its own waits 8 s. One that names a limit keeps it.
- [ ] For each test that goes, a check that stays fails for the same mistake, or the test pinned a stylesheet value, which
  `.claude/rules/testing.md` rule 2 bars.
- [ ] CI's wall time is lower than before, as measured on this branch's own runs.

## What must stay true

- No change in `src`, `web` or the CI workflow.
- Tests of PINs and roles, playback timing, MIDI and audio output and stage control stay, unless shown unable to fail.
- The six shards, and the rule that gives each file in turn to the lightest shard, stay.

## Risk

Low. Tests and recorded test times only. A waiting test that fails now takes up to 8 s to say so, where it took 1 s.

## What the record shows

**CI, 2 December to 1 January.** 367 runs started a job. 16 of them had a failed job, one of which passed on a rerun of the same
commit. None of the failures led to a fix in the app.

| Cause | Runs |
| --- | --- |
| Three tests needed `say` or `afconvert`, which Linux lacks, until `dafb744e` skipped them there | 8 (one also had a flake) |
| A test that looked too early or waited too briefly | 8 |

One more run failed before it started a job, on a workflow file GitHub refused. The 27 runs after #453 merged (31 December,
20:56 UTC) have no failure.

**Local agent sessions, the same 30 days.** 629 session files hold 343 failing results that name a test still in the suite.
Small agents sorted them by the text around each one, and the unclear ones were read again by hand. A failure whose output
was never printed is not in this count.

| What the failure was | Results |
| --- | --- |
| The source was broken on purpose, to see the test fail | 110 |
| A flake, or a busy Mac | 76 |
| The text does not say | 66 |
| A new test, red before its code | 65 |
| The behaviour changed on purpose | 19 |
| A missing tool or folder | 6 |
| An unexpected failure that led to a fix in the source | 1 |

**Good tests.** The one unexpected catch is `test/guide-mute.test.ts`, "keeps the guide muted while a jump out of the loop
waits, and unmutes it on the landing". Another 446 tests, in 74 files with it, failed when the code they guard was broken or
not yet written, so they are known to be able to fail. Most are in the spoken cues, Eos, ATEM, bar seek, timeline step,
cue clip, jump and count-in files.

**The review of every test file.** Small agents read all 171 test files and the 29 browser specs, and proposed 19 cuts. Each
was checked against the code, its history or a mutation, and six tests went.

| Test that went | What holds the same thing |
| --- | --- |
| `timeline.test.ts`, distinct styles in CSS | Rule 2. `e2e/timeline.spec.ts` reads the drawn styles |
| `stage-status.test.ts`, one line tall | Rule 2. `e2e/stage-status.spec.ts` measures the drawn line |
| `stage-status.test.ts`, the Reconnecting colours | Rule 2. `e2e/stage-status.spec.ts` reads the drawn colours |
| `set-manifest.test.ts`, `parseBeatsPerBar` returns null | The table above it, with the same inputs |
| `eos-recording-scripts.test.ts`, `--wrap` stops on a rejected park | With the rejection ignored, three tests that stay fail |
| `contract-imports.test.ts`, the controller imports two constants | With its own values in their place, nine playback tests fail |

The browser specs run by hand, not in CI.

Two proposals show why each was checked. A test called unable to fail (`cue-clip-names.test.ts`, the read that waits when the
server closes) fails when the read's timer is left running. A test called a repeat (`timeline.test.ts`, the gap before a song
in another meter) was put back on purpose in `4d2c6a4d`. Both stay. So do the repeats in the slide timing, fade and ATEM
recording tests, which guard a live service and can fail.

## The shard weights, in a replay

Each row replays six green CI runs of 1 January through `planShards`, four workers to a shard, and takes the longest
shard's tests. It is a model: it leaves out each job's set-up, and a file's seconds differ from run to run.

| Recorded seconds | A file with none weighs | Longest shard, mean of 6 |
| --- | --- | --- |
| As on `main` | the median | 53.7 s |
| As on `main` | the 90th percentile | 31.6 s |
| From another of the six runs | (every file has some) | 30.9 s |
| Each run's own, the best this split can do | (every file has some) | 30.4 s |

## CI before and after

Wall time runs from the first job's creation to the last job's end.

| | Before: 17 green runs, 31 December 22:50 to 1 January | After: this branch, 2 runs |
| --- | --- | --- |
| Wall time | median 88 s, 76 to 121 s | 68 s and 64 s |
| Slowest shard's test step | median 58 s, always shard 6 | 42 s and 38 s |
| Seconds of all the shards' test files | median 628 s, 578 to 660 s, in 6 of those runs | 588 s and 596 s |
| Tests CI runs | 4,100 | 4,094 |

Two runs are a direction, not a median. The seconds of all the files are inside what runs differ by, so the gain is the
split and not the cuts. What holds CI up now is the slowest shard and the contract suite, which runs on Live's own clock for
about 33 s.
