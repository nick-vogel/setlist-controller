# Clone the audio of a built set on a Mac instead of copying it

No issue: this file is the brief.

## What should change, and why

The set builder copies each song's stems, their analysis files and the pad files into the set's project folder. The code
asks for an APFS clone, but the call it makes writes every byte on a Mac, so each set takes its full size on the disk
again. The system's own `cp` can clone. An edit of the spoken cues copies all the audio once more, from the old set folder
to the new one, so it needs the same change.

## How we know it works

- [ ] Given a Mac with the library and the sets on one APFS disk, when a set is built, then each stem, analysis file and
      pad file shares the disk space of the file it came from.
- [ ] When the spoken cues of that set are made again, its audio still shares that space.
- [ ] A built set has the same files, bytes and modes as before, and the same modification times to the second.
- [ ] When a file is already in the place a copy is bound for, the copy fails and the file stays.
- [ ] When two files are bound for one place in one call, the copy fails and the first one stays. That holds for one name
      twice, for names the disk takes as one, and for a plain file and a link in either order.
- [ ] A copy gets the name it is bound for.
- [ ] When a library stem is locked, its copy is not, so a replaced set or a failed build leaves no hidden folder.
- [ ] When a stem cannot be read, the build stops with one short line that names it.
- [ ] A stem that is a link in the library is still a link to the same file in the set.
- [ ] On Linux, as on CI, each file is copied with `fs.cp` as it is today.

## What must stay true

- `keepReplacedSet` stays on `fs.cp`, since its retry reads that call's error code. `copyProjectInfo` stays on it too: it
  copies a few small files.
- No command runs through a shell, and no command takes more files than the system's argument limit allows.
- Existing tests still pass, and none is removed or skipped.

## Risk

Medium. It changes how every built set gets its audio. To try it, build a set twice with `--replace`, then run
`build-set edit --cues` on it. The failure cases are a locked stem, an unreadable stem and a file already in the way.
