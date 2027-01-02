# setlist-controller

The repo's other rules live in `.claude/rules/`. Read `.claude/rules/public-repository.md` before any commit, push or
pull request.

## Searching

On a Mac, `git grep -E` knows no `\b`, `\w`, `\d` or `\s`: what holds one matches nothing, with no error, and the answer
reads as "no other place". Use `git grep -P` for those.

A change to a number, a name or a behaviour leaves the old one behind in comments, styles, the README and `e2e/`. Before
you finish, search every tracked file outside `docs/reviews/` for the old one. Correct each place, or say why it stays. A
review does the same search, and lists what the change left.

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
