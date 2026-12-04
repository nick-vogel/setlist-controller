# Pre-PR review: setlist-controller#100 Read the eos section as a list of named Macs

**Branch:** `setlist-controller-100-eos-named-macs-list` vs `origin/main` (merge-base `55f2379`, "Merge pull request #193 from nick-vogel/setlist-controller-99-release-lights-failover-flag")
**Reviewed at:** HEAD `a2f0536` (setlist-controller#100 Read the eos section as a list of named Macs) + 0 files with uncommitted changes, 0 untracked files, 3 files total, +34 / −14
**Reviewed against:** issue not read: no network; judged against commit `a2f0536` ("setlist-controller#100 Read the eos section as a list of named Macs"), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, `docs/install.md`, and `test/check-config.test.ts`. No `CONTEXT.md`, ADRs, plan docs, or prior review docs exist for this issue. Run with `--fresh`.
**Date:** 2026-12-03
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `vite`, `vitest`) |
| Typecheck | `pnpm typecheck` (`tsc`, includes `src`, `web`, `test`, `e2e`) | pass (exit 0) |
| Lint | `pnpm lint` (`eslint .`) | pass (exit 0) |
| Build | `pnpm build` (`vite build`) | pass (exit 0; `dist/web` built in 89ms) |
| Config check | `pnpm check:config` (`node src/check-config/main.ts`) | pass (exit 0 on `config/`) |
| Bare-checkout config check (no `node_modules`) | copied `src/check-config`, `src/server`, `src/shared`, `config` into `mktemp -d` and ran `node <tmp>/bare/src/check-config/main.ts` | pass (exit 0); confirms `src/server/eos.ts` still pulls no third-party packages (`setlist-controller#189` invariant) |
| Pure unit suites | `pnpm exec vitest run test/pages.test.ts test/conflict-markers.test.ts test/readme.test.ts test/readme-lights.test.ts` | pass: 4 files, 277 passed |
| Config & check-config suites | `pnpm exec vitest run test/check-config.test.ts test/connections-config.test.ts` | `test/check-config.test.ts`: 23/24 passed (1 failed only because `pnpm` prints `WARN EPERM` reading `~/.npmrc` in the sandbox); `test/connections-config.test.ts`: 9/15 passed (6 failed with `connect EPERM 127.0.0.1:<port>` in the sandbox) |
| Full `pnpm test`, `test/eos.test.ts`, `test/set-builder-lights.test.ts`, and `pnpm test:e2e` | not completed in sandbox | loopback TCP connections (`127.0.0.1`) fail with `EPERM` in this sandbox; requires an unsandboxed run (the asking session / CI) |
| Private terms & commit metadata | `git log --format=fuller 55f2379..HEAD` + full manual inspection of all 3 changed files; `pnpm check:private` not run in sandbox | `a2f0536` is authored and committed by the GitHub noreply address; diff contains no org, person, sermon, public network, or home-folder details. `pnpm check:private --range origin/main..HEAD` failed with `EPERM` reading `/Users/nick/.config/setlist-controller/private-terms.txt` outside the workspace — must run outside the sandbox before merge |
| Differential probe against `$BASE` and HEAD (`src/server/eos.ts`) | `node --input-type=module` in `mktemp -d` comparing `git show 55f2379:src/server/eos.ts` and HEAD `src/server/eos.ts` across 21 valid and invalid `eos` section inputs | 21/21 matched byte-for-byte on `eosKind().create(section)` (`problems`, `target.name`, `target.label`, `pausesOnFade`, `acknowledges`, `buttons`) and `readEosSection(section)` output; `{ hosts: [...], cueList: 1 }` returns the `"host"` problem, and `{ host, hosts, cueList }` returns only the single `"host"` Mac |
| Type probe on new exports | `pnpm exec tsc --ignoreConfig --noEmit` in `mktemp -d` against `src/server/eos.ts` | pass (exit 0); confirms `EosMac` (`{ name: string | null; host: string; port: number }`), non-empty tuple `EosSettings['macs']` (`@ts-expect-error` rejects `[]`), and `readEosSection` return union narrowing |
| Real `lightsStep` config-parsing probe | `node --input-type=module` in `mktemp -d` invoking `lightsStep` against a minimal `.als` set and empty show folder (stops before any socket) | valid default-port and explicit-port configs pass `connectionSections`; invalid `cueList: 0` and `hosts`-only configs stop with the server's exact `eos` problem wording |
| Whole-surface & `EOS_PORT` removal check | `git grep` for `EOS_PORT`, `3032`, `EosAddress`, `eosKind`, `readEosSection`, and `sectionProblems` across `src/`, `test/`, `e2e/`, `scripts/`, `docs/` | confirmed zero remaining references to `EOS_PORT`; every TypeScript/JS reader of the `eos` connections config (`src/server/eos.ts`, `src/set-builder/lights.ts`, and `src/check-config/main.ts` via `targetKinds`) now goes through `readEosSection` |
| Tautology audit (Phase 4.5) | skipped | branch adds or modifies no test files |

