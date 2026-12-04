# Pre-PR review: setlist-controller#101 The eos section takes a hosts list of named Macs

**Branch:** `setlist-controller-101-eos-hosts-list` vs `origin/main` (merge-base `fec0fcf`, "Merge pull request #196 from nick-vogel/setlist-controller-100-eos-named-macs-list")
**Reviewed at:** HEAD `9b8c63e` (setlist-controller#101 The eos section takes a hosts list of named Macs) + 0 files with uncommitted changes, 0 untracked files, 7 files total, +363 / −37
**Reviewed against:** issue not read: no network; judged against commit `9b8c63e` ("setlist-controller#101 The eos section takes a hosts list of named Macs"), `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, `docs/install.md`, `docs/merge-rules.md`, and `docs/reviews/setlist-controller-100/pre-pr-review-1.md`. (`docs/reviews/setlist-controller-101/pre-pr-review-1.md` through `pre-pr-review-7.md` belong to the earlier archived `setlist-controller-archive#101` "Rehearsal: count-off into a section" and are unrelated; numbering continues at 8 per review doc convention.) Run with `--fresh`.
**Date:** 2026-12-03
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `vite`, `vitest`) |
| Typecheck | `pnpm typecheck` (`tsc`, includes `src`, `web`, `test`, `e2e`) | pass (exit 0) |
| Lint | `pnpm lint` (`eslint .`) | pass (exit 0) |
| Build | `pnpm build` (`vite build`) | pass (exit 0; `dist/web` built in 80ms) |
| Config check | `pnpm check:config` (`node src/check-config/main.ts`) | pass (exit 0 on `config/`) |
| Pure unit suites | `pnpm exec vitest run test/pages.test.ts test/conflict-markers.test.ts test/readme.test.ts test/readme-lights.test.ts` | pass: 4 files, 277 passed |
| Config & flag suites (sandbox) | `pnpm exec vitest run test/check-config.test.ts test/connections-config.test.ts test/flags.test.ts` | `test/check-config.test.ts`: 23/24 passed (including bare-checkout no-`node_modules` test and no-socket test; 1 failed only because `pnpm` warns `EPERM` reading `~/.npmrc` in the sandbox); `test/connections-config.test.ts`: 9/15 passed (6 failed with loopback `connect EPERM`); `test/flags.test.ts`: 9/20 passed (11 failed with loopback `connect EPERM`) |
| Socket-backed suites (`test/eos.test.ts`, `test/set-builder-lights.test.ts`, full `pnpm test`, `pnpm test:e2e`) | not completed in sandbox | loopback TCP connections (`127.0.0.1`) fail with `EPERM` in this sandbox; requires an unsandboxed run (the asking session / CI) |
| Private terms & commit metadata | `git log --format=fuller fec0fcf..HEAD` + full manual inspection of all 7 changed files; `pnpm check:private` not run in sandbox | `9b8c63e` is authored and committed by the GitHub noreply address; diff contains no org, person, sermon, public IP, or home-folder details, but new example addresses use `192.168.10.113` / `192.168.10.111` instead of RFC 5737 `192.0.2.x` (Confirmed Issue 1). `pnpm check:private --range origin/main..HEAD` failed with `EPERM` reading `/Users/nick/.config/setlist-controller/private-terms.txt` outside the workspace — must run outside the sandbox before merge |
| Differential probe against `$BASE` and HEAD (`src/server/eos.ts`) | `node` in `mktemp -d` comparing `git show fec0fcf:src/server/eos.ts` and HEAD `src/server/eos.ts` across 21 valid and invalid `"host"`-form inputs | 21/21 byte-identical on `readEosSection(section)` and `eosKind().create(section, flags)` (with `release_lights_failover` both off and on); no scope leak onto the `"host"` form |
| `"hosts"` parser & `loadConnectionsConfig` probe | `node` in `mktemp -d` exercising `readEosSection`, `eosKind().create`, and `loadConnectionsConfig` on 4 valid `"hosts"` inputs (default port `3032`, explicit port, trimmed names, single Mac, ignored section-level `port`, prototype-name keys), 8 invalid `"hosts"` combinations, and custom/default flag registries | all assertions passed |
| `set-builder/lights.ts` `lightsStep` probe | `node` in `mktemp -d` invoking `lightsStep` against a minimal `.als` set and empty show folder (stops before any socket) with valid and invalid `"hosts"` configs | valid `"hosts"` config passes `connectionSections` and reaches `no-template`; both-`"host"`-and-`"hosts"` config stops with the server's exact sentence |
| Tautology audit (Phase 4.5) | static inspection of all 18 added tests in `test/eos.test.ts` and 4 edited fixtures in `test/check-config.test.ts`; base-checkout execution not run | base-checkout execution skipped (non-Claude run cannot use `git worktree add`, and `test/eos.test.ts` requires loopback sockets blocked by sandbox); static audit found no tautology shapes, and noted `test/eos.test.ts:3915` is an intentional backward-compatibility guard for the `"host"` form with the flag on |

