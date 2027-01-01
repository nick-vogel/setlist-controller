# Read a song's Live version from its opening tag

No issue: this file is the brief.

## What should change, and why

`pnpm build-set` parses each song's `MultiTrack.als` twice. `readSong` first asks for the root element's attributes, to check
the Live version, and `rootAttributes` parsed the whole XML for them. `parseAls` then parses it again. In the set-builder
tests the first parse read about 500 of 2,170 MB of XML.

`rootAttributes` should read the opening tag alone.

## How we know it works

- [ ] Given any fixture set, Live 12 or Live 8, `rootAttributes` gives what a parse of the whole set gives.
- [ ] When a set starts in a form Live never writes, such as a comment before the root, the whole is parsed as before.
- [ ] A song saved by an older Live still gives its version problem and nothing else.
- [ ] A song that cannot be read still gives its one problem.

## What must stay true

- No change to `parseAls`, to what a build writes, or to any problem a build prints for a set Live wrote.
- Nothing the server runs changes: only `pnpm build-set` reads songs.

## Risk

Low. One function of the set builder. One difference is meant: an older Live's set with broken XML after its opening tag
now gives the version problem in place of the parse error, since nothing after the tag is checked.
