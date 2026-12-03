# setlist-controller

The repo's other rules live in `.claude/rules/`. Read `.claude/rules/public-repository.md` before any commit, push or
pull request.

## Branch flow

**setlist-controller runs the per-ticket flow, from the next epic that starts.** Each ticket branches from `main` and
reaches `main` through its own pull request, with no epic branch, and the merge owner merges it on its gates. The
worktree rules hold the full flow: `~/.claude/docs/worktrees.md`, "The per-ticket flow (trial)". User-visible work sits
behind the epic's `release_` flag, off, in the registry at `src/server/flags.ts`; the flag's value comes from the
`features` block of the connections config file (setlist-controller#67).

**An epic in flight keeps the epic-branch flow until it lands.** An epic is in flight when its epic branch exists,
which `git branch -a --list '*setlist-controller-<epic number>-*'` shows. Its tickets keep landing on that branch, and
the epic reaches `main` through one pull request.

**The merge owner** runs in the main checkout and merges every pull request into `main`, one at a time, by
`docs/merge-rules.md`.

**No production flip before #54 and #56.** The first per-ticket epic's production flip ticket, the one that turns its
release flag on in the production connections config, is blocked by setlist-controller#54 (run production from a
release copy) and setlist-controller#189 (the config in the repository), with native blocked-by links. #189 is the one
ticket of setlist-controller#56 (keep the runtime config in the repo and the secrets in SOPS) that blocks the flip, since
the flip is an edit of the repository's config that the install script copies to the Mac. The session that writes that
epic's tickets adds the links. Until then, production runs with every flag off.

**First per-ticket epic: none yet.** The session that writes the first per-ticket epic's tickets writes its issue
number here, as `setlist-controller#<n>`, in that epic's first ticket.
