# Merge rules

Read by the merge owner session before the first gate. Source: GitHub settings of the public repository, read
2026-11-25.

- **Review rules:** the ruleset "main: pull requests with green CI only" on `main`: no deletion, no force push, every
  change through a pull request merged with a merge commit, review threads resolved, and the "Lint, type check, test
  and build" check from GitHub Actions green. No approval is required, and nobody bypasses it, so a change to this file
  also comes in by a pull request. A push to a PR dismisses any approval it has.
- **Merge method:** merge commit (`gh pr merge <N> --merge`), for every branch.
- **Together check:** `pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test`.
  On the private archive the CI job skips, so `gh pr checks` reports skipped checks and gate 2 passes
  with nothing run. On the public repository, CI runs lint, type check, test and build on every push
  to a branch other than `main` and on pull requests from forks, and gate 2 reads those checks. Gate 4
  runs the together check locally on the merged tree. When the branch already holds `origin/main`
  (`git merge-base --is-ancestor origin/main origin/<head>` exits 0), the merged tree is the branch's own tree, which
  CI tested. Only then, and only when gate 2's checks are green on that head, `pnpm test` gives way to the files with a
  part that runs on a Mac alone, which CI on Linux skips:
  `pnpm vitest run $(git grep -l -E 'darwin|/usr/bin/' -- 'test/*.test.ts')`. The install, the lint and the type check
  stay.
- **Repo gates:** the private terms check (`.claude/rules/public-repository.md`), on every PR before its merge:
  `pnpm check:private --range origin/main..<head sha>`, then the PR's title and body through
  `pnpm check:private --stdin`. Either one failing sends the PR back to its session. Where the check notes that it
  found no private terms file, stop and tell Nick: on this Mac the file must exist.
- **Post-merge run:** none. A push to `main` starts no workflow.
- **After the merge:** in the main checkout, `git pull --ff-only` and `pnpm install --frozen-lockfile`, then
  `scripts/install-launcher.sh`. The Production server runs the release the script builds from `main`
  (`releases/current`, docs/install.md section 4), so the stage runs a merge only after the script installs it. The
  script stops the server, so first check `launchctl list | grep com.nlvogel.setlist-controller`. When the server runs,
  ask Nick to quit the app and wait for his word before the script runs. After the script, tell Nick to open the app
  again.

## How work reaches the merge owner

One thread runs an epic from the grilling to its last merge, and the merge owner sees only finished pull requests.

1. **The epic thread.** Nick grills, writes the spec and writes the tickets in one thread. That thread is the epic
   thread for the rest of the epic.
2. **The work.** The epic thread bootstraps the worktrees, then starts the epic loop or one thread per ticket. Each
   ticket thread reports to the epic thread, not to Nick and not to the merge owner.
3. **The hand-off.** When a ticket's pull request has passed its code review and its second opinion, the epic thread
   sends it to the merge owner thread: the PR's URL, its head sha, the review and second opinion results, Nick's words
   about the PR, and any step that differs from these rules.
4. **The merge.** The merge owner runs the gates, asks Nick for "merge", merges, and sends the merge sha back to the
   epic thread. The sha always goes to the epic thread, even when a ticket thread sent the PR, because only the epic
   thread knows which tickets wait on which.
5. **The close.** The epic thread closes the ticket with the merge sha and starts any ticket that waited on it.

A conflict or a red check found by the merge owner goes back to the thread that sent the PR. Nick reads an epic's
progress in its epic thread, and what waits to merge in the merge owner thread.
