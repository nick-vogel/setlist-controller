# Keep the compiled code of local test runs

No issue: this file is the brief.

## What should change, and why

Each local `pnpm test` starts a process for each test file and for many commands, and each compiles the same modules again.
Node keeps compiled code in the folder `NODE_COMPILE_CACHE` names (https://nodejs.org/docs/latest-v24.x/api/module.html#module-compile-cache).

`vitest.config.ts` should set it to a folder in `dist/` outside CI.

## How we know it works

- [ ] A local run fills `dist/.node-compile-cache`, and the next run uses less CPU.
- [ ] An edited source file is compiled again, and the folder does not gain a file for each edit.
- [ ] With `CI` set, nothing changes. A `NODE_COMPILE_CACHE` already set is kept.
- [ ] The full suite passes with an empty cache and with a full one.

## What must stay true

- No test, worker count or CI job changes.
- Nothing under `src/` changes, and the server on the playback Mac never reads this config.

## Risk

Low. Local test runs only. The folder takes about 16 MB per checkout that runs the suite, and goes with `dist/`.
