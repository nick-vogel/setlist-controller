# Stop asking for a picture ProPresenter refuses

A small speed win for the lights step of the set build. No issue: this file is the brief. The idea comes from
discussion #454, and the maintainer approved it on 2026-12-31.

## What should change, and why

The lights step takes each song's colour from a picture ProPresenter gives. An answer with no picture is asked again, up
to 5 more times, a second apart, because ProPresenter can answer with a grey placeholder or a 500 before it has the
picture. A 403 means that this Mac is not authorized for the song's presentation. The recordings hold no 403 that turned
into a picture, so whoever runs the step waits for nothing. A 403 should end the asking for that picture at once, and the
song should keep the template's colour, as it does today after the sixth answer.

One refused song in a set of three, on the repo's fakes with the real second between asks, took a median of 5,149 ms
before (5,071 to 5,178 ms, n=3) and 74 ms after (69 to 331 ms, n=3). The saving is at most about 5 seconds for each song
refused on its first answer, less when a 500 or a placeholder comes first. The first request stays, with whatever time a
real ProPresenter takes to answer it. No real ProPresenter was timed.

## How we know it works

- [ ] Given a picture that answers 403 every time, when the lights step runs, then it is asked for once.
- [ ] Given a 500 and then a 403, then it is asked for twice, and the same for the grey placeholder and then a 403.
- [ ] In each of these the song keeps the template's colour, and its line says that ProPresenter refused the picture
      (403).
- [ ] Given a refused first song, then the songs after it are each asked for once, in set order, and get their colours.
- [ ] Existing lights tests still pass: a 500 and then the picture gives the colour, and a placeholder is asked again up
      to 5 times.

## What must stay true

- Every other answer with no picture keeps its retries: a 500, any other status, a picture that cannot be read, and the
  placeholder.
- Songs are asked for one at a time, in set order. ProPresenter answered 500 to seven first requests in one second.
- The lines the step prints and its exit code do not change.
- The usage text and the README say when the step asks again and when it does not.
- No change to `src/set-builder/edit-set.ts`.

## Risk

Low. A small reversible change to one loop, in the lights step only. Nothing the stage runs live uses it. If a real
ProPresenter ever answers 403 and then gives the picture, the song keeps the template's colour until the lights step runs
again.
