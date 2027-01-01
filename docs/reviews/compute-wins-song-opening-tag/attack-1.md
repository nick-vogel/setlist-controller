# Attack 1

- Branch `compute-wins-song-opening-tag`
- HEAD `2fc167be7317869ab17106bbc90a69c41e9b5912`
- Model GPT-6.3 Astra (high)
- Base `origin/main` at `0d033442`

| Check | Method and result |
| --- | --- |
| Review 1, MEDIUM 1 | Both reported cases closed. Repeated `readMatch` and the CLI on gzipped inputs. A broken declaration still gave an invalid XML version. `<Other><broken>` still gave a missing end tag. Other malformed starts remain below. |
| Fixtures and stop rules | Ran `pnpm vitest run --maxWorkers=2 test/als-round-trip.test.ts test/set-builder-stop-rules.test.ts`. All 91 passed. A cut Live 12 body kept the parse error. A cut Live 8 body gave the intended version advice. |
| Parser comparison | Compared 3,240 combinations of prefixes, whitespace, attributes and endings with the base whole parser. No different values where both succeeded. HEAD alone accepted 55 cases. |
| Long inputs | Timed complete and cut values, unfinished declarations, long names and trailing spaces at 100,000, 1 million and 4 million characters. No stall. The slowest 4 million case took 127 ms. |

For both reproductions, copy the fixture library template to `dist/lib/_template`, then gzip the edited XML to
`dist/lib/Probe-Test-D-98.00bpm/MultiTrack.als` in each temporary checkout. Run

```sh
pnpm --silent build-set probe --library dist/lib --date 2026-10-18 --output-root dist/lib/Sets --show-folder dist/lib/etc --set-manifest dist/lib/manifest.json
```

## LOW 1. Rebuilding the tag can hide an invalid character

Insert U+00A0 just before the Live 8 fixture's opening `>` on line 2. Both runs exit 1.
The base prints `Unclosed start tag` at line 2, column 101. HEAD reads `8.1_226` and prints
`Open the song in Live 12 and save it`. The operator loses the location of the damage.
The final `\s*` outside the capture in `src/set-builder/als.ts:50` discards that character.
Keep trailing whitespace inside the capture. On a parse error retry the original XML so the diagnostic also
quotes the actual tag. A duplicate final attribute showed a synthetic `/>` in place of the file's `>`.

## LOW 2. A damaged version and body produce contradictory advice

In the Live 12 fixture with minor version `12.0_12402`, replace the dot with `X` and keep the first 241 characters.
Both runs exit 1. The base prints `Missing end tag for element LiveSet`. HEAD prints `Live 12.4.6, not Live 12`.
Only damage after a recognizable older version should change the advice. Fall back to the whole file for
missing or malformed version fields. Both cases required hand edits. Testing both fixes in a copy removed all
55 differences, restored both diagnostics and kept all 91 tests green.
