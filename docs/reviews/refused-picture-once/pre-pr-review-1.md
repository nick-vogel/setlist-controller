# Pre-PR review: setlist-controller refused picture once (adversarial)

**Branch:** `refused-picture-once` vs `origin/main` (merge-base `c2b7d5a686a8d93757071f0274e82a50b57bac9b`, Merge pull request #452 from nick-vogel/lights-log-once)
**Reviewed at:** HEAD `f5338b54ac5612cce1948c24e84dfbeb6b537253` (Stop asking for a picture ProPresenter refuses with a 403), 0 uncommitted, 0 untracked, 6 files total vs merge-base (`README.md`, `docs/reviews/refused-picture-once/brief.md`, `src/set-builder/lights.ts`, `src/set-builder/main.ts`, `src/set-builder/propresenter.ts`, `test/set-builder-lights-pictures.test.ts`), +102 / -20
**Reviewed against:** `docs/reviews/refused-picture-once/brief.md` (no issue), `AGENTS.md`, `.claude/rules/public-repository.md`, `.claude/rules/testing.md`
**Date:** 2026-12-31
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Surface, SHAs, and repo rules | `review-source --brief docs/reviews/refused-picture-once/brief.md`, `git merge-base`, `git diff --name-status`, `git cat-file -t`, `git log -1 --format=fuller`, `git diff --check`, `pnpm check:private --range origin/main..HEAD`, `pnpm check:config` | Passed: brief source confirmed, all cited SHAs are valid commits, author/committer use GitHub noreply email, `src/set-builder/edit-set.ts` untouched, private-terms and config checks exit 0. |
| Static checks and test suites | `pnpm typecheck`, `pnpm exec eslint --no-cache src/set-builder/lights.ts src/set-builder/main.ts src/set-builder/propresenter.ts test/set-builder-lights-pictures.test.ts`, `pnpm exec vitest run` on all 5 lights suites (`173` tests) plus command and skill-quote suites (`267` tests) | Passed: `tsc` and `eslint` clean, 440/440 tests green across 8 files. |
| Attack 1: non-403 statuses and unreadable/empty/no-colour PNG retries | Temp Node script against `runBuildSet` with `FakeProPresenter` and a raw HTTP proxy returning 400, 401, 404, 500, 502, 503, 204, unreadable JSON, empty 200 body, grey placeholder, and transparent PNG (both repeating forever and 5 times before a real PNG) | Held: every non-403 case made all 6 thumbnail requests when repeating and recovered the song's colour when a real PNG arrived on request 6. |
| Attack 2: HTTP 403 with non-empty body (valid PNG and JSON error text) | Temp Node script with a raw HTTP server answering 403 with a valid green PNG body and with a JSON error body | Held: asked once in both cases, ignored the 403 response body, kept the template colour, and printed `ProPresenter refused the picture (403)`. |
| Attack 3: HTTP 403 at every retry boundary (attempts 1 to 6) | Temp Node script queueing `[403]`, `[500, 403]`, `[unreadable, 403]`, `[500, placeholder, 403]`, `[500, placeholder, unreadable, 403]`, `[500, placeholder, unreadable, 404, 403]`, and `[placeholder x 5, 403]` ahead of a real PNG | Held: stopped immediately on the 403 at exact counts 1, 2, 2, 3, 4, 5, and 6, kept template colour, and reported 403 without reaching the queued real PNG. |
| Attack 4: real 1-second wait (`PROPRESENTER_AGAIN_MS` unset) | Temp Node script timing immediate `[403]` and `[500, 403]` with `PROPRESENTER_AGAIN_MS: ''` | Held: immediate 403 finished in under 900 ms with 1 request (no sleep); `[500, 403]` waited once (>= 990 ms between requests 1 and 2) and finished in under 1900 ms with no trailing sleep after 403. |
| Attack 5: sequential ordering and concurrency under slow 403 and slow 500 | Temp Node script with a raw HTTP server delaying song 1's 403 by 120 ms and song 2's 500 by 80 ms, tracking in-flight count and start/end events | Held: max in-flight thumbnail requests stayed strictly `1`, and requests completed sequentially in set order (`[song1, song2, song2, song3]`). |
| Attack 6: failure paths mid-retry and after a refused song | Temp Node script with a raw HTTP server hanging after song 2's initial 500 (250 ms timeout), and destroying song 2's socket after song 1's 403 | Held: both exited 1 with `ProPresenter at ... did not answer.`, stdout empty, zero Eos writes or saves, and song 1 asked once in the second case. |
| Attack 7: caller `src/set-builder/edit-set.ts` via `build-set edit --swap` | Temp Node script running `--lights` first to seed `set-recipe.json`, then `edit --swap 2 grace` with song 1's thumbnail returning `[403]` ahead of a real PNG | Held: asked once for the refused song, restored cue 1 to the recorded template colour from `set-recipe.json`, printed the 403 line, and exited 0. |
| Attack 8: cue chains, copied 4th song cue, and duplicate song titles with 403 | Temp Node script running `--lights` with a 3-cue follow/hang chain on song 1 (`[403]`), a 4-song set copying cue 22 to cue 23 (`[png, 403]`), and a duplicate-song set (`grace, grace` with steady 403) | Held: every song asked once (2 asks total for the duplicate set, 1 ask for the copied 4th song), chain and copied cues kept their template colours, and summary lines matched. |
| Attack 9: empty first-slide label (`backgroundFile === ''`) with 403, and pure-red PNG (`hue === 0`) | Temp Node script with a raw HTTP server stripping slide labels on song 2 (403) and serving a solid red PNG (`hue: 0`) on song 1 | Held: song 2 asked once and printed `ProPresenter refused the picture (403), (no label)`; song 1 (`hue: 0`) asked once and got `hue 0, red 100 green 20 blue 20`. |
| Attack 10: differential check against merge-base `c2b7d5a6` | Imported `git show c2b7d5a6:src/set-builder/lights.ts` and `propresenter.ts` in `mktemp -d` beside HEAD and ran 9 non-403 scenarios plus 3 403 scenarios on both | Held: all 9 non-403 scenarios produced identical lines, problem, `labelled`, `templateColours`, Eos cues/levels, and ask lists; all-403 matched output/levels while dropping asks from 6 to 1; `[500, 403]` and `[placeholder, 403]` diverged only as intended (base asked 3 and coloured the song; HEAD stopped at 2 and kept template colour). |
| Attack 11: CLI usage text and README promises | Executed `runBuildSetCli(['--lights', '--bogus'])` and checked stderr plus `README.md` against the brief's wording requirements | Held: both `USAGE` and `README.md` state the 5-retry rule for missing pictures and the 403 no-retry exception, and `README.md` notes that a 403-refused song does not take 5 seconds longer. |
| Attack 12: `src/set-builder/propresenter.ts` diff and `thumbnail()` body handling | Code inspection of `git diff c2b7d5a6 -- src/set-builder/propresenter.ts` and `src/set-builder/propresenter.ts:98-101` | Cleared: diff is comment-only; `thumbnail()` already omits `png` for every non-200 status. |
| Attack 13: presentation read 403 retry guard | Code inspection of `src/set-builder/lights.ts:489-495` | Cleared: `readPresentation` only retries `read.status >= 500 && read.status < 600`, never 403. |
| Attack 14: playlist / playlists read 403 abort path | Code inspection of `src/set-builder/propresenter.ts:74-77` and `src/set-builder/lights.ts:154` | Cleared: non-200 on `/v1/playlists` or `/v1/playlist/{id}` throws `ProPresenterRefused`, caught before any Eos write. |
| Attack 15: `final` flag leakage from `pictureOf` | Code inspection of `src/set-builder/lights.ts:534-550` | Cleared: the loop constructs `{ why: picture.why, backgroundFile }` explicitly and never spreads `picture`. |

**Overall:** The branch implements its brief cleanly and narrowly. Marking `status === 403` as `final` in `answer` and gating the retry loop in `pictureOf` with `!given.final` stops asking immediately on a 403 at any attempt (1 through 6) with no trailing wait, while keeping all 5 retries intact for every other non-200 status, unreadable/empty PNG, and placeholder. Every executed attack, differential comparison against `c2b7d5a6`, caller path (`build-set edit`), and test suite held with zero proven breaks.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: non-403 HTTP statuses (400, 401, 404, 500, 502, 503, 204), unreadable PNG bodies, empty 200 bodies, grey placeholders, and transparent PNGs all retried all 5 times (6 requests total) and still recovered the song's colour when a real PNG arrived on the 6th request.
- held: HTTP 403 carrying a valid PNG body or a JSON error body still stopped after 1 request, ignored the body, kept the template colour, and printed `ProPresenter refused the picture (403)`.
- held: HTTP 403 at every retry boundary (attempts 1 through 6, following mixed 500, placeholder, unreadable, and 404 answers with a real picture queued immediately after) stopped at the exact 403 attempt (1, 2, 2, 3, 4, 5, 6) and kept the template colour.
- held: with real `PROPRESENTER_AGAIN_MS` (1000 ms), an immediate 403 completed in under 900 ms with 1 request and no sleep, and `[500, 403]` waited once (>= 990 ms) with no trailing sleep after the 403.
- held: with a 120 ms slow 403 on song 1 and an 80 ms slow 500 on song 2, max in-flight thumbnail requests stayed 1 and requests ran strictly sequentially in set order.
- held: mid-retry hang after 500 (250 ms timeout) and dropped connection on song 2 after song 1's 403 both exited 1 with `ProPresenter at ... did not answer.`, empty stdout, and zero Eos writes or saves.
- held: `build-set edit --swap` through untouched `src/set-builder/edit-set.ts` asked once for a 403-refused song, restored its cue to the recorded template colour in `set-recipe.json`, printed the 403 line, and exited 0.
- held: 403 on a song with a 3-cue follow/hang chain, on an extra 4th song copied cue (`1/23`), and on a duplicate-title set (`grace, grace`) asked once per song and preserved template colours on all owned and copied cues.
- held: a presentation with an empty first-slide label (`''`) and 403 asked once and printed `ProPresenter refused the picture (403), (no label)`, and a pure-red PNG (`hue === 0`) asked once and was not retried.
- held: differential run against merge-base `c2b7d5a6` matched identically on all 9 non-403 scenarios (output lines, `labelled`, `templateColours`, Eos cues/levels, ask counts), matched output/levels on all-403 while cutting asks from 6 to 1, and proved base vs HEAD divergence on `[500, 403]` and `[placeholder, 403]`.
- held: `runBuildSetCli(['--lights', '--bogus'])` printed the updated retry and 403-no-retry wording in `USAGE`, `README.md` matches, `src/set-builder/edit-set.ts` is untouched, and `check:private` / `check:config` passed.
- cleared: `src/set-builder/propresenter.ts:12-14,50,98-101`, diff is comment-only and `thumbnail()` already drops the response body whenever `status !== 200`.
- cleared: `src/set-builder/lights.ts:489-495`, `readPresentation` retries only `500 <= status < 600`, so a 403 on a presentation read was already non-retried.
- cleared: `src/set-builder/propresenter.ts:74-77` and `src/set-builder/lights.ts:154`, a 403 on `/v1/playlists` or `/v1/playlist/{id}` throws `ProPresenterRefused` and stops before any Eos write.
- cleared: `src/set-builder/lights.ts:534-550`, the `final` boolean stays internal to `pictureOf` because `colours.push(...)` builds `{ why: picture.why, backgroundFile }` without spreading `picture`.

## Verdict

No proven break. 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW. No merge blocker.
