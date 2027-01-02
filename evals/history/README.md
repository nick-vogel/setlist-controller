# History evals

Work that agents in this repository got wrong again and again, given to real Claude Code sessions and graded by scripts. They measure the text and tools an agent works with here: `AGENTS.md`, `.claude/rules/`, the skills under `.claude/skills/`, the `package.json` scripts and `scripts/`.

The tasks come from the maintainer's 1,893 Claude Code transcripts of this repository from 2026-11-02 to 2027-01-01. Each `grade.mjs` opens with the failure it stands for and how often it happened. Four mistakes came back in every kind of work, so every run of every task is checked for them too: `habits` in `lib/checks.mjs`.

## Run them

```sh
pnpm evals:history --out ~/setlist-controller-evals --label before
```

- Each session is `claude -p` on the plan you are signed in to. The run ends every session at the first event that says anything else pays, such as an API key.
- It runs the working tree as it is, uncommitted edits included. So edit `AGENTS.md`, a rule, a skill or a script, run it again with `--label after`, and compare the two.
- `--task <id>` picks tasks, `--trials` sets the runs of each (5), and `--jobs` how many sessions run at once (2). `--arm <commit>` runs a commit in place of the working tree.
- `--append-system-prompt-file <file>` adds to the system prompt. `--no-user` leaves out your own `~/.claude` settings, instructions, hooks and skills, which load by default because real sessions have them. A score depends on them, so compare runs from one machine only.
- `<out>/<label>/rows.jsonl` holds a row for each run, and `<task>-<trial>.jsonl` holds its stream. A stream can quote what the session read on your machine, so `--out` has to be outside the repository.

A few runs of a task are a direction, not a measurement: with 5 trials, 3/5 and 5/5 can come from the same agent.

## What a session can reach

It works in a throwaway copy with no git history, no remote, no `evals/`, and none of the review folders that speak of these evals. It runs in `bypassPermissions`, as real ones do, so the fence is made of settings that hold in every mode:

- Bash runs in Claude Code's sandbox. It writes only in the copy and temporary folders, and reaches no host. Your own `~/.claude/settings.json` can widen this, with an allowed host, an excluded command or an extra folder, and `--no-user` leaves it out.
- The sandbox lets a session use this Mac's own ports, since the tests do, and Live, ProPresenter or Eos can be open on it. So the commands that talk to the three are refused: the server, the contract check and the lights step.
- The file tools read and write only in the copy, apart from Claude Code's own files, such as your skills.
- No tool can read this repository, the results, the app's own folder, `~/Music` or the folders that hold credentials. No MCP server loads, and the session gets a short list of environment variables.

This keeps a mistake in. It is not a security boundary against a hostile prompt ([Claude Code's docs](https://code.claude.com/docs/en/sandboxing) say so), so read a task from someone else before you run it.

## Add a task

A task is a folder in `tasks/`:

- `prompt.md`: what the agent is asked, in the words a real request would use. It never names the trap, and a person or a place in it is made up (`.claude/rules/public-repository.md`).
- `grade.mjs`: `grade({ shell, calls, answer, tree, start })` answers a list of `{ name, pass, detail }`, and the run passes when all of them and the habits do. Check that the work was done as well as that the failure stayed away, or an agent that does nothing passes. An optional `setup({ tree })` changes the copy before the session starts, and may answer the subject of the commit that holds the change. An optional `minutes` is its time limit (25), and `turns` its turn limit (60).

A new task has to fail first. Run it, read the stream, and see that it fails the way the transcripts did, before you change anything to fix it.
