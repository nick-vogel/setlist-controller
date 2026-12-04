# Pre-PR review: setlist-controller#105 The lights step uses the picked Mac

**Branch:** `setlist-controller-105-lights-step-picked-mac` vs `origin/main` (merge-base `f2a608e`, "Merge pull request #226 from nick-vogel/setlist-controller-104-lights-pick-restart")
**Reviewed at:** HEAD `3486bf4` (setlist-controller#105 review pass 2 finding 2: the build-set skill sends the saved show to the production computer when the production computer saved it) + 0 files with uncommitted changes, 0 untracked files, 7 files total, +361 / −58
**Reviewed against:** issue not read: no network; judged against commits `9a03f77` ("setlist-controller#105 The lights step uses the picked Mac"), `60309b2` ("setlist-controller#105 review pass 1 finding 1: with a named Mac, the lights step's problem lines name no Mac but the one that does not answer"), `ad2bdd1` ("setlist-controller#105 review pass 2 finding 1: with a named Mac, the song-cue problem lines still name no Mac"), and `3486bf4` ("setlist-controller#105 review pass 2 finding 2: the build-set skill sends the saved show to the production computer when the production computer saved it"), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, `src/server/eos.ts` and `src/server/lights-picks.ts` (nearest in-repo precedents), and `docs/reviews/setlist-controller-104/pre-pr-review-1.md`. Run with `--fresh`.
**Date:** 2026-12-04
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `tsserver`, `vite`, `vitest`) |
| Lint | `pnpm lint` (`eslint .`) | pass (exit 0) |
| Typecheck | `pnpm typecheck` (`tsc`) | pass (exit 0) |
| Build | `pnpm build` (`vite build`) | pass (exit 0; `dist/web` built in 90 ms) |
| Config check | `pnpm check:config` (`node src/check-config/main.ts`) | pass (exit 0 on `config/`) |
| Skill quotes, pin/sentence checks & install doc suite | `pnpm exec vitest run test/build-set-skill-quotes.test.ts test/readme-lights.test.ts` and `pnpm exec vitest run test/build-set-skill.test.ts -t "the pin check\|the sentence check"` | pass: `test/build-set-skill-quotes.test.ts` 175/175, `test/readme-lights.test.ts` 30/30, `test/build-set-skill.test.ts` pin & sentence checks 30/30 |
| Socket-backed & subprocess-pnpm suites (`test/set-builder-lights.test.ts`, `test/build-set-skill-examples.test.ts`, `test/start-up.test.ts`, `test/eos.test.ts`, full `pnpm test`, `pnpm test:e2e`) | not completed in sandbox | loopback TCP connections (`127.0.0.1`) fail with `EPERM` in this sandbox, and `pnpm` subprocesses emit `EPERM` warnings reading `/Users/nick/.npmrc` to stderr; requires an unsandboxed run (the asking session / CI) |
| Private terms & commit metadata | `git log --format=fuller f2a608e..HEAD` + manual inspection of all 7 changed files; `pnpm check:private` not run in sandbox | all 4 commits (`9a03f77`, `60309b2`, `ad2bdd1`, `3486bf4`) are authored and committed by the GitHub noreply address; diff uses only approved stand-ins (`iMac`, `Production Mac`, `Old Mac`, `127.0.0.1`, maintainer's own `/Users/nick/...` example paths) with no org, other person, sermon, public IP, or other home-folder details. `pnpm check:private` and `pnpm check:private --range origin/main..HEAD` failed with `EPERM` reading `/Users/nick/.config/setlist-controller/private-terms.txt` outside the workspace — must run outside the sandbox before merge |
| Differential probe (`src/server/lights-picks.ts`) | `node` in `mktemp -d` comparing `git show f2a608e:src/server/lights-picks.ts` and HEAD across `ENOENT`, invalid JSON, and `EISDIR`, plus custom log injection | pass: default `SERVER_LOG` output is byte-identical to `$BASE`; custom `LightsPicksLog` intercepts all log lines without writing to stdout/stderr |
| In-memory socket & differential probe (`src/set-builder/lights.ts`) | `node` in `mktemp -d` with `module.registerHooks` stubbing `node:net` and `globalThis.fetch`, comparing `git show f2a608e:src/set-builder/lights.ts` and HEAD | pass: HEAD is byte-identical to `$BASE` for `hosts` + no `features` block, `hosts` + `release_lights_failover: false`, and `"host"` form + `release_lights_failover: true` (all with a pick stored); with flag on + 2 Macs, HEAD connects only to the picked Mac (including `namesMatch` case/spacing), prints `Eos on <name> at <host>:<port> saved the show:` straight before the show path, and names the Mac in all 14 Eos/song-cue problem paths; 1-Mac `"hosts"` + flag on names the Mac without reading the store |
| Tautology audit (Phase 4.5) | static audit of all 18 new test cases (`test/set-builder-lights.test.ts` (17 across `it` and `it.each`), `test/build-set-skill-quotes.test.ts` (1)) + in-memory `$BASE` and leaky-log execution probe | base-checkout `vitest` execution skipped (no `git worktree add` in Antigravity runs, and loopback TCP fails `EPERM` in sandbox); 0 removal tests found; 14 of 18 cases are red at `$BASE` or are intentional flag-off/backward-compat guards (`:2708-2732`), while the 4 fallback cases at `test/set-builder-lights.test.ts:2607-2616` pass green at `$BASE` and do not catch a `console.log` stdout leak (**Finding 1**) |

**Overall:** The implementation in `src/server/lights-picks.ts`, `src/set-builder/lights.ts`, `src/set-builder/main.ts`, `.claude/skills/build-set/SKILL.md`, and `.claude/skills/build-set/traces.md` is clean, mirrors `src/server/eos.ts` (`nearest-in-repo-precedent`), keeps non-failover and `"host"`-config behaviour byte-identical to `origin/main`, and handles every Eos and song-cue problem line when a named Mac is active. Zero CRITICAL, HIGH, or MEDIUM defects were found. Two LOW findings surfaced: the 4 fallback tests in `test/set-builder-lights.test.ts:2607-2616` assert only `songLines(result.stdout)` and therefore pass unchanged at `$BASE` and miss a `console.log` stdout leak (`tests-can-go-red`), and one doc-hygiene sentence in `.claude/skills/build-set/SKILL.md:220` (`## What it touches`) omits `lights-picks.json` and still names only the production computer. Ready to open a PR with follow-ups (or after quick remediation of the two LOW findings) once the asking session runs the socket-backed test suites and `pnpm check:private` outside the sandbox and confirms `#105`'s acceptance criteria.

## Approach decisions
- Quiet pick-store logging (`src/server/lights-picks.ts`, `src/set-builder/lights.ts`): `lightsPicksStore(path, log = SERVER_LOG)` takes an optional `LightsPicksLog` (`{ info, error }`) whose default wraps `console.log`/`console.error` in arrow functions (keeping `vi.spyOn(console, ...)` working for server tests), while `src/set-builder/lights.ts` passes a no-op `QUIET` logger so missing or unreadable stores never leak server log lines into `--lights` stdout or stderr.
- Mac selection & naming (`src/set-builder/lights.ts:557-564`): mirrors `src/server/eos.ts:284,287,976` — `lights-picks.json` is loaded (never written) only when `release_lights_failover` is on and `macs.length > 1`, matched by `namesMatch` against the resolved `connectionsConfig` path, falling back to `macs[0]`; `eos.name` is `failover ? mac.name : null`, so `"hosts"` configs with the flag on name `Eos on <name> at <host>:<port>` in the summary line before the saved show path, in every Eos problem line, and via `in the show open in Eos on <name> at <host>:<port>, ` at the head of `findSongCues` problem lines, while flag-off and `"host"` configs keep every line word-for-word as before.

## Confirmed Issues

### 1. The four fallback tests in `test/set-builder-lights.test.ts:2607-2616` pass unchanged at `$BASE` and do not check `stdout` for extra lines despite claiming "and prints nothing more" — LOW
- **Location:** `test/set-builder-lights.test.ts:2607-2616`
- **Attribution:** Introduced — `git show f2a608e:test/set-builder-lights.test.ts` contains no `prints nothing more`; `git log --oneline --reverse -S'prints nothing more' f2a608e..HEAD` returns `9a03f77 setlist-controller#105 The lights step uses the picked Mac`.
- **Real-world trigger:** No production user path (production code passes `QUIET` at `src/set-builder/lights.ts:559` and `:2624-2626` independently checks `stdout` on the `no store file` case). LOW, capped: test-coverage gap only (`tests-can-go-red`), no user path; upgrade to MEDIUM if `QUIET` is removed or `:2624-2626` is deleted.

**Evidence** — `test/set-builder-lights.test.ts:2583-2596, 2607-2616`
```ts
  async function expectWrittenTo(eos: FakeEos, other: FakeEos | undefined, result: Result): Promise<void> {
    const ordinaryEnd = await ordinary();
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    ...
    expect(songLines(result.stdout)).toEqual(ordinaryEnd.songs);
```
```ts
  it.each([
    { name: 'no store file', picks: undefined },
    { name: 'a store that keeps a pick for another connections config only', picks: () => `${JSON.stringify({ picks: { '/Users/nick/elsewhere/connections-dev.json': 'Production Mac' } })}\n` },
    { name: 'a stale pick, a name no Mac in "hosts" has', picks: pickOf('Old Mac') },
    { name: 'a store that is not JSON', picks: () => '{ "picks": ' },
  ])('labels, colours and saves on the first Mac only, and prints nothing more, with the flag on and $name', async ({ picks }) => {
    const { result, first, second } = await pickedRun({ picks });

    await expectWrittenTo(first, second, result);
  });
```

**Failure mode** — `songLines(result.stdout)` (`test/set-builder-lights.test.ts:169-174`) extracts only lines matching the song-line regex and silently ignores every other line on `stdout`. As verified by our in-memory probe against `git show f2a608e:src/set-builder/lights.ts` and against a simulated `SERVER_LOG` stdout leak:
1. All 4 cases pass unchanged against `$BASE` (`f2a608e`, which never reads `lights-picks.json` and outputs 5 lines with no Mac line instead of 6).
2. If `QUIET` is removed from `lightsPicksStore(picksPath, QUIET)` (`src/set-builder/lights.ts:559`), `SERVER_LOG.info` writes `Setlist server: no lights' Mac pick kept yet in .../lights-picks.json, so the lights start on the first Mac` to `stdout` (7 lines), yet the `no store file` case at `:2608` still passes because `result.stderr` stays `''` and `songLines(result.stdout)` ignores the leaked line.

**Recommended fix**
```diff
--- a/test/set-builder-lights.test.ts
+++ b/test/set-builder-lights.test.ts
@@ -2613,6 +2613,8 @@ describe('pnpm build-set --lights, the Mac the producer picked', { timeout: 60_0
   ])('labels, colours and saves on the first Mac only, and prints nothing more, with the flag on and $name', async ({ picks }) => {
     const { result, first, second } = await pickedRun({ picks });
 
     await expectWrittenTo(first, second, result);
+    expect(result.stdout.split('\n')).toHaveLength(6);
+    expect(result.stdout.split('\n').slice(3)).toEqual([`Eos on iMac at 127.0.0.1:${first.port} saved the show:`, first.showPath(), '']);
   });
```

**Remediation brief**
- **Design intent:** Each of the 4 fallback cases runs with `release_lights_failover: true` and two named Macs (`iMac`, `Production Mac`), so a successful run prints exactly 6 newline-split elements: the 3 song lines (checked by `songLines`), `Eos on iMac at 127.0.0.1:<port> saved the show:`, the saved show path, and trailing `''`. Asserting the exact line count (`6`) and trailing lines (`.slice(3)`) mirrors `test/set-builder-lights.test.ts:2620-2626`, makes all 4 cases genuinely red against `$BASE` (5 lines, no Mac line), and proves `"and prints nothing more"` on both `stdout` and `stderr` (catching any `console.log` leak from `lights-picks.ts` on `no store file`).
- **Full surface:** `test/set-builder-lights.test.ts:2613-2616` only. Checked all other `expectWrittenTo` callers in `test/set-builder-lights.test.ts`: `:2604` (writes to `second`, already red at `$BASE`), `:2714` and `:2722` (already assert `toHaveLength(5)` and `not.toContain('Eos on')`).
- **Must preserve:** All 4 `it.each` fallback cases (`no store file`, `another connections config only`, `stale pick`, `not JSON`), `expectWrittenTo(first, second, result)`, and `pickedRun`'s post-run `snapshotFolder(settings)` byte-identity assertion (`:2578`).
- **Do not touch:** `expectWrittenTo` (`:2583-2596`), which is shared by both 6-line named-Mac runs (`:2604`, `:2615`) and 5-line unnamed runs (`:2714`, `:2722`), and `songLines` (`:169-174`).
- **Proof:** `pnpm exec vitest run test/set-builder-lights.test.ts -t "labels, colours and saves on the first Mac only, and prints nothing more"` passes all 4 cases on HEAD, and temporarily removing `QUIET` in `src/set-builder/lights.ts:559` (falling back to `SERVER_LOG`) causes the `no store file` case to fail red (7 lines on `stdout` instead of 6).

---

### 2. Comment hygiene — LOW (aggregated)
- `.claude/skills/build-set/SKILL.md:220` — `It reads the set built for the date, ProPresenter and the connections config, and writes to none of them.` → `It reads the set built for the date, ProPresenter, the connections config and lights-picks.json, and writes to none of them.` (and in the same paragraph: `sends the show file to the production computer` → `sends the show file to another Mac`).

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `src/server/lights-picks.ts:33-36` (`SERVER_LOG` arrow wrappers `(line) => console.log(line)` / `(line, error) => console.error(line, error)`) — intentionally wrapped rather than capturing `console.log`/`console.error` by reference so `vi.spyOn(console, ...)` in `test/eos.test.ts` keeps intercepting calls; verified byte-identical to `$BASE` across `ENOENT`, invalid JSON, and `EISDIR`.
- `src/set-builder/lights.ts:558-564` (1-Mac `"hosts"` config with `release_lights_failover: true` skipping `lights-picks.json` while keeping `eos.name = mac.name`) — matches `src/server/eos.ts:284,287,976` (`offersPick = failover && macs.length > 1`, `macName = () => failover ? mac.name : null`) verbatim; verified by in-memory probe.
- `src/set-builder/lights.ts:162` (`eos.name === null ? \`Eos at \${eos.host}:\${eos.port} did not answer.\` : ...`) — cannot collapse unconditionally to `${eosNamed} did not answer.` because `eosNamed` is `'Eos'` when `eos.name === null`, whereas `EosSilent` includes `at <host>:<port>` even with no Mac name (pinned by `test/set-builder-lights.test.ts:2726-2732` and `.claude/skills/build-set/SKILL.md:157`).
- `src/set-builder/lights.ts:522-535` (`eosKind()` with no `statePath` forwarding `(section, flags, place)`) — `lights.create` builds `keep = null` when `statePath` is omitted and `target.start()` is never called, so config validation opens no socket and writes no file.
- `src/set-builder/edit-set.ts:174-184` (`editSet` calling `lightsStep` without passing `lightsPicks`) — defaults to `join(APP_SUPPORT, LIGHTS_PICKS_FILE)` (`src/set-builder/lights.ts:105`), so `pnpm build-set edit` automatically uses the currently picked Mac for `recipe.lights.connectionsConfig` and prints the Mac line and named-Mac problem lines.
- `src/set-builder/eos.ts:32,43` (`EosRejected` and `EosNotLive` `super(...)` messages still using bare `Eos`) — `src/set-builder/lights.ts:163-164` formats user-facing problem lines from `error.command`, `error.line`, and `eosNamed` instead of `error.message`; keeping default `Error.message` strings avoids breaking direct callers.
- `test/build-set-skill-quotes.test.ts:430-439` (AirDrop target assertion on `SKILL.md:145`) — checks a behavioural rule of the executable skill prompt, mirrors the 5 preceding `describe` blocks in the same file (`:375-428`, `nearest-in-repo-precedent`), and is red at `$BASE` (`f2a608e`, where `SKILL.md` had no Mac line).
- `test/set-builder-lights.test.ts:2708-2732` (flag-absent, flag-off, and `"host"`-config tests green at `$BASE`) — intentional feature-flag-gating and backward-compatibility guards whose rule is preserving `$BASE` behaviour unchanged; each goes red if the `failover` or `mac.name` gate is broken.
- Public repository rules (`.claude/rules/public-repository.md`) — all 4 commits use the GitHub noreply author/committer address and all 7 changed files use only approved stand-ins (`iMac`, `Production Mac`, `Old Mac`, `127.0.0.1`, maintainer's own `/Users/nick/...` example paths); `pnpm check:private` still needs an unsandboxed run before merge.

## Minor / nits

- `src/set-builder/lights.ts:159` and `:162` repeat `` `Eos on ${eos.name} at ${eos.host}:${eos.port}` `` instead of reusing `eosNamed` (which already holds that exact string whenever `eos.name !== null`).
- `src/set-builder/main.ts:151` writes `kept in lights-picks.json in the same folder`, referring back to `~/Library/Application Support/setlist-controller` on line 148; when `--connections-config <path>` points elsewhere, `lights-picks.json` is still read from `APP_SUPPORT` (as `src/set-builder/lights.ts:41` writes: `in the settings folder`).
- `test/set-builder-lights.test.ts` has no dedicated case for a 1-Mac `"hosts"` config with `release_lights_failover: true` or for mid-write/unsaved named-Mac problem lines (`channel ... has no red, green and blue`, `did not make`, `did not take off`, `did not take the label of`, `did not take the colour of`, `no longer reads LIVE`, `did not say it saved`), though all share `eosNamed` and were verified by our in-memory probe.
- `src/server/connections-config.ts:30` (untouched by this branch) still notes `a caller that passes none, such as a test or the set build, reads every flag off`, though `src/set-builder/lights.ts:529-532` now forwards `flags` and reads `release_lights_failover` (while `propresenter` at `:538` still omits `flags`).

## Test quality

Tests added: 18 (17 in `test/set-builder-lights.test.ts:2518-2734`, 1 in `test/build-set-skill-quotes.test.ts:430-439`) · green against `$BASE` (assert nothing new): 4 (excluding the 4 intentional backward-compat / flag-off guards at `:2708-2732`) · tautology shapes found: 1 (`songLines()` filtering out non-song `stdout` lines across the 4 fallback cases at `:2607-2616`, **Finding 1**) · removal tests found: 0.

- Base-checkout `vitest` execution was not run (`git worktree add` is excluded in Antigravity runs and loopback TCP fails `EPERM` in this sandbox); base-redness was evaluated via static audit plus our in-memory `$BASE`-vs-HEAD execution probe.
- `test/set-builder-lights.test.ts:2607-2616`: strengthen all 4 fallback cases by asserting `expect(result.stdout.split('\n')).toHaveLength(6)` and `expect(result.stdout.split('\n').slice(3)).toEqual([\`Eos on iMac at 127.0.0.1:\${first.port} saved the show:\`, first.showPath(), ''])` (**Finding 1**).
- `test/build-set-skill-quotes.test.ts:430-439`: passes (verified via Vitest), is red at `$BASE`, and guards the AirDrop rule in `.claude/skills/build-set/SKILL.md:145`.

## Before opening the PR

- **CI readiness:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm check:config`, `test/build-set-skill-quotes.test.ts` (175/175), `test/readme-lights.test.ts` (30/30), and `test/build-set-skill.test.ts` pin/sentence checks (30/30) all pass locally. Outside this sandbox, run `pnpm exec vitest run test/set-builder-lights.test.ts test/build-set-skill.test.ts test/build-set-skill-examples.test.ts test/eos.test.ts test/start-up.test.ts`, `pnpm check:private`, and `pnpm check:private --range origin/main..HEAD` before merging.
- **Commit hygiene:** Working tree had 0 uncommitted changes and 0 untracked files at review time; all 4 commits (`9a03f77`, `60309b2`, `ad2bdd1`, `3486bf4`) are clean, scoped to `setlist-controller#105`, and authored with the GitHub noreply address. Do not commit this review doc from the reviewer session; commit it with subject `setlist-controller#105 pre-PR review 1` if desired.
- **Likely reviewer asks:** Confirm against issue `nick-vogel/setlist-controller#105` (unreadable in this offline sandbox) that all acceptance criteria are covered, and decide whether to take the two LOW cleanups (Finding 1's 2-line test strengthening and Finding 2's `SKILL.md:220` doc hygiene) before opening the PR.

## Verdict

**Ready to open a PR with follow-ups** (zero CRITICAL, HIGH, or MEDIUM findings; only two LOW findings). Gate before merging: run the socket-backed test suites (`test/set-builder-lights.test.ts`, `test/build-set-skill.test.ts`, `test/eos.test.ts`, `test/start-up.test.ts`) and `pnpm check:private --range origin/main..HEAD` outside the sandbox, and confirm against `nick-vogel/setlist-controller#105` that no additional acceptance criteria apply. Findings 1 and 2 (both LOW) are quick two-line cleanups that can either land before the PR or ship as follow-ups.

## Remediation 2026-12-04
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |
| 2 (LOW, comment hygiene) | deferred | n/a | n/a | LOW tail, deferred by default scope (eng-pipeline#34) |

No CRITICAL, HIGH or MEDIUM finding was confirmed, so this round made no code change and ran no verify pass. Both LOW findings keep their remediation briefs above for a round that opts in to the tail. Finding 1 carries an upgrade condition (`QUIET` removed from the set build's pick-store read, or the stdout check on the `no store file` case deleted).

### Known regressions, deferred
- None.

### Rework briefs
- None.