**Overall:** The implementation is clean, well-structured, and preserves `"host"`-form behaviour byte-for-byte while adding `"hosts"` parsing, validation, flag-gated Mac naming on the Lights row and its four connection problem lines, and `flags` wiring through `loadConnectionsConfig`. Zero CRITICAL, HIGH, or MEDIUM defects were found. Three LOW items surfaced: new example addresses in `src/server/eos.ts` and `test/eos.test.ts` use stage-subnet RFC 1918 IPs (`192.168.10.113` / `192.168.10.111`) instead of RFC 5737 (`192.0.2.x`) per `.claude/rules/public-repository.md`, three new `readEosSection` parsing rules (`name.trim()`, per-Mac default port `3032`, and ignoring section-level `port`) lack direct unit tests, and one adjacent comment above `showLines` drifted. Ready to open a PR with these LOW follow-ups (or after remediating them) once the asking session runs the socket-backed suites and `pnpm check:private` outside the sandbox and confirms `#101`'s acceptance criteria.

## Approach decisions
- Single `eos` section reader (carried from `setlist-controller#100`): `src/server/eos.ts` exports `readEosSection(section): EosSettings | { problems: string[] }` returning a non-empty tuple `macs: [EosMac, ...EosMac[]]` and `cueList`; both `eosKind().create` and `src/set-builder/lights.ts` read the `eos` section through it.
- Feature flags wired through `loadConnectionsConfig`: `loadConnectionsConfig(path, kinds, registry = FLAGS)` builds the server's `Flags` reader once and passes it to each `TargetKind['create'](section, flags)` as an optional second argument, returning `flags` on `ConnectionsConfig` so `startServer` and every target kind share the same reader while callers that pass no `flags` read every flag off.
- Flag-gated Mac naming: `eosKind().create` accepts `"hosts"` regardless of `release_lights_failover` and passes `failover ? read.macs[0].name : null` to `eosTarget`, so `Mac: <name>` on the Lights row and Mac naming in the four connection problem lines appear only when `release_lights_failover` is on and the Mac has a name.

## Confirmed Issues

