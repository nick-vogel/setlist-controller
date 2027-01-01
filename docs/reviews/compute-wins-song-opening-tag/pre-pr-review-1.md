# Pre-PR review 1

- Branch: `compute-wins-song-opening-tag`
- Reviewed HEAD: `ae8f65f18cac3dde3bab3c10b3bbd8da9a745269`
- Reviewer: GPT-6.3 Astra (high)

| Check | Method and result |
| --- | --- |
| Scope and rules | Compared the diff from `0d033442`, the brief and PR body with the project, testing and public repository rules. The brief records no issue, consistent with prior sweeps. The general issue-first rule has no exception recorded here. |
| Fixtures and errors | Ran the round-trip and stop-rule files with two workers. All 89 tests passed, including six sets, older-version reporting and unreadable input. |
| Coverage | Compared the base file's 9 tests with the 25 at HEAD. All previous checks remain. The strict parser and serializer are unchanged. |
| Timing | The paired 3,673-test runs predate the 16 added cases. User CPU fell 10.8 and 10.5 seconds. The per-song timing has its own size range and sample count. The recorded library comparison matched 31 of 31. |

## Findings

### MEDIUM 1. An invalid start can produce misleading version advice

`src/set-builder/als.ts:49-56` accepts any simple root name and discards the declaration before parsing.
Only damage after an older set's opening tag was meant to change the diagnostic.

I ran `readMatch` on gzipped samples against both versions. With `<?xml broken?>` before an older
`Ableton` tag, the base reported an invalid XML version. HEAD advised resaving in Live 12.
With `<Other><broken>`, a missing end tag became an unknown Live version. A broken Live 12 body still failed correctly.

Restrict the shortcut to an `Ableton` opening and pass the original prefix, including any declaration,
to the parser with the tag closed. Fall back to the whole input on other starts. Add both failing samples.
