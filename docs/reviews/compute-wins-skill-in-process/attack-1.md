# Attack 1

- Branch `compute-wins-skill-in-process`
- HEAD `072023c2d1880d1429e521b8faa86d87fad2d328`
- Model GPT-6.3 Astra (high)
- Base `origin/main` at `0d033442`

| Check | Method and result |
| --- | --- |
| Review 1, LOW 1 | Closed for suppressed output. Replaced the direct entry's stdout callback with a no-op for `--list`. The new subprocess smoke failed on empty stdout. With the original command, all 305 skill tests and 86 command, README and package-script tests passed. |
| Wrong traces | Changed the expected exit in `example-9-yes` and the expected last line in `example-9-swap-song-2`. Both failed under `pnpm vitest run --maxWorkers=2`. |
| Concurrent state | Ran 16 concurrent listings with different homes and working directories, mixing default and relative paths. Renamed each song and repeated. All 32 results reflected only that call's current folder. Process environment and working directory matched their starting values. |
| File access | Traced file calls during the traces, examples and concurrency probe with a temporary home. Outside `dist/` only the two tracked config files and the fixture template were read. No outside writes or home access. Three example calls inherited HOME as on the base, with explicit input and output paths. |
| Required check | Read the checks on this head. One skill job and the required check succeeded. Extracted the final shell step and ran it with `bash -e` and green shards and static checks. Success returned 0. Failure, skipped and cancelled each returned 1 for the extra matrix. No hosted failure was induced. |

## MEDIUM 1. An extra stdout line can hide the replacement warning from the skill

In both temporary copies add `console.log("Done");` after line 542 of `src/set-builder/main.ts`, inside
the successful listing path. Create `dist/Sets/2026-10-18 Sunday` and run

```sh
pnpm --silent build-set --list --library test/fixtures/set-builder/library --output-root dist/Sets --date 2026-10-18
pnpm vitest run --maxWorkers=2 test/build-set-skill.test.ts -t example-9-yes
pnpm vitest run --maxWorkers=2 test/build-set-skill*.test.ts
pnpm vitest run --maxWorkers=2 test/set-builder-command.test.ts test/readme.test.ts test/package-script.test.ts
```

The CLI ended with `Done` after the existing-set warning. The base trace failed with `"lastLine": "Done"`.
HEAD reported `305 passed` and `86 passed`. The skill relies on the last line to ask about replacing the set.
A log written directly to stdout bypasses the returned string. The smoke test only looks for one song.
Compare the full subprocess stdout with `runBuildSet` on the same arguments and home at
`test/set-builder-command.test.ts:551`. Tried in a copy, this passed clean and failed with `+ Done`.
