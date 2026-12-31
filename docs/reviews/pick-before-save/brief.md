# Read a picked playlist without waiting for the save

Approved on 2026-12-31. No issue: this file is the brief. The idea and what was seen are in discussion #455.

## What should change, and why

When someone picks a ProPresenter playlist, the server waits for the pick to be saved to disk before it reads the
playlist. While the save stalls, the row already shows the new playlist, but the server has asked ProPresenter for
nothing, the check still says "no playlist picked", and a cue sends no slide. A cue missed this way is not sent later.

File renames stalled for up to 6.9 s on a busy development Mac, for a cause not known. A stall was never seen on the
playback Mac.

The server should read the playlist at once and let the save finish by itself. The store already has the pick in memory,
writes one save at a time in order, and logs a failed write without throwing.

With that alone, a quit just after a pick loses picks that are kept today: told to quit 2 ms after the row showed the pick,
a server process kept it in 1 of 40 quits, against 34 of 40 on main. A likely reason, not measured, is that the reads now
run beside the save. When the server stops, it should therefore wait for a save in progress, for 1 s at most. The pages
stay connected during that wait, so a pick that comes then is ignored, and no check runs or counts.

## How we know it works

Each with the save's file rename held, through the real server against the fake ProPresenter:

- [ ] Given a pick, when a cue comes before the save ends, the picked playlist's slide goes out, and the row shows the
      pick and its check. Before, nothing goes out.
- [ ] Given two picks, the second playlist is the one used, also when the first one's read ends last. Once the saves end,
      the file holds the second.
- [ ] Given a save that fails, the pick stays in use, and the log says so once.
- [ ] Given a save that ends while the server stops, the file holds the pick.
- [ ] Given a save that never ends, the server still stops, and asks ProPresenter for nothing more.
- [ ] Given another pick while the server stops, it is ignored: the row and the file keep the first.
- [ ] Given a server that stops during the read, the row never says that the playlist could not be read.
- [ ] Given a set that changes, nothing goes out for it. When the first set is back, its pick is used again.
- [ ] Given ProPresenter drops during the read and comes back, the playlist is read again and a cue sends its slide.
- [ ] No unhandled promise rejection in any of these.
- [ ] A real server process that is told to quit just after a pick keeps the pick at least as often as before.

## What must stay true

- Nothing changes in when cues, clears, pauses, retries or button presses are sent. A cue between the pick and the end of
  the read still sends nothing, as before.
- The lights' pick is not changed. It already moves the lights without waiting for its save.
- Every existing test stays. The restart test in `test/propresenter.test.ts` now waits for the file before it restarts,
  since a ready row no longer means a saved pick.
- What it costs: a quit during a stalled save takes up to 1 s longer.

## Risk

High by the brief's own scale, since this is stage control code that runs in a live show, though the change is small and
easy to undo. The stage gets it only once the playback Mac is updated by hand.
