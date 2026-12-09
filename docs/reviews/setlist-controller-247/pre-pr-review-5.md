# Pre-PR review: setlist-controller#247 Drop the Lights row's own Mac line (adversarial)

**Branch:** `setlist-controller-247-drop-lights-row-mac-line` vs `origin/main` (merge-base `40707f2`, "Merge pull request #260 from nick-vogel/setlist-controller-109-remove-failover-flag")
**Reviewed at:** HEAD `8dcb2ea` (setlist-controller#247 Address code review pass 2 findings) + 0 files with uncommitted changes, 0 untracked files, 5 files total, +96 / -67. Three commits: `e42d3e4` (setlist-controller#247 Drop Lights row Mac state line when pick names Mac), `5fb338e` (setlist-controller#247 Address code review pass 1 findings), `8dcb2ea`. The files: `src/server/eos.ts` (+22 / -29), `test/eos.test.ts` (+66 / -17), `test/readme-lights.test.ts` (+6 / -19), `README.md` (+1 / -1), `docs/install.md` (+1 / -1).
**Reviewed against:** issue `nick-vogel/setlist-controller#247` ("Done when: with the flag on and two or more Macs, the Lights row names the Mac once, in the pick"), `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/`. Prior review docs were not read, as the adversarial pass asks. Docs 1 to 4 in this folder were on `origin/main` before this branch and are not part of its diff.
**Date:** 2026-12-09
**Reviewer:** Claude Fable 5.2 (effort level not visible to the run), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: the touched suites on the branch head | `pnpm exec vitest run test/eos.test.ts test/readme-lights.test.ts test/pages.test.ts test/connections.test.ts` | 4 files, 623 tests passed |
| Setup: static checks | `pnpm typecheck`, `pnpm lint`, `pnpm check:config` | all pass |
| Setup: the public repository rule | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, `git log --format='%ae %ce' 40707f2..HEAD`, a grep for U+2014 in `README.md`, `docs/install.md` and the added lines | both checks pass, every author and committer address is a GitHub noreply address, no em-dash |
| Setup: the repo's own browser spec for the pick, which CI never runs (`playwright.config.ts`: "Run by hand with `pnpm test:e2e`, never in CI") | `pnpm build`, then `pnpm exec playwright test e2e/lights-failover.spec.ts` | 8 passed (4 tests in WebKit as an iPad, 4 in Chromium as a Pixel 7) |
| Attack 1: a move from a Mac showing a live cue and a cue list to a Mac whose cue list read never answers, since the branch removed the line that reset the row on coming online | vitest, real server against two fake Eos, every snapshot after the pick inspected | held |
| Attack 2: the same move to a Mac that accepts the connection and never answers | vitest, real server, every snapshot after the pick inspected | held |
| Attack 3: the row as the real `ConnectionsPanel` renders the server's snapshot, online with a live cue and a cue list, then after a move | vitest, `renderToStaticMarkup`, count of `Mac: ` in the row's text | held: 1 before, 1 after |
| Attack 4: a start on the Mac kept in `lights-picks.json`, not the first of `hosts` | vitest, real server with a store written before the start | held |
| Attack 5: one named Mac in `hosts`: its line while online, while offline, and after a reconnect | vitest, real server, the fake refused then accepted again | held |
| Attack 6: two picks sent back to back with no wait, there and back | vitest, real server, every snapshot after the picks inspected | held |
| Attack 7: three Macs, moved to the third | vitest, real server | held |
| Attack 8: the branch's tests against a mutant that restores the base behaviour (the Mac line ignores the pick) | a copy of the repo in a `mktemp -d` folder, `vitest run test/eos.test.ts` | held: 6 tests fail |
| Attack 9: the branch's tests against a mutant with no Mac line ever | same copy | held: 1 test fails |
| Attack 10: the branch's tests against a mutant that drops the Mac line reported on coming online | same copy | held: 1 test fails |
| Attack 11: the branch's tests against a mutant that drops the line for exactly two Macs and keeps it for three | same copy | held: 1 test fails |
| Attack 12: the row in real browsers, with a 56-character Mac name, before and after a confirmed move | a Playwright spec on the repo's config, in WebKit as an iPad and Chromium as a Pixel 7 (412 px wide), reading the row's text and the pick line's computed style and box | held: 2 passed |
| Control for attacks 8 to 11 | the unmutated copy, `vitest run test/eos.test.ts` | 282 passed |

**Overall:** No attack broke the branch. With two or more Macs the row names the Mac once, in the pick's line, in every state tried: online, offline, mid-move, on a kept pick and in two real browsers, and the one named Mac of a `hosts` list keeps its line while online as the README and the install doc now say. The branch's tests fail against each of the four mutants of the changed line. Twelve attacks ran, which is the pass's limit, and none was left unrun.

Angles with no attack, and why: the README and install doc edits have no concurrency or failure path, since they are copy. The refactor of the problem lines (`eos()`, `reach()` and the close line) changes no value, so its edge inputs and concurrency are the ones the suite already runs.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: attack 1, a move to a Mac whose read never answers. No snapshot whose pick names the new Mac carries a state line or a list line, and the rendered row names the new Mac once. Ran through the real server against two fake Eos.
- held: attack 2, a move to a Mac that never answers. The row goes offline with no line of the old Mac, and the pick names the new Mac once.
- held: attack 3, the rendered row online with a live cue and a cue list. `Mac: iMac` appears once and no state line starts with `Mac`; after a move `Mac: Production Mac` appears once.
- held: attack 4, a start on the kept Mac. The first Mac is never connected to, the pick names the kept Mac once, and no snapshot holds a Mac state line.
- held: attack 5, one named Mac. Online the state reads `Mac: iMac` then `Live cue 8`, offline it is empty, and after a reconnect the Mac line is first again, as `README.md` and `docs/install.md:604` say with "while online".
- held: attack 6, two picks back to back. The lights end online on the Mac picked last with its own lines, named once, the other Mac's connection closed, and no snapshot holds a Mac state line.
- held: attack 7, three Macs moved to the third. The row names the third Mac once.
- held: attack 8, the mutant that restores the base behaviour. Six tests fail, among them `test/eos.test.ts:3838`, `:3892` and `:3931`.
- held: attack 9, the mutant with no Mac line ever. `test/eos.test.ts:3892` fails on its one-Mac half.
- held: attack 10, the mutant that drops the report on coming online. `test/eos.test.ts:3892` fails on its one-Mac half, so the line at `src/server/eos.ts:841-842` is pinned.
- held: attack 11, the mutant that keeps the line for three Macs. `test/eos.test.ts:3931` fails.
- held: attack 12, the row in WebKit and Chromium. The row's text holds `Mac: <name>` once before and once after the move, no `.connection-state` line starts with `Mac`, and the pick line with a 56-character name is not clipped: its scroll width fits its box, it has no ellipsis, and its box sits inside the viewport.
- cleared: stale cue lines surviving a reconnect now that coming online reports nothing with two Macs. `src/server/connections.ts:431` empties the state and the list on every change to offline, and both the close handler (`src/server/eos.ts:889`) and the move (`src/server/eos.ts:933`) report offline before the next connection can come online. Attacks 1, 2 and 6 ran it as well.
- cleared: the two copy tests the branch deleted from `test/readme-lights.test.ts` left six doc sentences with no test. `tests-state-a-rule` says a copy test is deleted on sight when its file is touched, and the one rule those tests carried from outside the copy, no em-dash in the README, stays as its own test at `test/readme-lights.test.ts:546`.
- cleared: the problem lines after `macName()` was inlined. `src/server/eos.ts:785-786` and `:888` read `mac.name` at the time of the call, exactly as the removed function did, so a move still names the new Mac; the problem-line tests in the suite run above pass.
- cleared: edge config inputs, such as an empty `hosts`, two names that match, or an entry with no name. `src/server/eos.ts:128-165` disables the lights before the target is built, so none reaches the changed line.
- cleared: the "host" form's one Mac with no name. `src/server/eos.ts:284` gives no line when `mac.name` is null and the form offers no pick, as at the base.
- cleared: the row still names the Mac in the select's value and in "Paused: moved to <name>." beside the pick's line. The issue counts the `Mac: <name>` lines ("once as the pick's line and once as the first state line"), and `web/src/ConnectionsPanel.tsx:187` is the one such line left.
- cleared: a caller that reads the state lines by position. The only path is `src/server/connections.ts:937-941` to the snapshot to `web/src/ConnectionsPanel.tsx:87-93`, which renders each line as it comes.
- cleared: another doc or skill that still promises a first-line Mac name with two Macs. A grep of the tree at HEAD for `Mac: ` outside the tests finds `README.md` and `docs/install.md:604` only, both updated by the branch, and `e2e/lights-failover.spec.ts:67`, `:89` and `:107` read the pick's line.
- cleared: a failed read or write of the pick store. `src/server/eos.ts:964-973` and `:1026-1033` are untouched by the branch and report the pick whether or not the store works.
- cleared: a first online snapshot of one named Mac with no Mac line yet. `src/server/eos.ts:838-842` reports online, then the line, in the same two calls and the same order as `git show 40707f2:src/server/eos.ts`, so the branch changes nothing there.

## Verdict

No proven break. Twelve attacks ran against HEAD `8dcb2ea`, every one held, and ten more were cleared by reading. Nothing here blocks the merge and nothing needs a follow-up.
