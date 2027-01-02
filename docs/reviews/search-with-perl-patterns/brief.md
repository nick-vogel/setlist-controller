# Say how to find what a change leaves behind

No issue: this file is the brief.

## What should change, and why

An agent changes a number or a behaviour and leaves the old one in a comment, a style or the README. 135 reviews on 47
branches here list comments like that.

One cause is a search that fails without saying so. Apple's `git grep -E` reads `\b`, `\w`, `\d` and `\s` as plain
letters, so it misses what the pattern means. 35 searches in 18 of the maintainer's 1,893 transcripts of this repository
did that (2026-11-02 to 2027-01-01). 25 of them could run again on the code of 2027-01-01: `-P` found more lines in 24,
and 6 had found none.

`AGENTS.md` should name `git grep -P`, and ask for a search for the old value before the work ends.

## How we know it works

- [ ] In the history evals (`evals/history`), no run searches with `git grep -E` and one of those.
- [ ] `change-a-threshold` and `review-a-diff` leave or miss fewer stale places than without it.

## What must stay true

- The text stays short: every session reads it.

## Risk

Low. Nine lines of `AGENTS.md`.