**Overall:** As a preparatory internal seam refactor for `setlist-controller#98`, the diff is clean, minimal, and behaviour-preserving: `src/server/eos.ts` extracts `EosMac`, `EosSettings`, and `readEosSection` (mapping the `"host"` form to a one-element `macs` tuple with `name: null` and default port `3032`), `src/set-builder/lights.ts` reads the `eos` section through `readEosSection` instead of re-reading fields and duplicating port `3032`, `src/set-builder/eos.ts` drops the now-unused `EOS_PORT`, and typecheck, lint, build, `check:config`, and all 21 differential cases against `$BASE` pass with zero confirmed defects. One scope question could not be settled offline and must be checked before opening the PR: `readEosSection` does not yet accept an `eos.hosts` list (only `"host"`), so the asking session must confirm against issue `nick-vogel/setlist-controller#100` that `"hosts"` parsing belongs to a later ticket rather than `#100`.

## Approach decisions
- Single `eos` section reader: `src/server/eos.ts` exports `readEosSection(section): EosSettings | { problems: string[] }` returning a non-empty tuple `macs: [EosMac, ...EosMac[]]` and `cueList`, and both `eosKind().create` and `src/set-builder/lights.ts`'s `connectionSections` read the `eos` section through it rather than duplicating default port `3032` or field extraction.

## Confirmed Issues
None.

## Needs Further Investigation
### A. Confirm against `nick-vogel/setlist-controller#100` whether `"hosts"` parsing is out of scope for this ticket — check issue `#100` on GitHub
Because this sandbox has no network access (`gh` cannot reach GitHub), the issue body of `nick-vogel/setlist-controller#100` was not read.
- **What the branch does today:** `readEosSection` (`src/server/eos.ts:81-85`) validates and reads only `{ host, port?, cueList }`, always returning `{ macs: [{ name: null, host, port }], cueList }`. Passing `{ hosts: [{ name: 'Primary', host: '192.0.2.10' }], cueList: 1 }` is rejected with `The lights' "host" must be the Eos console's address, such as "192.168.10.50".`, and passing both `host` and `hosts` (as `test/check-config.test.ts:19` currently does) silently ignores `hosts`. No new tests were added.
- **Why this looks intentional vs why it must be checked:** Every comment added in `a2f0536` (`src/server/eos.ts:19-20,71-80`, `src/set-builder/lights.ts:468-469`) explicitly scopes the current parser to the `"host"` form mapping to one unnamed Mac, matching a preparatory seam-refactor ticket under the per-ticket flow. However, the commit subject (`setlist-controller#100 Read the eos section as a list of named Macs`) and branch name (`setlist-controller-100-eos-named-macs-list`) could also describe a ticket that parses `"hosts"` (already anticipated by `src/check-config/main.ts:75-76`, `docs/install.md:315`, and `.claude/rules/public-repository.md:28`).
- **What confirms or kills it:** Read `gh issue view 100 --repo nick-vogel/setlist-controller`. If `#100`'s acceptance criteria ask only for the internal `EosMac` / `EosSettings` / `readEosSection` shape (leaving `"hosts"` config syntax to a subsequent ticket), this item is dismissed and the branch is clean. If `#100` asks to parse `"hosts"` entries (with names, optional per-Mac ports, validation, and tests), that work is missing and blocks the PR.

