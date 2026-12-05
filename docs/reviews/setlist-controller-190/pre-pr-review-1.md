# Pre-PR review: setlist-controller#190 The install script writes the secrets from SOPS

**Branch:** `setlist-controller-190-install-writes-sops-secrets` vs `origin/main` (merge-base `8e7404b`, "Merge pull request #251 from nick-vogel/build-set-heading-warning")
**Reviewed at:** HEAD `b8c3396` (Merge remote-tracking branch 'origin/main' into setlist-controller-190-install-writes-sops-secrets) + 0 files with uncommitted changes, 0 untracked files, 13 files total, +748 / −8. The one commit of work is `6767a66` (setlist-controller#190 The install script writes the secrets from SOPS). Pull request #252 is open on this head.
**Reviewed against:** issue `nick-vogel/setlist-controller#190` and the secrets parts of its spec `nick-vogel/setlist-controller#56`, `AGENTS.md`, `.claude/rules/public-repository.md`, the global rules in `~/.claude/rules/`, and the Approach decisions of `docs/reviews/setlist-controller-189/pre-pr-review-1.md`. No `CONTEXT.md`, ADRs, plan docs or prior review docs exist for this issue. Run with `--fresh`.
**Date:** 2026-12-04
**Reviewer:** Claude (Fable 5.2), as the second opinion after the Antigravity run hit its quota: 3 code-review agents (2 finders, 1 tautology audit) + verify pass. The run was unattended, so nothing was asked of anyone. Where the skill offers a choice at the end (remediate, file follow-ups, commit the doc), none was taken: this doc and its `repro/` folder are left uncommitted for the session that asked.

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present |
| Typecheck | `pnpm typecheck` | pass (exit 0) |
| Lint | `pnpm lint` | pass (exit 0) |
| Full suite | `pnpm test` on a quiet machine, before the agents started | pass: 156 files, 4348 passed, 6 skipped, 433 s |
| CI | `gh pr checks 252` | pass on `b8c3396`: lint, type check, config check, build, and the six test shards on `ubuntu-latest` |
| Build | not run here | covered by the CI run above |
| Private terms and commit metadata | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, `git log --format='%ae %ce'` | pass (exit 0 both); both commits are authored and committed by the GitHub noreply address |
| The server is unchanged | `git diff 8e7404b -- src/server` | empty |
| The inner command with no installed packages (the class of finding 1 of the #189 review) | `git archive HEAD src scripts package.json` into a folder with no `node_modules` in it or above it, then `node src/install/write-secrets.ts` with `HOME` on a scratch folder and the four values in the environment | exit 0, three files written with mode 600. The step needs no package |
| What the real `sops` does | Web sources, since no skill or documentation server covers sops: sops's own docs (getsops.io, "Encrypting and decrypting from other programs" and "Passing Secrets to Other Processes") and its source on GitHub at `main` (`cmd/sops/main.go`, `cmd/sops/subcommand/exec/exec.go`, `exec_unix.go`, `stores/dotenv/store.go`), read 2026-12-04. The installed version is 3.13.3 by the name of its Homebrew folder. `sops` itself was never run | `encrypt` reads stdin when it has no file argument and then requires `--filename-override`; it has `--output`, `--input-type` and `--output-type`, and creates the output file only after the encryption succeeds. `exec-env` keeps the parent's environment unless `--pristine` is given, appends the decrypted lines after it, runs the command with `/bin/sh -c`, and exits with the command's own exit code. The dotenv store turns a backslash and an n into a line break when it loads plain text and back when it emits. All of it matches what the scripts and the fake assume |
| Tautology audit, the base oracle | scratch `git worktree` at `8e7404b` under the scratchpad with the five test files copied in; then the same with stubs of the missing code (a step script that exits 0, an empty seed, and a writer that writes the three files with no check) | 33 tests added. At the plain base all 33 are red by set-up only (the step script and the `secrets:seed` script do not exist). With the stubs all 33 reach an assertion and go red. Green at the base or on a stub: 0. No removal test, no mocked unit, no snapshot, no test with no assertion |
| Tautology audit, mutations of the branch's code | 14 one-line changes, each run against the affected test file in the scratch worktree | 12 caught: the file mode (two variants), always rewriting (two variants), a write before the check, a value printed on success, the seed's refusal removed, a value as an argument to `sops`, the `sops` on `PATH` check removed, the step moved after the stop, the step moved before the refusals, the token value rule removed. 1 survived: a refusal that prints the value it refuses. 1 caught by 1 of 12 failure tests only: the leader secret printed before the exit. Finding 1 |
| Finding 1 | `docs/reviews/setlist-controller-190/repro/value-in-refusal-message.sh` | `Tests 31 passed (31)`, then `SURVIVED`, exit 1 |
| The fix for finding 1 | in a scratch copy of HEAD, the diff below applied to the two test files | real code: 31 of 31 pass, `tsc` and `eslint` clean. With the surviving mutation: 3 tests red (two in the step's file, one in the seed's). With the leader printed before the exit: 10 red |
| Finding 2 | `docs/reviews/setlist-controller-190/repro/inherited-name.sh` | three `Wrote` lines, `exit=0`, and a token file that holds the shell's value |
| The fix for finding 2 | in the scratch copy, `env -u` for the four names before `sops`, and a test for the case | the new test passes, and the step's, the seed's and the install script's tests stay green (77 of 77 across four files with every fix below applied together) |
| Finding 3 | `docs/reviews/setlist-controller-190/repro/write-failure.sh` | two `Wrote` lines, an `EISDIR` error, `stack lines: 3`, `exit=1` |
| The fix for finding 3 | in the scratch copy, the catch below, and a test with the token file's path a folder | exit 1, one line that names the file, no stack line, no temporary file left |
| Finding 4 | `docs/reviews/setlist-controller-190/repro/seed-unknown-option.sh` | the `Wrote` line, `exit=0`, `SOPS file: written` |
| The fix for finding 4 | in the scratch copy, `parseArgs` with no options before the first read | `--help` prints the unknown option and the usage, exit 2, no file; the seed's 12 tests stay green |
| The fix for finding 5 | in the scratch copy, the two imports below and one `export` | `tsc` and `eslint` clean; `test/leader-secret.test.ts`, the step's, the seed's and the install script's tests green |
| The seed, then the install (spec #56: "report all three secret files as unchanged") | a throwaway test in the scratch copy: the seed on a token file laid out by hand, then the step on the file the fake wrote | three `Kept` lines. The rule holds, and no test in the branch states it. Finding 7 |
| A `sops` that cannot decrypt | a throwaway test in the scratch copy: a `sops` first on `PATH` that prints one line and exits 128 | the step exits 128 with that line and writes nothing. The rule holds, and no test in the branch states it. Finding 7 |
| A `sops` that is not executable | `spawn('sops')` with a mode 644 `sops` first on `PATH` | the error code is `EACCES`, so the seed's "Could not run sops" line is reachable. Finding 7 |
| The four names and `PCO_ENV` in the reviewing shell | `printenv <name> >/dev/null` for each, presence only | none is set. Findings 2 and 6 are capped by it |
| Test isolation | read by finder B across every user of `fakeRig` | no test, under any `SOPS_ENV_DIR`, `PCO_ENV` or `HOME` a developer has, reads the real secrets repo, runs the real `sops` or writes under the real home |
| Not run: the real `sops`, the secrets repo and its creation rule | off limits for this run | see Needs Further Investigation A |
| Not run: `scripts/install-launcher.sh` itself, and `pnpm test:e2e` | the install script is off limits; the change touches no web or server code | the install script's tests run it against the fake `launchctl`, `pnpm` and `sops` |

**Overall:** The branch does what the ticket asks. The step sits in the right place in the install script, checks every value before it writes, writes each file for the owner alone by a rename, and prints no value, and each of those was proved by a mutation that a test caught. One coverage claim does not hold: the tests check output for four fixed values, and the failing runs hold other values, so a refusal that printed the value it refuses would pass every test. Fix that before the merge. The seven LOW findings are small and can follow.

## Approach decisions
- A command's argument handling mirrors the lateness command (`src/lateness/main.ts:11-26`): a `USAGE` text, a caught `parseArgs` error printed with it, exit 2. Carried from the #189 review. Finding 4 conforms to it.
- The secrets step takes the four names out of its own environment in the shell, before `sops` runs, with `env -u`. `sops exec-env --pristine` was rejected: it drops `HOME` and `PATH`, which the inner command needs, and the tests point `HOME` at the rig. Finding 2.
- "No value in any output" is checked against the values the run held, read from the files the test wrote, and not against a fixed list. Finding 1.
- A file that cannot be written ends the inner command with one line that names it, and the files written before it stay: every value was checked first, so each holds a good value and a second run finishes the job. Finding 3.
- The install imports the server's own constants (`APP_SUPPORT`, `SECRET`, the two file names) in place of copies. The server's behaviour does not change, and `place` in the writer stays its own function. Finding 5.
- The token file stays at its default path whatever `PCO_ENV` names, as the spec's "to its own folder" says, and the docs say so. Finding 6.
- A fake command fails on a switch in its environment, as `FAKE_BOOTSTRAP_ERROR` does in `test/fake-launchctl.ts:19`. Finding 7.

## Confirmed Issues

### 1. The "no value in any output" check never looks for the values the failing runs hold — MEDIUM
- **Location:** `test/install-secrets.test.ts:52-59` (`step`), `test/seed-secrets.test.ts:45-52` (`seed`)
- **Attribution:** introduced. Both files are new in `6767a66` (`git log --oneline --reverse -S'not.toContain(value)' 8e7404b..HEAD` names it alone).
- **Real-world trigger:** none today: the code prints no value on any path, by reading and by the runs above. The trigger is a later edit that adds the value to a refusal ("is not 32 lowercase hex characters, it is ..."), which is the natural way to make that message more helpful, and which every test would pass. MEDIUM by the tautology audit's rule for a coverage claim the branch does not have, and because the value is the only thing that guards the leader page.

**Evidence** —
```ts
// test/install-secrets.test.ts
const VALUES = [LEADER, PRODUCER, CLIENT_ID, PCO_SECRET];
...
    for (const value of VALUES) {
      expect(result.stdout).not.toContain(value);
      expect(result.stderr).not.toContain(value);
    }
...
    await writeSopsFile(setup.envs, bad.text.replace(LEADER, '1111222233334444555566667777aaaa'));
```
**Failure mode** — The ticket asks for tests that cover "each failure with nothing written" and "no value in any output". In every failure test the SOPS file holds a leader of `1111...aaaa`, and in two of them the bad value is the upper-case leader or the 31-character producer. None of those contains one of the four fixed strings (`toContain` is case-sensitive, and the short producer is a part of the fixed one, not the other way round). The seed's bad leader is `cut short`. So the check passes whatever a failure prints. Proved: with `problem: \`${name} is not 32 lowercase hex characters. It is ${value}.\`` in `src/install/secrets.ts:37`, all 31 tests of the two files pass. With `console.error(process.env.LEADER_SECRET)` before the exit in `src/install/write-secrets.ts`, 11 of the 12 failure tests pass.

**Recommended fix** — Check the values the run held, read from the files the test wrote. Run in a scratch copy: green on the real code, red on both mutations.
```diff
--- a/test/install-secrets.test.ts
+++ b/test/install-secrets.test.ts
 import { spawnSync } from 'node:child_process';
+import { existsSync, readFileSync } from 'node:fs';
 import { chmod, cp, mkdir, readdir, readFile, stat, symlink, utimes, writeFile } from 'node:fs/promises';
@@
-  function step({ root, rig, env }: Setup, extra: NodeJS.ProcessEnv = {}) {
+  function step({ root, rig, env, envs }: Setup, extra: NodeJS.ProcessEnv = {}) {
     const result = spawnSync(join(root, 'scripts/install-secrets.sh'), [], { env: { ...env, ...extra }, cwd: rig.home, encoding: 'utf8' });
-    for (const value of VALUES) {
+    const held = existsSync(sopsFile(envs))
+      ? readFileSync(sopsFile(envs), 'utf8').split('\n').filter((line) => line.includes('=')).map((line) => line.slice(line.indexOf('=') + 1)).filter((value) => value.length >= 8)
+      : [];
+    for (const value of [...VALUES, ...held]) {
--- a/test/seed-secrets.test.ts
+++ b/test/seed-secrets.test.ts
+import { existsSync, readFileSync } from 'node:fs';
 import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
@@
-  async function seed({ env }: Setup, extra: NodeJS.ProcessEnv = {}) {
+  async function seed({ env, rig }: Setup, extra: NodeJS.ProcessEnv = {}) {
     const result = await runScript('secrets:seed', [], { env: { ...env, ...extra } });
-    for (const value of VALUES) {
+    const held = [leaderFile(rig), producerFile(rig)].filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8').trim()).filter((value) => value.length >= 8);
+    for (const value of [...VALUES, ...held]) {
```
**Remediation brief**
- **Design intent:** The four values reach the inner command only through its environment and the seed only through the three files it reads. No output of either command, on success or on any refusal, may hold one. A refusal names the name (`LEADER_SECRET`), never the value. The tests are the only guard on that, so the check has to look for whatever value the run actually held.
- **Full surface:** `test/install-secrets.test.ts:52-59` (`step`, used by every test of the file) and its import line 2; `test/seed-secrets.test.ts:45-52` (`seed`, used by every test of the file) and its import line 1. Nothing in `src/` changes.
- **Must preserve:** `step` stays synchronous: four tests read `.status` off its return in one expression (`test/install-secrets.test.ts:132`, `:151`, `:170`, `:204`). The four fixed values stay in the check, so the tests with no SOPS file still check them. Every other assertion of both files stays as it is. The diff removes no line.
- **Do not touch:** the failure test in `test/server-job.test.ts:446-462`, which checks no output for a value: its rule is where the step sits in the install script, and the step's own tests hold the output rule (Minor / nits). `validate` in `src/install/secrets.ts`, whose messages are right.
- **Proof:** `docs/reviews/setlist-controller-190/repro/value-in-refusal-message.sh` prints `SURVIVED` and exits 1 now, and must print `CAUGHT` and exit 0 after. Then `pnpm exec vitest run test/install-secrets.test.ts test/seed-secrets.test.ts` passes on the real code.

### 2. A name the SOPS file lacks passes the check when the shell that runs the install exports it — LOW
- **Location:** `scripts/install-secrets.sh:27`, with `src/install/write-secrets.ts:13`
- **Attribution:** introduced. Both files are new in `6767a66`.
- **Real-world trigger:** two things at once: a hand edit of the SOPS file that drops or misspells a name, and the same name exported in the shell that runs the install, for example after `source ~/.config/setlist-controller/pco.env`, which the token file's `export` lines allow. None of the four names is set in the reviewing shell. LOW, capped: upgrade to MEDIUM if any of the four is exported in the shell the maintainer installs from. Check with `for N in LEADER_SECRET PRODUCER_SECRET PCO_CLIENT_ID PCO_SECRET; do printenv "$N" >/dev/null && echo "$N is set"; done`, which prints no value.

**Evidence** —
```sh
# scripts/install-secrets.sh:27
exec sops exec-env "$FILE" "$(printf '%q %q' "$(command -v node)" "$REPO_ROOT/src/install/write-secrets.ts")"
```
```ts
// src/install/write-secrets.ts:13
const checked = validate(process.env);
```
**Failure mode** — `sops exec-env` gives the command the parent's environment with the decrypted lines appended (sops's `exec.go`: `env = os.Environ()` unless `--pristine`). So the writer cannot tell a value from the SOPS file from one the shell already had. With `PCO_SECRET` missing from the file and exported in the shell, the step exits 0, prints three `Wrote` lines and writes a token file from the shell's value, where the ticket says "a missing or empty name ... fails the step by name before any file is written". A name the file does hold wins over the shell's, since the last entry of a repeated name is the one a child process gets, so only a missing name is affected. Proved with the fake `sops`, which passes the environment on the same way: `repro/inherited-name.sh`.

**Recommended fix** —
```diff
--- a/scripts/install-secrets.sh
+++ b/scripts/install-secrets.sh
-exec sops exec-env "$FILE" "$(printf '%q %q' "$(command -v node)" "$REPO_ROOT/src/install/write-secrets.ts")"
+exec env -u LEADER_SECRET -u PRODUCER_SECRET -u PCO_CLIENT_ID -u PCO_SECRET sops exec-env "$FILE" "$(printf '%q %q' "$(command -v node)" "$REPO_ROOT/src/install/write-secrets.ts")"
```
With a test in `test/install-secrets.test.ts`, written first: the SOPS file has no `PCO_SECRET` line, the step runs with `{ PCO_SECRET: 'from-the-shell-7c1d' }` as `extra`, and it exits 1 with `PCO_SECRET is missing or empty.` on stderr and the home folder empty.

**Remediation brief**
- **Design intent:** The SOPS file is the one source of the four values at install time. The step checks all four before it writes any file, so a broken SOPS file never replaces a working secret. The values reach the inner command only through the environment `sops exec-env` builds, and the server never calls `sops`.
- **Full surface:** `scripts/install-secrets.sh:27` only. The seed (`src/install/seed-secrets.ts:32-46`) builds its own `env` object from the three files and never reads `process.env` for a value, so it has no such gap. `src/install/secrets.ts:9` holds the four names in TypeScript; the shell line repeats them, and the test above fails if one is left out for the name it uses.
- **Must preserve:** `exec`, so the step's exit code is `sops`'s and through it the inner command's (the failure tests of `test/install-secrets.test.ts` and `test/server-job.test.ts:446` read status 1). The `command -v sops` refusal at line 20 stays before it (`test/install-secrets.test.ts:229`). The inner command stays one fixed string of two quoted paths. `HOME` and `PATH` still reach the inner command.
- **Do not touch:** the `printf '%q %q'` quoting (Reviewed and Dismissed). Do not swap in `--pristine` (Approach decisions).
- **Proof:** `docs/reviews/setlist-controller-190/repro/inherited-name.sh` prints `exit=0` and `token file: written, lines holding the shell's value: 1` now, and must print `PCO_SECRET is missing or empty.`, `exit=1` and `token file: not written` after. If `env` is not on `PATH` the `exec` fails with 127 and the install stops before it stops the server, as with a missing `sops`.

### 3. A file that cannot be written ends the step in a stack trace, with the files before it already replaced — LOW
- **Location:** `src/install/write-secrets.ts:36-43`
- **Attribution:** introduced. The file is new in `6767a66`.
- **Real-world trigger:** the token file's path is a folder, or `~/.config/setlist-controller` or the app support folder cannot be written, or the disk is full. No such state is known on the Mac. LOW: the failure is loud, the install stops before it stops the server, and the files written first hold checked values.

**Evidence** —
```ts
for (const target of targets) {
  if (await unchanged(target)) {
    console.log(`Kept ${target.path}, which is unchanged.`);
  } else {
    await place(target);
    console.log(`Wrote ${target.path}, which changed.`);
  }
}
```
**Failure mode** — Every other failure of the install ends in one sentence that says what was and was not done. A failed `rename` or `writeFile` here is an uncaught rejection: Node prints the error object and its stack, with no line that says which file was not written or that the server still runs. Proved: with a folder at the token file's path, `repro/write-failure.sh` prints two `Wrote` lines, then `Error: EISDIR ...` with three stack lines, exit 1. The trace holds paths only, no value. No test makes a write fail, so the clean-up in `place` (the `finally` that removes the temporary file) never runs in a test on its failing path (`test-every-fallback-path`).

**Recommended fix** — Run in a scratch copy with a line of this shape.
```diff
--- a/src/install/write-secrets.ts
+++ b/src/install/write-secrets.ts
   } else {
-    await place(target);
+    try {
+      await place(target);
+    } catch (error) {
+      console.error(`Could not write ${target.path}: ${error instanceof Error ? error.message : String(error)}. Any file named above was written, and this one and any after it were not. Nothing else was installed, and the server still runs as it did. Fix the path, and run this again.`);
+      process.exit(1);
+    }
     console.log(`Wrote ${target.path}, which changed.`);
   }
```
With a test in `test/install-secrets.test.ts`, written first: a folder at the token file's path, the step exits 1, stderr names the token file and holds no line that starts with four spaces and `at `, no value is in any output, and the token file's folder holds `pco.env` alone, so no temporary file outlived the failure.

**Remediation brief**
- **Design intent:** The inner command checks all four values, then writes three files in a fixed order (leader, producer, token), each by a temporary file beside it and a rename, so a reader sees the old file or the new one, whole. It prints one line per file. A failure of the step leaves the server running and `releases/current` as they were, because `install-launcher.sh` runs the step before it stops the server and stops on a non-zero exit.
- **Full surface:** `src/install/write-secrets.ts:36-43` only. The seed's reads already fail in one line each (`src/install/seed-secrets.ts:34-41`).
- **Must preserve:** the `Kept` and `Wrote` lines, word for word and in order (`test/install-secrets.test.ts:99-103`, `:140-144`, `:159-163`). The check before any write (`validate` at line 13; the eleven failure tests and "fails with nothing written on a first run"). The `finally` in `place` that removes the temporary file. The fs error's message holds paths only, so the new line holds no value.
- **Do not touch:** the exact-600 test in `unchanged` and the `mode: 0o600` in `place` (Reviewed and Dismissed: umask, a 400 file, a symlink). `placeSecret` in `src/server/leader-secret.ts`.
- **Proof:** `docs/reviews/setlist-controller-190/repro/write-failure.sh` prints `stack lines: 3` now, and must print one `Could not write` line that names `<work>/home/.config/setlist-controller/pco.env`, `stack lines: 0` and `exit=1` after. What still holds when the write fails: the original error's message is in the line, the files written before it hold checked values, and the install script's `set -e` stops it before the stop of the server.

### 4. The seed runs on any argument, `--help` included — LOW
- **Location:** `src/install/seed-secrets.ts` (no argument is read anywhere in the file)
- **Attribution:** introduced. The file is new in `6767a66`.
- **Real-world trigger:** `pnpm secrets:seed --help`, typed to see what the command does before running it, on a Mac with the three files and a clone of the secrets repo with no `local.env` yet. LOW: the result is the encrypted file the command was going to write anyway, not committed, and a second run refuses.

**Evidence** — the file's first statement after its imports and `fail` is the read of `SOPS_ENV_DIR` (line 22). `git grep -n "parseArgs\|process.argv" -- src/install/seed-secrets.ts` finds nothing.

**Failure mode** — `repro/seed-unknown-option.sh` runs the seed with `--help` against the fake `sops`: it prints the `Wrote` line, exits 0 and leaves the SOPS file written. The repo's commands refuse an option they do not know with the usage and exit 2 (`src/lateness/main.ts:11-26`), which the #189 review recorded as the approach for a command's arguments.

**Recommended fix** — Run in a scratch copy.
```diff
--- a/src/install/seed-secrets.ts
+++ b/src/install/seed-secrets.ts
 import { dirname, join } from 'node:path';
+import { parseArgs } from 'node:util';
@@
 const RELATIVE = 'setlist-controller/local.env';
 
+const USAGE = `Usage: pnpm secrets:seed
+
+Moves the leader secret, the producer secret and the Planning Center token this Mac holds into
+setlist-controller/local.env in the secrets repo, through sops encrypt. It takes no option.`;
+
+try {
+  parseArgs({ options: {} });
+} catch (error) {
+  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
+  process.exit(2);
+}
+
 function fail(message: string, code = 1): never {
```
With a test in `test/seed-secrets.test.ts`, written first: `runScript('secrets:seed', ['--help'], ...)` exits 2, stderr holds `Usage: pnpm secrets:seed`, no `sops` ran and the secrets repo folder is empty.

**Remediation brief**
- **Design intent:** The seed is a one-time command the maintainer runs in his own terminal. It reads three files, checks the four values with the install's own rules, and pipes them to one `sops encrypt`. It writes nothing before every check has passed, and it never replaces a file that exists.
- **Full surface:** `src/install/seed-secrets.ts`, before line 22, so an unknown option stops the command before it reads anything. The precedent is `src/lateness/main.ts:11-26`.
- **Must preserve:** every refusal and its exit code 1 (`test/seed-secrets.test.ts:54`, `:99`, `:113`, `:137`), `sops`'s own exit code on a failed encrypt (`:124`), the exact arguments and working folder of the `sops` run (`:76-81`). The existing tests pass no argument, so none changes.
- **Do not touch:** the `spawn` arguments, which sops's source confirms (`--output` is created only after the encryption succeeds).
- **Proof:** `docs/reviews/setlist-controller-190/repro/seed-unknown-option.sh` prints `exit=0` and `SOPS file: written` now, and must print `Unknown option '--help'`, the usage, `exit=2` and `SOPS file: not written` after.

### 5. The install keeps its own copies of the server's secret rule and app support path — LOW
- **Location:** `src/install/secrets.ts:13-15` and `:20`
- **Attribution:** introduced. The file is new in `6767a66`.
- **Real-world trigger:** a later change of the server's rule for a secret (its length, its alphabet) or of the app support folder, made in the server's file alone. The install would then check against the old rule, or write where the server no longer reads. LOW: nothing is wrong today.

**Evidence** —
```ts
// src/install/secrets.ts:13-15
// The server's own rule for a leader or producer secret, in src/server/leader-secret.ts, which the install leaves as it is:
// 128 bits as 32 lowercase hex characters.
const SECRET = /^[0-9a-f]{32}$/;
// src/install/secrets.ts:20
  const support = join(homedir(), 'Library', 'Application Support', 'setlist-controller');
```
**Failure mode** — `src/server/leader-secret.ts:18` holds the same pattern, and `src/server/app-support.ts:7` exports the same path as `APP_SUPPORT`, which the set builder already imports across folders (`src/set-builder/main.ts:6`, `src/set-builder/lights.ts:3`). The comment says the two must agree and nothing checks that they do. The file already imports the two file names from the server, so the copies are a second shape beside the first (`nearest-in-repo-precedent`, `leave-the-code-better`).

**Recommended fix** — Run in a scratch copy: `tsc` and `eslint` clean, `test/leader-secret.test.ts` and the three secrets suites green.
```diff
--- a/src/server/leader-secret.ts
+++ b/src/server/leader-secret.ts
-const SECRET = /^[0-9a-f]{32}$/;
+export const SECRET = /^[0-9a-f]{32}$/;
--- a/src/install/secrets.ts
+++ b/src/install/secrets.ts
 import { homedir } from 'node:os';
 import { join } from 'node:path';
-import { LEADER_SECRET_FILE, PRODUCER_SECRET_FILE } from '../server/leader-secret.ts';
+import { APP_SUPPORT } from '../server/app-support.ts';
+import { LEADER_SECRET_FILE, PRODUCER_SECRET_FILE, SECRET } from '../server/leader-secret.ts';
@@
-// The server's own rule for a leader or producer secret, in src/server/leader-secret.ts, which the install leaves as it is:
-// 128 bits as 32 lowercase hex characters.
-const SECRET = /^[0-9a-f]{32}$/;
-
@@
-  const support = join(homedir(), 'Library', 'Application Support', 'setlist-controller');
-  return { leader: join(support, LEADER_SECRET_FILE), producer: join(support, PRODUCER_SECRET_FILE), token: tokenFilePath(undefined, homedir()) };
+  return { leader: join(APP_SUPPORT, LEADER_SECRET_FILE), producer: join(APP_SUPPORT, PRODUCER_SECRET_FILE), token: tokenFilePath(undefined, homedir()) };
```
The three removed lines of comment and constant are dropped on purpose: the import says where the rule lives.

**Remediation brief**
- **Design intent:** The install writes each file where the server and the build read it today, and refuses a value the server would replace. The server owns the rule for a secret and the app support path. The install follows both, and the ticket's "the server is unchanged" is about what the server does: it reads the same paths and still makes or replaces a secret itself.
- **Full surface:** `src/server/leader-secret.ts:18` (one `export`), `src/install/secrets.ts:1-4`, `:13-16`, `:20-21`. `homedir` stays imported in `secrets.ts`, for the token file's path.
- **Must preserve:** the three paths `secretPaths()` returns (pinned by every file assertion of `test/install-secrets.test.ts` and `test/seed-secrets.test.ts`). The step still runs with no installed package: `src/server/app-support.ts` imports `node:os` and `node:path` only. `APP_SUPPORT` is read once at import and `secretPaths()` read the home folder at each call; both commands are one short process, so the paths are the same. The server's behaviour, held by `test/leader-secret.test.ts`.
- **Do not touch:** `place` in `src/install/write-secrets.ts:54-63`, which looks like `placeSecret` in the server. Sharing them means changing how the server makes a secret, which this ticket leaves alone (Reviewed and Dismissed).
- **Proof:** `pnpm typecheck && pnpm exec vitest run test/install-secrets.test.ts test/seed-secrets.test.ts test/leader-secret.test.ts` passes before and after; `git grep -n "0-9a-f\]{32}" -- src` finds two lines now and must find one after.

### 6. Section 8 says the install writes "this file", and with `PCO_ENV` set the build reads another — LOW
- **Location:** `docs/install.md:412` and `:425`, against `:451`
- **Attribution:** introduced. The two paragraphs are new in `6767a66`; line 451 is on the base.
- **Real-world trigger:** a maintainer who keeps the token file elsewhere through `PCO_ENV`, as line 451 offers, and rotates the token through the SOPS file. `PCO_ENV` is not set in the reviewing shell. LOW, capped: upgrade to MEDIUM if `PCO_ENV` is set on the Mac that installs. Check with `printenv PCO_ENV >/dev/null && echo set`.

**Evidence** —
```
docs/install.md:412  On the maintainer's Mac, the install script writes this file from the SOPS file in the secrets repo ...
docs/install.md:425  It reads the leader and producer secrets and this token file, and pipes the four values to `sops encrypt` ...
docs/install.md:451  ... To keep the file somewhere else, name it in `PCO_ENV` ...
```
**Failure mode** — The install and the seed always use `~/.config/setlist-controller/pco.env` (`src/install/secrets.ts:21`, `tokenFilePath(undefined, homedir())`), and the build reads the file `PCO_ENV` names when it is set (`src/set-builder/main.ts:853`). With `PCO_ENV` set, the install prints `Wrote ... pco.env, which changed.` for a file the build never reads, the build goes on with the old token, and the seed reads a file that may be stale or missing. The code's choice is the spec's ("the token file to its own folder") and a comment in `secrets.ts` records it. The doc is what a reader would get wrong.

**Recommended fix** — One sentence in section 8, after the paragraph at line 412: "The install script and the seed command below use this default path whatever `PCO_ENV` names, so a build run with `PCO_ENV` set reads a file the install does not write."

**Remediation brief**
- **Design intent:** One token file, at its default path, written by the install from the SOPS file. `PCO_ENV` is a build option for a file kept by hand, and the install does not follow it.
- **Full surface:** `docs/install.md`, section 8, one sentence. No doc test pins the paragraph (`test/readme*.test.ts` were searched for the changed text). The untrue half of the rig's comment about `PCO_ENV` is in finding 8.
- **Must preserve:** `secretPaths()` as it is. The rest of section 8.
- **Do not touch:** `src/install/secrets.ts:17-21`. Making the install honour `PCO_ENV` would overturn the Approach decision above.
- **Proof:** `grep -n "whatever \`PCO_ENV\` names" docs/install.md` finds nothing now and must find the sentence after.

### 7. Five rules of the two commands have no test, and two assertions only check copy — LOW (aggregated)
- **Location:** `test/fake-sops.ts`, `test/install-secrets.test.ts`, `test/seed-secrets.test.ts`, `test/server-job.test.ts`, `docs/install.md:116-119`
- **Attribution:** introduced. The three test files are new in `6767a66`.
- **Real-world trigger:** none for a user. Each item is a rule that holds today, shown by a run above, and that a later change could break with the suite green. Item (a) is the failure a new Mac is most likely to meet: `sops` with no key.

**Evidence** — each absence was searched for, not assumed: `git grep -n "FAKE_SOPS\|exit 1\|exit 128" -- test/fake-sops.ts` finds only the record variable; `git grep -n "runScript\|secrets:seed" -- test/install-secrets.test.ts` and `git grep -n "install-secrets.sh" -- test/seed-secrets.test.ts` find nothing; `test/install-secrets.test.ts:113-114` reads the first two arguments and the count only.

**Failure mode** —
- (a) **A `sops` that fails inside `exec-env`**, such as one with no key for the file. The fake's `exec-env` cannot fail, so no test states that the step then exits with `sops`'s code and its message, writes nothing, and stops the install before it stops the server. The run above shows it does. Section 4's list of what stops the secrets step (`docs/install.md:116-119`) leaves the case out.
- (b) **The seed, then the install.** Spec #56 says the install after the seed "must ... report all three secret files as unchanged". No test runs one command on the other's output, so the two could drift apart with both suites green. The run above shows three `Kept` lines today.
- (c) **The inner command.** The ticket says "one fixed inner command". `runs[0].args[2]` is never read, so a value put into the command string, where `ps` shows it, would pass.
- (d) **What the fake cannot observe.** `tests-state-a-rule` asks a test to state its limits. Neither header says that the fake accepts any flag, decrypts nothing, matches no creation rule, and that the real `sops` is met only in the human step of spec #56.
- (e) **The seed's "Could not run sops" line** (`src/install/seed-secrets.ts:59`) has no test. A `sops` on `PATH` that is not executable reaches it, with `EACCES`.
- (f) **Two copy assertions**: `test/install-secrets.test.ts:213` (`toContain('No secret was written.')`) and `test/seed-secrets.test.ts:107` (`toContain('nothing was seeded')`). Each checks a sentence the source writes as a literal, in a test whose branch is already shown by the exit code, the named problem and the state of the files.

**Recommended fix** —
- (a) Add a switch to the fake, as the fake `launchctl` has: `if [[ -n "${FAKE_SOPS_ERROR:-}" ]]; then echo "$FAKE_SOPS_ERROR" >&2; exit 128; fi` after its record line. One test in `test/install-secrets.test.ts`: the step exits 128, stderr is the line, the home folder is empty. One in `test/server-job.test.ts`, beside the test at line 446: the install fails, the record holds the build and no `launchctl` line, and `current` is as it was. Add a third bullet at `docs/install.md:119`: "`sops` cannot decrypt the file, such as with no key for it on this Mac. `sops` prints its own error. Add the key, and run the script again."
- (b) One test in `test/seed-secrets.test.ts`: after the seed on the hand-made token file, copy `scripts/install-secrets.sh` and its sources beside the rig as `test/install-secrets.test.ts:33-39` does, run the step with the same `HOME` and `SOPS_ENV_DIR`, and expect three lines that start with `Kept`.
- (c) In `test/install-secrets.test.ts`, after line 114: `expect(runs[0]!.args[2]).toMatch(/write-secrets\.ts$/)`, and no value of `VALUES` in it.
- (d) One sentence in the header of `test/fake-sops.ts`: the fake takes any flag, decrypts nothing and reads no creation rule, so the flags, the key and the rule are proved only when the maintainer runs the seed and the install with the real `sops` after the merge.
- (e) One test in `test/seed-secrets.test.ts`: a mode 644 `sops` first on `PATH`, exit 1, stderr starts with `Could not run sops:`, no SOPS file.
- (f) Delete the two assertions, and keep the rest of each test.

**Remediation brief**
- **Design intent:** The tests run each script as a child process against a fake `sops` first on `PATH`, with `HOME` and `SOPS_ENV_DIR` under the rig, in the way the launcher tests use the fake `launchctl`. A test states one rule of the ticket and observes it through the exit code, the output and the files. No test runs the real `sops`.
- **Full surface:** `test/fake-sops.ts:4-28` (header and the script), `test/install-secrets.test.ts:113-114` and `:213`, `test/seed-secrets.test.ts:107` and new tests, `test/server-job.test.ts` after `:462`, `docs/install.md:119`.
- **Must preserve:** the fake's record format, which `runs()` parses (`test/fake-sops.ts:50-57`), and its behaviour when `FAKE_SOPS_ERROR` is unset. The seed's own failing `sops` at `test/seed-secrets.test.ts:124-135` may stay or move to the switch. Every exact-sentence assertion that names a path or a name shows which branch ran, and stays: `test/install-secrets.test.ts:75`, `:86`, `:212`, `:242`, `test/seed-secrets.test.ts:62`, `:75`, `:106`, `:119`, `:134`, `:146`.
- **Do not touch:** `readToken` in `test/install-secrets.test.ts:110` and `:186`, which is the build's reader and not the unit under test. The mtime back-dating, `filesState` and `homeFiles`, each of which a mutation turned red.
- **Proof:** each new test is seen red first: (a) with `exec sops` changed to `sops ... || true` in a scratch copy, (b) with the seed's `text.trim()` removed, (c) with a value appended to the inner command, (e) with the `Could not run sops` line removed. Then `pnpm exec vitest run test/install-secrets.test.ts test/seed-secrets.test.ts test/server-job.test.ts` passes.

### 8. Comment hygiene — LOW (aggregated)
- `test/fake-launchctl.ts:84-87` — "So no command finds the real secrets repo, and the install's secrets step never runs the real sops, or the token file another PCO_ENV names." with `delete env.PCO_ENV;` → "So no command finds the real secrets repo, and the install's secrets step never runs the real sops." and delete line 87. The secrets step and the seed ignore `PCO_ENV` (`src/install/secrets.ts:21`), and no command a rig runs reads it (`git grep -n PCO_ENV -- src scripts` names the set builder and the fixture recorder only). The same goes for `PCO_ENV: undefined` in `test/seed-secrets.test.ts:41`.
- `src/install/write-secrets.ts:10-11` — "A file that already holds its value, readable by its owner alone, is left as it is." → "A file that already holds its value, with mode 600, is left as it is." A mode 400 file is readable by its owner alone and is rewritten.
- `src/install/write-secrets.ts:45` — "True when the file holds its value and only its owner can read or write it." → "True when the file holds its value and its mode is 600."
- `docs/install.md:103` — "A file that already holds its value, readable by you alone, is left as it is." → "A file that already holds its value, with mode 600, is left as it is."

## Needs Further Investigation
### A. The real `sops`, end to end — the maintainer's seed and install after the merge
No check in this run or in the suite runs the real `sops`. Its docs and source confirm every flag and behaviour the two scripts rely on (the row in the table above). Two things stay unproved: that the secrets repo's creation rule matches `setlist-controller/local.env` given as `--filename-override` from the repo's root, since the secrets repo was off limits, and that the installed 3.13.3 behaves as `main`'s source reads. The human step in spec #56 settles both: run `pnpm secrets:seed`, run the secrets repo's check, then run the install script, which must report all three secret files as unchanged.

## Reviewed and Dismissed
- A token value that holds a backslash and an n would be changed by sops's dotenv store — the store turns the pair into a line break on load and back into the pair on emit, and `exec-env` passes the emitted lines, so the value comes back as it went in; a Planning Center token is letters and digits. Read in sops's source, not executed.
- `sops exec-env` might exit 0 when its command fails — sops's `toExitError` returns the command's own exit code, so a refused value stops the install.
- The `printf '%q %q'` quoting depends on `/bin/sh` being bash — on macOS it is, and finder A ran a path with a space, a quote, a `$`, a non-ASCII letter and a line break through `/bin/sh -c` and got it back exactly. Spaces and quotes become backslash escapes, which any POSIX shell reads.
- Where the step sits in `scripts/install-launcher.sh:85` — after every refusal and the build, before the stop. Moving it either way turned `test/server-job.test.ts:446` red.
- The step needs the checkout's installed packages, as the config check did in #189 — it does not: run on a copy with no `node_modules`.
- The file mode depends on the umask (`src/install/write-secrets.ts:57`) — only a umask that takes bits from the owner changes it, the server's `placeSecret` writes the same way, and macOS's default is 022.
- A mode 400 token file is reported as changed after the seed — it is rewritten with the same values at mode 600, which harms nothing. The exact-600 test stays.
- A symlink at a file's path is replaced by a regular file — a rename over a path does that by design, and the three files are secrets with no reason to be links.
- No `fsync` before the rename — the same as `placeSecret` in `src/server/leader-secret.ts:53-63`.
- `place` in the writer copies `placeSecret` — sharing them changes how the server makes a secret, and the ticket leaves the server alone.
- `scripts/install-secrets.sh:11` sources `launcher-common.sh` and uses none of its variables — it takes the macOS refusal from it, as `install-config.sh` does.
- The seed leaves an empty `setlist-controller` folder in the secrets repo when `sops` is missing or fails — git tracks no empty folder, and the next run uses it.
- `validate` against the two readers — finder A ran 19 odd token values through it (a `#` with and without a space, quotes, a carriage return, a line break, an `=`, a tab, a no-break space, a byte order mark): each one it accepts reads back the same through `tokenValues`, and each one it refuses is one the reader would change.
- `readToken` in the tests is the code under test checking itself — it is the build's reader (`src/set-builder/main.ts:20`), the writer never calls it, and the expected header is built from literals.
- The seed's test reads back what the fake wrote, so it only observes the fake — the fake copies its stdin, so the text is what the real seed piped.
- "Nick" in a comment of `test/seed-secrets.test.ts:29` — the maintainer's own name, used across the repo's scripts and docs, and `pnpm check:private` passes.
- `test/server-job.test.ts:434-444` repeats the step's own file checks — it observes that the install script ran the step, which is the first acceptance criterion.
- The doc anchors and section numbers the diff cites — `#the-leader-and-producer-secrets` exists at `docs/install.md:54`, and "(section 3)", "(section 4)" and "(section 8)" point at the right headings.
- Test isolation with `SOPS_ENV_DIR`, `PCO_ENV` or a real `sops` in the developer's environment — every rig sets `HOME` and drops `SOPS_ENV_DIR`, every test that runs `sops` puts the fake first on `PATH`, and an `undefined` value in a spawn's `env` is left out by Node.

## Minor / nits
- `test/seed-secrets.test.ts:113-116` does not check that `/usr/bin:/bin` holds no `sops`, as `test/install-secrets.test.ts:237` does. On a Linux machine with a packaged `sops` the test would run it and go red.
- `test/server-job.test.ts:446` is named for "the secrets as they were" and checks the leader file only. The leader is written first, so it does catch a writer that works file by file.
- "By a temporary file and then a rename" is not pinned: a plain `writeFile` and `chmod` would pass. A changed inode after a rewrite would pin it.
- The four values, `SOPS_TEXT` and the path helpers are written out in two or three test files. `test/fake-sops.ts` could hold them, as `test/fake-launchctl.ts` holds the rig.
- `docs/install.md:425` lists two of the seed's refusals and leaves out "no secrets repo folder" and "no `sops` on `PATH`". `docs/install.md:419`, "a token file changed by hand is replaced at the next install", holds only when its values or its mode changed.
- The skip line (`scripts/install-secrets.sh:17`) says the server "keeps the ones it made itself", and the token file is never made by the server.
- A `sops` that cannot decrypt ends the step with `sops`'s own error alone, with no line that says no secret was written, since the step `exec`s `sops`.

## Test quality
Tests added: 33 (19 in `test/install-secrets.test.ts`, 12 in `test/seed-secrets.test.ts`, 2 in `test/server-job.test.ts`) · green against `8e7404b` or a stub of the missing code (assert nothing new): 0 · removal tests: 0 · tautology shapes found: 1 check that cannot go red on the paths that matter (finding 1) and 2 copy assertions (finding 7f). Twelve of fourteen mutations of the branch's code were caught. The rules still without a test are in finding 7.

## Before opening the PR
- **CI readiness:** pull request #252 is open and green on `b8c3396`: lint, typecheck, config check, build and all six test shards. Locally: typecheck, lint, the full suite and both private terms checks pass.
- **Commit hygiene:** the tree was clean at the review. This doc and `docs/reviews/setlist-controller-190/repro/` are untracked; commit them with the subject `setlist-controller#190 pre-PR review 1`.
- **Likely reviewer asks:** the value check of finding 1; a test for a `sops` with no key; whether the maintainer's shell exports any of the four names.

## Verdict
**Ready with follow-ups.** No CRITICAL or HIGH finding, and the feature does what the ticket asks. The gate: fix finding 1 (MEDIUM, tests only, about eight lines in two files) before the merge. Findings 2 to 8 are LOW and can ship as follow-up tickets; 2, 3 and 4 are one small change and one test each, so taking them in the same round is cheap. After the merge, the maintainer's seed and install with the real `sops` close item A.

## Remediation — 2026-12-04
Scope: CRITICAL, HIGH and MEDIUM, which in this doc is finding 1 alone. Findings 2 to 8 are LOW and are deferred, unfixed, for Nick to triage.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `10238b3` setlist-controller#190 pre-PR review 1 finding 1: check the output for the values the run held, not only four fixed ones | red→green: `docs/reviews/setlist-controller-190/repro/value-in-refusal-message.sh` printed `SURVIVED`, exit 1, before, and `CAUGHT` (3 tests red), exit 0, after; `pnpm exec vitest run test/install-secrets.test.ts test/seed-secrets.test.ts` 31 of 31 on the real code; `pnpm typecheck` and `eslint` on both files exit 0 | 0 | proved by execution (MEDIUM, tests only, no shared core, so no verify agent) |
| 2 (LOW) | — deferred | — | — | LOW tail, not worked |
| 3 (LOW) | — deferred | — | — | LOW tail, not worked |
| 4 (LOW) | — deferred | — | — | LOW tail, not worked |
| 5 (LOW) | — deferred | — | — | LOW tail, not worked |
| 6 (LOW) | — deferred | — | — | LOW tail, not worked |
| 7 (LOW) | — deferred | — | — | LOW tail, not worked |
| 8 (LOW) | — deferred | — | — | LOW tail, not worked |

### Known regressions, deferred
- None.

### Rework briefs
- None: no verify pass ran and no rework was needed.

### Approach decisions (this round)
- Finding 1 follows the recorded decision above as written: the held values come from the SOPS file the step's test wrote and from the leader and producer files the seed read, and values under 8 characters are left out of the check so an empty or tiny value cannot match ordinary output.
