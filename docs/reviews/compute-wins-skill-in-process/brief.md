# Run the skill traces' listings in the test process

No issue: this file is the brief.

## What should change, and why

`pnpm test:skill` starts a Node process for each listing of the traces and examples, about 90 CPU-seconds for 305 tests. CI gives
it two jobs and a compile cache for that. The set-builder tests already run the same command in their own process, through
`runBuildSet` (`test/set-builder-harness.ts`).

The skill tests should use `runBuildSet`, and CI then needs one job and no cache for them.

## How we know it works

- [ ] Every test of the three skill files runs and passes, with every assertion as it was.
- [ ] A trace with a wrong last line or exit code still fails.
- [ ] CI runs the whole skill suite in one job, and the required check still waits for it.

## What must stay true

- That the package.json script runs the command in a process, with its output and exit code, stays tested in
  `test/set-builder-command.test.ts` and `test/readme.test.ts`.
- No test reads or writes the home folder: HOME is still set for each run.
- The required check keeps its name.

## Risk

Low. Tests and one CI matrix. A fault that shows only when `build-set` starts as a process of its own is now caught by the
two files above and not once per trace.
