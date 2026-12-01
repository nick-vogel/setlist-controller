# Pre-PR review: setlist-controller-archive#569 A plain Play button from the playhead

**Branch:** `setlist-controller-archive-569-plain-play-button` vs `origin/main` (merge-base `7f6b835`, "Merge pull request #39 from nick-vogel/setlist-controller-archive-631-lights-production-default")
**Reviewed at:** HEAD `d25c133` (setlist-controller-archive#569 A plain Play button from the playhead) + 0 files with uncommitted changes, 0 untracked files, 12 files total, +396 / −31
**Reviewed against:** issue `nick-vogel/setlist-controller-archive#569` (open; parent epic `#566`, blocking `#621`), `docs/HANDOFF-setlist-controller-archive-569.md`, `.claude/rules/public-repository.md`, `docs/merge-rules.md`, and the global rules in `~/.claude/rules/`. The repo has no `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, or ADRs. Run with `--fresh`.
**Date:** 2026-11-30
**Reviewer:** Gemini through Antigravity (Gemini 4 Neon) + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Dependencies | `ls node_modules/.bin` | present (`eslint`, `playwright`, `tsc`, `tsserver`, `vite`, `vitest`) |
| Private terms check | `pnpm check:private` and `pnpm check:private --range origin/main..HEAD` | pass (0 hits on tree and commit range) |
| Lint, typecheck, build | `pnpm lint && pnpm typecheck && pnpm build` | pass (`vite build` 81 ms) |
| Targeted unit tests | `pnpm exec vitest run test/pages.test.ts test/transport.test.ts` | pass: 2 files, 261 passed (2.06 s) |
| Full unit/integration suite | `pnpm test` | pass: 118 files, 3654 passed, 5 skipped (242.74 s) |
| Targeted Playwright E2E specs | `pnpm exec playwright test e2e/play.spec.ts e2e/count-in.spec.ts` | pass: 16 passed across iPad/WebKit and Android/Chromium (5.4 s) |
| Tautology audit — base checkout run | not run (full `$BASE` worktree checkout is out of scope for non-Claude review runs without `git worktree add`) | audited all 14 new tests statically and executed direct UDP proof against `rig.stopLive()` vs `rig.live.holdReplies()` — **Finding 3** |
| Cue-cause & Eos interaction repro | executed against `startRig` + `fakeTarget` and `startFakeEos` (`SONG_SHOW`) from a temp folder (`mktemp -d`) | **confirmed Finding 1**: stray `{ kind: 'play' }` while playing turned waiting `play-from-start` cue cause from `'play-from-start'` to `'jump'`, dropping Eos's second `/eos/cue/1/3/fire` (1 fire instead of 2) |
| Held count-in + `play` repro | executed against `startRig` from a temp folder (`mktemp -d`) with `loseNext('/live/song/start_playing')` and `holdReplies()` | **confirmed Finding 2**: `play` sent `/live/song/continue_playing` during a pending count-in (`countIn: true, playing: false`), resuming Live at beat 26 with `countIn: true, jump: Bridge` still set (and jumping to Bridge beat 40 when `stopPoint` was inside Count Off at beat 2) |
| Disconnected-Live test proof | executed direct UDP `/live/song/continue_playing` send to `rig.live.port` after `rig.stopLive()` vs `rig.live.holdReplies()` from a temp folder (`mktemp -d`) | **confirmed Finding 3**: after `rig.stopLive()`, direct UDP to `rig.live.port` leaves `rig.received(CONTINUE).length === 0`; with `rig.live.holdReplies()`, direct UDP is recorded (`length === 1`) while the server still transitions to `live === 'not-connected'` |
| `waitForReport()` on Play across songs | executed against `startRig` + `fakeTarget` from a temp folder (`mktemp -d`) | pass: stopping in Song 1 (6/8), moving to Song 2 (4/4), and pressing `play` held `target.checks.length` unchanged (2 → 2) across the start report |

**Overall:** The core feature matches `setlist-controller-archive#569` cleanly: `Play` sits next to `Play from start` on the leader and producer pages (never on the view-only page), sends `/live/song/continue_playing` while stopped, clears a waiting stopped jump, keeps an active loop on, and wraps cleanly on phones and tablets. Three MEDIUM defects were proved by execution before opening the PR: an ignored `play` while Live plays clears `startedSong` in `cues.ts` (silently dropping Eos's same-song lighting cue on a waiting `play-from-start`), `play` stays enabled and fires `continue_playing` during a held count-in before Live reports playing (leaving `countIn` and `waitingJump` alive on top of resumed playback), and the new disconnected-Live test closes fake Live's UDP socket before sending `play` so it can never go red (`tests-can-go-red`). Fix Findings 1–3 (and sweep Finding 4's three stale comments) before opening the PR.

## Approach decisions
- **Cue engine guard on stopped-only commands (`src/server/cues.ts`):** mirror `case 'count-in'` (`src/server/cues.ts:251-258`) so `case 'play'` ignores commands when `!last || last.live !== 'connected' || last.playing || last.countIn`, keeping `startedSong` aligned with `playback-controller.ts`.
- **Transport disablement and controller guard during a pending count-in (`web/src/PlayButton.tsx`, `src/server/playback-controller.ts`):** mirror `SongStepButton` (`web/src/SongStepButton.tsx:33`, `test/pages.test.ts:1329`) so `Play` is disabled and ignored while `countIn` is held before Live reports playing, rather than firing `continue_playing` under an active `countIn`.
- **Disconnected-Live command assertions in `test/transport.test.ts`:** hold fake Live's replies (`rig.live.holdReplies()`) rather than closing its UDP socket (`rig.stopLive()`) when proving the server transmits no OSC while `live === 'not-connected'`, and advance one `PROBE_INTERVAL_MS` as an arrival barrier on `rig.received(PROBE)`.

## Confirmed Issues

### 1. `cues.ts` clears `startedSong` on an ignored `play` while Live is playing, turning a waiting `play-from-start` into `'jump'` and dropping Eos's same-song lighting cue — MEDIUM
- **Location:** `src/server/cues.ts:263-268`
- **Attribution:** introduced (`d25c133`, "setlist-controller-archive#569 A plain Play button from the playhead"). `git show 7f6b835:src/server/cues.ts` had no `case 'play':`; `git log --oneline --reverse -S"case 'play':" 7f6b835..HEAD` attributes it solely to `d25c133`.
- **Real-world trigger:** Live is playing Song 1 (e.g. Verse) with Safe Mode on and Eos armed. The leader taps `Play from start` on Song 1, queuing a bar-line jump (`waitingJump = { song: 1, section: 0 }`, `startedSong = 1`). Before the bar line arrives, a second control device (for example, the producer laptop alongside the leader's iPad, or a device on slow Wi-Fi with a stale stopped snapshot) sends `{ kind: 'play' }`. Rated MEDIUM (rather than HIGH) because on up-to-date clients `PlayButton` is disabled while playing, so reaching this requires a second control device or a delayed snapshot.

**Evidence** — `src/server/cues.ts:251-269`
```ts
        case 'count-in': {
          if (!last || last.live !== 'connected' || last.playing || !last.set) break;
          const song = findSong(last.set, command.song);
          const rule = song && countInFor(song, command.section);
          if (rule?.kind === 'play-from-start') startedSong = command.song;
          else if (rule?.kind === 'count-in') startedSong = null;
          break;
        }
        case 'stop':
          stopped = true;
          startedSong = null;
          break;
        case 'play':
        case 'jump':
        case 'next':
        case 'previous':
          startedSong = null;
          break;
```

**Failure mode** — `src/server/server.ts:297` calls `cues.command(command)` before `controller.command(command)`. While Live is playing, `playback-controller.ts:853` ignores `{ kind: 'play' }` (`if (playing) return;`), so the queued `play-from-start` jump still lands on Song 1's first locator on the bar line. Because `cues.ts:263` unconditionally cleared `startedSong = null`, `jumpCause` (`src/server/cues.ts:112`) returns `'jump'` instead of `'play-from-start'`. In `src/server/eos.ts:299`, Eos fires on `cue.cause === 'played-into' || cue.cause === 'play-from-start' || (cue.cause === 'jump' && lastSong !== cue.song)`: when restarting the current song (`lastSong === cue.song`), Eos silently skips firing the song cue. Verified by execution against `startRig`: `fakeTarget` received `cause: 'jump'` instead of `'play-from-start'`, and `startFakeEos` (`SONG_SHOW`, `'Goodness of God'`) received only 1 `/eos/cue/1/3/fire` instead of 2.

**Recommended fix**
```diff
         case 'stop':
           stopped = true;
           startedSong = null;
           break;
         case 'play':
+          if (!last || last.live !== 'connected' || last.playing || last.countIn) break;
+          startedSong = null;
+          break;
         case 'jump':
         case 'next':
         case 'previous':
           startedSong = null;
           break;
```

**Remediation brief**
- **Design intent:** `cues.command()` tracks `startedSong` only for commands `playback-controller.ts` will actually execute, matching the precedent in `case 'count-in'` (`src/server/cues.ts:251-258`). Because `play` is a stopped-only command (and Finding 2 also ignores it while `countIn` is held), an ignored `play` arriving while Live is disconnected, playing, or holding a count-in must leave `startedSong` untouched; a `play` accepted while Live is connected, stopped, and not counting in still clears `startedSong` so a preceding stopped `play-from-start` whose start was lost does not mislabel the resume.
- **Full surface:** `src/server/cues.ts:263-268`, plus a regression test in `test/cue-causes.test.ts` (asserting that `{ kind: 'play' }` while playing does not turn a waiting `play-from-start` cue's cause from `'play-from-start'` to `'jump'`, and that `{ kind: 'play' }` while stopped after a lost `play-from-start` still clears `startedSong`). Checked `src/server/server.ts:295-301` (`command` dispatcher) and `src/server/eos.ts:295-301` (`songCueFor`) — no other file tracks `startedSong` outside `playback-controller.ts` (which already returns before clearing `startedSong` when `playing` is true).
- **Must preserve:** All existing cue-cause and Eos rules in `test/cue-causes.test.ts`, `test/count-in-cues.test.ts`, and `test/eos.test.ts`; `jump`, `next`, `previous`, and `stop` continue to clear `startedSong` unconditionally; `play` accepted while stopped and connected still clears `startedSong`.
- **Do not touch:** `src/server/eos.ts:299` (Eos's rule that same-song `'jump'` does not re-fire the song cue is intentional) and `src/server/server.ts:297` (order of `cues.command` before `controller.command` is load-bearing for `play-from-start`).
- **Proof:** Add a test in `test/cue-causes.test.ts` that starts `armedRig(TWO_SONGS, { playing: true, position: 28 })`, sends `{ kind: 'play-from-start', song: 1 }`, waits for `snapshot.jump?.song === 1` and `liveHas(JUMP, 1)`, sends `{ kind: 'play' }`, advances across the bar line, and asserts `target.cues` has `cause: 'play-from-start'` (currently fails with `cause: 'jump'`); run `pnpm exec vitest run test/cue-causes.test.ts test/eos.test.ts`.

---

### 2. `Play` stays enabled and sends `continue_playing` while a count-in is held before Live reports playing, leaving `countIn` and `waitingJump` active on resumed playback — MEDIUM
- **Location:** `src/server/playback-controller.ts:853-860`, `web/src/PlayButton.tsx:8-9`, `web/src/App.tsx:446`
- **Attribution:** introduced (`d25c133`, "setlist-controller-archive#569 A plain Play button from the playhead"). None of `case 'play':`, `web/src/PlayButton.tsx`, or `<PlayButton>` in `web/src/App.tsx` existed at `$BASE` (`7f6b835`).
- **Real-world trigger:** While stopped, the leader taps `Count in` (e.g. to Bridge). The server sends `jump(Count Off)` and `start_playing` and publishes `playing: false, countIn: true, jump: Bridge` while waiting for Live's `is_playing: true` report (either for one AbletonOSC tick, or for the entire Count Off duration of 2–4 seconds if the `start_playing` UDP datagram is lost). Because `PlayButton` does not disable on `countIn` (unlike sibling `SongStepButton.tsx:33`), the leader can tap `Play` while `countIn` is held.

**Evidence** — `src/server/playback-controller.ts:848-860` and `web/src/PlayButton.tsx:8-9`
```ts
        case 'play':
          if (playing) return;
          startedSong = null;
          continuePlaying();
          if (waitingJump && !countIn) {
            clearJump();
            break;
          }
          return;
```
```tsx
export function PlayButton({ available, playing, send }: { available: boolean; playing: boolean; send(command: Command): void }) {
  const plays = available && !playing;
```

**Failure mode** — `case 'play'` deliberately skips `clearJump()` when `countIn` is non-null (`if (waitingJump && !countIn)`), yet still executes `startedSong = null` and `continuePlaying()`. Verified by execution against `startRig`:
1. With `start_playing` lost during a count-in to Bridge (`section: 3`) after stopping in Verse (beat 26), sending `{ kind: 'play' }` resumed Live at beat 26 (`playing: true, now: Verse`) while keeping `countIn: true` and `jump: { song: 1, section: 3 }` active in the snapshot (showing "Count in to Bridge" while Verse plays, and suppressing start cues in `cues.ts:122` until a later position report trips `countOffLost`).
2. When `stopPoint` happened to be inside Count Off (beat 2), sending `{ kind: 'play' }` during the held count-in resumed beat 2 with `countIn: true` and then **jumped Live to Bridge (beat 40)** at the end of Count Off.
3. During a normal count-in before Live reports `is_playing: true` (`holdReplies()`), sending `{ kind: 'play' }` transmitted a spurious `/live/song/continue_playing` (`rig.received(CONTINUE).length === 1`).

**Recommended fix**
In `src/server/playback-controller.ts:848-860`:
```diff
         case 'play':
-          if (playing) return;
+          if (playing || countIn) return;
           startedSong = null;
           continuePlaying();
-          if (waitingJump && !countIn) {
+          if (waitingJump) {
             clearJump();
             break;
           }
           return;
```
In `web/src/PlayButton.tsx:8-9`:
```diff
-export function PlayButton({ available, playing, send }: { available: boolean; playing: boolean; send(command: Command): void }) {
-  const plays = available && !playing;
+export function PlayButton({ available, playing, countIn, send }: { available: boolean; playing: boolean; countIn: boolean; send(command: Command): void }) {
+  const plays = available && !playing && !countIn;
```
In `web/src/App.tsx:446`:
```diff
-          <PlayButton available={liveReady} playing={playing} send={send} />
+          <PlayButton available={liveReady} playing={playing} countIn={countIn} send={send} />
```

**Remediation brief**
- **Design intent:** While a count-in is held before Live reports `is_playing: true`, Live is already starting via `start_playing` (or waiting on `startWait` to time out or `Stop` to shorten it). Mirroring `SongStepButton` (`web/src/SongStepButton.tsx:33`, `test/pages.test.ts:1329`), `Play` must be disabled in the UI and ignored on the server whenever `countIn` is active, so it never fires a spurious `continue_playing` into an in-flight count-in and never starts Live at `stopPoint` underneath a lingering `countIn` and `waitingJump`. Once `countIn` clears, `Play` re-enables if Live is still stopped.
- **Full surface:**
  - `src/server/playback-controller.ts:849-860` (update guard and the comment on line 849 so it states that a held count-in is also ignored)
  - `src/server/cues.ts:263` (aligned in Finding 1 via `|| last.countIn`)
  - `web/src/PlayButton.tsx:3-9` (accept `countIn: boolean`, disable when `countIn` is true, update top comment)
  - `web/src/App.tsx:446` (pass `countIn={countIn}` — grepped all references to `PlayButton`: `web/src/App.tsx:63, 446` is the only JSX render site; `test/pages.test.ts:1239-1240` reads `play.props` from `Page(...)`)
  - `README.md:59` (update Play's disabled description to match Previous song / Next song: `while Live plays, a count-in included, or is not connected`)
  - `test/pages.test.ts:1215-1226` (add `'count-in before Live starts': page({ countIn: true, jump: { song: 1, section: 3 } })`, matching `test/pages.test.ts:1329`)
  - `test/transport.test.ts:519-656` (add a test proving `play` is ignored while a count-in is held before Live reports playing, both with `loseNext(START)` and with `holdReplies()`)
- **Must preserve:** Pressing `Play` while stopped with an ordinary waiting stopped jump (`waitingJump !== null && !countIn`) must still call `continuePlaying()` and clear `waitingJump` (`test/transport.test.ts:554-579`); all 233 tests in `test/pages.test.ts`, 28 tests in `test/transport.test.ts`, and `test/count-in.test.ts` must pass.
- **Do not touch:** `CountInButton.tsx` (re-pressing Count in while stopped replaces the count-in via `clearJump()` at `playback-controller.ts:882`, which is separate from `Play`).
- **Proof:** Add the unit test in `test/pages.test.ts` (currently fails because `PlayButton` renders enabled when `countIn: true, playing: false`) and the server test in `test/transport.test.ts` (with `rig.live.loseNext(START)` on `count-in`, sending `{ kind: 'play' }` currently resumes Live with `countIn: true`), then run `pnpm exec vitest run test/pages.test.ts test/transport.test.ts test/count-in.test.ts`.

---

### 3. `test/transport.test.ts:624-638` closes fake Live's UDP socket before sending `play`, so the disconnected-Live test cannot go red even if the server sends `continue_playing` while disconnected — MEDIUM
- **Location:** `test/transport.test.ts:624-638`
- **Attribution:** introduced (`d25c133`, "setlist-controller-archive#569 A plain Play button from the playhead"; violates global rule `tests-can-go-red`). `git show 7f6b835:test/transport.test.ts` had no `describe('play', ...)`.
- **Real-world trigger:** Any future regression that lets `play` bypass the `live !== 'connected'` check at `src/server/playback-controller.ts:815` (for example, adding `'play'` beside `'set-end-toggle'` or refactoring connection guards) will still pass `test/transport.test.ts:624-638` green.

**Evidence** — `test/transport.test.ts:624-638`
```ts
  it('does nothing while Live is not connected', async () => {
    rig = await startRig(SET, { playing: false, position: 20 });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(20)(snapshot) && stopped(snapshot));

    await rig.stopLive();
    rig.clock.advance(SILENT_BEFORE_LOST_MS);
    await leader.snapshot((snapshot) => snapshot.live === 'not-connected');

    leader.send({ kind: 'play' });
    await leader.flush();

    expect(rig.received(CONTINUE)).toEqual([]);
    expect(rig.received(START)).toEqual([]);
  });
```

**Failure mode** — `await rig.stopLive()` closes `rig.live`'s UDP socket (`test/harness.ts:136`). Any UDP datagram sent to `rig.live.port` afterwards is silently dropped by the OS and never reaches `rig.live.received`. Verified by execution: sending a raw `/live/song/continue_playing` UDP datagram directly to `rig.live.port` after `rig.stopLive()` leaves `rig.received(CONTINUE).length === 0`, whereas replacing `await rig.stopLive()` with `rig.live.holdReplies()` keeps the UDP socket open and records the datagram (`length === 1`) while the server still transitions to `live === 'not-connected'` after `SILENT_BEFORE_LOST_MS`.

**Recommended fix**
In `test/transport.test.ts:3-5`:
```diff
-import { SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
+import { PROBE_INTERVAL_MS, SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
 import { LOOP_REPORT_MS } from '../src/server/playback-controller.ts';
+import { PROBE } from '../src/shared/abletonosc.ts';
```
In `test/transport.test.ts:624-638`:
```diff
   it('does nothing while Live is not connected', async () => {
     rig = await startRig(SET, { playing: false, position: 20 });
     const leader = await rig.connectLeader();
     await leader.snapshot((snapshot) => at(20)(snapshot) && stopped(snapshot));

-    await rig.stopLive();
+    rig.live.holdReplies();
     rig.clock.advance(SILENT_BEFORE_LOST_MS);
     await leader.snapshot((snapshot) => snapshot.live === 'not-connected');

+    const probesBefore = rig.received(PROBE).length;
     leader.send({ kind: 'play' });
     await leader.flush();
+    rig.clock.advance(PROBE_INTERVAL_MS);
+    await vi.waitFor(() => expect(rig?.received(PROBE).length).toBeGreaterThan(probesBefore));

     expect(rig.received(CONTINUE)).toEqual([]);
     expect(rig.received(START)).toEqual([]);
   });
```

**Remediation brief**
- **Design intent:** `rig.live.holdReplies()` silences fake Live's replies so the server marks Live `not-connected` after `SILENT_BEFORE_LOST_MS`, while keeping fake Live's UDP socket open and recording every OSC packet the server sends (`src/fake-live/fake-live.ts:74-77`). Advancing `clock` by `PROBE_INTERVAL_MS` after `leader.flush()` sends a probe on the same UDP socket and waits for it to land in `rig.received(PROBE)`, ensuring any `continue_playing` sent during `leader.send({ kind: 'play' })` would have arrived before the `toEqual([])` assertions.
- **Full surface:** `test/transport.test.ts:3-5, 624-638`. Checked the other disconnected-Live tests in the repo (`test/count-in.test.ts:345`, `test/fade-out.test.ts:700`, `test/loop.test.ts:223`): those restart Live with `rig.startLive()` and assert no server-held state persisted across reconnect, whereas `play` holds no server state when ignored and only needs to prove no OSC was sent while disconnected.
- **Must preserve:** `afterEach` (`rig.close()`) closes cleanly while replies are held; all 28 tests in `test/transport.test.ts` pass.
- **Do not touch:** `src/server/playback-controller.ts:815` (`live !== 'connected'` guard is already correct).
- **Proof:** Verify red-before-green during remediation by temporarily allowing `'play'` past `src/server/playback-controller.ts:815` (`command.kind !== 'play'`): the current test stays green, while the updated test fails with `rig.received(CONTINUE)` having length 1; restore line 815 and confirm `pnpm exec vitest run test/transport.test.ts` passes.

---

### 4. Comment hygiene — LOW (aggregated)
- `web/src/SongStepButton.tsx:4` — `// The leader's Previous song and Next song, in the transport row after the top Play from start.` → `// The leader's Previous song and Next song, in the transport row after Play.`
- `e2e/count-in.spec.ts:40` — `// The transport row's Previous song and Next song, after the top Play from start.` → `// The transport row's Previous song and Next song, after Play.`
- `src/server/cues.ts:84-85` — `// The song of the last Play from start, until its landing uses it, or a jump, Next, Previous, Stop` / `// or another Play from start replaces it.` → `// The song of the last Play from start, until its landing uses it, or a jump, Next, Previous, Stop,` / `// Play while stopped, or another Play from start replaces it.`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- **No `Play` button in `web/src/TimelineView.tsx`** — intentional scope boundary. `setlist-controller-archive#569` specifies "The transport row on the leader and producer pages, next to Play from start. Not on the view-only page", and `setlist-controller-archive#621` (blocked by `#569`) explicitly owns the Timeline view's Play/Pause button. Do not add `PlayButton` to `TimelineView.tsx` here.
- **`'play'` omitted from `CANCELS_SCHEDULE` (`src/server/server.ts:109`)** — `connections.ts` only schedules ahead-of-beat slide changes while `controller.predict()` is non-null (`src/server/playback-controller.ts:997`), which requires `playing === true`. Because `play` is ignored while `playing === true`, there is no active schedule to cancel when `play` is accepted. Do not add `'play'` to `CANCELS_SCHEDULE`.
- **`play` ignored during `stopWait` before Live reports `playing: false` (`src/server/playback-controller.ts:853`)** — intentional and consistent with `#569` ("Enabled only while Live is connected and stopped. While playing it is disabled") and `case 'count-in'` (`playback-controller.ts:865`). Unlike `play-from-start` (which is enabled while playing too), `PlayButton` is disabled until Live reports stopped.
- **`waitForReport()` inside `continuePlaying()` (`src/server/server.ts:199-202`)** — verified by execution: guards with `if (!controller.snapshot().playing)` so `play-from-start` while playing does not arm `reportWait`, while `play` from stopped holds `connections.checkAll()` across a cross-song playhead/meter jump back to `stopPoint` until Live reports playing (or `LOOP_REPORT_MS` elapses).
- **Viewer socket rejection in `e2e/play.spec.ts:126-135`** — although line 134 asserts `expect(e2e.rig.received(CONTINUE)).toEqual([])` immediately after `socket.close()` without a leader UDP barrier, lines 139–142 immediately load the producer page, assert `playButton(producer)` is still enabled (Live still stopped), click Play, and assert total `CONTINUE` count is 1; a broken viewer guard would still fail the test.
- **Negative guard tests in `test/transport.test.ts:610-622` (`does nothing while Live is already playing`) and `640-655` (`rejects a play from a view-only connection`)** — both would pass at `$BASE` only because `{ kind: 'play' }` was not parsed before this branch, but both have real UDP ordering barriers (`leader.send({ kind: 'jump', ... })`) and go red if their respective guards (`playback-controller.ts:853` or `hub.ts:240`) are removed.
- **CSS cascade, contrast, and phone/iPad layout (`web/src/styles.css:663, 991, 1009, 1014`)** — `.play` matches `.fade-out` / `.song-step` box sizing (`12rem` × `4.5rem`, `1.5rem` bold, `touch-action: manipulation`), shares `.play-from-start`'s green border (`#46a758`), fades to `opacity: 0.4` with `.play.unavailable`, has no class collisions in `web/src/`, and passed Playwright non-overlap geometry checks on both WebKit iPad and Chromium Android (`e2e/count-in.spec.ts`).

## Minor / nits

- `src/server/server.ts:200` adds `if (!controller.snapshot().playing) waitForReport()` in `continuePlaying()`, and `test/pre-service-check.test.ts:465-483` tests that exact meter-check hold for `count-in` and `play-from-start`, but has no case for `play` (verified manually in this review; easy to add as a follow-up or alongside remediation).
- `README.md:145` enumerates the E2E suite's coverage and does not mention the new `e2e/play.spec.ts` checks.

## Test quality

Tests added: 14 (5 in `test/pages.test.ts`, 7 in `test/transport.test.ts`, 2 in `e2e/play.spec.ts`) · full `$BASE` checkout run: not run (no `git worktree add` in non-Claude review runs) · tautology shapes found: 1 (**Finding 3**).

- **Finding 3 (`test/transport.test.ts:624-638`, `does nothing while Live is not connected`):** closes fake Live's UDP socket with `await rig.stopLive()` before sending `{ kind: 'play' }`, so `rig.received(CONTINUE)` stays `[]` even if the `live !== 'connected'` guard is deleted. Replace `await rig.stopLive()` with `rig.live.holdReplies()` plus a `PROBE_INTERVAL_MS` barrier so the test genuinely fails when the guard breaks.
- **Remaining 13 new tests:** all assert real DOM/stylesheet/rig outcomes, state a clear rule in their names (`tests-state-a-rule`), and can go red when the behaviour they test breaks. Adding the two regression tests for Findings 1 and 2 (`test/cue-causes.test.ts`, `test/pages.test.ts`, `test/transport.test.ts`) closes the remaining coverage gaps.

## Before opening the PR

- **CI readiness:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` (118 files, 3654 passed, 5 skipped), targeted Playwright E2E (`e2e/play.spec.ts`, `e2e/count-in.spec.ts`: 16 passed), and `pnpm check:private` (tree and `--range origin/main..HEAD`) all pass on `d25c133`.
- **Commit hygiene:** Working tree had 0 uncommitted changes at review time; single commit `d25c133` is cleanly scoped to `setlist-controller-archive#569`, references `setlist-controller-archive#569` in its subject, and passes `pnpm check:private`.
- **Likely reviewer asks:** Remediate Findings 1–3 (and sweep Finding 4's three stale comments), then re-run `pnpm lint && pnpm typecheck && pnpm test`, `pnpm exec playwright test e2e/play.spec.ts e2e/count-in.spec.ts`, and `pnpm check:private --range origin/main..HEAD`.

## Verdict

**Not ready to open a PR as-is.** Gate before opening the PR: fix **Findings 1, 2, and 3 (MEDIUM)** — each proved by execution — and sweep **Finding 4 (LOW, Comment hygiene)**. No CRITICAL or HIGH issues were found.

## Remediation — 2026-11-30
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 2 (MEDIUM) | `dbe42b6` pre-PR review 1 finding 2: Play no longer resumes Live under a count-in waiting for its start | red→green: `pnpm exec vitest run test/pages.test.ts test/count-in.test.ts -t "count-in before Live starts\|Play during a count-in"` | 1 (the fence's ordering) | fixed (pr-review-finder) |
| 1 (MEDIUM) | `5ca130b` pre-PR review 1 finding 1: a Play the server ignores no longer turns a waiting Play from start into a jump | red→green: `pnpm exec vitest run test/cue-causes.test.ts -t "Play the server ignores"` | 3 (the guard mirrors the controller; the rig's plain send; the fence's ordering) | fixed (pr-review-finder) |
| 3 (MEDIUM) | `c71580e` pre-PR review 1 finding 3: the test that Play does nothing while Live is not connected can now fail | red→green: with `&& command.kind !== 'play'` added to the connection guard in `src/server/playback-controller.ts`, `pnpm exec vitest run test/transport.test.ts -t "does nothing while Live is not connected"` fails 3 of 3; restored, it passes 3 of 3 | 2 (why fake Live holds replies; the fence's ordering) | proved by execution |
| 4 (LOW) | — deferred | — | — | LOW tail, not worked this round |

Preserve suites after the round: `pnpm lint`, `pnpm typecheck`, `pnpm test` (118 files, 3656 passed, 5 skipped), `pnpm build`, `pnpm exec playwright test e2e/play.spec.ts e2e/count-in.spec.ts` (16 passed).

Placement: finding 2's server test is in `test/count-in.test.ts`, not `test/transport.test.ts` as the brief named, because only the count-in tests' set has a Count Off. One test covers both the held and the lost start, since both reach the controller as the same state.

Finding 3 departs from the brief's fence. The brief's `leader.flush()` then a probe still passed with the guard removed: `flush` waits only for a WebSocket pong, which can return before the server handles the play. The fence is a Safe Mode change on the same connection, whose snapshot proves the play was handled, then the next probe.

### Known regressions, deferred
- None introduced by this round.

### Open, found by the verify pass (present at `d25c133`, before this round)
- Play pressed after a stopped Play from start (or a Count in to a song's top), before Live reports the start: the snapshot shows stopped with no count-in, so the controller sends `continue_playing` behind `start_playing`, and the cue tracker clears the pending Play from start, so the Count Off goes out with the cause `played-into`. Proved in a throwaway rig test with replies held. A fix needs a new snapshot state for a start sent but not reported, which neither finding briefed. Not verified: whether real Live resumes from the old stop point, and whether `played-into` costs Eos its song cue.

### Rework briefs
- None.

## Approach decisions
- Play is judged by one rule in three places: the controller ignores it unless Live is connected and stopped with no count-in held, the cue tracker skips it on the same state (mirrors `case 'count-in'` in `src/server/cues.ts`), and the button is disabled on the same state (mirrors `web/src/SongStepButton.tsx`).
- A test that asserts the server sent Live nothing fences on a command on the same leader connection that changes the snapshot (Safe Mode while Live is not connected, a jump to song 2 while it is), never on `leader.flush()` alone.

### Open item closed — 2026-11-30
| Item | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| Play after a stopped start Live has not reported (Nick: "Fix") | `937fcd3` pre-PR review 1 open item: Play waits for a start Live has not reported | red→green: `pnpm exec vitest run test/transport.test.ts test/pages.test.ts test/cue-causes.test.ts -t "start sent from stopped\|never reached Live has had time\|start Live has not reported\|start waits for its report\|before Live reports a start from stopped"` (4 tests); then `pnpm test` (3659 passed), `pnpm exec playwright test` (236 passed) | 3 (why the start is recorded; why its timer publishes; the snapshot field) | fixed (pr-review-finder) |

The fallback is the timer that forgets a lost start: `resumes again once a start that never reached Live has had time to be reported` loses the start, shows Live still stopped, and proves Play is taken once the timer has run.

### Known regressions, deferred
- LOW, introduced by `937fcd3`, reasoned and not run: "Play from start sent while a Stop is pending … `starting` stays true while Live plays. A Stop within `LOOP_REPORT_MS` then leaves Play disabled … for up to a second after Live reports stopped." Bounded by the timer; not fixed because it needs a Live that never reports the stop it was sent.
- LOW, present before `937fcd3`, outside its claim: "Count in … and Play from start, both pressed after a Play that Live hasn't reported, still send `start_playing` behind `continue_playing`." Each is the leader's explicit choice of a new start, which Live takes in order.

## Approach decisions (added)
- A start sent from stopped is recorded as `starting` in the snapshot until Live reports playing, with a `LOOP_REPORT_MS` timer for a lost start. It mirrors the stop wait (`askStop`/`forgetStop`). Play is judged on it in the controller, the cue tracker and the button.
