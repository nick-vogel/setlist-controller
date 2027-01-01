# Pre-PR review 1

- Branch: `compute-wins-private-terms-git`
- Reviewed HEAD: `d6e839b39f4e5f51db8d42bea777e69db2674d3b`
- Reviewer: GPT-6.3 Astra (high)

| Check | Method and result |
| --- | --- |
| Scope and rules | Compared the diff from `0d033442`, the brief and PR body with the project, testing and public repository rules. The brief records no issue, consistent with prior sweeps. The general issue-first rule has no exception recorded here. |
| Coverage | Compared the test bodies and checker with the base. No assertion changed. All 41 tests passed with two workers and no scratch directories remained on success. |
| Repository isolation | Ran all 41 again with extra checks on each copy. Its top level was its own directory, HEAD was the seed commit and the history held exactly one commit at setup. The checker still ran as a subprocess. |
| Timing | Counted six explicit setup commands on the base. Checked both timing pairs against the one-file runs. |

## Findings

### LOW 1. A failed first commit leaks the seed directory

`test/check-private-terms.test.ts:17-26` assigns `first` only after the commit succeeds.
With an invalid boolean for `commit.gpgsign` scoped to the test command, the first commit failed.
HEAD then threw a second error reading `first.repository` and left a `private-terms-first-*` directory.
The same failure on the base left no new directory and produced only the commit error.

Save the seed path immediately after creation, independently of the commit result.
Have `afterAll` remove it if assigned, even when setup failed.

### LOW 2. The full-suite saving is an extrapolation

PR #465 body, line 16, generalizes the file measurements for `test/check-private-terms.test.ts:15-43`
to every full run. The measured pairs saved 2.3 and 2.6 CPU-seconds for the 41 tests in isolation.
Report about 2.5 CPU-seconds for this file and label any full-suite estimate as unmeasured.