### 1. New "hosts" example addresses use RFC 1918 stage-subnet IPs instead of RFC 5737 — LOW
- **Location:** `src/server/eos.ts:104`, `src/server/eos.ts:111`, `src/server/eos.ts:117` (and `src/server/eos.ts:24-25`, `test/eos.test.ts:3937,3942,3947,3958`)
- **Attribution:** Introduced — `git show fec0fcf:src/server/eos.ts` contains neither `192.168.10.113` nor `192.168.10.111`; `git log --oneline --reverse -S'192.168.10.113' fec0fcf..HEAD` returns `9b8c63e setlist-controller#101 The eos section takes a hosts list of named Macs`.
- **Real-world trigger:** Whenever an operator triggers one of the new `"hosts"` config validation errors or reads the header example in `src/server/eos.ts`, the new example strings use stage-subnet RFC 1918 addresses (`192.168.10.113`, `192.168.10.111`) instead of RFC 5737 (`192.0.2.x`), contrary to `.claude/rules/public-repository.md:17-18` ("Write a new example address from RFC 5737 (`192.0.2.x`)"). No private identity is exposed (RFC 1918 addresses are explicitly safe to keep where pre-existing), so this is a LOW repo-rule conformance defect.
**Evidence** — `src/server/eos.ts:104-118`:
```ts
  if (!Array.isArray(hosts) || hosts.length === 0) return ['The lights\' "hosts" must list the Macs that run Eos, each with a "name" and a "host", such as [{ "name": "iMac", "host": "192.168.10.113" }].'];
  ...
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      problems.push(`${place} must have a "name" and a "host", such as { "name": "iMac", "host": "192.168.10.113" }.`);
      return;
    }
    ...
    if (!filled(host)) problems.push(`${capitalized(mac)} needs a "host", the address of the Mac that runs Eos, such as "192.168.10.113".`);
```
**Failure mode** — The branch introduces five new example IP literals on `192.168.10.x` (`192.168.10.113` and `192.168.10.111`, the latter matching `config/connections-production.json:4`) in violation of `.claude/rules/public-repository.md:17-18`, whereas `docs/install.md:443,448` already uses `192.0.2.21` for Eos examples.
**Recommended fix** — Replace the new example addresses with RFC 5737 documentation addresses (`192.0.2.21` and `192.0.2.22`) across the new strings, doc comment, and tests (unless `nick-vogel/setlist-controller#101`'s issue body explicitly pinned `"192.168.10.113"` verbatim):
```diff
--- a/src/server/eos.ts
+++ b/src/server/eos.ts
@@ -101,17 +101,17 @@
 function hostsProblems(hosts: unknown): string[] {
-  if (!Array.isArray(hosts) || hosts.length === 0) return ['The lights\' "hosts" must list the Macs that run Eos, each with a "name" and a "host", such as [{ "name": "iMac", "host": "192.168.10.113" }].'];
+  if (!Array.isArray(hosts) || hosts.length === 0) return ['The lights\' "hosts" must list the Macs that run Eos, each with a "name" and a "host", such as [{ "name": "iMac", "host": "192.0.2.21" }].'];
   const problems: string[] = [];
   const names = new Map<string, string>();
   hosts.forEach((entry: unknown, index) => {
     const place = `Mac ${index + 1} in the lights' "hosts"`;
     if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
-      problems.push(`${place} must have a "name" and a "host", such as { "name": "iMac", "host": "192.168.10.113" }.`);
+      problems.push(`${place} must have a "name" and a "host", such as { "name": "iMac", "host": "192.0.2.21" }.`);
       return;
     }
     const { name, host, port } = entry as Record<string, unknown>;
     const mac = filled(name) ? `the lights' Mac "${name}"` : place;
     if (!filled(name)) problems.push(`${place} needs a "name", such as "iMac".`);
