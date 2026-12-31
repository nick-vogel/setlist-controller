# Leave the lights alone after an edit that changes no song title or order

A speed win for `pnpm build-set edit`. No issue: this file is the brief. The maintainer approved it on 2026-12-31.

## What should change, and why

Once `--lights` was run on a set, every edit but `--cues` runs the whole lights step again. The step labels each song cue
with its song's title and colours it from the title's ProPresenter background, so an edit that changes no title and no
order, usually a `--key` edit, sends Eos the same labels again. Whoever edits the set waits for it. Such an edit should
leave the lights alone and print one line that says so, and that `--lights` runs the step again.

Accepted by the maintainer: such an edit no longer picks up a background changed in ProPresenter.

## How we know it works

- [ ] Given a set whose lights step finished, when a song changes key, then Eos and ProPresenter get nothing, and the
      line prints.
- [ ] When a song is added, dropped or swapped for one with another title, or the titles are in another order, the step
      runs.
- [ ] When the recipe has no `labelled`, or was written before this change, the step runs, and the edit after it leaves
      the lights alone.
- [ ] When a lights step failed partway, in an edit or by hand, each later edit runs the step until one has finished,
      also when the titles are the labelled ones again.
- [ ] When a step finished and the recipe could not record it, the next edit runs the step.
- [ ] `pnpm build-set --lights` always runs the step.

## What must stay true

- Fewer commands to Eos, and never different ones.
- The recipe says a lights step finished (`lights.finished`) only between its end and the start of the next one. An edit
  leaves the mark out of the recipe it builds, and `--lights` takes it out before it connects to Eos. So a stopped step
  needs no write of its own to be known.
- A recipe written before this change still reads.
- An edit compares the titles in the Live set, as the lights step reads them, and not the recipe's: a Count Off can be
  renamed in Live.
- No change to `src/set-builder/lights.ts` or `src/set-builder/propresenter.ts`.

## Risk

Medium. It is on the build only, and nothing the stage runs live uses it, but a step wrongly left out would leave wrong
labels or colours in the show. When in doubt the step runs. The fake Eos does not show the look on stage.
