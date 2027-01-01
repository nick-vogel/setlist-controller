# Skip the merge owner's full test run when CI tested the same tree

No issue: this file is the brief.

## What should change, and why

Gate 4 runs `pnpm test` in the main checkout before every merge. In 82 of the 129 merges of the last 30 days the merged tree was
the branch's own tree, which CI had already tested. Each of those runs costs about 260 CPU-seconds and two minutes, on the
Mac every other session works on.

When the trees are the same and CI is green on that head, the merge owner should run only the test files with a Mac-only part.

## How we know it works

- [ ] The rule names the exact check that tells when the trees are the same.
- [ ] When `main` moved under the branch, the whole together check still runs.
- [ ] The Mac-only files are found by a command, not by a list that can go stale.

## What must stay true

- The install, lint and type check still run before every merge, and so does the private terms check.
- Gate 2 still needs CI green on the exact head.

## Risk

Medium, and Nick's decision. A failure that shows only on a Mac, in a test file that names no Mac-only part, would no longer be
caught by the merge owner.
