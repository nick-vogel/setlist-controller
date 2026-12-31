# Let browsers keep the built web files

No issue: this file is the brief.

## What should change, and why

Every phone, iPad and laptop on the stage network loads the app from the setlist server. The server sends the built
JavaScript and CSS (338 kB) with no `cache-control`, so in Playwright's Chromium and WebKit every load downloads them
again. Vite puts a hash of the content in those files' names, so a browser can keep them until a new build names new
ones.

`serveFile` in `src/server/server.ts` sends `public, max-age=31536000, immutable` for a file in the web build's `assets`
folder, and `no-cache` for the page and any other file.

## How we know it works

- [ ] Given a built asset, when a browser asks for it by GET or HEAD, then the answer carries the immutable header.
- [ ] Given `/` or a leader path, when a browser asks for it, then it gets the page with `no-cache`.
- [ ] When an asset is missing, the path still gets the page, with `no-cache`.
- [ ] When `/assets/%2e%2e%2findex.html` is asked for, it gets the page with `no-cache`.
- [ ] Given a browser that has loaded the app once, when it opens a new tab or restarts, then it downloads no
  asset bytes.
- [ ] Existing tests still pass, and none is removed or skipped.

## What must stay true

- The header comes from the file the server found, never from the URL. A page kept for a year would keep a device on an
  old build.
- Status codes, bodies and content types stay as they are, and so do the `/api` answers.
- No ETag and no compression. Compression comes in a later pull request.
- The stage gets this only once the playback Mac is updated by hand.

## Known limit

WebKit honours `immutable` on a page's own reload only over https, and the server speaks http. So the producer's Reload
button on an iPad should still download every asset. Playwright's WebKit does. A real iPad was not measured.

## Risk

Low. A few lines in one function, undone by a revert. The thing to look for is the page getting the immutable header.