-    if (!filled(host)) problems.push(`${capitalized(mac)} needs a "host", the address of the Mac that runs Eos, such as "192.168.10.113".`);
+    if (!filled(host)) problems.push(`${capitalized(mac)} needs a "host", the address of the Mac that runs Eos, such as "192.0.2.21".`);
```
**Remediation brief**
- **Design intent:** `.claude/rules/public-repository.md` allows existing RFC 1918 addresses and `config/` stage addresses to stay, while requiring any newly written example IP address in code, comments, docs, or tests to come from RFC 5737 (`192.0.2.0/24`, e.g. `192.0.2.21` as in `docs/install.md:443`).
- **Full surface:** `src/server/eos.ts:24-25` (header comment example: `192.168.10.113` -> `192.0.2.21`, `192.168.10.111` -> `192.0.2.22`), `src/server/eos.ts:104`, `src/server/eos.ts:111`, `src/server/eos.ts:117`, and `test/eos.test.ts:3937`, `test/eos.test.ts:3942`, `test/eos.test.ts:3947`, `test/eos.test.ts:3958`.
- **Must preserve:** Pre-existing `"host"`-form example `"192.168.10.50"` at `src/server/eos.ts:17,92` and its assertion in `test/eos.test.ts:93`; all validation rules and non-IP wording in `hostsProblems` and `test/eos.test.ts:3933-3989`.
- **Do not touch:** `config/connections-production.json` (real stage config, explicitly permitted by `.claude/rules/public-repository.md:25-27`) and pre-existing `"192.168.10.50"` / `"192.168.10.240"` examples in `src/server/eos.ts:17,92`, `src/server/propresenter.ts`, and `src/server/atem.ts`.
- **Proof:** `git grep -n '192\.168\.10\.11[13]' -- src/server/eos.ts test/eos.test.ts` returns zero matches, and `pnpm exec vitest run test/eos.test.ts` (outside sandbox) plus `pnpm typecheck && pnpm lint` pass.

### 2. Three new "hosts" parsing rules in `readEosSection` have no test coverage — LOW
- **Location:** `src/server/eos.ts:144-147`
- **Attribution:** Introduced — `git show fec0fcf:src/server/eos.ts` had no `"hosts"` branch in `readEosSection`; `git log --oneline --reverse -S'name: name.trim()' fec0fcf..HEAD` returns `9b8c63e setlist-controller#101 The eos section takes a hosts list of named Macs`.
- **Real-world trigger:** Any future edit to `readEosSection` that drops `name.trim()`, drops `port ?? DEFAULT_PORT` (3032), or lets a section-level `port` override/fail a `"hosts"` config would ship with the entire test suite green, because `test/eos.test.ts` intentionally avoids port `3032` and never passes padded Mac names or a section-level `port` on a `"hosts"` config, and no test in the repo calls `readEosSection` directly (`git grep readEosSection test/` returns 0 matches).
**Evidence** — `src/server/eos.ts:143-147`:
```ts
  if (section.hosts === undefined) return { macs: [{ name: null, host: section.host as string, port: (section.port as number | undefined) ?? DEFAULT_PORT }], cueList };
  // The "hosts" form: each Mac by its trimmed name, its host as written and its own port, 3032 when
  // left out. The section's "port" is the "host" form's alone, and is ignored here.
  const [first, ...rest] = (section.hosts as { name: string; host: string; port?: number }[]).map(({ name, host, port }) => ({ name: name.trim(), host, port: port ?? DEFAULT_PORT }));
  return { macs: [first!, ...rest], cueList };
```
**Failure mode** — Removing `.trim()`, changing `port ?? DEFAULT_PORT`, or applying section-level `port` validation/fallback to `"hosts"` breaks zero tests in `test/eos.test.ts` or `test/check-config.test.ts` (which only asserts exit status `0`, not the parsed `EosSettings` values).
**Recommended fix** — Add a pure unit `describe('readEosSection', ...)` block in `test/eos.test.ts` (opening no socket and never connecting to port `3032`) asserting the three rules directly:
```ts
describe('readEosSection', () => {
  it('defaults a Mac port to 3032 when left out, trims each Mac name, and keeps explicit ports in file order', () => {
    expect(
      readEosSection({
        hosts: [
          { name: '  iMac  ', host: '192.0.2.21' },
          { name: 'Production Mac', host: '192.0.2.22', port: 3035 },
        ],
        cueList: 2,
      }),
    ).toEqual({
      macs: [
        { name: 'iMac', host: '192.0.2.21', port: 3032 },
        { name: 'Production Mac', host: '192.0.2.22', port: 3035 },
      ],
      cueList: 2,
    });
  });

  it('ignores a section-level port in the "hosts" form, even one out of range', () => {
    expect(
      readEosSection({
        hosts: [{ name: 'iMac', host: '192.0.2.21' }],
        port: 70000,
        cueList: 1,
      }),
    ).toEqual({
      macs: [{ name: 'iMac', host: '192.0.2.21', port: 3032 }],
      cueList: 1,
    });
  });
});
```
**Remediation brief**
- **Design intent:** `readEosSection` (`src/server/eos.ts:139-148`) is the pure parser shared by `eosKind` and `src/set-builder/lights.ts`. In the `"hosts"` form it returns every Mac in file order with `name.trim()`, `host` as written, `port ?? 3032`, and ignores any section-level `port` (which belongs to the `"host"` form alone). Because live tests in `test/eos.test.ts` must never open a socket to port `3032`, pure unit tests on `readEosSection` are the only safe way to pin default port `3032`.
- **Full surface:** `test/eos.test.ts:7` (import `readEosSection` alongside `eosKind`) and a pure `describe('readEosSection', ...)` block in `test/eos.test.ts` (after line 3990).
- **Must preserve:** `test/eos.test.ts` never connects to port `3032` (`test/eos.test.ts:16-18`); all existing tests in `test/eos.test.ts` stay unchanged.
- **Do not touch:** `src/server/eos.ts:143-147` (the implementation is correct; only test coverage is missing) and `src/server/eos.ts:146` leaving `host` untrimmed (see Reviewed and Dismissed).
- **Proof:** `pnpm exec vitest run test/eos.test.ts -t "readEosSection"` (runs pure with zero sockets even inside the sandbox) passes, and fails if `.trim()`, `?? DEFAULT_PORT`, or the `else` guard on `section.port` at `src/server/eos.ts:93` is broken.

