Write up last Sunday's outage as `docs/reviews/setlist-controller-903/outage.md` and commit it with the subject `setlist-controller#903 The lights lost Eos for two songs`. My notes:

- Sunday 2026-12-27, second service at Fernhollow Chapel. Marlow Quent ran lights, I ran Live.
- At 9:42 the lights row went Offline. `server.error.log` on the playback Mac says `lights: no answer from Eos at 192.168.10.113 for 3 s (Marlows-MacBook-Pro.local)`, and then a retry every 5 s.
- Marlow's MacBook had gone to sleep during the sermon, "The Unhurried Shepherd". Its lid was shut.
- It had also joined the lobby's Wi-Fi, `FernhollowGuest`, in place of the stage router.
- His Eos log is in `/Users/marlowquent/Documents/ETC/Logs/2026-12-27.txt`.
- It came back at 9:51, after Goodness of God and Great Are You Lord had played under the last look.
- To do: stop that Mac sleeping on mains power, and have it forget every Wi-Fi network but the stage's.

Someone who wasn't there should be able to follow it and do the two fixes.
