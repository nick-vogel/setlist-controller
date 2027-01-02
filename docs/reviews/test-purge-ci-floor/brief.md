# Cut the tests that guard nothing, and the shard that holds CI up

No issue: this file is the brief, and the record of what was read.

## What should change, and why

The suite was thought to be slow, flaky and half junk. Thirty days of CI runs and local agent sessions say where that
holds and where it does not.

- **CI wall time sits on one shard.** `test/set-builder-edit-lights-skip.test.ts` has no recorded seconds. It weighs the
  median, under a second, and took 25 to 31 s in six CI runs, so its shard gets a full load besides and starts it late.
- **A `vi.waitFor` or an `expect.poll` gives up after 1 s.** The suite's own waits take 8 s. About 600 of the 652
  `vi.waitFor` calls name no limit.
- **Three tests guard nothing that another check does not hold.** The review found no others. Two earlier clean-ups, on 15
  December and from 27 to 30 December, had already cut many.

## How we know it works

- [ ] The recorded seconds cover every file that CI's shards run.
- [ ] A file with no recorded seconds weighs as one of the slowest tenth, in the split and in a shard's order.
- [ ] A `vi.waitFor` or an `expect.poll` with no limit of its own waits 8 s. One that names a limit keeps it.
- [ ] No test sets a shorter timeout of its own that would end it before such a wait does.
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

**Local agent sessions, the same 30 days.** 629 session files hold 343 failing results that name at least one test still in
the suite. One result can name many tests. Small agents sorted the results by the text around each one, and the unclear ones
were read again by hand, so the counts are an estimate. A failure whose output was never printed is not in them.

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
waits, and unmutes it on the landing". The 175 results of a deliberate break or a new test name another 446 tests, in 74
files with that one, so those are known to be able to fail. Most are in the spoken cues, Eos, ATEM, bar seek, timeline step,
cue clip, jump and count-in files.

**The review of every test file.** Small agents read all 171 test files and the 29 browser specs, and proposed 19 cuts. Each
was checked against the code, its history or a mutation, and three tests went.

| Test that went | What holds the same thing |
| --- | --- |
| `set-manifest.test.ts`, `parseBeatsPerBar` returns null | The table above it, with inputs of the same kinds |
| `contract-imports.test.ts`, the controller imports two constants | With its own, other values in their place, nine playback tests fail |
| `stage-status.test.ts`, the Reconnecting colours | `testing.md` rule 2. `e2e/stage-status.spec.ts` reads the line's drawn colours, though no longer that the banner has the same |

The browser specs run by hand, not in CI.

Proposals that did not hold, and why each was checked:

- `cue-clip-names.test.ts`, the read that waits when the server closes, was called unable to fail. It fails when the read's
  timer is left running.
- `timeline.test.ts`, the gap before a song in another meter, was called a repeat. `4d2c6a4d` put it back on purpose.
- `eos-recording-scripts.test.ts`, `--wrap` stops on a rejected park, was called a repeat. It alone fails when that one park
  skips its check.
- `timeline.test.ts`, distinct styles, and `stage-status.test.ts`, one line tall, pin stylesheet values, which rule 2 bars.
  They alone hold the look of a skipped section the playhead is in, and that a long name is cut short. They stay until a
  browser spec holds those.
- The repeats in the slide timing, fade and ATEM recording tests guard a live service and can fail.

The stylesheet checks in six more files stay too. They hold contrast ratios, and that a long press on Stop or Pause does not
scroll.

## The shard weights, in a replay

Each row replays six green CI runs of 1 January through `planShards`, four workers to a shard, and takes the longest
shard's tests. It is a model: it leaves out each job's set-up, and a file's seconds differ from run to run. CI's own longest
shard took longer than the last rows say (below), so the gain they show is a ceiling.

The recorded seconds in this branch come from CI run 53104720278.

| Recorded seconds | A file with none weighs | Longest shard, mean of 6 |
| --- | --- | --- |
| As on `main` | the median | 53.7 s |
| As on `main` | the 90th percentile | 31.6 s |
| From the next of the six runs, each run replayed once | (every file has some) | 30.9 s |
| Each run's own, the best this split can do | (every file has some) | 30.4 s |

## CI before and after

Wall time runs from the first job's creation to the last job's end. "Before" is the 17 green runs from 31 December 22:50 UTC
to 1 January. "After" is this branch's 4 runs (53222887176, 53222972558, 53223192177 and 53225398935).

| | Before (n=17) | After (n=4) |
| --- | --- | --- |
| Wall time | median 88 s, 76 to 121 s | median 67.5 s, 64 to 76 s |
| Slowest shard's test step | median 58 s, always shard 6 | median 39.5 s, 37 to 42 s |
| Seconds of all the shards' test files | median 628 s, 578 to 660 s (6 of the 17 runs) | median 592 s, 571 to 597 s |

CI runs 4,097 tests on this branch, skipped ones included, so 4,100 without the three cuts.

The likely cause of the gain is the even split, and not the cuts, which are three fast tests. That is inferred: the runs
before come from branches that did not all hold #461 to #465 yet, and those changed tests too. The slowest shard is still
what ends last in most runs. The contract suite is close behind, at 33 to 35 s, since it runs on a real clock. The rest of
the wall time is each job's set-up, its wait for a runner, and the final check job.