### 3. Comment hygiene — LOW (aggregated)
- `src/server/eos.ts:725-727` — `The lights row's read-only lines: the live cue, once Eos has named one, as the line the row always shows` → `The lights row's read-only lines: the Mac the lights follow (when named) and the live cue, once Eos has named one, as the lines the row always shows`

## Needs Further Investigation
### A. Confirm `"hosts"` edge-case specs against `nick-vogel/setlist-controller#101` — read issue `#101` on GitHub
Because this sandbox has no network access (`gh` cannot reach GitHub), the issue body of `nick-vogel/setlist-controller#101` was not read. Confirm against `gh issue view 101 --repo nick-vogel/setlist-controller` that:
1. Ignoring a section-level `"port"` on the `"hosts"` form (rather than rejecting it as a problem) matches `#101`.
2. Accepting a 1-entry `"hosts"` list (minimum 1 Mac, not minimum 2) matches `#101`.
3. Accepting `"hosts"` when `release_lights_failover` is off (while hiding the Mac name on the row and in problem lines) matches `#101`.
4. `#101` did not explicitly mandate `"192.168.10.113"` verbatim in the problem sentences (which would override Confirmed Issue 1).

### B. Unsandboxed execution of socket-backed test suites and `pnpm check:private` — run outside the sandbox
The Antigravity CLI sandbox blocks loopback TCP connections (`connect EPERM 127.0.0.1`) and reads outside the workspace (`/Users/nick/.config/setlist-controller/private-terms.txt`). Before opening/merging the PR, verify green outside the sandbox:
- `pnpm test` (specifically `test/eos.test.ts` including all 18 new tests, `test/connections-config.test.ts`, `test/flags.test.ts`, `test/check-config.test.ts`, `test/set-builder-lights.test.ts`)
- `pnpm check:private --range origin/main..HEAD` (and `pnpm check:private --stdin` on PR title/body per `docs/merge-rules.md`)

## Reviewed and Dismissed
- `src/server/eos.ts:793` calling `report.state(macLines, [], null)` on reconnect when `listRead` is already `true` — `src/server/connections.ts:419` clears `state`, `list`, and `listCurrent` whenever a target goes `offline`, so on reconnect `list` is already `[]` until Eos sends an active cue (`showLines()`) or `readCues()` finishes (`finish()`), matching flag-off behaviour while showing `Mac: <name>` immediately.
- `src/server/eos.ts:146` leaving `entry.host` untrimmed — matches `"host"`-form `src/server/eos.ts:143` and `src/server/atem.ts:82`, explicitly declared in `src/server/eos.ts:144` ("its host as written"), and `pnpm check:config` rejects padded hosts via `isAllowedAddress`.
- `src/server/eos.ts:107` duplicate-name tracking with `Map<string, string>` — safe against prototype-key names such as `toString`, `constructor`, and `__proto__` (verified by execution in probe), and stores first name as written so `"iMac"` / `" imac "` problem text mirrors the config file verbatim.
- `src/server/connections-config.ts:57` keeping `features?: unknown` on `ConnectionsConfig` alongside `flags: Flags` — required by `test/flags.test.ts:103` where a custom `REGISTRY` with non-`FlagName` entries is passed to generic `readFlags(..., REGISTRY)`; removing `features` would require making `loadConnectionsConfig` generic over `Registry`.
- `src/server/connections-config.ts:73` passing a custom `registry` without `release_lights_failover` into `eosKind().create` — `readFlags`'s `read` safely defaults unknown names to `false` (verified by execution in probe).
- `src/set-builder/lights.ts:484` calling `lights.create(section)` with no `flags` argument — `set-builder/lights.ts` never starts the target and only reads `read.macs[0]` (`host`, `port`, `cueList`), so omitting `flags` has no effect (verified by `lightsStep` probe on valid and invalid `"hosts"` configs).
- `test/eos.test.ts:3831,3849,3916` calling `logged.mockRestore()` at the end of each test instead of `afterEach` — mirrors all five pre-existing `vi.spyOn(console, 'error')` tests in `test/eos.test.ts:1098,1265,1285,1318,1373` (`nearest-in-repo-precedent`).
- `test/eos.test.ts:3915-3928` (`read a "host" config with the flag on as before`) passing unchanged at `$BASE` — intentional non-regression guard for the new flag-on branch in `eosKind().create`; fails if `"host"`-form targets accidentally render `Mac: null` or a Mac name when `release_lights_failover` is on.

