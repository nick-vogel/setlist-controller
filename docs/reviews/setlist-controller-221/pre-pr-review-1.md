# Pre-PR review: setlist-controller#221 Move the landing constants to src/shared (adversarial)

**Branch:** `setlist-controller-221-landing-constants-to-shared` vs `origin/main` (merge-base `8a21aeb`, "Merge pull request #264 from nick-vogel/setlist-controller-247-drop-lights-row-mac-line")
**Reviewed at:** HEAD `59d55a4` (setlist-controller#221 review pass 1 finding 1: replace the src/contract import-boundary removal test with an ESLint rule) + 0 files with uncommitted changes, 0 untracked files, 7 files total, +128 / -18. Two commits: `65a84fd` (setlist-controller#221 Move the controller's landing constants to src/shared, so the contract check stops copying one and importing the other from src/server) and `59d55a4`. The files: `eslint.config.js` (+30 / -0), `src/contract/run.ts` (+15 / -4), `src/server/playback-controller.ts` (+1 / -10), `src/shared/abletonosc.ts` (+14 / -2), `test/contract-imports.test.ts` (+64 / -0, new), `test/count-in-cues.test.ts` (+2 / -1), `test/count-in.test.ts` (+2 / -1).
**Reviewed against:** issue `nick-vogel/setlist-controller#221` ("Done when: the contract check and the controller read the landing tolerance and `COUNT_IN_LANDING_MS` from one place in `src/shared`, `src/contract` imports nothing from `src/server`, the values do not change, and `test/contract.test.ts` and the count-in suites stay green"), `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/`. No prior review doc exists for this ticket, and none was read.
**Date:** 2026-12-09
**Reviewer:** Claude Fable 5.2 (reasoning effort setting 30), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: static checks on the branch head | `pnpm typecheck`, `pnpm lint` (run again with the two repro files of this review in place) | all exit 0 |
| Setup: the public repository rule | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, `git log --format='%ae %ce' origin/main..HEAD` | both checks exit 0, the one author and committer address pair is GitHub noreply |
| Setup: the whole suite on the branch head | `pnpm test` | 156 of 157 files passed, 4339 tests passed, 7 skipped, 1 failed: `test/fade-out.test.ts`, "sets every volume back when Live comes back, after Live went away mid-fade and the leader played from start and pressed Fade out again", at line 670. Not this branch's: see the next row |
| Setup: whose failure that is | `git diff --quiet 8a21aeb HEAD -- test/fade-out.test.ts src/server/fade-out.ts test/harness.ts`, then the fade-out file alone, on the head and on a copy of `8a21aeb` in a `mktemp -d` folder | the three files are identical to the base. On the head the file alone passed 2 runs of 3, and its three "sets every volume back when Live comes back" tests passed 10 runs of 10. On the base copy the same three tests failed 2 runs of 23 and the whole file passed 12 of 12. The captured base failure is in the sibling test at `test/fade-out.test.ts:615`, on the same `vi.waitFor` line shape (`received(SET_VOLUME)` holds more sets than `RESTORES`). The flake is pre-existing and untouched |
| Attack 1: the move broke a module's load under plain Node, or changed a value | a node script that imports `src/shared/abletonosc.ts`, `src/server/playback-controller.ts` and `src/contract/run.ts` from the head and reads the three literals out of `git show 8a21aeb:` | held: all three load, tolerance `0.0001` and landing wait `250` on both sides |
| Attack 2: a caller still imports `COUNT_IN_LANDING_MS` from the controller, which no longer exports it | `pnpm typecheck`, and `git grep` for both names over the whole tree outside `src`, `test` and `docs/reviews` | held: typecheck exits 0, no other reference |
| Attack 3: the suites the ticket names go red | `pnpm exec vitest run` on the four `test/contract-*.test.ts` files, the five `test/count-in*.test.ts` files and `test/contract-imports.test.ts` | held: 10 files, 153 tests passed. The ticket's `test/contract.test.ts` is those four files on the base already |
| Attack 4: `src/contract` still reaches `src/server`, by any import form or through a module it imports | a node script on the TypeScript parser: every static import, re-export, dynamic import, import type and `require` call in the five files, then the closure of their relative imports | held: 0 direct, 9 modules reached at run time and 10 with type imports, none under `src/server` |
| Attack 5: a second copy of either value left in the contract check or the controller | `grep` for `1e-4`, `0.0001` and `250` in `src/contract/*.ts` and `src/server/playback-controller.ts` | held: the one hit is `LATE_TAP_MS = 250` (`src/server/playback-controller.ts:132`), another constant, on the base at line 134 |
| Attack 6: an import form the boundary rule misses in a `.ts` file | ESLint's Node API with the repo's config, text linted as `src/contract/probe.ts` and as `src/contract/run.ts`: named, default, namespace, side-effect, `import type`, inline `type`, four re-export forms, `import()` with a string and with a template, `import('...').T`, `typeof import('...')`; and `import x = require()` as a real file in a copy | held: all 16 fire. `import = require` is also refused by `tsc` (TS1294) and by Node |
| Attack 7: a spelling of the path the pattern misses | same API: `../server`, `../server/`, `./../server/`, `../contract/../server/`, `../../src/server/`, `..//server/`, `../server/../server/`, `../shared/../server/`, two depths of subfolder, `../Server/`, `../SERVER/` | held: all 12 fire. A dynamic `import('../Server/...')` passes the lint, and `tsc` refuses it (TS1149), run as a real file in a copy |
| Attack 8: the rule fires on an import that does not reach `src/server` | same API: `../shared/abletonosc.ts`, `../fake-live/fake-live.ts`, `./server.ts`, `../fake-live/server.ts`, `../shared/server-names.ts`, `../observer/main.ts`, `node:http`, a dynamic import of `src/shared`, and a server import from `src/fake-live` and from `test` | held: none of the 10 fires |
| Attack 9: a folder named `server` inside `src/contract` | same API: `import '../server/x.ts'` linted as `src/contract/sub/probe.ts` | cleared, with a limit on record: it fires, and no such folder exists. See Reviewed and Dismissed |
| Attack 10: a file under `src/contract` that is not `.ts` | same API, the same server import linted as `probe.js`, `probe.mjs` and `probe.tsx`; then a real `probe.mjs` in a copy, run with `node` and linted with `pnpm exec eslint src/contract` | **broke**: finding 1 |
| Attack 11: a load of `src/server` that is not import syntax | same API: `createRequire(import.meta.url)('../server/...')` and `import(import.meta.resolve('../server/...'))`; then a real file in a copy, run with `node`, `eslint` and `tsc` | **broke**: finding 2 |
| Attack 12: the branch's tests against four mutants | a copy of the head in a `mktemp -d` folder, `pnpm exec vitest run test/contract-imports.test.ts`: the tolerance set to `1e-3`; the landing wait set to `100`; the controller's file put back to the base (its own two constants); the controller's and the contract check's files both put back to the base | held: 1, 1, 1 and 2 tests fail, and `pnpm exec eslint src/contract` fails on the fourth |
| Control for attack 12 | the unmutated copy, same command | 4 passed |
| The recommended fixes | each applied to `eslint.config.js` in the copy, alone and together: both repro scripts, the 44-case probe, `pnpm exec eslint .` | each fix turns its own repro from exit 1 to exit 0 and leaves the other's as it was. With both, every case that fired still fires, the four forms counted report one message each, the 10 clean imports stay clean, and `eslint .` exits 0 |

**Overall:** The move itself held everything thrown at it. Both values are the base's, all three modules load, `src/contract` reaches nothing under `src/server` directly or through what it imports, the named suites are green, and the new tests fail against each of four mutants. The two breaks are both in the lint rule that pass 1 added as the guard for "`src/contract` imports nothing from `src/server`": it reads `.ts` files only, and it reads import syntax only. Neither is reachable from the tree as it stands, so both are LOW and neither blocks the merge.

Twelve attacks ran, which is the pass's limit. One limit of the new tests is stated here and was not run as an attack: they pin the two values and the names each file imports, so a literal typed again beside the import would pass them. No check short of banning the literal can see that.

Angles with no attack, and why: the branch moves two numbers and adds no state, timer, handler or I/O, so it has no concurrency and no failure path of its own beyond the lint config loading (`pnpm lint` exits 0) and the new test reading two files (`test/contract-imports.test.ts:12` throws on a missing file, which is a red test).

## Confirmed Issues

### 1. The src/contract import boundary skips every file that is not `.ts` — LOW

- **Location:** `eslint.config.js:37`
- **Attribution:** introduced. `git show 8a21aeb:eslint.config.js | grep -c contract` prints `0`, and `git log --oneline --reverse -S"src/contract/**/*.ts" 8a21aeb..HEAD` prints `59d55a4` (setlist-controller#221 review pass 1 finding 1: replace the src/contract import-boundary removal test with an ESLint rule).
- **Real-world trigger:** someone adds a JavaScript helper to `src/contract`, such as a `.mjs` file like the six in `scripts/`. None exists today: `git ls-files src | grep -v '\.ts$'` prints nothing. LOW, capped: no plausible user path. Upgrade to MEDIUM at most if `src` gains a source file that is not `.ts`, check with that command. The consequence is the coupling this ticket removed coming back unseen, never a wrong result at a service.

**Evidence** — `eslint.config.js:13-14` and `:35-37`:

```js
  {
    files: ['**/*.{js,ts,tsx}'],
...
  {
    // The hand-run AbletonOSC contract check stays independent of src/server (setlist-controller#221).
    files: ['src/contract/**/*.ts'],
```

**Failure mode** — ESLint lints `.js` and `.tsx` files through the block at line 14 and `.mjs` files by default, and the boundary block applies to none of them. `node docs/reviews/setlist-controller-221/repro/pre-pr-review-1-finding-1.mjs` prints:

```
fires    src/contract/probe.ts
ESCAPES  src/contract/probe.js
ESCAPES  src/contract/probe.mjs
ESCAPES  src/contract/probe.tsx
3 linted file type(s) under src/contract import src/server with no lint error.
```

A real `src/contract/probe-ext.mjs` holding `import { LOOP_REPORT_MS } from '../server/playback-controller.ts'`, in a copy of the head, ran under `node` and printed the server's value, and `pnpm exec eslint src/contract` exited 0.

**Recommended fix**

```diff
-    files: ['src/contract/**/*.ts'],
+    files: ['src/contract/**'],
```

**Remediation brief**

- **Design intent:** the block at `eslint.config.js:35-61` is the only guard for the ticket's "`src/contract` imports nothing from `src/server`". Pass 1 chose a lint rule over a test that reads the tree (`59d55a4`). ESLint picks the files it lints from its default patterns and from `files` globs that name an extension. A glob that ends in `/**` adds no file to the lint and only applies its rules to files already linted (ESLint docs, "Configuration Files", https://eslint.org/docs/latest/use/configure/configuration-files: "ESLint only lints files that are matched either by default or by a `files` pattern that is not `*` and does not end with `/*` or `/**`"). So `src/contract/**` puts the boundary on every file ESLint lints in the folder and brings no new file in.
- **Full surface:** `eslint.config.js:37`, that one line. No test in `test/` reads this block, and no other file names the glob (`git grep -n "src/contract/\*\*" -- . ":!docs/reviews"` finds only that line).
- **Must preserve:** every `.ts` file under `src/contract` keeps both rules: the repro's first line stays `fires    src/contract/probe.ts`, and `pnpm lint` stays at exit 0 on the tree. Measured with the fix in a copy: `pnpm exec eslint .` exits 0 and no file outside `src/contract` gains a message.
- **Do not touch:** `eslint.config.js:27`, `src/shared/**/*.ts` on the Safari `.at` rule, has the same shape and was on the base at line 24: pre-existing and outside this ticket. A `.mts` or `.cts` file is linted nowhere in the repo, since `eslint.config.js:14` names `js`, `ts` and `tsx` only, so one in `src/contract` stays unread after this fix. That is pre-existing and repo-wide, and this fix leaves it out on purpose. The pattern at `eslint.config.js:8` stays as it is (the attack 9 line under Reviewed and Dismissed).
- **Proof:** `node docs/reviews/setlist-controller-221/repro/pre-pr-review-1-finding-1.mjs` exits 1 now, with the three `ESCAPES` lines above, and must exit 0 after, with four `fires` lines. Then `pnpm lint` must exit 0.

### 2. The src/contract import boundary reads import syntax only, so createRequire and import.meta.resolve pass it — LOW

- **Location:** `eslint.config.js:45-59`
- **Attribution:** introduced. `git log --oneline --reverse -S"ImportExpression" 8a21aeb..HEAD` prints `59d55a4` (setlist-controller#221 review pass 1 finding 1: replace the src/contract import-boundary removal test with an ESLint rule), and the base config has no such block.
- **Real-world trigger:** none known. It takes someone writing a loader call on purpose, and `src/contract` has none: `git grep -n 'createRequire\|import\.meta\.resolve' -- src/contract` prints nothing. The repo's one `createRequire` is `src/server/atem-switcher.ts:173-174`, for a CommonJS package. LOW, capped: no plausible user path. Upgrade to MEDIUM at most if that grep ever prints a line.

**Evidence** — `eslint.config.js:45-58`, condensed to one line per entry, the three shapes the rule reads beside `no-restricted-imports`:

```js
      'no-restricted-syntax': [
        'error',
        { selector: `ImportExpression[source.value=/${contractServerImportPattern}/]`, ... },
        { selector: `ImportExpression > TemplateLiteral.source > TemplateElement[value.cooked=/${contractServerImportPattern}/]`, ... },
        { selector: `TSImportType[source.value=/${contractServerImportPattern}/]`, ... },
      ],
```

**Failure mode** — a path string handed to a loader call is in none of those shapes. `node docs/reviews/setlist-controller-221/repro/pre-pr-review-1-finding-2.mjs` prints:

```
fires    control: a static import
ESCAPES  createRequire
ESCAPES  createRequire, template literal
ESCAPES  import.meta.resolve
Under Node, from src/contract: createRequire loads 5 exports of src/server/playback-controller.ts, a resolved import() loads 5.
3 loader(s) reach src/server from src/contract with no lint error.
```

A real `src/contract/probe-require.ts` with both loaders, in a copy of the head, loaded the controller under `node`, and `pnpm exec eslint src/contract` and `pnpm exec tsc` both raised nothing on it.

**Recommended fix** — two more entries in the `no-restricted-syntax` list, after the `TSImportType` entry that ends at `eslint.config.js:58`:

```diff
         {
           selector: `TSImportType[source.value=/${contractServerImportPattern}/]`,
           message: contractServerImportMessage,
         },
+        {
+          selector: `CallExpression > Literal[value=/${contractServerImportPattern}/]`,
+          message: contractServerImportMessage,
+        },
+        {
+          selector: `CallExpression > TemplateLiteral > TemplateElement[value.cooked=/${contractServerImportPattern}/]`,
+          message: contractServerImportMessage,
+        },
       ],
```

**Remediation brief**

- **Design intent:** the same block as finding 1, the only guard for "`src/contract` imports nothing from `src/server`". The two new entries read a path into `src/server` passed as a plain string or a plain template to any call, which is how `createRequire(...)('...')` and `import.meta.resolve('...')` take it. In the parser's tree a dynamic `import()` is an `ImportExpression`, not a `CallExpression`, so the new entries and the existing ones never report the same line twice. Any other call in `src/contract` that passes such a path, a `resolve()` or a `readFileSync()`, fires too, and that is intended: it is a reach into `src/server` by path.
- **Full surface:** `eslint.config.js:45-59`, the one list. The message constant at `eslint.config.js:9` and the pattern at `:8` are reused as they are.
- **Must preserve:** the `no-restricted-imports` entry and the three existing selectors stay untouched and in place. Measured with the fix in a copy: a static import, an `import()` with a string, an `import()` with a template and a `typeof import()` each still report exactly one message, the 10 clean imports of attack 8 stay clean, and `pnpm exec eslint .` exits 0, so nothing in `src/contract` today trips the new entries.
- **Do not touch:** a specifier built at run time, by concatenation or from a variable, still passes after this fix. No static rule reads one and nothing else backs it up, so it is left out on purpose, as is `new URL('../server/...', import.meta.url)`, which loads nothing by itself. The dynamic-import selectors match case exactly while `no-restricted-imports` does not, and that stays: `tsc` refuses a path in another case (attack 7 under Reviewed and Dismissed).
- **Proof:** `node docs/reviews/setlist-controller-221/repro/pre-pr-review-1-finding-2.mjs` exits 1 now, with the three `ESCAPES` lines above, and must exit 0 after, with four `fires` lines. The line that starts "Under Node" prints the same before and after: the fix is a lint error, and it does not stop Node. Then `pnpm lint` must exit 0.

## Reviewed and Dismissed

- held: attack 1, a node script imported `src/shared/abletonosc.ts`, `src/server/playback-controller.ts` and `src/contract/run.ts` from the head and compared the two shared values with the three literals in `git show 8a21aeb:`. All load, and the values are `0.0001` and `250` on both sides.
- held: attack 2, `pnpm typecheck` exits 0 with `COUNT_IN_LANDING_MS` gone from the controller's exports, and `git grep` finds neither name outside `src`, `test` and this review's folder.
- held: attack 3, `pnpm exec vitest run` on the four `test/contract-*.test.ts` files, the five `test/count-in*.test.ts` files and `test/contract-imports.test.ts` passed 153 tests in 10 files.
- held: attack 4, a parser scan of the five files in `src/contract` found no static import, re-export, dynamic import, import type or `require` call that resolves under `src/server`, and the closure of their relative imports (9 modules at run time, 10 with type imports) holds none either.
- held: attack 5, `grep` for `1e-4`, `0.0001` and `250` in `src/contract/*.ts` and `src/server/playback-controller.ts` found only `LATE_TAP_MS = 250` at `src/server/playback-controller.ts:132`, a constant the base already had.
- held: attack 6, the boundary fired on all 16 import forms tried in a `.ts` file under `src/contract`, type-only forms and re-exports included.
- held: attack 7, the boundary fired on all 12 spellings of the path, subfolder depths and other letter case included. A dynamic `import('../Server/...')` passes the lint and `tsc` refuses it with TS1149.
- held: attack 8, none of 10 imports that stay out of `src/server` fired, among them `./server.ts`, `../fake-live/server.ts` and `../shared/server-names.ts`, and a server import from `src/fake-live` or `test` is left alone.
- cleared: attack 9, `git ls-files src/contract` lists five files and no subfolder, so no file sits where the text `../server/` means a folder of the contract check's own. The limit is real and the run showed it: linted as `src/contract/sub/probe.ts`, `import '../server/x.ts'` fires, because the pattern at `eslint.config.js:8` reads the specifier's text and never resolves it. It fails loudly on the day it is met, and no pattern on the text alone can tell the two folders apart, so no change is recommended.
- held: attack 12, `test/contract-imports.test.ts` failed against each of four mutants in a copy of the head: either value changed (1 test each), the controller back on its own constants (1 test), and the contract check back on the base's copy and server import (2 tests, and the lint).
- cleared: an import cycle or a read before initialisation from the controller's new value import, `src/shared/abletonosc.ts:1`, the module's one import is `import type`, so it loads nothing at run time.
- cleared: a race or a double fire around the landing wait, `src/server/playback-controller.ts:852`, the same `clock.every(COUNT_IN_LANDING_MS, ...)` call reads the same 250, and the branch adds no state, timer or handler.
- cleared: a guard nothing runs, `.github/workflows/ci.yml:74`, CI runs `pnpm lint` on every pull request, beside the type check.
- cleared: another config block replacing the boundary's two rules for `src/contract`, `eslint.config.js:10-34`, no other block sets `no-restricted-imports` or `no-restricted-syntax`, and attack 6 fired on the path `src/contract/run.ts` itself.
- cleared: the shared module's Safari rule, `eslint.config.js:27-33`, the lines added at `src/shared/abletonosc.ts:90-99` are two numeric constants with no `.at`.

## Verdict

No break at MEDIUM or above, so nothing here blocks the merge. Two LOW breaks, both follow-ups in the lint rule that guards the boundary: finding 1 (files that are not `.ts` skip it) and finding 2 (loader calls that are not import syntax pass it). Apart from this branch, the whole suite showed one flaky test in `test/fade-out.test.ts` that also fails on the base, which is follow-up ticket material and not a gate on this ticket.

## Remediation — 2026-12-09

Scope: default (CRITICAL, HIGH, and MEDIUM, per eng-pipeline#34). This review confirmed zero findings at MEDIUM or above, so no code changed and no verify pass ran. Both confirmed findings are LOW and stay unfixed as the deferred tail, with their preserved repros under `docs/reviews/setlist-controller-221/repro/` kept intact. Static checks (`pnpm lint`, `pnpm typecheck`, `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`) all exited 0 at `59d55a4` / `e21b2a6`.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | — deferred | — | — | deferred: LOW tail (default scope, eng-pipeline#34) |
| 2 (LOW) | — deferred | — | — | deferred: LOW tail (default scope, eng-pipeline#34) |

### Known regressions, deferred
- None. This round made no code change.

### Rework briefs
- None. No fix was made, so none was verified or reworked.
