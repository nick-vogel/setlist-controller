# Pre-PR review: setlist-controller#109 Remove the release_lights_failover flag

**Branch:** `setlist-controller-109-remove-failover-flag` vs `origin/main` (merge-base `f11801a`, "Merge pull request #259 from nick-vogel/setlist-controller-108-production-failover-flip")
**Reviewed at:** HEAD `cbdc714` (setlist-controller#109 review pass 1 finding 2: an e2e test only asserted the removed flag is gone) + 0 files with uncommitted changes, 0 untracked files, 17 files total, +125 / −273. Three commits: `e9b1513` (setlist-controller#109 Remove the release_lights_failover flag), `5cf04ef` (setlist-controller#109 review pass 1 finding 1: a unit test only asserted the removed flag is gone) and `cbdc714`. Pull request #260 is open on this head.
**Reviewed against:** issue `nick-vogel/setlist-controller#109` and its parent epic #98's sub-issue list, `AGENTS.md`, `.claude/rules/public-repository.md`, and the eight global rules in `~/.claude/rules/`. No `CONTEXT.md`, ADRs, plan docs or prior review docs exist for this issue. Run with `--fresh`. The "review pass 1" in the two later commit subjects is another review loop's pass, with its findings in those commit messages; this is the first doc in this folder.
**Date:** 2026-12-05
**Reviewer:** Claude (Fable 5.2): 3 code-review agents (2 finders, 1 tautology audit that also ran the suites) + verify pass. The run was unattended. Where the skill offers a choice at the end (remediate, file follow-ups, commit the doc), none was taken: this doc and its `repro/` folder are left uncommitted for the session that asked.

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present |
| Typecheck | `pnpm typecheck` | exit 0. `FLAGS` is `[]`, so `FlagName` is `never`, and every consumer (`src/check-config/main.ts`, `src/server/connections-config.ts`, `src/server/server.ts`, `test/flags.test.ts`) compiles |
| Lint | `pnpm lint` | exit 0 |
| Config check | `pnpm check:config` | exit 0, all three files good |
| Unit suite | `pnpm test`, whole suite | exit 0: 156 files, 4336 passed, 7 skipped, 0 failed. Six skips are the Linux-only cases of `test/setup-screen.test.ts`. The seventh is `test/check-config.test.ts:122`, which skips itself while the registry is empty (`it.skipIf(registry.length === 0)`); it ran at `f11801a` |
| e2e | `pnpm build`, then `pnpm playwright test e2e/lights-failover.spec.ts e2e/setup.spec.ts` | exit 0: 20 passed, 10 in each of the two projects |
| Private terms | `pnpm check:private --range origin/main..HEAD` | pass, 0 matches |
| Acceptance 1, the search | `git grep -n release_lights_failover -- ':!docs/reviews'` | exit 1, no hit. Under `docs/reviews/` the name stays in 8 files of earlier tickets' review docs, which are the audit trail and are not edited (Reviewed and Dismissed) |
| Acceptance 3, the Flags panel | read `src/server/flags.ts:26`, `web/src/FlagsSetup.tsx:18`, `test/pages.test.ts:942` | the registry is empty, and the panel then reads "No flags are defined.", which the pages test holds |
| The flag-on behaviour is the only behaviour | read each removed expression against its flag-on side: `src/server/eos.ts:279` (`macs.length > 1`), `:282` (`mac.name`), `:971` and `:1033` (still on `offersPick`), `src/set-builder/lights.ts:556` and `:562` | each equals the base's flag-on side. Both repo configs had the flag on at base, so the installed behaviour does not change. `git grep release_lights_failover f11801a -- web` finds nothing, so the producer page had no read to remove |
| Configs | each file against `git show f11801a:<path>` | each is its base content less the `features` block; private-range and loopback addresses only |
| Base oracle for the touched tests | scratch checkout of `f11801a` under the scratchpad, the branch's 8 test files copied in, `pnpm vitest run` on the 5 unit files and Playwright on the 2 specs | 62 touched tests: 46 red at base, 16 green. Detail under Test quality |
| Finding 2, the duplicate test | `sh docs/reviews/setlist-controller-109/repro/review-1-host-form-names-a-mac.sh` | "passed 99, failed 182, failed other than the "host" config test: 181", exit 0 |
| The store-read gate with one Mac (Minor) | scratch checkout of HEAD, `if (offersPick && keep)` at `src/server/eos.ts:971` changed to `if (keep)`, `pnpm vitest run test/eos.test.ts test/start-up.test.ts` | 295 passed, 0 failed: no test reaches the gate's one-Mac side |
| Not run | nothing | every check above ran |

**Overall:** The removal is complete and changes no behaviour: every read of the flag and every flag-off path is gone, the flag-on side of each is what the code now does, and every suite passes. Nothing here blocks the pull request. The four findings are all LOW: eight doc-pin tests the branch rewrote where the test rule says to delete them, one test the removal turned into a duplicate, two small wrappers left with one job each, and a few comment lines.

## Approach decisions
- A test that asserts only that the flag is gone is deleted, with the proof command and its output in the commit message (`5cf04ef`, `cbdc714`). Carried from this branch's own commits.
- A test that pins a doc sentence word for word is a copy test under the global rule `tests-state-a-rule`, and a change that touches one deletes it. Precedent: `31f98ba` (setlist-controller-archive#631 The lights step reads the Production connections config by default), whose message reads "The lights test file's copy tests on the usage text and the README are deleted. Their em-dash check on the usage text stays as a test of its own." The earlier decision in `docs/reviews/setlist-controller-247/pre-pr-review-4.md`, that a doc sentence is pinned by its whole clause, is dated 2026-11-13 and predates that commit. Finding 1 follows `31f98ba`. If the maintainer wants the pins kept, the place to say so is a repo rule in `.claude/rules/` that replaces the copy-test clause, and finding 1 is then withdrawn.

## Confirmed Issues

### 1. Eight tests the branch rewrote only check that a doc holds a sentence word for word — LOW
- **Location:** `test/readme-lights.test.ts:108`, `:120`, `:351`, `:358`, `:374`, `:559`, `:569`, `:576`
- **Attribution:** pre-existing, exposed. The tests came with `adee302` (setlist-controller, the first public commit) and `da3edc7` (setlist-controller#106 The failover procedure in install.md section 9 and the README). `e9b1513` rewrote the literal in each of the eight to the new doc sentence, and renamed five, where the rule calls for deleting a copy test the change touches (`git log --oneline -- test/readme-lights.test.ts`; `git diff f11801a -- test/readme-lights.test.ts`).
- **Real-world trigger:** none for a user. A maintainer who edits one of these doc sentences meets a red test that cannot say whether the sentence is true. LOW, capped for no user path.

**Evidence** —
```ts
it('says the row offers the pick with two or more Macs, and that with one the lights use it and offer none', async () => {
  const config = await subsection("### The lights' section of the connections config");

  expect(config).toContain('With two or more Macs in `hosts`, the Lights row offers the pick of a Mac (failing over to the other Mac, below). With one Mac, the lights use it, the row offers no pick, and a kept pick is ignored.');
});
```
**Failure mode** — Each of the eight asserts only `toContain(<a sentence the doc writes as a literal>)`. It fails when someone edits the sentence and never when the code breaks, so it states no rule (`tests-state-a-rule`, "No test asserts that fixed copy is present", and "A review fails a change that adds or keeps, in the tests it touches ... copy tests"). All eight were red at `f11801a` only because the docs there still held the old sentences. The one assertion among them that is a rule over the copy is `expect(text).not.toContain('—')` at `:566`.

**Recommended fix** — Delete the eight tests. Keep the README's em-dash assertion as a test of its own, as `31f98ba` did for the usage text. The `describe("the README's lights pick", ...)` block at `:556-582` then becomes:
```ts
describe('the README', () => {
  it('holds no em-dash', async () => {
    expect(await readFile(join(REPO_ROOT, 'README.md'), 'utf8')).not.toContain('—');
  });
});
```
Dropping the eight pins is intended: the sentences are held by approval on the issue, not by the suite.

**Remediation brief**
- **Design intent:** `test/readme-lights.test.ts` reads `docs/install.md` and `README.md` and pins sentences of the lights sections. Under `tests-state-a-rule` a pin of fixed copy is deleted when a change touches it, and a rule over the copy that comes from somewhere else stays. The em-dash ban is such a rule.
- **Full surface:** the eight tests that start at `test/readme-lights.test.ts:108`, `:120`, `:351`, `:358`, `:374`, `:559`, `:569` and `:576`, each deleted whole. The `readme()` helper at `:557-559` goes with its describe block, replaced as above. The helpers `subsection` (`:14`), `routineSteps` (`:346`) and `failover` (`:372`) keep other readers (`:364`, `:383` to `:426`) and stay.
- **Must preserve:** the whole-README em-dash check (no other test holds it: `test/readme-chart-numbers.test.ts:56-57` and `test/readme-chart-settings.test.ts:83` read single paragraphs). The other 42 tests of the file, which this branch did not touch.
- **Do not touch:** the 42 untouched tests of this file and the eight sibling `test/readme*.test.ts` files. They are the same shape, pre-existing and outside this branch's diff, so they belong in one follow-up ticket, not here (Reviewed and Dismissed). `README.md` and `docs/install.md` do not change for this finding.
- **Proof:** `pnpm vitest run test/readme-lights.test.ts` passes with 43 tests (42 kept, 1 new), and `pnpm lint && pnpm typecheck` exit 0. The new em-dash test is seen red once by adding an em-dash to `README.md` in a scratch copy, never in the tree.

### 2. A test the removal turned into a duplicate was renamed, not deleted — LOW
- **Location:** `test/eos.test.ts:3905` (with its two helpers at `:3902-3904`)
- **Attribution:** introduced by `e9b1513`. At `f11801a` the test was `read a "host" config with the flag on as before: no Mac on the row or in its problem lines`, and it held the one combination no other test did, the flag on with the `"host"` form. The branch dropped the flag from its name and its config and kept the rest (`git diff f11801a -- test/eos.test.ts`).
- **Real-world trigger:** none for a user. LOW, capped for no user path.

**Evidence** —
```ts
it('read a "host" config as before: no Mac on the row or in its problem lines', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { first, comesOnline, shows, latest, producer } = await macsRig({ targets: (first) => ({ eos: { host: '127.0.0.1', port: first.port, cueList: 1 } }), refusing: true });
  await vi.waitFor(() => expect(latest()).toEqual(expect.objectContaining({ configured: true, connection: 'offline', problems: [refusedAt(first.port)] })));
  ...
  expect(everyLine(producer).filter((line) => line.startsWith('Mac'))).toEqual([]);
```
**Failure mode** — With the flag gone, this is a plain `"host"` config, which is what the first 3,700 lines of the file run on. Its refused line and its closed line are the same strings `test/eos.test.ts:1387` asserts (`:1390-1391`), and "no Mac on the row" is held by every test that asserts the row's exact lines. Proof by execution: with the `"host"` form's Mac given a name in a scratch checkout, 181 tests of the file other than this one go red (`repro/review-1-host-form-names-a-mac.sh`). So the test holds no rule of its own (`tests-state-a-rule`: "A duplicate that covers a rule an existing test already covers", and "a test that the change made meaningless and the same commit did not delete"). It was also green at `f11801a` with the branch's test file.

**Recommended fix** — Delete the test at `:3905-3918` with the comment and the two helpers above it at `:3902-3904` (`everyLine`, `refusedAt`), which have no other reader. That leaves `macsRig`'s `targets` option with no caller, so it goes too:
```diff
-  async function macsRig({ targets = hostsOn, refusing = false, silent = false }: { targets?: (first: FakeEos, second: FakeEos) => Record<string, unknown>; refusing?: boolean; silent?: boolean } = {}) {
+  async function macsRig({ refusing = false, silent = false }: { refusing?: boolean; silent?: boolean } = {}) {
...
-    const path = await configs.write(targets(first, second));
+    const path = await configs.write(hostsOn(first, second));
```
and `producer,` leaves the object `macsRig` returns at `:3804`, since the deleted test was its one reader (the `producer` constant inside the function stays).

**Remediation brief**
- **Design intent:** `describe('the lights on a list of named Macs')` covers the `"hosts"` form: the lights come online on the first Mac, name it on the row's first line as `Mac: <name>`, and name it in each problem line. The `"host"` form is one Mac with `name: null` (`src/server/eos.ts:165`), so nothing names it, and the tests before this describe block all run on it.
- **Full surface:** `test/eos.test.ts:3902-3918` (comment, `everyLine`, `refusedAt`, the test), `:3788` (the `targets` option), `:3795` (its one use), `:3804` (`producer` in the returned object). Confirm each with `grep -n "everyLine\|refusedAt\|macsRig" test/eos.test.ts` before editing: at HEAD `macsRig` has five callers, at `:3834`, `:3845`, `:3863`, `:3888` and `:3907`, and only `:3907` passes `targets` or reads `producer`.
- **Must preserve:** the other four tests of the describe block (`:3833`, `:3843`, `:3861`, `:3886`) and the nine `$problem` cases after it. The `hostsOn` at `:3775` stays, as do the two other `hostsOn` constants at `:3995` and `:4262` and `pickRig`'s own `targets` option at `:4016`, which the one-Mac test at `:4210` uses.
- **Do not touch:** the two `"host"` config tests in `test/set-builder-lights-pictures.test.ts:881` and `:889`. They run with a pick kept in the store, which no other test does, so they are not duplicates (Reviewed and Dismissed).
- **Proof:** before and after, `sh docs/reviews/setlist-controller-109/repro/review-1-host-form-names-a-mac.sh` exits 0 and prints "failed other than the "host" config test: 181". After, `pnpm vitest run test/eos.test.ts` passes with one test fewer, and `pnpm lint && pnpm typecheck` exit 0.

### 3. Two wrappers lost their second job with the flag and were left in place — LOW
- **Location:** `src/server/eos.ts:280-282` (read at `:285`, `:788`, `:792`, `:895`); `src/set-builder/lights.ts:523`, `:531`, `:550`, `:552-554`
- **Attribution:** introduced by `e9b1513`. At `f11801a` the accessor was `(failover ? mac.name : null)` and the object was `{ read, failover }`; the commit took the flag out of each and kept the shell.
- **Real-world trigger:** none, no behaviour is wrong. LOW.

**Evidence** —
```ts
const macName = (): string | null => mac.name;
```
```ts
let lightsSection: { read: EosSettings } | undefined;
...
if ('target' in made && 'macs' in read) lightsSection = { read };
...
const {
  read: { macs, cueList },
} = lightsSection;
```
**Failure mode** — `macName()` now returns the field it is named after, and `lightsSection` wraps one value in an object with one field. Both are on lines the commit rewrote, so `leave-the-code-better` puts the cleanup in this change ("walks past a refactor on a line it touches").

**Recommended fix** — In `src/server/eos.ts`, delete the accessor and its two comment lines at `:280-282`, and read `mac.name` at the four sites: `const name = mac.name;` at `:285`, `:788` and `:792`, and `mac.name === null ?` at `:895`. In `src/set-builder/lights.ts`:
```diff
-  let lightsSection: { read: EosSettings } | undefined;
+  let eosSettings: EosSettings | undefined;
...
-        if ('target' in made && 'macs' in read) lightsSection = { read };
+        if ('target' in made && 'macs' in read) eosSettings = read;
...
-  if (lightsSection === undefined) return { problem: `names no Eos to connect to: ${why('eos')}` };
+  if (eosSettings === undefined) return { problem: `names no Eos to connect to: ${why('eos')}` };
...
-  const {
-    read: { macs, cueList },
-  } = lightsSection;
+  const { macs, cueList } = eosSettings;
```

**Remediation brief**
- **Design intent:** in the server's Eos target, `mac` is the Mac the lights follow, a `let` that a pick reassigns (`moveTo`), so every reader takes the name at the moment it runs. A Mac of the `"hosts"` form has a name, and the `"host"` form's one Mac has `null`, which is why the row and the problem lines name a Mac only for `"hosts"`. In the set builder, `connectionSections` keeps the `eos` section's settings as the server's own reader returned them, then picks the Mac.
- **Full surface:** `src/server/eos.ts:280-282`, `:285`, `:788`, `:792`, `:895`; `src/set-builder/lights.ts:523`, `:531`, `:550`, `:552-554`. `grep -n "macName\|lightsSection" src` lists them all.
- **Must preserve:** each site reads `mac.name` when it is called, never a value captured at construction, so the name follows a pick. The fact the deleted comment carried, that the `"host"` form's Mac has no name, stays stated at `src/server/eos.ts:36-37` and `:288-289`. Suites that pin the behaviour: `test/eos.test.ts` (`the lights on a list of named Macs`, `the lights picking a Mac`, `the lights pick across a restart`) and `test/set-builder-lights-pictures.test.ts` (`pnpm build-set --lights, the Mac the producer picked`).
- **Do not touch:** the `_flags` parameter at `src/server/eos.ts:88` and the `flags` argument the set builder's wrapper passes on at `src/set-builder/lights.ts:528-529` (Reviewed and Dismissed). `offersPick` at `src/server/eos.ts:279`, which still gates the store and the pick.
- **Proof:** a refactor, so no red first. `pnpm typecheck && pnpm lint && pnpm vitest run test/eos.test.ts test/start-up.test.ts test/set-builder-lights-pictures.test.ts` passes unchanged, and `grep -n "macName\|lightsSection" src` finds nothing.

### 4. Comment hygiene — LOW (aggregated)
- `src/server/eos.ts:277-278` — "Whether the row offers the Macs as a pick, which the producer can move the lights with: only with two or more." → "Whether the row offers the Macs as a pick, which the producer can move the lights with." The tail restates `macs.length > 1`.
- `src/set-builder/main.ts:150` — "or, when its eos section lists two or more Macs in hosts" → "or, when the eos section lists two or more Macs in hosts". The words "its" pointed at were removed. Then wrap the usage paragraph again at 120 columns from that sentence to its end, and the same from "then, with a Mac with a name" at `:187`: the edit left a 178-column line at `:151` and two short ones at `:187-188`. The lines at `:152` (153 columns) and `:189` (160) were over at `f11801a` too.
- `test/set-builder-lights-pictures.test.ts:881` — `behaves as before with a "host" config and a pick kept for it: writes to its Eos and names no Mac` → `with a "host" config and a pick kept for it, writes to its Eos and names no Mac`. "As before" tells history, not the rule.
- `test/set-builder-lights-pictures.test.ts:889` — `says Eos at its address did not answer, word for word as before, with a "host" config and a pick kept for it` → `says Eos at its address did not answer, naming no Mac, with a "host" config and a pick kept for it`.
- `src/server/eos.ts:39`, `src/server/eos.ts:1028`, `test/set-builder-lights-pictures.test.ts:702` — each is a short line left in the middle of a comment paragraph by the edit → reflow the paragraph.

## Needs Further Investigation
None.

## Reviewed and Dismissed
- Acceptance criterion 1 read to the letter fails on `docs/reviews/`, where 8 files of earlier tickets name the flag — those docs are the audit trail and stay as written; outside them the search finds nothing, and the two later commits record the same scoped search.
- `create(section, _flags, place)` at `src/server/eos.ts:88` keeps a parameter it does not read — `place` is the third argument of the `TargetKind` contract, so the second needs a name, and the contract hands every kind the flags for the next flagged epic (`AGENTS.md`, branch flow).
- The set builder's wrapper passes `flags` on to `lights.create` at `src/set-builder/lights.ts:528-529` — it forwards the contract's arguments whole, and reads none itself.
- `test/flags.test.ts:117`, the type test on a misspelt name, with `FlagName` now `never` — it still goes red if the reader's parameter widens to `string`, which is the rule it states.
- `test/flags.test.ts:149` and `:171` pass over an empty registry — both state a rule over every entry, and they held an empty registry before `e0a93f3` (setlist-controller#99) too (`git log --oneline -S"export const FLAGS = []" -- src/server/flags.ts`). They go red when the next flag breaks the contract.
- `test/check-config.test.ts:122` now skips — it needs a real flag name to build its input, and its own `skipIf` and comment say so.
- 16 touched tests are green at `f11801a` with the branch's test files: the 9 `$problem` cases, the 4 "first Mac only" cases, the `"host"` config test of finding 2, and the two `"host"` tests of the set builder — apart from finding 2's, each asserts behaviour the flag never changed (a config problem, the first Mac, a nameless `"host"` Mac), and the branch changed only a features argument or a helper default in them. None is a removal test.
- `test/set-builder-lights-pictures.test.ts:881` and `:889`, the `"host"` config with a kept pick — the kept pick makes them the only tests of that state. Not duplicates.
- 18 unit tests and 2 e2e tests are red at base through a harness wait or a timeout, not an `expect` — every one loaded and ran, and each waits on the very state the flag gated.
- `expectWrittenTo` at `test/set-builder-lights-pictures.test.ts:757-765` compares with a second run of the command — untouched by the branch, with literal assertions beside it.
- The other 42 tests of `test/readme-lights.test.ts`, and the eight sibling `test/readme*.test.ts` files — same shape as finding 1, pre-existing and untouched here. One follow-up ticket.
- A playback Mac whose installed config still has the `features` block — the server reports `"release_lights_failover" in the "features" block is not a flag this server knows, so it is not used.` on the setup screen and runs as before, and the install script copies the repo's configs, which no longer have the block (`docs/install.md`, section 4).
- No e2e test opens the producer page with one Mac, after `with the flag off, the Lights row shows no pick` went — `test/eos.test.ts:4210` holds that a one-Mac list offers no pick and takes none.
- `docs/install.md` section 7, "The features block" — its example is `release_<feature>`, and it says the Flags section reads "No flags are defined." with an empty registry. True as written.

## Minor / nits
- Nothing tests the store-read gate with one Mac (`src/server/eos.ts:971`): with it changed to `if (keep)`, `test/eos.test.ts` and `test/start-up.test.ts` still pass, 295 of 295. The deleted `ignore a kept pick with the flag off ...` was the one test that reached it. The gate's only visible effect is one `console.log` line about a stale kept name, since a one-Mac list starts on its one Mac either way, so a test for it would assert a missing log line.
- `test/eos.test.ts:4220-4221`: the two-Mac half of `offer the pick only with two Macs ...` repeats `:4104`, and its `expect` cannot fail, because `readOn` already waited for the pick.
- `README.md:59` and `docs/install.md:604` tie the row's `Mac: <name>` line to "two or more Macs". A one-Mac `hosts` list shows the line too (`src/server/eos.ts:282-286`). The base had the same wording behind the flag clause.
- `docs/install.md:525`: "(failing over to the other Mac, below)" reads as an explanation; it points at the subsection "Failing over to the other Mac".
- `README.md:101` leaves out the fallback to the first Mac that `README.md:135` and `docs/install.md:561` give. Unchanged by the branch but for the flag clause.
- `AGENTS.md:21-28`, not in the diff: "No production flip before #54 and #56" is spent, since #54, #189 and #108 are closed, and "First per-ticket epic: setlist-controller#98" closes with this ticket. Follow-up material.

## Test quality
Tests added: 0. Tests touched: 62 (58 unit, 4 e2e in each of two projects). Red at `f11801a` with the branch's test files: 46. Green: 16, listed in Reviewed and Dismissed, one of them finding 2. Removal tests: none left; the two the branch had written were deleted by `5cf04ef` and `cbdc714`, each with its proof command in the commit message. Copy tests: 8 (finding 1). Duplicates: 1 (finding 2). No touched test is assertion-free, call-shaped only, or built on a mock of its own unit.

Tests deleted by the branch, all of the flag's off state or of the flag itself: in `test/eos.test.ts`, the two `with $flag, ...` pairs, `ignore a kept pick with the flag off ...`, and the two-Mac flag-off pass of the pick test; in `test/flags.test.ts`, the four tests of `describe('release_lights_failover')`; in `test/set-builder-lights-pictures.test.ts`, the two flag-off cases; in `e2e/lights-failover.spec.ts`, `with the flag off, the Lights row shows no pick`; in `e2e/setup.spec.ts`, the test that listed the flag; and the fixture `test/fixtures/connections/features-lights-failover.json`.

## Before opening the PR
- **CI readiness:** typecheck, lint, the config check, the whole unit suite, the two e2e specs and the private-terms check all pass at `cbdc714`.
- **Commit hygiene:** the tree was clean. This doc and `repro/review-1-host-form-names-a-mac.sh` are new and uncommitted; commit them as `setlist-controller#109 pre-PR review 1`.
- **Likely reviewer asks:** whether the doc pins stay (finding 1 and the Approach decision above), and a ticket for the spent paragraph of `AGENTS.md`.

## Verdict
Ready, with follow-ups. No finding gates the pull request: zero CRITICAL, zero HIGH, zero MEDIUM, four LOW. Findings 2 and 3 and the comment lines are small enough to take before the merge if wanted. Finding 1 turns on a decision that is the maintainer's: delete the eight pins as the rule says, or keep them and write the repo rule that says so. The rest of the doc-pin files and `AGENTS.md` are follow-up tickets.

## Remediation, 2026-12-05
Scope: the default, CRITICAL, HIGH and MEDIUM (eng-pipeline#34). This review confirmed none at that level, so no finding was worked and no code changed. All four findings are LOW and stay unfixed as the deferred tail, for Nick to take or leave at the pull request's second opinion gate. No typecheck or suite ran this round, since nothing but this doc changed; the checks in "What was verified and how" stand at `cbdc714`.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (LOW) | deferred | n/a | n/a | not in scope: LOW tail; also turns on the maintainer's decision recorded in Approach decisions |
| 2 (LOW) | deferred | n/a | n/a | not in scope: LOW tail |
| 3 (LOW) | deferred | n/a | n/a | not in scope: LOW tail |
| 4 (LOW, comment hygiene) | deferred | n/a | n/a | not in scope: LOW tail |

### Known regressions, deferred
- None. This round made no code change.

### Rework briefs
- None. No fix was made, so none was verified or reworked.