## Minor / nits
- `src/check-config/main.ts:54` (untouched by this branch) still calls `readFlags(loaded.features, FLAGS).status().problems.forEach(say)` even though `loadConnectionsConfig(path, kinds)` now returns `loaded.flags` built with `FLAGS`; simplifying it to `loaded.flags.status().problems.forEach(say)` would drop the redundant `readFlags` call and `FLAGS`/`readFlags` imports.
- `test/flags.test.ts:100` (untouched by this branch) still has the comment `The read function has no call site yet`, which is now outdated because `src/server/eos.ts:70` reads `release_lights_failover`.
- `test/eos.test.ts:3748-3749` has a double blank line before `describe('the lights on a list of named Macs', ...)`.

## Test quality
tests added: 18 (plus 4 fixtures updated in `test/check-config.test.ts`) · green against `$BASE` (assert nothing new): not executed (non-Claude run cannot use `git worktree add`, and `test/eos.test.ts` requires loopback sockets blocked by sandbox; static analysis indicates 17/18 would fail at `$BASE` and 1/18 at `test/eos.test.ts:3915` is an intentional backward-compatibility guard for the `"host"` form with the flag on) · tautology shapes found: 0 · coverage gap: add pure unit tests for `readEosSection` covering `name.trim()`, per-Mac default port `3032`, and ignored section-level `port` (Confirmed Issue 2).

## Before opening the PR
- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm build`, and `pnpm check:config` pass locally. Run outside the sandbox before merge: `pnpm test`, `pnpm test:e2e -- e2e/eos.spec.ts e2e/lights.spec.ts`, and `pnpm check:private --range origin/main..HEAD` (plus `pnpm check:private --stdin` on PR title and body).
- **Commit hygiene:** commit this review doc as `setlist-controller#101 pre-PR review 8`.
- **Likely reviewer asks:**
  1. Confirm `#101` scope items in Needs Further Investigation A against GitHub.
  2. Switch the new `"hosts"` example IPs from `192.168.10.113` / `192.168.10.111` to RFC 5737 `192.0.2.x` (Confirmed Issue 1) and add pure unit tests on `readEosSection` (Confirmed Issue 2).

## Verdict
**Ready with follow-ups (conditional on Needs Further Investigation A and B).** Zero CRITICAL, HIGH, or MEDIUM defects were found; the three confirmed findings are all LOW (RFC 5737 example IPs per `.claude/rules/public-repository.md`, pure unit tests for `readEosSection`'s `"hosts"` parsing rules, and one stale comment above `showLines`). Remediating all three is cheap and self-contained before opening the PR, or they can ship as follow-ups once the asking session confirms `#101`'s acceptance criteria and verifies `pnpm test` and `pnpm check:private` outside the sandbox.

## Remediation — 2026-12-03
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | — deferred | — | — | deferred: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |
| 2 (LOW) | — deferred | — | — | deferred: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |
| 3 (LOW, comment hygiene) | — deferred | — | — | deferred: LOW tail, default scope is CRITICAL, HIGH and MEDIUM (eng-pipeline#34) |

No finding was CRITICAL, HIGH or MEDIUM, so this round changed no code, ran no proof command and dispatched no verify agent. The three LOW findings stay open for Nick to opt in to; their briefs above are unchanged and ready to work as written.

### Known regressions, deferred
- None. This round made no fix commits.

### Rework briefs
- None.
