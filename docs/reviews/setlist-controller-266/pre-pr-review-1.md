# Pre-PR review: setlist-controller#266 Write the week's chord charts and section order to Planning Center from the chart PDFs (adversarial)

**Branch:** `setlist-controller-266-pco-charts-skill` vs `origin/main` (merge-base `8a21aeb`, "Merge pull request #264 from nick-vogel/setlist-controller-247-drop-lights-row-mac-line")
**Reviewed at:** HEAD `aa61242` (setlist-controller#266 Address code review pass 5 findings) + 0 files with uncommitted changes, 0 untracked files, 12 files total, +696 / -75. Seven commits: `06a7c80` (setlist-controller#266 Map The First Noel's stems), `d01c41a` (setlist-controller#266 The pco-charts skill writes the week's charts to Planning Center), `96b0d4c` (pass 1), `81b92dc` (pass 2), `b7b4089` (pass 3), `bd18680` (pass 4), `aa61242` (pass 5). Files: `.claude/skills/pco-charts/SKILL.md` (A), `.claude/skills/pco-charts/pco-charts.ts` (A), `config/stem-map.json` (M), `docs/install.md` (M), `src/set-builder/build-set.ts` (M), `src/set-builder/main.ts` (M), `src/set-builder/plan-reader.ts` (M), `src/set-builder/set-date.ts` (M), `test/pco-charts.test.ts` (A), `test/planning-center-fake.ts` (M), `test/set-builder-command.test.ts` (M), `tsconfig.json` (M).
**Reviewed against:** issue `nick-vogel/setlist-controller#266`, `AGENTS.md`, `.claude/rules/public-repository.md`, and the global rules in `~/.claude/rules/`. Prior review docs were not read, as the adversarial pass asks (none existed in this folder).
**Date:** 2026-12-10
**Reviewer:** Gemini 4 Neon (High), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: static checks | `pnpm typecheck`, `pnpm lint`, `pnpm check:config` | all pass |
| Setup: public repository rule | `pnpm check:private`, `pnpm check:private --range origin/main..HEAD`, `git log --format='%h %ae %ce' 8a21aeb..HEAD`, em-dash check on `.claude/skills/pco-charts/SKILL.md` and `docs/install.md` | all pass; all 7 commits use GitHub noreply author/committer addresses; no em-dash in changed docs |
| Setup: full test suite on branch head | `pnpm test` (`vitest run`), then isolated `pnpm exec vitest run test/fade-out.test.ts` | 156/157 files passed (4358/4366, 7 skipped) including `test/pco-charts.test.ts` (23/23); the 1 failure in untouched `test/fade-out.test.ts:615` (`1d7c9c2`) passed 48/48 on isolated re-run (CPU load flake) |
| Attack 1: `restore` after a second plan is added on the backup's date | `node docs/reviews/setlist-controller-266/repro/break-1-restore-second-plan.ts` | broke (Confirmed #1) |
| Attack 2: `restore` of an arrangement the plan no longer links backs up the target before overwriting it | `node docs/reviews/setlist-controller-266/repro/break-2-restore-unlinked-no-backup.ts` | broke (Confirmed #2) |
| Attack 3: duplicate song titles in one plan with different arrangements | `node docs/reviews/setlist-controller-266/repro/break-3-duplicate-song-titles.ts` | broke (Confirmed #3) |
| Attack 4: two parallel `chart` invocations colliding on millisecond backup filename | `node docs/reviews/setlist-controller-266/repro/break-4-parallel-save-eexist.ts` | broke (Confirmed #4) |
| Attack 5: prototype property `toString` / `constructor` passed as command name | `node docs/reviews/setlist-controller-266/repro/break-5-prototype-command.ts` | broke (Confirmed #5) |
| Attack 6: `writeArrangement` when a `200 OK` response drops or times out mid-body | `node docs/reviews/setlist-controller-266/repro/break-6-write-post-200-drop.ts` | broke (Confirmed #6) |
| Attack 7: `writeArrangement` against a malformed `200 OK` response with `data.attributes: []` and wrong `data.type` | `node docs/reviews/setlist-controller-266/repro/break-7-write-array-attributes.ts` | broke (Confirmed #7) |
| Attack 8: empty `chord_chart_key: ""` in `show`, and whitespace-only `<key>` / `<section>` on `chart` / `order` | `node docs/reviews/setlist-controller-266/repro/break-8-empty-key-and-section.ts` | broke (Confirmed #8) |
| Attack 9: `isDate` calendar boundaries and `connect` invalid `PCO_TIMEOUT_MS` values | node script in `mktemp -d` importing `set-date.ts` and `plan-reader.ts` | held |
| Attack 10: `config/stem-map.json` against issue #266 promises and `readStemMapParts` | node script in `mktemp -d` importing `recipe.ts` | held |
| Attack 11: song with `no arrangement` across `show`, `chart`, and `save` | node script in `mktemp -d` spawning `pco-charts.ts` against fake Planning Center | held |

**Overall:** Eleven attacks ran against HEAD `aa61242` (plus six static/code-reading clearances): eight broke and three held. Three MEDIUM breaks sit in `.claude/skills/pco-charts/pco-charts.ts` and `src/set-builder/plan-reader.ts` and block the merge: a backup saved without `--plan-id` becomes unrestorable if a second plan is later added to that date, restoring a moved arrangement overwrites it without backing up what that arrangement currently holds, and duplicate song titles in a plan silently overwrite the first arrangement. Five LOW breaks cover parallel backup filename collisions (`EEXIST`), a prototype-property bypass on `command in arity`, a dropped/timed-out `200 OK` write response body omitting the "write may have landed" warning, `writeArrangement` accepting `attributes: []`, and blank key/section handling.

Angles with no attack, and why: `docs/install.md`, `.claude/skills/pco-charts/SKILL.md`, `config/stem-map.json`, and `tsconfig.json` are static docs/config with no concurrency or runtime failure paths of their own. `src/set-builder/build-set.ts` (`setName`) and `src/set-builder/main.ts` (`readWeekPlan`) are pure extractions of existing `isDate` and `connect` helpers whose edge cases are covered by Attack 9 and the existing suite.

## Confirmed Issues

### 1. `restore` is permanently blocked when a second plan is added to the backup's date — MEDIUM
- **Location:** `.claude/skills/pco-charts/pco-charts.ts:33, 39-47, 116`, `src/set-builder/plan-reader.ts:98, 291`
- **Attribution:** Introduced — `pco-charts.ts` does not exist at `$BASE` (`git show 8a21aeb:.claude/skills/pco-charts/pco-charts.ts` fails; added in `d01c41a`, restore option lock added in `96b0d4c`/`b7b4089`).
- **Real-world trigger:** On a normal single-plan Sunday, the agent runs `chart` or `order` without `--plan-id` and saves a backup. Later, a second plan (such as an evening service, rehearsal, or special service) is added to the same service type on that date. Nick runs `restore <backup> "<title>"` to undo a write.

**Evidence** — `.claude/skills/pco-charts/pco-charts.ts:33, 39-47, 116`
```ts
if (command === 'restore' && Object.keys(values).length > 0) usage('restore takes the plan options of its backup, and no others.');
...
const plan: Omit<Backup, 'songs'> = backup
  ? { date: backup.date, serviceType: backup.serviceType, ...(backup.planId === undefined ? {} : { planId: backup.planId }) }
  : { date: values.date ?? defaultSetDate(new Date()), serviceType: values['service-type'] ?? 'Service', ...(values['plan-id'] === undefined ? {} : { planId: values['plan-id'] }) };
...
const saved: Backup = { ...plan, songs: all.flatMap(({ title, arrangement }) => (arrangement === undefined ? [] : [{ title, ...arrangement }])) };
```

**Failure mode** — `readPlan` resolves the plan's id (`92852532`) but does not return it on `Plan`, so `save()` omits `planId` whenever `--plan-id` was not passed. When a second plan later exists on `2027-01-03`, `restore <backup> "Yes And Amen"` calls `readPlan` without `planId` and exits 1 with `Planning Center has 2 "Service" plans on 2027-01-03. Name one with --plan-id: ...`. Passing `--plan-id 92852532` as instructed exits 2 with `restore takes the plan options of its backup, and no others.`. Proved by `node docs/reviews/setlist-controller-266/repro/break-1-restore-second-plan.ts`.

**Recommended fix** —
```diff
--- a/src/set-builder/plan-reader.ts
+++ b/src/set-builder/plan-reader.ts
@@ -95,7 +95,7 @@
 export type PlanItem = { kind: 'song'; position: number } | { kind: 'item'; title: string; type: string };
 
-export type Plan = { songs: PlanSong[]; items: PlanItem[] };
+export type Plan = { id: string; songs: PlanSong[]; items: PlanItem[] };
@@ -288,5 +288,5 @@
   if (songs.length === 0) return fail(`The "${typeName}" plan on ${date} has no songs in Planning Center. Add them to the plan, then build again.`);
-  return { ok: true, plan: { songs, items: order } };
+  return { ok: true, plan: { id: plan.id, songs, items: order } };
 }
--- a/.claude/skills/pco-charts/pco-charts.ts
+++ b/.claude/skills/pco-charts/pco-charts.ts
@@ -44,4 +44,4 @@
 const reading = await readPlan({ ...connection, ...plan });
 if (!reading.ok) fail(reading.problems.join('\n'));
-const { songs } = reading.plan;
+const { id: resolvedPlanId, songs } = reading.plan;
@@ -113,4 +113,4 @@
   const file = join(folder, `${plan.date} ${new Date().toISOString().replaceAll(':', '-')}.json`);
-  const saved: Backup = { ...plan, songs: all.flatMap(({ title, arrangement }) => (arrangement === undefined ? [] : [{ title, ...arrangement }])) };
+  const saved: Backup = { ...plan, planId: resolvedPlanId, songs: all.flatMap(({ title, arrangement }) => (arrangement === undefined ? [] : [{ title, ...arrangement }])) };
   await writeFile(file, JSON.stringify(saved, null, 2), { flag: 'wx' });
```

**Remediation brief**
- **Design intent:** Every backup saved by `pco-charts.ts` records the plan it came from so `restore` can re-read the exact same plan without requiring CLI plan flags. Recording the resolved Planning Center `plan.id` in `Backup.planId` pins the backup to that plan even if another plan is later added on the same date, while keeping `planId` optional in `isBackup` so older backups remain readable.
- **Full surface:** `src/set-builder/plan-reader.ts:98, 291`; `.claude/skills/pco-charts/pco-charts.ts:47, 116`; `test/pco-charts.test.ts` (add regression test for restoring after a second plan is added). No other caller destructures or deep-equals `Plan` (`git grep readPlan` confirms only `src/set-builder/main.ts:854` and `.claude/skills/pco-charts/pco-charts.ts:45` call `readPlan`, and `main.ts` reads `plan.songs` and `plan.items` only).
- **Must preserve:** `restore` still rejects CLI plan options with exit 2 (`test/pco-charts.test.ts:128-136`); `isBackup` still accepts backups without `planId` (`test/pco-charts.test.ts:119`); `pnpm exec vitest run test/pco-charts.test.ts test/set-builder-plan.test.ts test/set-builder-plan-list.test.ts test/set-builder-edit.test.ts` stay green. If the resolved plan itself was deleted from Planning Center before restore, `readPlan` will still report `--plan-id <id> is not a "<type>" plan on <date>` and stop safely without writing.
- **Do not touch:** `src/set-builder/recipe.ts:258-263` (the build recipe stores user-supplied plan flags separately from `Plan`).
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-1-restore-second-plan.ts` (fails on HEAD with `backup omitted resolved planId (got undefined)`; passes after fix).

### 2. `restore` of an arrangement the plan no longer links overwrites it without backing up its current state — MEDIUM
- **Location:** `.claude/skills/pco-charts/pco-charts.ts:45-62, 72-77, 112-119`, `src/set-builder/plan-reader.ts:304-317`
- **Attribution:** Introduced — `pco-charts.ts` added in `d01c41a`, target-by-ids restore added in `96b0d4c`/`bd18680` (`git show 8a21aeb:.claude/skills/pco-charts/pco-charts.ts` fails).
- **Real-world trigger:** After a write creates a backup, a song item in Planning Center is switched to a different arrangement (the exact case modeled by `test/pco-charts.test.ts:117`: `// An arrangement the plan no longer links, as after the plan item moved to another arrangement of the song.`). Someone edits the original arrangement (for another plan that uses it), then runs `restore <backup> "<title>"`.

**Evidence** — `.claude/skills/pco-charts/pco-charts.ts:59-62, 72-77`
```ts
const { title, target, change } = await writeFor();
const saved = await save(songs).catch((error: unknown) => fail(`Nothing was written: the backup could not be saved, ${oneLine(error)}.`));
console.log(`Saved what the plan's arrangements held: ${saved}`);
const result = await writeArrangement({ ...connection, ids: target, change });
```

**Failure mode** — `save(songs)` backs up only the arrangements currently linked by the plan (`36313264`, `21716143`, `36302201`). When `restore` targets an arrangement the plan no longer links (`555`), `pco-charts.ts` sends `PATCH /songs/18971407/arrangements/555` without ever reading or saving what arrangement `555` held immediately beforehand. Any state on `555` prior to the restore is lost with no backup. Proved by `node docs/reviews/setlist-controller-266/repro/break-2-restore-unlinked-no-backup.ts`.

**Recommended fix** —
```diff
--- a/src/set-builder/plan-reader.ts
+++ b/src/set-builder/plan-reader.ts
@@ -300,4 +300,15 @@
+export async function readArrangement({
+  ids,
+  ...connection
+}: Connection & { ids: ArrangementIds }): Promise<{ ok: true; held: ArrangementHeld } | { ok: false; problem: string }> {
+  const path = `/songs/${encodeURIComponent(ids.songId)}/arrangements/${encodeURIComponent(ids.arrangementId)}`;
+  const answer = await request(connection, 'read', `${connection.apiBase}${path}`, path);
+  if (!answer.ok) return answer;
+  const data = isObject(answer.body) ? answer.body.data : undefined;
+  const attributes = isObject(data) && data.type === 'Arrangement' ? data.attributes : undefined;
+  if (!isObject(attributes)) return { ok: false, problem: unreadable(path, 'read') };
+  return { ok: true, held: heldOf(attributes) };
+}
--- a/.claude/skills/pco-charts/pco-charts.ts
+++ b/.claude/skills/pco-charts/pco-charts.ts
@@ -59,3 +59,9 @@
   const { title, target, change } = await writeFor();
-  const saved = await save(songs).catch((error: unknown) => fail(`Nothing was written: the backup could not be saved, ${oneLine(error)}.`));
+  const extra: (PlanArrangement & { title: string })[] = [];
+  if (backup !== undefined && !songs.some((each) => each.arrangement?.songId === target.songId && each.arrangement.arrangementId === target.arrangementId)) {
+    const current = await readArrangement({ ...connection, ids: target });
+    if (!current.ok) fail(`Nothing was written: ${current.problem}`);
+    extra.push({ title, songId: target.songId, arrangementId: target.arrangementId, held: current.held });
+  }
+  const saved = await save(songs, extra).catch((error: unknown) => fail(`Nothing was written: the backup could not be saved, ${oneLine(error)}.`));
@@ -112,5 +118,5 @@
-async function save(all: PlanSong[]): Promise<string> {
+async function save(all: PlanSong[], extra: (PlanArrangement & { title: string })[] = []): Promise<string> {
   const folder = join(APP_SUPPORT, 'chart-backups');
   await mkdir(folder, { recursive: true });
   const file = join(folder, `${plan.date} ${new Date().toISOString().replaceAll(':', '-')}.json`);
-  const saved: Backup = { ...plan, planId: resolvedPlanId, songs: all.flatMap(({ title, arrangement }) => (arrangement === undefined ? [] : [{ title, ...arrangement }])) };
+  const saved: Backup = { ...plan, planId: resolvedPlanId, songs: [...all.flatMap(({ title, arrangement }) => (arrangement === undefined ? [] : [{ title, ...arrangement }])), ...extra] };
   await writeFile(file, JSON.stringify(saved, null, 2), { flag: 'wx' });
   return file;
 }
```

**Remediation brief**
- **Design intent:** Every write must back up the target arrangement's current state before modifying it, and `src/set-builder/plan-reader.ts` stays the sole module that talks to Planning Center. When `restore` writes to an arrangement that the current plan no longer links, `pco-charts.ts` fetches that arrangement through `readArrangement` and appends it to the pre-restore backup before sending the PATCH. Shares the `isObject` helper with Finding 7 so `readArrangement` and `writeArrangement` parse JSON:API arrangement records identically.
- **Full surface:** `src/set-builder/plan-reader.ts` (add `readArrangement`, share `isObject` with `writeArrangement` and `isDocument`); `.claude/skills/pco-charts/pco-charts.ts:9, 59-61, 112-119`; `test/pco-charts.test.ts:114-126` (update that test's fake setup to provide a `GET /songs/18971407/arrangements/555` fixture so the pre-restore read succeeds, and assert arrangement `555` is in the saved backup).
- **Must preserve:** When `restore` targets an arrangement still linked by the plan, no extra GET request is issued and the arrangement is not duplicated in the backup. If `readArrangement` fails (e.g., 404 because arrangement `555` was deleted in Planning Center, 401, timeout, or unreadable body), `restore` stops with exit 1 (`Nothing was written: ...`) and sends no PATCH. Note: `test/pco-charts.test.ts:114-126` currently starts `startPlanningCenter` without a fixture for `GET /songs/18971407/arrangements/555` and must add one via `fixtures` (supported by `test/planning-center-fake.ts:100`).
- **Do not touch:** `test/planning-center-fake.ts` recorded fixture files in `test/fixtures/planning-center/`.
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-2-restore-unlinked-no-backup.ts` (fails on HEAD because arrangement `555` is missing from the pre-restore backup; passes after fix).

### 3. Duplicate song titles in a plan silently target the first arrangement — MEDIUM
- **Location:** `.claude/skills/pco-charts/pco-charts.ts:74, 78`
- **Attribution:** Introduced — `pco-charts.ts` added in `d01c41a` (`git show 8a21aeb:.claude/skills/pco-charts/pco-charts.ts` fails).
- **Real-world trigger:** A service plan includes the same song twice (for example, an opening song and a closing reprise) linked to two different arrangements (or one item with no arrangement and one with one). The agent or Nick runs `chart`, `order`, or `restore` naming that title.

**Evidence** — `.claude/skills/pco-charts/pco-charts.ts:73-80`
```ts
  if (backup !== undefined) {
    const was = backup.songs.find((each) => sameName(each.title, second));
    if (was === undefined) fail(`Nothing was written: ${first} holds no song "${second}".`);
    return { title: was.title, target: was, change: was.held };
  }
  const song = songs.find((each) => sameName(each.title, first));
  if (song === undefined) fail(`The ${plan.date} plan has no song "${first}". Its songs are ${songs.map((each) => each.title).join(', ')}.`);
  if (song.arrangement === undefined) fail(`"${song.title}" has no arrangement in the ${plan.date} plan, so there is nothing to write.`);
```

**Failure mode** — `songs.find` silently selects the first matching song item and sends `PATCH /songs/18971407/arrangements/21716143` with exit 0 even when a second `"Yes And Amen"` item in the same plan links arrangement `999999` (`show` prints both lines with identical titles). If the first item has no arrangement and the second has one, the second is unreachable. Likewise `backup.songs.find` silently restores only the first entry when a backup holds two different arrangements under the same title. Proved by `node docs/reviews/setlist-controller-266/repro/break-3-duplicate-song-titles.ts`.

**Recommended fix** —
```diff
--- a/.claude/skills/pco-charts/pco-charts.ts
+++ b/.claude/skills/pco-charts/pco-charts.ts
@@ -72,11 +72,22 @@
 async function writeFor(): Promise<{ title: string; target: PlanArrangement; change: ArrangementChange }> {
+  const arrangementKey = (each: PlanArrangement | undefined) => (each === undefined ? '' : `${each.songId}/${each.arrangementId}`);
   if (backup !== undefined) {
-    const was = backup.songs.find((each) => sameName(each.title, second));
+    const matches = backup.songs.filter((each) => sameName(each.title, second));
+    const was = matches[0];
     if (was === undefined) fail(`Nothing was written: ${first} holds no song "${second}".`);
+    if (new Set(matches.map(arrangementKey)).size > 1) {
+      fail(`Nothing was written: ${first} holds ${matches.length} arrangements for "${was.title}".`);
+    }
     return { title: was.title, target: was, change: was.held };
   }
-  const song = songs.find((each) => sameName(each.title, first));
+  const matches = songs.filter((each) => sameName(each.title, first));
+  const song = matches[0];
   if (song === undefined) fail(`The ${plan.date} plan has no song "${first}". Its songs are ${songs.map((each) => each.title).join(', ')}.`);
+  if (new Set(matches.map((each) => arrangementKey(each.arrangement))).size > 1) {
+    fail(`Nothing was written: the ${plan.date} plan has ${matches.length} songs named "${song.title}" with different arrangements.`);
+  }
   if (song.arrangement === undefined) fail(`"${song.title}" has no arrangement in the ${plan.date} plan, so there is nothing to write.`);
```

**Remediation brief**
- **Design intent:** A write command must never silently guess between two different arrangements that share a song title. If a plan (or backup) repeats the same song title pointing to the *same* `songId`/`arrangementId` pair, there is only one Planning Center arrangement so the write proceeds; if multiple matches point to different arrangements (or mix linked and unlinked items), the tool fails closed with exit 1 and writes nothing.
- **Full surface:** `.claude/skills/pco-charts/pco-charts.ts:72-84`; `test/pco-charts.test.ts` (add tests for duplicate titles with different arrangements failing closed, and duplicate titles sharing one arrangement still succeeding).
- **Must preserve:** Single-match behavior, case/whitespace-insensitive matching via `sameName` (`test/pco-charts.test.ts:86`), existing missing-song error message (`test/pco-charts.test.ts:273`), and existing no-arrangement error message. When `backup` holds two identical arrangements for a repeated song in a plan (or Finding 2 appends the target arrangement when it was NOT in the plan), `new Set(matches.map(arrangementKey)).size` is 1, so restore still works.
- **Do not touch:** `src/set-builder/name-rule.ts`.
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-3-duplicate-song-titles.ts` (fails on HEAD with exit 0 and a PATCH to `21716143`; passes after fix).

### 4. Parallel invocations collide on the millisecond backup filename (`EEXIST`) — LOW
- **Location:** `.claude/skills/pco-charts/pco-charts.ts:115, 117`
- **Attribution:** Introduced — `pco-charts.ts` added in `d01c41a`, `{ flag: 'wx' }` added in `96b0d4c`/`b7b4089` (`git show 8a21aeb:.claude/skills/pco-charts/pco-charts.ts` fails).
- **Real-world trigger:** Following `.claude/skills/pco-charts/SKILL.md` step 4, an agent writes charts for the week's 4-6 songs in parallel shell calls. Two processes finishing `readPlan` in the same millisecond compute the same backup path and one fails with `EEXIST`. Rated LOW because it fails closed (`Nothing was written`, no data loss) and only triggers inside a 1 ms race window.

**Evidence** — `.claude/skills/pco-charts/pco-charts.ts:115-118`
```ts
  const file = join(folder, `${plan.date} ${new Date().toISOString().replaceAll(':', '-')}.json`);
  const saved: Backup = { ...plan, songs: all.flatMap(({ title, arrangement }) => (arrangement === undefined ? [] : [{ title, ...arrangement }])) };
  await writeFile(file, JSON.stringify(saved, null, 2), { flag: 'wx' });
  return file;
```

**Failure mode** — Two concurrent `chart` commands reaching `save()` in the same millisecond try to open the same path with `{ flag: 'wx' }`. One aborts with exit 1 and `Nothing was written: the backup could not be saved, EEXIST: file already exists, open '.../2027-01-03 2026-12-10T12-25-13.255Z.json'.`. Proved deterministically by `node docs/reviews/setlist-controller-266/repro/break-4-parallel-save-eexist.ts` (and reproduced 3/16 times in an uncoordinated 16-process parallel burst).

**Recommended fix** —
```diff
--- a/.claude/skills/pco-charts/pco-charts.ts
+++ b/.claude/skills/pco-charts/pco-charts.ts
@@ -4,3 +4,4 @@
+import { randomBytes } from 'node:crypto';
 import { mkdir, readFile, writeFile } from 'node:fs/promises';
@@ -115,1 +116,1 @@
-  const file = join(folder, `${plan.date} ${new Date().toISOString().replaceAll(':', '-')}.json`);
+  const file = join(folder, `${plan.date} ${new Date().toISOString().replaceAll(':', '-')} ${process.pid}-${randomBytes(3).toString('hex')}.json`);
```

**Remediation brief**
- **Design intent:** Every write must create a distinct backup file without overwriting any prior backup (`{ flag: 'wx' }`), while keeping filenames sorted chronologically by date and UTC timestamp so the session's earliest backup sorts first. Appending `${process.pid}-${randomBytes(3).toString('hex')}` eliminates same-millisecond collisions across concurrent processes without sacrificing lexicographic order or exclusive creation.
- **Full surface:** `.claude/skills/pco-charts/pco-charts.ts:4, 115`; `test/pco-charts.test.ts` (add concurrent backup test).
- **Must preserve:** `{ flag: 'wx' }` exclusive creation, backup folder `join(APP_SUPPORT, 'chart-backups')`, `<date> <ISO-timestamp>...json` prefix for chronological sorting, and all existing assertions in `test/pco-charts.test.ts`.
- **Do not touch:** `src/server/app-support.ts`.
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-4-parallel-save-eexist.ts` (fails on HEAD with `EEXIST`; passes after fix).

### 5. Prototype property names (`toString`, `constructor`, `valueOf`) bypass command validation and execute `chart` — LOW
- **Location:** `.claude/skills/pco-charts/pco-charts.ts:31-32, 72-84`
- **Attribution:** Introduced — `pco-charts.ts` added in `d01c41a` (`git show 8a21aeb:.claude/skills/pco-charts/pco-charts.ts` fails).
- **Real-world trigger:** None plausible in normal use (requires invoking `pco-charts.ts` with a method name on `Object.prototype` such as `toString` or `constructor`). LOW, capped: no plausible user path.

**Evidence** — `.claude/skills/pco-charts/pco-charts.ts:31-32, 81-84`
```ts
const arity = { show: rest.length === 0, chart: rest.length === 3, order: rest.length >= 2, restore: rest.length === 2 };
if (!(command in arity) || !arity[command as keyof typeof arity]) usage(`"${positionals.join(' ')}" is no command this tool takes.`);
...
  if (command === 'order') return { title: song.title, target: song.arrangement, change: { sequence: [second, ...more] } };
  const chart = await readFile(second, 'utf8').catch((error: unknown) => fail(`Nothing was written: ${oneLine(error)}.`));
  return { title: song.title, target: song.arrangement, change: { chord_chart: chart, chord_chart_key: more[0] ?? null } };
```

**Failure mode** — `in` checks inherited `Object.prototype` properties, and `arity['toString']` is `[Function: toString]` (truthy). Running `node .claude/skills/pco-charts/pco-charts.ts toString "Yes And Amen" <chart> G --date 2027-01-03` bypasses usage validation (exit 2), skips `command === 'show'`, falls through `writeFor()` into the `chart` branch, saves a backup, and sends a PATCH overwriting the song's chart in Planning Center with exit 0. Proved by `node docs/reviews/setlist-controller-266/repro/break-5-prototype-command.ts`.

**Recommended fix** —
```diff
--- a/.claude/skills/pco-charts/pco-charts.ts
+++ b/.claude/skills/pco-charts/pco-charts.ts
@@ -31,2 +31,2 @@
 const arity = { show: rest.length === 0, chart: rest.length === 3, order: rest.length >= 2, restore: rest.length === 2 };
-if (!(command in arity) || !arity[command as keyof typeof arity]) usage(`"${positionals.join(' ')}" is no command this tool takes.`);
+if (!Object.hasOwn(arity, command) || !arity[command as keyof typeof arity]) usage(`"${positionals.join(' ')}" is no command this tool takes.`);
```

**Remediation brief**
- **Design intent:** Only the four own keys of `arity` (`show`, `chart`, `order`, `restore`) are valid commands; any other first positional must exit 2 with usage before reading the token or calling Planning Center.
- **Full surface:** `.claude/skills/pco-charts/pco-charts.ts:32`; `test/pco-charts.test.ts` (add test for `toString` exiting 2 with zero API calls).
- **Must preserve:** All four commands and their arities, exit 2 and usage line format (`test/pco-charts.test.ts:298-312`).
- **Do not touch:** `parseArgs` options handling on lines 23-29.
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-5-prototype-command.ts` (fails on HEAD with exit 0 and 1 PATCH; passes after fix).

### 6. A write whose `200 OK` response drops or times out mid-body omits the "write may have landed" warning — LOW
- **Location:** `src/set-builder/plan-reader.ts:365-371`
- **Attribution:** Introduced — `request()` with `purpose: 'write'` and `unreadable()` were added in `96b0d4c`/`b7b4089` (`git show 8a21aeb:src/set-builder/plan-reader.ts` had read-only `get()` with no `writeArrangement` or `unreadable`).
- **Real-world trigger:** Flaky Wi-Fi drops the TCP connection or stalls past the timeout *after* Planning Center has already accepted the PATCH and sent `HTTP 200 OK` headers, while the response JSON body is streaming. Rated LOW because the timing window on a small JSON response is narrow, the command still exits 1, and chart/order writes are idempotent.

**Evidence** — `src/set-builder/plan-reader.ts:328-333, 365-371`
```ts
// The problem for an answer whose body cannot be read. A write's answer comes after Planning Center took the write, so
// its problem says the write may have landed.
function unreadable(label: string, purpose: Purpose): string {
  const line = `Planning Center sent an answer to ${label} that cannot be read.`;
  return purpose === 'write' ? `${line} The write may have landed, so read the arrangement again before writing it.` : line;
}
...
  try {
    return { ok: true, body: await response.json() };
  } catch (error) {
    if (timedOut(error)) return late;
    if (!(error instanceof SyntaxError) && !inflateFailed(error)) return unreachable;
    return { ok: false, problem: unreadable(label, purpose) };
  }
```

**Failure mode** — When `response.ok` is true (Planning Center accepted the PATCH and replied `200 OK`), a mid-body socket drop returns `Cannot reach Planning Center at ... Write it while this Mac is on the internet, before it joins the stage network.` and a mid-body timeout returns `Planning Center at ... did not answer within ... seconds. Write it while this Mac is on the internet, before it joins the stage network.`. Both omit `"The write may have landed, so read the arrangement again before writing it."` even though `200 OK` proves the write landed. Proved by `node docs/reviews/setlist-controller-266/repro/break-6-write-post-200-drop.ts`.

**Recommended fix** —
```diff
--- a/src/set-builder/plan-reader.ts
+++ b/src/set-builder/plan-reader.ts
@@ -367,5 +367,6 @@
   } catch (error) {
+    if (purpose === 'write') return { ok: false, problem: unreadable(label, 'write') };
     if (timedOut(error)) return late;
     if (!(error instanceof SyntaxError) && !inflateFailed(error)) return unreachable;
     return { ok: false, problem: unreadable(label, purpose) };
   }
```

**Remediation brief**
- **Design intent:** Any failure while reading the response body *after* `response.ok` on a `PATCH` happens after Planning Center accepted the write, so it must warn `"The write may have landed, so read the arrangement again before writing it."` rather than telling the user Planning Center could not be reached.
- **Full surface:** `src/set-builder/plan-reader.ts:365-371`; `test/pco-charts.test.ts` (add test for a 200 response whose body drops or times out).
- **Must preserve:** Pre-header `hang` and `drop` errors in the `fetch()` catch at lines 358-360 (`test/pco-charts.test.ts:159-168`); every read-path body-drop, body-timeout, bad-JSON, and bad-gzip error for `purpose === 'read'` (`test/set-builder-plan.test.ts`).
- **Do not touch:** `src/set-builder/plan-reader.ts:351-364` (pre-header fetch catch, 401 handling, and non-ok status handling).
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-6-write-post-200-drop.ts` (fails on HEAD because both post-200 errors omit `The write may have landed`; passes after fix).

### 7. `writeArrangement` accepts `data.attributes: []` and non-`Arrangement` `data`, reporting `kept` on empty restore — LOW
- **Location:** `src/set-builder/plan-reader.ts:313-316`
- **Attribution:** Introduced — `writeArrangement` added in `96b0d4c`/`b7b4089` (`git show 8a21aeb:src/set-builder/plan-reader.ts` has no `writeArrangement`).
- **Real-world trigger:** None plausible against real Planning Center API (requires a `200 OK` PATCH response whose `data.attributes` is a JSON array `[]` or whose `data.type` is not `Arrangement`). LOW, capped: no plausible user path (would be MEDIUM if Planning Center or a proxy ever returned `200 { data: { attributes: [] } }`).

**Evidence** — `src/set-builder/plan-reader.ts:313-316`
```ts
  const data = typeof answer.body === 'object' && answer.body !== null && 'data' in answer.body ? answer.body.data : undefined;
  const attributes = typeof data === 'object' && data !== null && 'attributes' in data ? data.attributes : undefined;
  if (typeof attributes !== 'object' || attributes === null) return { ok: false, problem: unreadable(label, 'write') };
  return { ok: true, held: heldOf(attributes as Record<string, unknown>) };
```

**Failure mode** — Unlike `isDocument` at line 387 (`typeof item === 'object' && item !== null && !Array.isArray(item)`), `writeArrangement` does not exclude arrays on `attributes` and does not check `data.type === 'Arrangement'`. Against `{ data: { type: 'NotArrangement', id: 'wrong', attributes: [] } }`, `heldOf([])` returns `{ chord_chart: null, chord_chart_key: null, sequence: [] }`, causing `restore` of an empty arrangement to exit 0 and print `Yes And Amen: kept | key none | order none` instead of reporting an unreadable write answer with exit 1. Proved by `node docs/reviews/setlist-controller-266/repro/break-7-write-array-attributes.ts`.

**Recommended fix** —
```diff
--- a/src/set-builder/plan-reader.ts
+++ b/src/set-builder/plan-reader.ts
@@ -312,5 +312,5 @@
   if (!answer.ok) return answer;
-  const data = typeof answer.body === 'object' && answer.body !== null && 'data' in answer.body ? answer.body.data : undefined;
-  const attributes = typeof data === 'object' && data !== null && 'attributes' in data ? data.attributes : undefined;
-  if (typeof attributes !== 'object' || attributes === null) return { ok: false, problem: unreadable(label, 'write') };
-  return { ok: true, held: heldOf(attributes as Record<string, unknown>) };
+  const data = isObject(answer.body) ? answer.body.data : undefined;
+  const attributes = isObject(data) && data.type === 'Arrangement' ? data.attributes : undefined;
+  if (!isObject(attributes)) return { ok: false, problem: unreadable(label, 'write') };
+  return { ok: true, held: heldOf(attributes) };
 }
@@ -386,3 +386,6 @@
+function isObject(item: unknown): item is Record<string, unknown> {
+  return typeof item === 'object' && item !== null && !Array.isArray(item);
+}
+
 function isDocument(value: unknown): value is ApiDocument {
-  const isObject = (item: unknown): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item);
```

**Remediation brief**
- **Design intent:** `writeArrangement` (and `readArrangement` from Finding 2) must validate JSON:API record shape with the same non-array `isObject` guard and `Arrangement` type check used by `isDocument`.
- **Full surface:** `src/set-builder/plan-reader.ts:313-316, 386-391` (and `readArrangement` added for Finding 2); `test/pco-charts.test.ts` (add case to the unreadable-answer table for `attributes: []` / wrong `type`).
- **Must preserve:** All existing tests in `test/pco-charts.test.ts` (every valid PATCH fixture in `test/planning-center-fake.ts:36` and `test/pco-charts.test.ts:139` sends `type: 'Arrangement'` and a plain object `attributes`) and `test/set-builder-plan.test.ts`.
- **Do not touch:** `heldOf` (`src/set-builder/plan-reader.ts:375-382`).
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-7-write-array-attributes.ts` (fails on HEAD with exit 0 and `kept`; passes after fix).

### 8. `show` prints a blank key when `chord_chart_key` is `""`, and `chart`/`order` accept whitespace-only key/section arguments — LOW
- **Location:** `.claude/skills/pco-charts/pco-charts.ts:31-35, 56, 66, 81, 83`
- **Attribution:** Introduced — `pco-charts.ts` added in `d01c41a` (`git show 8a21aeb:.claude/skills/pco-charts/pco-charts.ts` fails).
- **Real-world trigger:** An arrangement in Planning Center whose Original Key was cleared to `""` prints `Yes And Amen | key  | chart ...` in `show` instead of `key none` (unlike `readPlan` at `plan-reader.ts:276`, which treats `""` as no key). Or a shell quoting slip passes `""` / `"   "` as `<key>` to `chart` or as a `<section>` to `order`, writing whitespace-only values to Planning Center that `readPlan` silently discards (`order: []`). Rated LOW because the display glitch is cosmetic and blank CLI arguments require a quoting slip caught in step 7's build summary.

**Evidence** — `.claude/skills/pco-charts/pco-charts.ts:56, 66, 81, 83`
```ts
console.log(`${title} | key ${key ?? 'none'} | chart ${(chart ?? '').length} characters\n  order: ${sequence.length > 0 ? sequence.join(', ') : 'none'}`);
...
console.log(`${title}: ${kept ? 'kept' : 'NOT kept'} | key ${key ?? 'none'} | order ${sequence.join(', ') || 'none'}`);
...
if (command === 'order') return { title: song.title, target: song.arrangement, change: { sequence: [second, ...more] } };
const chart = await readFile(second, 'utf8').catch((error: unknown) => fail(`Nothing was written: ${oneLine(error)}.`));
return { title: song.title, target: song.arrangement, change: { chord_chart: chart, chord_chart_key: more[0] ?? null } };
```

**Failure mode** — When Planning Center holds `chord_chart_key: ""`, `key ?? 'none'` evaluates to `""`, printing `Yes And Amen | key  | chart 13 characters`. Passing `"   "` as `<section>` to `order` exits 0, sends `sequence: ["   "]`, and prints `Yes And Amen: kept | key none | order    `; passing `"   "` as `<key>` to `chart` sends `chord_chart_key: "   "` with exit 0. Proved by `node docs/reviews/setlist-controller-266/repro/break-8-empty-key-and-section.ts`.

**Recommended fix** —
```diff
--- a/.claude/skills/pco-charts/pco-charts.ts
+++ b/.claude/skills/pco-charts/pco-charts.ts
@@ -35,2 +35,4 @@
 if (values['plan-id']?.trim() === '') usage("--plan-id names no plan. Give it the plan's id: --plan-id <id>.");
+if (command === 'chart' && rest[2]?.trim() === '') usage('chart needs a key, such as G or Bb.');
+if (command === 'order' && rest.slice(1).some((section) => section.trim() === '')) usage('order takes section names, not blank text.');
@@ -56,1 +58,1 @@
-    console.log(`${title} | key ${key ?? 'none'} | chart ${(chart ?? '').length} characters\n  order: ${sequence.length > 0 ? sequence.join(', ') : 'none'}`);
+    console.log(`${title} | key ${key?.trim() || 'none'} | chart ${(chart ?? '').length} characters\n  order: ${sequence.length > 0 ? sequence.join(', ') : 'none'}`);
@@ -66,1 +68,1 @@
-  console.log(`${title}: ${kept ? 'kept' : 'NOT kept'} | key ${key ?? 'none'} | order ${sequence.join(', ') || 'none'}`);
+  console.log(`${title}: ${kept ? 'kept' : 'NOT kept'} | key ${key?.trim() || 'none'} | order ${sequence.join(', ') || 'none'}`);
```

**Remediation brief**
- **Design intent:** Blank/whitespace `<key>` on `chart` and blank/whitespace `<section>` entries on `order` are invalid inputs and should fail fast as usage errors (exit 2) before contacting Planning Center, matching `--plan-id` validation at line 35. Display lines should show `none` whenever `chord_chart_key` is null, empty, or whitespace, consistent with `readPlan`'s `text()` reader at `src/set-builder/plan-reader.ts:276`.
- **Full surface:** `.claude/skills/pco-charts/pco-charts.ts:35, 56, 66`; `test/pco-charts.test.ts` (add tests for blank key/section exiting 2 with zero API calls and `show` displaying `key none` for `""`).
- **Must preserve:** `restore` still restores saved `chord_chart_key: null` and `sequence: []` unchanged (`test/pco-charts.test.ts:114-126`); `heldOf` in `plan-reader.ts` still keeps raw `""` in backups so exact restore is preserved.
- **Do not touch:** `src/set-builder/plan-reader.ts:375-382` (`heldOf` must remain untrimmed for exact backup/restore).
- **Proof:** `node docs/reviews/setlist-controller-266/repro/break-8-empty-key-and-section.ts` (fails on HEAD on `show` printing `key  |` and `order`/`chart` accepting `"   "`; passes after fix).

## Reviewed and Dismissed

- held: attack 9, `isDate` calendar boundaries (`2024-02-29`, `2026-02-29`, `2000-02-29`, `1900-02-29`, `2026-00-01`, `2026-13-01`, `2026-04-31`, leading space, single-digit month, empty string) and `connect` invalid `PCO_TIMEOUT_MS` (`0`, `-5`, `Infinity`, `abc`). All 10 date checks returned the exact expected booleans and all 4 invalid timeouts fell back to `15_000`.
- held: attack 10, `config/stem-map.json` against issue #266 promises and `readStemMapParts`. `Sus Cymbals` sits under `OTHER` and `_unpitched`, `Upright Bass` under `BASS`, `12 String` and `Banjo` under `A GTRS`, `Wurli` under `KEYS`, zero duplicate stems across groups, and none of the 4 pitched additions sits under `_unpitched`.
- held: attack 11, plan song with `no arrangement` (`relationships.arrangement.data = null`). `show` printed `Fall Like Rain | no arrangement` (exit 0), `chart` refused with `"Fall Like Rain" has no arrangement in the 2027-01-03 plan, so there is nothing to write.` (exit 1, zero PATCHes), and writing another song's chart succeeded while saving a backup omitting the unlinked song.
- cleared: tampered backup `date` path traversal (e.g., `../escaped`) reaching `save()` in `.claude/skills/pco-charts/pco-charts.ts:115`. `readPlan` runs before `save()` and requires a real Planning Center plan whose `sort_date.slice(0, 10) === date` (`src/set-builder/plan-reader.ts:204, 216`), which no real Planning Center plan matches; and `songId`/`arrangementId` pass through `encodeURIComponent` at `src/set-builder/plan-reader.ts:309`.
- cleared: caller compatibility of adding `arrangement?: PlanArrangement` to `PlanSong` (`src/set-builder/plan-reader.ts:100`). Every consumer (`src/set-builder/main.ts`, `plan-folders.ts`, `plan-warnings.ts`, `set-manifest.ts`) reads named properties only (`buildManifest` picks `chartKey` and `chartText`), and all 156 set-builder/server test files passed.
- cleared: `SKILL.md` and `docs/install.md` step claims against the set-builder code. `pnpm build-set --plan --skeleton` takes `--date`, `--service-type`, `--plan-id`, and `--skip` (`src/set-builder/main.ts:275`); `Post Chorus` is absent from `SECTION_WORDS` (`src/shared/chart-heading.ts:10`) and emits `Note:` via `src/set-builder/skeleton.ts:43`; the build summary prints `Skips:` (`src/set-builder/main.ts:984`) and `"plays in file order"` (`src/set-builder/main.ts:997, 1000`).
- cleared: `src/set-builder/build-set.ts:136` (`setName`) and `src/set-builder/main.ts:852` (`readWeekPlan`) refactors. Both preserve exact error wording, UTC weekday derivation, and `PCO_ENV`/`PCO_API_BASE`/`PCO_TIMEOUT_MS` precedence.
- cleared: `tsconfig.json` adding `.claude/skills` to `include`. `pnpm typecheck` and `pnpm lint` both pass cleanly over `.claude/skills/pco-charts/pco-charts.ts`.
- cleared: `test/fade-out.test.ts:615` failure during the full `pnpm test` run. `git log -1 -- test/fade-out.test.ts` shows `1d7c9c2` (untouched by this branch), and running `pnpm exec vitest run test/fade-out.test.ts` on its own passed 48/48.

## Verdict

Not ready to merge: **3 MEDIUM** breaks block the merge (#1 `restore` blocked after a second plan is added on the backup's date, #2 `restore` overwriting a moved arrangement without backing up its current state, and #3 duplicate song titles silently targeting the first arrangement), and **5 LOW** breaks (#4 parallel backup filename `EEXIST`, #5 prototype property bypass on `command in arity`, #6 post-200 dropped/timed-out write response omitting "The write may have landed", #7 `writeArrangement` accepting `attributes: []`, and #8 blank key display / blank key or section inputs) are follow-ups (or cheap to batch in the same remediation pass).

## Remediation, 2026-12-10

Scope: all eight findings, the three MEDIUMs and the five LOWs, as asked in the invocation.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `9c5c7f8` a backup saved with no --plan-id could not be restored once a second plan shared its date | red→green: `pnpm vitest run test/pco-charts.test.ts` ("restores from a backup saved with no --plan-id after a second plan joins its date"); repro break-1 passes | 1 (test fixture helper) | fixed (proved by execution) |
| 3 (MEDIUM) | `53e6210` a song in the plan twice wrote to the first one's arrangement without a word | red→green: "for a song the plan holds twice with two arrangements", "when the backup to restore holds the song with two arrangements"; repro break-3 passes | 2 (test fixture helper) | fixed (proved by execution) |
| 2 (MEDIUM) | `0b916de` restore wrote over an arrangement the plan no longer links without saving it first | red→green: the restore test now asserts arrangement 555 is in the backup; "when the arrangement to restore ... cannot be read first"; repro break-2 passes | 3 (readArrangement's doc comment, a test constant); other edits rewrite existing comments | fixed (pr-review-finder, shared core); half the undo path was closed by the rework below |
| 6 (LOW) | `f17bc60` a write whose 200 body dropped or stalled said Planning Center could not be reached | red→green: two new rows in "a write that fails exits 1 with one line"; repro break-6 passes | 2 net (request's doc comment, the fake's PatchAnswer comment) | fixed (pr-review-finder, shared core) |
| 7 (LOW) | `1616ef3` a write's answer with a list for attributes, or a record that is no arrangement, read as an empty arrangement | red→green: two new rows in "a write that fails exits 1 with one line"; repro break-7 passes | 0 | fixed (pr-review-finder) |
| 4 (LOW) | `528e0f1` two writes run at one moment could share a backup name | red→green: "names each backup for its date, its moment and the tool's process"; repro break-4 passed 3 of 3 | 0 net (save's comment rewritten) | fixed (proved by execution) |
| 5 (LOW) | `9f2442a` toString or constructor as the command passed the check and wrote a chart | red→green: "on toString / constructor, a name every object has but no command"; repro break-5 passes | 0 | fixed (proved by execution) |
| 8 (LOW) | `631e22a` an empty key showed as a blank, and a blank key or section was written | red→green: "shows a key Planning Center holds as empty text as none", "on a blank key to chart / a blank section to order"; repro break-8 passes | 0 | fixed (proved by execution) |
| 2 + 3 rework | `4586822` the backup a restore of an unlinked arrangement saves could not undo it | red→green: "restores the one arrangement named after the title", "when the arrangement named after the title is none the backup holds" | 0 | fixed (scoped re-verify) |
| rework follow-up | `b5f4dbe` a blank arrangement id to restore, and the usage line's wording | red→green: "on a blank arrangement id to restore" | 0 | one-line follow-ups from the scoped re-verify |

Gates after the round: `pnpm lint`, `pnpm typecheck` and `pnpm test` (157 of 157 files) pass; all eight repros under `repro/` exit 0.

### Known regressions, deferred
- None open. The scoped re-verify's LOW test gaps stay open by choice: three-argument restore with a missing title, with the linked arrangement's id, and four positionals are traced correct but untested; readArrangement's failure paths other than a 404 (401, offline, timeout, a body that cannot be read) are covered by request's shared tests and a verifier probe, not by a pco-charts test.

### Rework briefs
- Findings 2 and 3 together: the backup a restore of an unlinked arrangement saves holds the song under one title with two arrangements, and finding 3 stops a restore of such a title, so that restore could not be undone through the tool. Achieve: restore takes an optional arrangement id after the title, which picks that entry. Preserve: two-argument restore of a title with one arrangement unchanged; a title with two arrangements and no id still stops, now saying to name one; an id the backup holds for no entry of the title writes nothing; restore still refuses plan options. Proof: the two new restore tests in test/pco-charts.test.ts.

## Approach decisions
- Plan identity in a backup: readPlan's Plan carries the id of the plan it read, and every backup saves it as planId, so restore re-reads that one plan; a backup with no planId reads the plan by date and service type as before. Mirrors the build recipe's optional planId (src/set-builder/recipe.ts, RecipePlan).
- One title, several arrangements: chart, order and restore stop with exit 1 and name the arrangements (listed from src/set-builder/song-cues.ts) when the title matches songs or backup entries that link more than one arrangement, or one with none; restore takes an arrangement id after the title to pick one. Arrangement ids alone tell arrangements apart, as Planning Center's ids are global.
- Reading an arrangement the plan does not link: readArrangement in plan-reader.ts, a GET of the same path writeArrangement PATCHes, parsed by the same isObject and Arrangement-type check (isObject now module level, shared with isDocument). It takes the write's advice for offline and token problems.
- "The write may have landed": request decides it by whether it sent a PATCH body, not by purpose; purpose decides only the advice (build or write). On a PATCH, any failure after an ok status is the unreadable answer with that sentence.
- Backup names: `<date> <ISO moment> <process id>.json`, opened with `wx`; the process id in place of the brief's random suffix, since two live processes never share one and the test can read the child's id.
- Command and argument checks: the command table's own names only (Object.hasOwn); a blank key, section or arrangement id is a usage error, exit 2, as a blank --plan-id is.
