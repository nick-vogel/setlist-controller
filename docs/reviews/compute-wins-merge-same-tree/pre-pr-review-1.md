# Pre-PR review 1

- Branch: `compute-wins-merge-same-tree`
- Reviewed HEAD: `d188b878b27a182bf082415ef4e73fd21a1eb51f`
- Reviewer: GPT-6.3 Astra (high)

| Check | Method and result |
| --- | --- |
| Scope and rules | Compared the diff from `0d033442`, the brief and PR body with the project, testing and public repository rules. The brief records no issue, consistent with prior sweeps. The general issue-first rule has no exception recorded here. |
| Eligibility | Recounted 129 first-parent merges over 30 days. In 82 the second parent's tree matched the merge tree. The ancestry check selected the same 82. It conservatively retains the full check on divergence. |
| Gates | Read the merge procedure and CI workflow. The shortcut requires green checks on that head. A skipped run alone provides no such evidence. Install, lint, type checking and both private checks remain mandatory. |
| Measurement | The body describes two full runs and one seven-file run. It labels 210 CPU-seconds a ceiling and leaves the number of green heads unknown. That timing applies to the original selector only. |
| Selection | Compared the proposed command with test guards and ran the omitted property-list check on a Mac. |

## Findings

### MEDIUM 1. The selector omits an existing Mac-only test

`docs/merge-rules.md:18` matches seven files. It misses `test/server-job.test.ts:66`,
which gates the property-list conversion, lint and round trip on the presence of `/usr/bin/plutil`.
The old local suite includes that test. A regression in the conversion can now escape both gates
when the Linux runner lacks the tool. This is an explicit platform check in the test itself.

I ran the proposed grep and confirmed the file was absent. The conversion test ran and passed
locally. Searching tracked tests for either guard selected eight files, including this one.

Use `git grep -l -E 'darwin|/usr/bin/plutil' -- 'test/*.test.ts'` for discovery, or standardize
the Mac-only guards on a common marker. Keep the full check if discovery fails.
