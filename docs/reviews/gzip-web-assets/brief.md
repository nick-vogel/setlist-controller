# Send the built web files gzipped

No issue: this file is the brief.

## What should change, and why

The setlist server sends the built JavaScript and CSS plain, 338,233 bytes together. The cache headers
(`docs/reviews/cache-web-assets/brief.md`) let a browser keep those files, but two loads still fetch all of them: the
first load after an install that changes them, and the producer's Reload on an iPad, since WebKit ignores `immutable` on
a page's own reload over http. Gzipped, the same two files are 100,394 bytes.

- `pnpm build` writes a `.gz` copy beside each script and stylesheet, through a small Vite plugin in `vite.config.ts`.
  The install script already runs `pnpm build` in the release folder, so it does not change.
- `serveFile` in `src/server/server.ts` sends that copy, with `content-encoding: gzip`, to a browser that accepts gzip.

## How we know it works

- [ ] Given a script with a gzipped copy, when a browser that accepts gzip asks for it, then the answer is the copy, with
  the script's own content type and cache header, and it unzips to the script.
- [ ] When the request has no `accept-encoding`, or refuses gzip with `gzip;q=0`, the answer is the plain file.
- [ ] Given a gzipped copy, both answers carry `vary: accept-encoding`.
- [ ] When the request is a HEAD, it gets the headers of the GET and no body.
- [ ] Given a file with no gzipped copy, such as in a release built before this change, the answer is plain, with neither
  header.
- [ ] When the server cannot read the copy, it ends that answer and keeps serving, as it does for a plain file.
- [ ] A real build holds a copy beside each script and stylesheet, and of nothing else, that unzips to the same bytes.
- [ ] Existing tests still pass, and none is removed or skipped.

## What must stay true

- The playback Mac compresses nothing while it serves. The build does it.
- Gzip only. Safari takes Brotli only over https, and the server speaks http.
- No socket, `/api` answer or cache header changes, and no new dependency.
- The page itself, 458 bytes, goes out plain.
- The stage gets this only once the playback Mac is updated by hand.

## Risk

Low. One function and one build step, undone by a revert. The thing to look for is a gzipped body sent without its
`content-encoding`, or the copy's name deciding the content type: either leaves the page blank.
