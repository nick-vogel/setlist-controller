# Pre-PR review: setlist-controller#189 The config lives in the repo, checked and installed

**Branch:** `setlist-controller-189-config-in-repo` vs `origin/main` (merge-base `8ab9d51`, "Merge pull request #110 from nick-vogel/setlist-controller-54-release-copy")
**Reviewed at:** HEAD `315da6c` (setlist-controller#189 Code review: share the RFC 1918 test, walk hosts at any depth, prove no connection) + 0 files with uncommitted changes, 0 untracked files, 18 files total, +531 / −39
**Reviewed against:** issue `nick-vogel/setlist-controller#189` and its spec `nick-vogel/setlist-controller#56`, `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/`. No `CONTEXT.md`, ADRs, plan docs or prior review docs exist for this issue. Run with `--fresh`.
**Date:** 2026-12-03
**Reviewer:** 3 code-review agents (2 finders, 1 tautology audit) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Lint | `pnpm lint` | pass (exit 0) |
| The check on the repository's config | `pnpm check:config` | pass (exit 0) |
| Full suite, first run | `pnpm test`, while the three review agents were also running vitest and git on this machine | 1 failed of 3799: `test/server-job.test.ts`, "never prunes the release current points to, even when it is the oldest". See Needs Further Investigation B |
| That test alone | `pnpm exec vitest run test/server-job.test.ts -t 'never prunes the release current points to'`, three times | pass, three of three |
| Full suite, second run | `pnpm test` on a quiet machine | pass: 125 files, 3792 passed, 7 skipped, 253 s |
| CI | `gh run list --branch setlist-controller-189-config-in-repo` | push run `47186232707` on `315da6c`: success (lint, typecheck, check:config, test, build on `ubuntu-latest`) |
| Build | not run here | covered by the CI run above |
| Private terms and commit metadata | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, `git log --format='%ae %ce'` | pass (exit 0 both, with the list present); both commits are authored and committed by the GitHub noreply address |
| Config equals the installed files | `cmp -s` of each `config/` file against the same name in this machine's app support folder | identical, all three. Whether this machine is the playback Mac was not established. See Needs Further Investigation A |
| The check on a checkout with no packages | `docs/reviews/setlist-controller-189/repro/bare-checkout-check.sh` | `ERR_MODULE_NOT_FOUND` for `uqr`, then the line that blames the config, exit 1. Finding 1 |
| The install script's other node steps on the same bare checkout | `node src/install/print-server-job.ts production` and `node src/install/print-applet.ts`, with `SETLIST_NODE` set, in a `git archive` copy with no `node_modules` | both exit 0, so only the new check needs packages |
| The fix for finding 1 | in a scratch copy, moved `targetKinds` to `src/server/target-kinds.ts`, ran the check under a resolve hook that prints every bare import | exit 0 on the bare copy, no bare import |
| Zero-padded octet | `docs/reviews/setlist-controller-189/repro/leading-zero-host.sh` | the check passes `10.0.010.20`, and `new URL` reads it as `10.0.8.20`. Finding 2 |
| The fix for finding 2 | old and new `isAllowedAddress` over 39 inputs in one `node -e` | 6 differ, all zero-padded, all now rejected |
| Usage errors | `node src/check-config/main.ts --bogus`, `--folder` with no value | stack trace, exit 1, both. Finding 3 |
| Relative folder through pnpm | `(cd src && pnpm --silent check:config --folder ../config)` | reads a `config` folder beside the repository, exit 1. Finding 3 |
| Flag value case, which the suite skips today | scratch copy with one flag in the registry and `"features": { "release_sample": "yes" }` | exit 1, names the file and the flag. The rule holds |
| Native packages | finder A, resolve hook over a run of the check | only `uqr` and `ws` load, never `@julusian/midi` or `atem-connection` |
| What the check reads and writes | finder A, trace of every fs call in a run | source modules, the three config files, one `mkdtemp` and its `rm`. Nothing under `~/Library` |
| Tautology audit, base | scratch worktree at `8ab9d51` with the three test files copied in | every new test red, each a missing-file red, so no proof by itself |
| Tautology audit, mutations | 36 mutations of `main.ts`, `install-config.sh` and `install-launcher.sh` in a scratch worktree of HEAD | 32 turn red a test that states the broken rule. 4 do not: the three of finding 4, and a symlink in place of a copy (Minor / nits) |
| The three kept mutations | `docs/reviews/setlist-controller-189/repro/test-gap-mutations.sh` | `after-stop: 36 passed (36)`, `check-copies: 4 passed (4)`, `check-writes: 26 passed, 1 skipped (27)` |
| E2E suite | `pnpm test:e2e`, not run | the branch touches no browser code |
| Install on the playback Mac | not run | Nick's step after the merge |

**Overall:** The branch does what the ticket asks. The three files are in `config`, the check reads them through the server's loaders and opens no connection, CI runs it, and the install script checks first and copies after the stop. No finding is HIGH or CRITICAL. One MEDIUM: the check needs the checkout's installed packages, which the install doc never installs, so a first install from a fresh clone stops with a message that blames the config. Four LOW findings follow. Fix finding 1 before the PR opens.

## Approach decisions
- The check's command line mirrors the lateness command (`src/lateness/main.ts:11-26`): a `USAGE` text, a caught `parseArgs` error printed with it, exit 2, and a relative path resolved from `INIT_CWD` when pnpm ran the script. Finding 3 conforms to it.
- The old `connections.json` rename and its both-files guard stay (commit `c10c52d`, "setlist-controller#189 Keep the stage config in the repository, checked and installed"). Finding 5 changes their words only.
- The check runs from the checkout, before anything changes, with no installed package. Finding 1 keeps the spec's "the script runs the check first" by taking the packages out of the check's imports, in place of an install step in the checkout or a check run from the release.

## Confirmed Issues

### 1. The install's config check needs the checkout's installed packages, and a missing one reads as a bad config — MEDIUM
- **Location:** `src/check-config/main.ts:9`, `scripts/install-config.sh:15-20`, `scripts/install-launcher.sh:18`
- **Attribution:** introduced. `src/check-config/main.ts` and `scripts/install-config.sh` are new files, and the call at `install-launcher.sh:18` is a new line. At `8ab9d51` the script's node steps (`src/install/print-server-job.ts`, `src/install/print-applet.ts`) load no package: both exit 0 in a `git archive` copy with no `node_modules`, and `git diff --stat 8ab9d51 -- src/install src/launcher` is empty.
- **Real-world trigger:** a first install on a Mac from a fresh clone, by `docs/install.md` section 4 to the letter. The doc runs `pnpm install` in the checkout only "before you open the app with Dev" (`docs/install.md:82`). Since setlist-controller#54 the script installs packages in the release folder alone (`scripts/install-launcher.sh:74`). A playback Mac whose main checkout already holds its packages is not hit.

**Evidence** —
```ts
// src/check-config/main.ts:9
import { targetKinds } from '../server/start-up.ts';
```
```bash
# scripts/install-config.sh:16-17
if ! node "$REPO_ROOT/src/check-config/main.ts" --folder "$CONFIG" >/dev/null; then
  echo "The config in $CONFIG failed pnpm check:config, so nothing was installed. Fix the files above through a pull request to main, and run this again." >&2
```
`start-up.ts` imports `server.ts`, which reaches `src/server/setup.ts:2` (`uqr`) and `src/server/hub.ts:3` (`ws`).

**Failure mode** — a checkout with no `node_modules` → `node` exits 1 with `ERR_MODULE_NOT_FOUND: Cannot find package 'uqr'` → the script prints "The config in … failed pnpm check:config … Fix the files above through a pull request to main" and stops. No config file is at fault, and `docs/install.md:86` promises "It names each file and its problem." Executed: `repro/bare-checkout-check.sh` prints exactly that and `exit=1`.

**Recommended fix** — move `targetKinds` out of `start-up.ts` into a module that imports only the kinds, so the check loads no package. Proved in a scratch copy: with this move the check exits 0 on a bare checkout and a resolve hook sees no bare import.

New file `src/server/target-kinds.ts`, holding the function as it stands at `src/server/start-up.ts:35-46` with its two comments:
```ts
import { join, resolve } from 'node:path';
import type { TargetKind, TargetKinds } from './connections-config.ts';
import { eosKind } from './eos.ts';
import { proPresenterKind } from './propresenter.ts';

export function targetKinds({ atem, appSupport }: { atem: TargetKind; appSupport: string }): TargetKinds {
  return {
    atem,
    eos: eosKind(),
    propresenter: proPresenterKind({ statePath: join(appSupport, 'propresenter-picks.json'), slideTimingPath: resolve(import.meta.dirname, '../../config/slide-timing.json') }),
  };
}
```
```diff
--- a/src/check-config/main.ts
-import { targetKinds } from '../server/start-up.ts';
+import { targetKinds } from '../server/target-kinds.ts';
--- a/src/server/start-up.ts
-import { join, resolve } from 'node:path';
+import { join } from 'node:path';
-import type { TargetKind, TargetKinds } from './connections-config.ts';
-import { eosKind } from './eos.ts';
+import type { TargetKind } from './connections-config.ts';
-import { proPresenterKind } from './propresenter.ts';
+import { targetKinds } from './target-kinds.ts';
```
and `start-up.ts:35-46` goes. A new test in `test/check-config.test.ts`, which CI runs on Linux too:
```ts
it('runs from a checkout with no installed packages, as the install script runs it on a fresh clone', async ({ onTestFinished }) => {
  const bare = await mkdtemp(join(tmpdir(), 'check-config-bare-'));
  onTestFinished(() => rm(bare, { recursive: true, force: true }));
  for (const part of ['src/check-config', 'src/server', 'src/shared', 'config']) {
    await mkdir(dirname(join(bare, part)), { recursive: true });
    await cp(join(REPO_ROOT, part), join(bare, part), { recursive: true });
  }

  const result = spawnSync('node', [join(bare, 'src/check-config/main.ts')], { encoding: 'utf8' });

  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
});
```

**Remediation brief**
- **Design intent:** `pnpm check:config` reads the config through the server's own loaders, target kinds and flag registry, so the check and the server cannot disagree. The install script runs it from the checkout before it changes anything, and since setlist-controller#54 the checkout's packages are not part of an install: only the release folder gets `pnpm install`. So the check must run with Node alone. The ATEM kind is handed in for the same reason the server hands it in: its library is a package. The new test sits in the OS temp folder on purpose, where no `node_modules` is above it. The other rigs sit in `dist`, where the worktree's packages are found, which is why no test saw this.
- **Full surface:** `src/server/target-kinds.ts` (new); `src/check-config/main.ts:9`; `src/server/start-up.ts:1`, `:7`, `:8`, `:11` (imports), `:35-46` (the function and its comment, moved), `:73` (the call, unchanged); `test/check-config.test.ts` (the new test and its imports: `cp` from `node:fs/promises`, `dirname` from `node:path`, `tmpdir` from `node:os`). `grep -rn "targetKinds" src` shows no other importer: `src/server/server.ts` and the tests use an option of the same name, not the function.
- **Must preserve:** the new module lives in `src/server/`, so `resolve(import.meta.dirname, '../../config/slide-timing.json')` names the same file, the release's own for Production. The key order `atem`, `eos`, `propresenter`. `startUp` still awaits `natives.loadAtemKind()` before it builds the kinds (`start-up.ts:73`). Pinned by `test/start-up.test.ts`, `test/native-loaders.test.ts`, `test/check-config.test.ts`, `test/install-config.test.ts` and `test/server-job.test.ts`. Exit 1 for a config problem stays.
- **Do not touch:** the message at `scripts/install-config.sh:17`, and the second check inside `install` (Minor / nits). The scratch folder at `src/check-config/main.ts:37-40` (Minor / nits).
- **Failure of the fix:** a later change that imports a package into a module the check loads brings the failure back. The new test then goes red, in CI as well. The script's message would again blame the config, which the test is the backstop for.
- **Proof:** `docs/reviews/setlist-controller-189/repro/bare-checkout-check.sh` prints `exit=1` after `ERR_MODULE_NOT_FOUND` now, and `exit=0` after. The new test fails now on `expect(result.stderr).toBe('')`: `pnpm exec vitest run test/check-config.test.ts -t 'no installed packages'`. The test itself was not executed by this review; the script was.

### 2. A zero-padded octet passes the address rule, and ProPresenter would dial another address — LOW
- **Location:** `src/check-config/main.ts:93-99`
- **Attribution:** introduced, in a new file.
- **Real-world trigger:** someone types a padded octet into a config host, such as `10.0.010.20`. No config holds one today, so there is no user path yet. LOW, capped: raise it if a committed config ever holds a padded octet, check with `grep -nE '"host": "[0-9.]*(^|[".])0[0-9]' config/*.json`.

**Evidence** —
```ts
const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
if (!octets || octets.some((octet) => octet > 255)) return false;
```

**Failure mode** — `Number('010')` is 10, so `010.0.0.1` passes as private. ProPresenter reaches its host through `fetch`, whose URL parser reads a padded octet as octal: `010.0.0.1` is `8.0.0.1`, a public address, and `10.0.010.20` is `10.0.8.20`. Eos and the ATEM resolve the same text as decimal. Executed: `repro/leading-zero-host.sh` prints "is good", `exit=0`, then `fetch dials 10.0.8.20 and node:net isIPv4 says false`.

**Recommended fix** —
```diff
+import { isIPv4 } from 'node:net';
 function isAllowedAddress(host: unknown): boolean {
-  if (typeof host !== 'string') return false;
-  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
-  if (!octets || octets.some((octet) => octet > 255)) return false;
-  const [a, b, c] = octets;
+  if (typeof host !== 'string' || !isIPv4(host)) return false;
+  const [a, b, c] = host.split('.').map(Number);
```
and one more row in the `it.each` at `test/check-config.test.ts:134-141`: `['an address with a zero-padded octet', { propresenter: { host: '10.0.010.20' } }, '10.0.010.20']`.

**Remediation brief**
- **Design intent:** every `host` under `targets` is one address, read the same way by every reader, in a range that names no place. `isIPv4` takes four decimal octets of 0 to 255 with no padding, which is the one spelling `fetch`, `net` and `dgram` agree on.
- **Full surface:** `src/check-config/main.ts:1-4` (the import), `:93-99`; `test/check-config.test.ts:134-141`.
- **Must preserve:** every row of that `it.each` and "passes a host in each allowed range" (`test/check-config.test.ts:149-157`). Old and new function agree on all 33 inputs tried that have no padded octet: the seven allowed ranges, `172.15.0.1`, `172.32.0.1`, `10.0.0.256`, three and five octets, leading and trailing space, a trailing newline, a port, `::1`, a `.local` name, `0.0.0.0`, the empty string, hex, an exponent, a number, null, an array and an object.
- **Do not touch:** `isPrivateAddress` in `src/shared/address.ts`. The setup screen's address pick calls it on addresses the OS gives, and the review commit `315da6c` shared it on purpose.
- **Proof:** `docs/reviews/setlist-controller-189/repro/leading-zero-host.sh` prints `exit=0` now and `exit=1` after, naming `connections-production.json` and the host.

### 3. A mistyped option ends in a stack trace with the bad-config exit code, and a relative `--folder` is read from the repository root — LOW
- **Location:** `src/check-config/main.ts:25-26`
- **Attribution:** introduced, in a new file.
- **Real-world trigger:** Nick types `pnpm check:config --fodler dist/x`, or runs it from a subfolder with a relative path. The install script and CI pass no option or an absolute one, so neither is hit.

**Evidence** —
```ts
const { values } = parseArgs({ options: { folder: { type: 'string', default: resolve(import.meta.dirname, '../../config') } } });
const folder = resolve(values.folder);
```

**Failure mode** — `node src/check-config/main.ts --bogus` prints `node:internal/util/parse_args/parse_args:102`, a stack, and exits 1, the code that means "the config is bad". `--folder` with no value does the same. `(cd src && pnpm --silent check:config --folder ../config)` reports three missing files in a `config` folder beside the repository, exit 1, since pnpm runs the script from the package root. The repo's nearest precedent, `src/lateness/main.ts:11-26`, catches the error, prints it with a usage text, exits 2, and resolves a relative path from `INIT_CWD` (`nearest-in-repo-precedent`).

**Recommended fix** —
```diff
-const { values } = parseArgs({ options: { folder: { type: 'string', default: resolve(import.meta.dirname, '../../config') } } });
-const folder = resolve(values.folder);
+const USAGE = `Usage: pnpm check:config [--folder <folder>]
+
+Checks connections-production.json, connections-dev.json and pedal.json in the repository's config folder, or in the
+folder --folder names.`;
+
+let parsed;
+try {
+  parsed = parseArgs({ options: { folder: { type: 'string' } } });
+} catch (error) {
+  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
+  process.exit(2);
+}
+const from = (process.env.npm_lifecycle_event === 'check:config' && process.env.INIT_CWD) || process.cwd();
+const folder = parsed.values.folder === undefined ? resolve(import.meta.dirname, '../../config') : resolve(from, parsed.values.folder);
```
The header comment's two usage lines (`src/check-config/main.ts:18-20`) go, since `USAGE` now says them. Two tests in `test/check-config.test.ts`: an option the command does not take exits 2 with the usage on stderr and no stack line, and a relative `--folder` given through `pnpm --silent check:config` from a subfolder is read from that subfolder.

**Remediation brief**
- **Design intent:** exit 1 means the config has a problem, and each line names a file. A command line the check cannot read is another kind of failure: exit 2, one line and the usage, as the lateness command does.
- **Full surface:** `src/check-config/main.ts:13-26`; `test/check-config.test.ts` (two new tests). `scripts/install-config.sh:16` passes an absolute `--folder`, and `resolve(from, <absolute>)` returns it unchanged.
- **Must preserve:** the default folder with no option. Exit 0 and the "is good" line, exit 1 with the problems. `test/check-config.test.ts`, `test/install-config.test.ts` and the three config tests of `test/server-job.test.ts` pin them.
- **Do not touch:** the direct `node` spawn in the tests' `check()` helper. It mirrors `test/check-private-terms.test.ts:44`, as the commit says.
- **Proof:** `node src/check-config/main.ts --bogus; echo $?` prints a stack and 1 now, one line plus the usage and 2 after. `(cd src && pnpm --silent check:config --folder ../config); echo $?` prints three missing-file lines and 1 now, the "is good" line and 0 after.

### 4. Three rules of the config step have no test that can go red — LOW
- **Location:** `test/server-job.test.ts:411-451`, `test/install-config.test.ts:33-78`, `test/check-config.test.ts:55-61`, `:83-88`
- **Attribution:** introduced. The tests are new, and the rules are this ticket's.
- **Real-world trigger:** none today, since the code is right. LOW, capped: a later edit of `scripts/install-launcher.sh`, such as the merge of a parallel ticket that the spec expects there, moves the config install above the stop, and the suite stays green.

**Evidence** — `repro/test-gap-mutations.sh` breaks each rule in a scratch worktree of HEAD and runs the tests that should notice:
```
after-stop: Tests  36 passed (36)
check-copies: Tests  4 passed (4)
check-writes: Tests  26 passed | 1 skipped (27)
```

**Failure mode** —
- `after-stop`: the script installs the config before `stop_job`. The ticket says "After it has stopped the server's job", and `scripts/install-config.sh:5` says why. No test sees the order.
- `check-copies`: `install-config.sh check` copies the three files too, before the job is stopped and before the git checks. The step's own tests stay green.
- `check-writes`: the check rewrites `pedal.json` in the folder it reads. "leaves the folder as it was" (`test/check-config.test.ts:55-61`) compares file names only.
- `test/check-config.test.ts:83-88` is named "names the file and the target" and never asserts the target.

**Recommended fix** — four additions, no deletion.
1. `test/fake-launchctl.ts:21-22`, one knob in the `bootout` branch, after the not-loaded line: `if [[ -n "\${FAKE_BOOTOUT_SNAPSHOT:-}" ]]; then cp "$FAKE_BOOTOUT_SNAPSHOT" "$FAKE_RECORD.at-bootout"; fi`. The rig's header comment at `:7-13` lists what the fakes do, so it gains the knob in the same commit. `run` in `test/server-job.test.ts:174-178` gains the optional `env` that `failedRun` at `:181-185` already takes. Then:
```ts
it("replaces an installed config file only once the server's job has stopped", async ({ onTestFinished }) => {
  const rig = await fakeRig(onTestFinished, 'install-launcher');
  const scratch = await scratchCheckout(rig);
  await run(scratch, 'scripts/install-launcher.sh', rig);
  const installed = join(settings(rig.home), 'connections-production.json');
  await writeFile(installed, 'a hand edit');
  await writeFile(rig.loaded, '');

  await run(scratch, 'scripts/install-launcher.sh', rig, { FAKE_BOOTOUT_SNAPSHOT: installed });

  expect(readFileSync(`${rig.env.FAKE_RECORD}.at-bootout`, 'utf8')).toBe('a hand edit');
  expect(readFileSync(installed, 'utf8')).toBe(readFileSync(join(scratch.checkout, 'config/connections-production.json'), 'utf8'));
});
```
2. `test/install-config.test.ts`:
```ts
it('checks a good config and installs nothing, with check', async ({ onTestFinished }) => {
  const rig = await fakeRig(onTestFinished, 'install-config');
  const root = await scratchRoot(rig);

  const result = step(root, rig, 'check');

  expect(result.status).toBe(0);
  expect(result.stdout).toBe('');
  expect(existsSync(support(rig))).toBe(false);
});
```
3. `test/check-config.test.ts:55-61`: read the text of the three files before the check and expect the same three texts after it, beside the name check.
4. `test/check-config.test.ts:83-88`: add `expect(result.stderr).toContain('"eos"')`.

**Remediation brief**
- **Design intent:** the step has two modes. `check` reads and changes nothing, so it can run before the script has stopped anything. `install` replaces files, and runs only once the job is stopped, so no running server holds a file while it is replaced. The fake launchctl is the one place a test can see the moment of the stop, so the knob records what the installed file held then.
- **Full surface:** `test/fake-launchctl.ts:7-13`, `:21-22`; `test/server-job.test.ts:174-178` and one new test beside `:423`; `test/install-config.test.ts` (one new test, `existsSync` from `node:fs`); `test/check-config.test.ts:55-61`, `:83-88`.
- **Must preserve:** every existing test. "opens no connection to any target" and "a host nested deeper in a section" are the review commit `315da6c`'s proofs. `run`'s callers pass three arguments, so the fourth is optional. The knob is unset in every other test, so the fake behaves as now.
- **Do not touch:** the flag value test at `test/check-config.test.ts:117-125`, skipped while the registry is empty (Reviewed and Dismissed). The two overlapping copy tests (Reviewed and Dismissed).
- **Proof:** `docs/reviews/setlist-controller-189/repro/test-gap-mutations.sh`, after the new tests are committed. Every line reads all passed now, and each line shows at least one failed after. None of the four additions was executed by this review; the script is their proof.

### 5. Comment hygiene — LOW (aggregated)
- `scripts/install-launcher.sh:33-34` — "When both exist, only Nick can tell which one holds the Dev targets, so the script stops before it changes anything." → "When both exist, the script stops before it changes anything, so Nick sees the old file before it goes."
- `scripts/install-launcher.sh:38` — "Keep the Dev targets in $DEV_CONNECTIONS, delete $OLD_CONNECTIONS, and run this again." → "The install replaces $DEV_CONNECTIONS with the repository's config/connections-dev.json, so delete $OLD_CONNECTIONS, and run this again." It matches `docs/install.md:95`, and still names both paths, which `test/server-job.test.ts:465-466` asserts.
- `docs/install.md:583` — "The server reads the file at start, so restart it after a change (section 7)." → "The server reads the file at start, so install it after a change (section 7).", as `docs/install.md:452` reads since this branch.
- `docs/install.md:638` — the same sentence, the same correction.
- `README.md:39` — "The server reads the file once at start, so restart it after a change." → "The server reads the file once at start, so install it and start the server again after a change."

## Needs Further Investigation
### A. Whether the three files equal the playback Mac's — run the compare there
The three `config` files are byte-identical to the files in the app support folder of the machine this review ran on. The ticket's first criterion names the playback Mac, and this review did not establish that it is the same machine. On the playback Mac, in the main checkout, `for f in connections-production.json connections-dev.json pedal.json; do cmp "config/$f" "$HOME/Library/Application Support/setlist-controller/$f"; done` prints nothing when they are equal. The first install there is the second proof: it prints an "Installed … whose content changed." line for any file that differs. Neither connections file has a `midi` entry, so with these files the pedal hears nothing. If the playback Mac's pedal works today, its files differ from these.

### B. One failure of "never prunes the release current points to, even when it is the oldest" — the failed install's stderr
The first full run failed that one test in `test/server-job.test.ts:387`, with "Command failed" from an install inside `installedReleases`, 5.3 s in. The three review agents were running vitest, git worktrees and node on the machine at the time. The test passed alone three times, its file passed, and the second full run was green. The branch does not edit that test, and it adds two runs of the check to every install the rig makes. The rig's `run` (`test/server-job.test.ts:174-178`) drops the script's stderr, so the cause is not known. A recurrence with the stderr in hand would settle whether it is load or the branch.

## Reviewed and Dismissed
- A `host` outside `targets`, or under a key other than `host`, is not checked — the ticket scopes the rule to "a `host` under `targets`", and the rule file says the same.
- The check fails ` 10.0.0.1` with a leading space though ProPresenter trims it — the ticket asks for an IPv4 address, and a stricter check is the intent.
- The flag value test is skipped (`test/check-config.test.ts:117-125`) — the registry is empty, the test says so, and it runs by itself once a flag lands. Executed with a stub flag in a scratch copy: exit 1, naming the file and the flag. `test/flags.test.ts` holds the rule at the reader.
- The tests spawn `node` on the command, not `pnpm` — the private-terms tests do the same (`test/check-private-terms.test.ts:44`), and one test runs `pnpm --silent check:config`.
- "prints no line when no file changed" repeats part of the copy test — the ticket lists it as a test of its own.
- The step's failure test asserts `8.8.8.8` in stderr — it shows the check's lines reach the terminal through the step, which the doc promises.
- "installs the repository's three config files with the release" overlaps the step's copy test — it is the one test that the launcher calls the step.
- The old test "creates neither when neither exists" is gone — its rule is reversed on purpose, and the new test covers the reverse.
- The "opens no connection" test cannot see the ATEM's UDP — a mutation that starts every target turns it red through the stand-in client, so the rule is held. A line saying so is in Minor / nits.
- The `targetKinds` hoist and the `isPrivate` move change behaviour — they do not: same bodies, same key order, same `import.meta.dirname`, the ATEM kind still awaited first.
- The check needs a native package on Linux CI — it loads neither, and the CI run is green.
- The uninstall script needs a change — it keeps the connections files, as its comment and the doc say.
- The lights routine passage at `docs/install.md:486` is stale — the lights step is unchanged by the ticket.
- No `midi` entry in the committed files — they match the installed files on this machine (see A).

## Minor / nits
- `scripts/install-config.sh:17`: the second check, inside `install`, runs after the job is stopped and the old plists are gone, and its message still says "nothing was installed". It can only fail if the first check passed seconds earlier.
- `scripts/install-config.sh:30-32`: `cp` writes through a symlink, copies into a directory of the same name, and is not a rename. `.current.next` at `scripts/install-launcher.sh:97-98` is the pattern if it ever matters.
- `src/check-config/main.ts:37-40`, `:62`: the scratch folder is made and removed and nothing is read or written in it, and an error between the two leaves it behind.
- `src/check-config/main.ts:55`, `:71-73`: each connections file is read and parsed twice.
- `src/check-config/main.ts:51`, `:83-84`: a `host` that is not a string is reported twice, by the kind and by the address rule.
- `src/check-config/main.ts:46`, `:60`: some lines name the path twice, since the loaders' messages hold it too.
- `test/check-config.test.ts:159-179`: the test does not say that the ATEM's UDP is unobserved and that the stand-in client is what refuses.
- `src/launcher/main.ts:112`: the app's dialog still says "Write it, then open the app again." where `docs/install.md:118` now says to run the install script. The ticket holds the app unchanged, so this is a follow-up.
- `test/install-config.test.ts:31`: the expected text is read from the scratch root after the step ran, so a symlink in place of a copy passes the copy test. The failure tests catch it.

## Test quality
Tests added: 26 that run and 1 skipped in `test/check-config.test.ts` and `test/install-config.test.ts`, plus 2 added and 1 rewritten in `test/server-job.test.ts`. Green against `8ab9d51`: 0, though every red there is a missing-file red, so the proof is the mutation run: 32 of 36 mutations turn red a test that states the broken rule. Tautology shapes found: 0 mocked units, 0 unread snapshots, 0 assertion-free tests. To strengthen: the four additions of finding 4. To delete: none. `test/install-config.test.ts` and the install tests of `test/server-job.test.ts` are macOS only, so CI on `ubuntu-latest` never runs them. Finding 1's new test is written to run there.

## Before opening the PR
- **CI readiness:** typecheck, lint and `pnpm check:config` pass here, and the push run on `315da6c` is green. The full suite is green on a quiet machine. The install tests run only on a Mac, so run `pnpm test` on one after remediation.
- **Commit hygiene:** the tree is clean. This doc and `docs/reviews/setlist-controller-189/repro/` are the only new files. Both commits carry the noreply address, and `pnpm check:private --range origin/main..HEAD` passes.
- **Likely reviewer asks:** proof that the files equal the playback Mac's (A), and what a first install on a second Mac needs (finding 1).

## Verdict
Ready to open the PR once finding 1 is fixed. It is the one finding that stops an install the doc describes, and its fix is a moved function and one test. Findings 2 to 5 are LOW and can ride in the same remediation pass or follow as tickets. Nothing found blocks an install on a Mac whose main checkout already holds its packages. No prior review findings were claimed, so none are counted.

## Remediation — 2026-12-03
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `f0ad3cc` setlist-controller#189 pre-PR review 1 finding 1: the install's config check needed the checkout's installed packages | red→green: `pnpm exec vitest run test/check-config.test.ts -t 'no installed packages'` (ERR_MODULE_NOT_FOUND for `uqr` before, pass after); `repro/bare-checkout-check.sh` `exit=1` before, `exit=0` after; preserve suites `test/start-up.test.ts`, `test/native-loaders.test.ts`, `test/check-config.test.ts`, `test/install-config.test.ts`, `test/server-job.test.ts` green | 1 (the moved comment gains one sentence: the module imports no package, so the check runs with Node alone) | fixed, proved by execution |
| 2 (LOW) | — deferred | — | — | LOW tail, not worked this round |
| 3 (LOW) | — deferred | — | — | LOW tail, not worked this round |
| 4 (LOW) | — deferred | — | — | LOW tail, not worked this round |
| 5 (LOW) | — deferred | — | — | LOW tail, not worked this round |

### Known regressions, deferred
- None.

### Rework briefs
- None.
