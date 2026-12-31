# Ask for a cue's count words together with its name

A small speed win for the set build. No issue: this file is the brief.

## What should change, and why

A set build that speaks its cues renders each word with macOS `say`. Each cue waits for its section name, and only then
asks for "2", "3" and "4", one after another. Whoever builds the set waits for both. Asking for the name and the count
words together saves at most about 2.2 seconds on a set of 12 section names, as measured on one Mac. The render of the
names themselves stays, and so does any count word that takes longer than they do.

## How we know it works

- [ ] Given a section name that is still rendering, when a cue is made, then "2", "3" and "4" have already been asked
      for.
- [ ] When every word of a cue fails, the error names the section, not "2".
- [ ] When a cue fails, none of its renders is left running.
- [ ] Existing cue tests still pass: each distinct word is rendered once per build, and each word starts on its beat
      whatever its length.

## What must stay true

- The same words, voice, rate, order in the audio and files. The bytes of a `say` render already differ from run to run,
  so identical bytes are not promised.
- Each render deletes its own temporary folder.
- The `say` processes at once stay close to today's: one per distinct name, plus the count words.
- No change outside `src/set-builder/cue-voice.ts` and its test.

## Risk

Low. A small reversible change to one function, on the build only. Nothing the stage runs live uses it.
