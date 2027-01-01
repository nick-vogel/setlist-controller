# Make the private terms test's first repository once

No issue: this file is the brief.

## What should change, and why

`test/check-private-terms.test.ts` makes a git repository for almost every test, with six git processes each time, and each
commit also starts git's own upkeep. It is one of the heaviest test files outside the set builder.

The test should make the repository with its first commit once and copy it.

## How we know it works

- [ ] Every test runs and passes, with every assertion as it was.
- [ ] Each test still has a repository of its own, so no test sees another's commits.
- [ ] No folder is left in `dist/` after the run.

## What must stay true

- `scripts/check-private-terms.mjs` does not change.
- The checks still run as processes of their own against a real git repository.

## Risk

Low. One test file's setup.
