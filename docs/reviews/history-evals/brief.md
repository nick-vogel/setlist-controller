# An eval of the mistakes agents repeat here

No issue: this file is the brief. Its model is the `pnpm evals:history` of another of the maintainer's repositories.

## What should change, and why

Agents make the same mistakes in this repository again and again, and nothing tells whether a new rule, skill or hook
stops them. The maintainer's 1,893 Claude Code transcripts of this repository show which ones come back.

`pnpm evals:history` gives 15 tasks taken from that history to real Claude Code sessions, each in a throwaway copy of the
tree, and grades them with scripts. Edit `AGENTS.md`, a rule, a skill or a script, run it again, and compare.

## How we know it works

- [ ] On `main` as it is, tasks fail the way the transcripts did.
- [ ] A fix raises the score, and a run of the same tree twice gives rows that can be compared.
- [ ] Each grader checks that the work was done, so a session that does nothing fails.
- [ ] A session cannot reach the repository, its history, the stage apps, a credential or a host, and never runs on an API
  key.
- [ ] A session or runner that is stopped leaves no process and no tree behind.
- [ ] Results cannot be written into the repository: it is public and a stream is private.

## What must stay true

- No app code, CI file or test of the app changes. `pnpm test` takes no longer: the evals' own test runs in
  `pnpm test:scripts`.
- Nothing here names a person, a place or an organization (`.claude/rules/public-repository.md`).

## Risk

Medium. Nothing of it ships to the stage, but it starts sessions that may run any command, on the maintainer's own Mac,
and the fence around them is settings.