## Reviewed and Dismissed
- `src/set-builder/lights.ts:476,483-491` keeping `lights = eosKind()` and calling `lights.create(section)` alongside `readEosSection(section)` — `loadConnectionsConfig` requires `TargetKind['create']` to return `{ target: Target } | { problems: string[] }`, so keeping `lights.create(section)` avoids fabricating a fake `Target`, stays symmetric with `propresenter` at `:493-500`, opens no socket (verified in `eosTarget`), and guarantees exact parity if `eosKind().create` ever diverges from `readEosSection`.
- `src/set-builder/eos.ts` removal of `export const EOS_PORT = 3032` — `git grep EOS_PORT` confirmed zero remaining references anywhere in the repo; `src/set-builder/lights.ts` now gets default port `3032` from `readEosSection`.
- `src/server/eos.ts:19-20,71-80,187` comments against `comments-must-be-load-bearing` — each carries domain meaning the type signatures alone do not (`name: null` marks the `"host"` form; `macs` preserves file order; default port is `3032`; `eosTarget` currently follows only the first Mac) and accurately matches the code beside it.
- `src/server/eos.ts:49-51` discriminated check `if ('problems' in read)` — `EosSettings` is constructed as a fresh `{ macs, cueList }` literal and never carries a `problems` key, so the union narrowing is sound at both compile time and runtime.
- `src/server/eos.ts` bare-checkout compatibility (`setlist-controller#189`) — `readEosSection` adds no imports; `node src/check-config/main.ts` exits 0 in a bare copy with no `node_modules`.
- `src/server/eos.ts:84` not trimming `section.host` — pre-existing, untouched behaviour (`git show 55f2379:src/server/eos.ts:48` also passed `section.host as string`, matching `src/server/atem.ts:82`), and `pnpm check:config` rejects leading/trailing spaces on `host` via `isAllowedAddress`.

## Minor / nits
- `src/set-builder/lights.ts:470`: comment line grew to 173 columns after the edit on `:468-470` while the surrounding comment block wraps around 120 columns.
- `src/set-builder/lights.ts:485`: `readEosSection(section)` runs even when `'target' in made` is false (moving it inside `if ('target' in made)` would avoid one redundant pure call on an invalid `eos` section, though it has no observable effect).

## Test quality
Branch adds no tests (Phase 4.5 tautology audit skipped). Existing tests in `test/eos.test.ts` and `test/set-builder-lights.test.ts` exercise `eosKind` and `connectionSections` on valid (explicit-port) and invalid `eos` sections, though neither asserts `readEosSection`'s default port `3032` or `name: null` directly because both suites intentionally avoid connecting to port `3032` (`test/eos.test.ts:16-18`, `test/set-builder-lights.test.ts:516`). If issue `#100` expects direct unit tests on `readEosSection` (which is pure and opens no socket), add them before merging.

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm build`, and `pnpm check:config` pass locally. Because the Antigravity CLI sandbox blocks loopback sockets and `~/.config`, run outside the sandbox before merge: `pnpm test` (in particular `test/eos.test.ts`, `test/set-builder-lights.test.ts`, `test/check-config.test.ts`, `test/connections-config.test.ts`), `pnpm test:e2e -- e2e/eos.spec.ts e2e/lights.spec.ts`, and `pnpm check:private --range origin/main..HEAD` (plus `pnpm check:private --stdin` on the PR title and body, per `docs/merge-rules.md`).
- **Commit hygiene:** commit this review doc as `setlist-controller#100 pre-PR review 1` (if kept on the branch).
- **Likely reviewer asks:**
  1. Confirm against `nick-vogel/setlist-controller#100` (unreadable offline) whether `"hosts"` parsing is intentionally left to the next ticket (Needs Further Investigation A).
  2. Confirm whether `readEosSection` should have a small pure unit test pinning `{ macs: [{ name: null, host, port: 3032 }], cueList }` when `port` is omitted.

## Verdict
**Ready to open a PR as-is, conditional on Needs Further Investigation A and unsandboxed test/private-terms checks.** Zero CRITICAL, HIGH, MEDIUM, or LOW defects were found in the diff. If `nick-vogel/setlist-controller#100` is strictly the internal `EosMac` / `EosSettings` / `readEosSection` seam refactor for the existing `"host"` form, nothing blocks the PR once the asking session confirms `#100`'s scope and runs `pnpm test`, `pnpm test:e2e`, and `pnpm check:private` outside the sandbox. If `#100` also requires parsing `"hosts"`, the branch is **not ready** until that support and its tests land.
