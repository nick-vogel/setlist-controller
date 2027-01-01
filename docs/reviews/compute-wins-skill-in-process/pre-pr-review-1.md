# Pre-PR review 1

- Branch: `compute-wins-skill-in-process`
- Reviewed HEAD: `a1c6d2de70cb57fa866f65ea510d0afa7cee5d19`
- Reviewer: GPT-6.3 Astra (high)

| Check | Method and result |
| --- | --- |
| Scope and rules | Compared the diff from `0d033442`, the brief and PR body with the project, testing and public repository rules. The brief records no issue, consistent with prior sweeps. The general issue-first rule has no exception recorded here. |
| Assertions and isolation | All 305 tests in three files passed with two workers. Changing one expected exit code and another last line failed both traces. Both wrappers pass a scratch HOME through the per-call environment. |
| Process starts | Ran the real package entry for a build and bad arguments, the usage check, and the comparison with an actual pnpm invocation. All passed. |
| Required check | `Lint, type check, test and build` needs all shards, static checks and the extra matrix. One unsharded skill job runs the three files. Ran the final shell step with the other jobs green. Only success passed for extra. Failure, skipped and cancelled all failed. |
| Timing | The two pairs cover the 305 tests with two workers. The CPU reductions are 65.6 and 67.3 seconds. The body makes no claim about total push time. |

## Findings

### LOW 1. Successful listing output can disappear at the process boundary

`test/build-set-skill.test.ts:418` and `test/build-set-skill-examples.test.ts:90` now inspect returned output.
The retained process tests cover builds, usage and an invalid library. None requires a successful listing on stdout.

I suppressed the direct entry's stdout callback only for `--list` in a temporary copy.
The base trace `example-9-yes` failed with an undefined last line. All 305 new skill tests and
the four relevant process checks still passed. The PR overstates which process faults those checks catch.

Keep one successful listing through `runScript` in the CLI smoke test. Assert exit zero and an expected
stdout line with a fixture library and scratch HOME. Leave the traces in process.
