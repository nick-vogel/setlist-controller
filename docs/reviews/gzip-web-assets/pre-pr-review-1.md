# Pre-PR review: gzip-web-assets Send the built web files gzipped (adversarial)

**Branch:** `gzip-web-assets` vs `origin/main` (merge-base `662cd889132c0c3584a5499fb7f7f76f070c491a`, Merge pull request #448 from nick-vogel/holy-spirit-verse-slides)  
**Reviewed at:** HEAD `9f522145eaca3386ec54619b3a2b1470453e09e4` (Send the built web files gzipped), clean at start, 5 files total, +169 / -15  
**Files:** `docs/reviews/gzip-web-assets/brief.md` +40 / -0, `src/server/server.ts` +27 / -2, `test/offline.test.ts` +13 / -1, `test/server.test.ts` +70 / -10, `vite.config.ts` +19 / -2  
**Reviewed against:** `docs/reviews/gzip-web-assets/brief.md` (no issue), `AGENTS.md`, `testing`, `public-repository`, `tests-can-go-red`, `tests-state-a-rule`, `test-every-fallback-path` and `whole-surface-of-a-change`  
**Date:** 2026-12-31  
**Reviewer:** GPT-6.3 Astra (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Scope | Checked origin, repo instructions, review source, merge-base, commits and complete diff | One commit. No dependency, socket, installer or test selection change. |
| Build and static checks | Ran `pnpm build`, `pnpm typecheck` and `pnpm lint` in a temporary archive of HEAD with the checkout's dependencies | Passed |
| Default suite | Ran `pnpm test` in the HEAD archive | 3,610 passed, four failed, six existing Linux-only cases skipped on macOS. Both changed files passed. |
| Reruns | Ran the three failed cases from `test/eos.test.ts:3724`, `test/propresenter-timing.test.ts:183` and `test/set-builder-edit.test.ts:516` with one worker. Ran `test/conflict-markers.test.ts` in the actual checkout with global setup disabled. | All four passed. The first three failed waiting for a saved pick, a snapshot and an edit respectively. The fourth needed Git metadata absent in the archive. No single green full run here. |
| 1. Build output | Enumerated every output, decompressed both copies and compared with the original bytes | Held. Only JS and CSS had copies. |
| 2. Mixed callers | Sent 32 concurrent raw requests for the built script and stylesheet with query strings, alternating acceptance and refusal | Held. Body matched the selected disk file byte for byte, including the compressed bytes. Correct type, cache policy, encoding and Vary throughout. |
| 3. Encoding boundaries | Used absent, empty, unrelated, case variants, 0.001, 0.000, wildcard, split field lines, repeated tokens, near matches and a long list | Held for the canonical coding on both files. |
| 4. HEAD | Compared 24 GET and HEAD pairs across those header cases, excluding the date and transfer framing | Held. Same representation headers and zero HEAD bytes. |
| 5. Read failure | Denied read access to the script copy while requesting the plain script and compressed CSS, then restored permissions | Held. The affected request reset, the others completed and the next gzip request succeeded. |
| 6. Earlier release | Removed a copy, requested GET and HEAD with gzip accepted, restored it and retried on the same server | Held. Plain without either negotiation header while absent, gzip on retry. |
| 7. Other routes | Requested the page, a missing asset, setup, charts and flags with gzip accepted | Held. Plain no-cache page including fallback, no-store JSON, no encoding or Vary. |
| 8. Build failure and retry | Called the real write hook with missing output directory, missing inputs and a directory blocking a copy. Repeated a multi-file write over a stale copy with empty JS, Unicode CSS, HTML and source map inputs. | Held. Each failure rejected. Both retries produced matching pairs only for JS and CSS. |
| 9. Gzip alias | Requested the same script with canonical and legacy refusals, the legacy spelling alone and a near match | Broke, issue 1 |
| 10. Regression tests against the base | Ran both changed test files with the merge-base server and build config. Repeated the compatibility case alone against both servers. | Broke, issue 2. Of 16 added cases, 15 failed assertions on the base. |
| 11. Offline test discrimination | Substituted valid gzip containing different CSS after the real build in a temporary archive | Held. The byte check failed at `test/offline.test.ts:97` while both URL checks passed. |
| 12. Publication during a partial build | Traced the installer and server entry points | Cleared. The installer publishes a complete release only after the build succeeds. |

**Overall:** The built assets reached the client intact under load and through the tested read failure. The legacy spelling of gzip bypasses a refusal, and one new test passes against the original server. Both are follow-ups. The initial suite failures passed individually, so the ordinary full-suite gate still needs its own green run.

## Confirmed Issues

### 1. A wildcard overrides a refusal written with the legacy gzip spelling (LOW)

- **Location:** `src/server/server.ts:600-610`
- **Attribution:** Introduced. `git show 662cd889:src/server/server.ts` at lines 583-585 only streams the original file. `git log --oneline --reverse -S"weights.get('gzip')" 662cd889..HEAD` identifies `9f522145`, Send the built web files gzipped.
- **Real-world trigger:** A client or intermediary spells the coding `x-gzip` and allows other codings with a wildcard. LOW, capped at a constructed request. No evidence that a stage browser sends this deprecated spelling. Reassess if a real device request shows it and the device fails to load the script.

**Evidence**

```ts
return (weights.get('gzip') ?? weights.get('*') ?? 0) > 0;
```

**Failure mode**

The raw response to `x-gzip;q=0, *` contained gzip bytes with gzip encoding. The same request using `gzip;q=0, *` got plain bytes. `X-Gzip` alone got plain bytes. [RFC 9110, "Gzip Coding"](https://www.rfc-editor.org/rfc/rfc9110.html#name-gzip-coding) recommends treating the names as equivalent. This is a compatibility recommendation. [Section 12.5.3](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.3) assigns the wildcard to unlisted codings.

**Recommended fix**

Look up the exact legacy token after canonical gzip and before the wildcard. This retains the existing decision whenever the canonical spelling appears, including an explicit zero.

```diff
-  return (weights.get('gzip') ?? weights.get('*') ?? 0) > 0;
+  return (weights.get('gzip') ?? weights.get('x-gzip') ?? weights.get('*') ?? 0) > 0;
```

**Remediation brief**

- **Design intent:** The build supplies a single gzip copy. Negotiation selects it for an accepting client. A named refusal takes priority over the wildcard, and the response always uses the canonical coding.
- **Full surface:** Change the lookup at `src/server/server.ts:610`. Extend the accepted and refused matrices at `test/server.test.ts:135,155` with `X-Gzip` and `x-gzip;q=0, *` respectively. The sole caller at `src/server/server.ts:586` feeds the headers and stream at lines 588-595. The writer at `vite.config.ts:17-20` already supplies the right bytes.
- **Must preserve:** Keep canonical zero ahead of a positive alias, missing or empty headers plain, `xgzip` unrelated, and both GET and HEAD behavior in `test/server.test.ts:135-179`. If no lookup matches, keep plain. If the selected stream fails, terminate only that response. Keep the build byte check at `test/offline.test.ts:91-99`.
- **Do not touch:** No new compression format, response coding name, build step or route change. See checks 1, 5 and 7.
- **Proof:** `node docs/reviews/gzip-web-assets/repro/alias.mjs` fails on the two alias cases. It must pass with both controls unchanged.

### 2. The new earlier-release test passes on a server that never negotiates gzip (LOW)

- **Location:** `test/server.test.ts:165-173`
- **Attribution:** Introduced. `git show 662cd889:test/server.test.ts` at lines 114-120 already tests the plain asset. `git log --oneline --reverse -S'sends a built asset with no gzipped copy' 662cd889..HEAD` identifies `9f522145`, Send the built web files gzipped.
- **Real-world trigger:** A maintainer runs the new compatibility case in isolation after losing negotiation. It passes on both revisions. This is a `tests-can-go-red` finding confined to one test. The other cases still catch complete removal of gzip support.

**Evidence**

```ts
const { status, headers, body } = await askRaw(httpPort, '/assets/index-DfY2nMPs.js', 'GET', { 'accept-encoding': 'gzip, deflate' });
expect(status).toBe(200);
expect(headers).not.toHaveProperty('content-encoding');
expect(headers).not.toHaveProperty('vary');
expect(body.toString('utf8')).toBe(SCRIPT);
```

**Failure mode**

The fixture has no copy, so the expected response predates the branch. The preserved comparison printed `branch passed` and `base passed` for this case. Its plain-file assertions are useful, but the case never establishes that the server can negotiate when a copy exists.

**Recommended fix**

Keep the case and its current title. First request the existing paired script on the same server with the same header and assert gzip encoding, Vary and the decompressed script. Then keep the current assertions for the unpaired script. This checks the decision per file and catches a server that always sends plain files.

**Remediation brief**

- **Design intent:** Copy availability belongs to each requested file. A client that accepts gzip should receive the encoded script when a copy exists and a plain script without either negotiation header when it does not.
- **Full surface:** Extend only `test/server.test.ts:165-173`. Both files already exist at lines 36-38. Reuse `askRaw` at lines 67-78 and the decompression assertion at line 146. The production selection is at `src/server/server.ts:583-595`.
- **Must preserve:** Keep the unpaired 200, body and absent-header assertions, the independent cache GET and HEAD case at lines 127-133, the positive and refusal matrices and the unreadable case at lines 175-180. Let a failed request or decompression fail the test. Keep the same title prefix for the focused comparison.
- **Do not touch:** Leave the runtime fallback and shared fixture intact. The live removal and retry in check 6 passed.
- **Proof:** `bash docs/reviews/gzip-web-assets/repro/compatibility.sh` fails because both servers pass. It must pass when the branch passes and the merge-base server fails an assertion in that case. The script uses a temporary archive and reads the current test and server so it also works before committing the fix.

## Reviewed and Dismissed

- held: 1. The real build produced exactly two valid gzip copies for its two eligible files.
- held: 2. Concurrent clients received the requested representations and original cache and media types.
- held: 3. Canonical gzip weights, refusals, wildcard precedence, repeated fields and edge inputs selected the expected files.
- held: 4. All 24 HEAD responses matched GET representation headers and contained no body.
- held: 5. An unreadable copy terminated only its request, including during parallel reads.
- held: 6. Removing and restoring the copy changed the next response correctly without a restart.
- held: 7. Page fallback and JSON responses retained their original headers and bodies.
- held: 8. The build hook rejected input and output failures and handled repeated writes, empty and Unicode assets.
- held: 11. The offline suite rejected a valid gzip containing different bytes.
- cleared: 12. `scripts/install-launcher.sh:51-70,89-94` builds privately and switches the release after success. `src/server/server.ts:492,583-595` only reads the selected file.

## Verdict

Zero CRITICAL, zero HIGH, zero MEDIUM and two LOW follow-ups. No adversarial merge blocker. The initial full suite failed and all four affected cases passed on rerun. This review does not clear the separate full-suite gate.
