# Start each CI shard's longest test file first

No issue: this file is the brief.

## What should change, and why

CI has no record of past results, so Vitest starts the largest test file of a shard first, by bytes. A small slow file can
start last and finish alone. In run 52892655550 `test/set-builder-edit-lights.test.ts` finished 14 s after every other file
of its shard. The recorded seconds are also out of date: they give that file 8.5 s, and it now takes about 25 s.

Each shard should start its files by their recorded seconds, longest first, from fresh recorded seconds.

## How we know it works

- [ ] Given a shard, when it starts, then its files run by recorded seconds, longest first.
- [ ] When a file has no recorded seconds, it starts among the files of median length.
- [ ] When no file of the suite has recorded seconds, as in the skill suite, Vitest's own order stays.
- [ ] Given all the shards, every file runs exactly once.
- [ ] A run with no shard, as on a Mac, starts its files in the order it does today.
- [ ] `test/shard-timings.json` holds the seconds of one recent green CI run.

## What must stay true

- No change in `src`, in the CI workflow, or in what any test asserts. Four tests in `test/cue-clip-names.test.ts` wait for
  a message they read too early, which failed this branch's first CI run and a run before it.
- The number of shards stays six, and the rule that splits the files over them stays as it is.
- A gain is stated as a replay of past runs, not as a trial on CI.

## Risk

Low. Test order and recorded test times only. A test that passed only because of the old order could fail.
