# Log each reason once while the lights cannot reach Eos

Picked on 2026-12-31. No issue: this file is the brief.

## What should change, and why

While the lights cannot reach Eos, they try again every few seconds, and nearly every try writes a line to the server's
error log. The log skips a problem equal to the last one, but Node ends a failed connect's text with this Mac's own
address and port, and the port is new on every try. "No answer within 3 seconds" also takes turns with it. Two hours of
one longer outage wrote more than 900 lines about the lights, which bury every other line.

The lights should log each different reason once per outage, with this Mac's own address and port left out. A log of the
first reason alone is not enough: an operator needs to see the reason change, such as from ENETUNREACH to ECONNREFUSED.

## How we know it works

- [ ] Given Eos cannot be reached, when tries fail with EHOSTDOWN, EHOSTDOWN, no answer, EHOSTDOWN, ENETUNREACH and
      EHOSTDOWN, each from a new local port, then the log holds three lines.
- [ ] The row still shows the reason of the latest try, with no local address in it.
- [ ] When Eos answers, the log says so once, and a reason seen before is logged again in the next outage.
- [ ] When the lights move to another Mac, a reason seen before is logged again.
- [ ] Existing lights tests still pass, and none is changed.

## What must stay true

- Nothing changes in when the lights connect, retry, ping, pause, arm or fire. Only the problem text and the logging do.
- What is lost: the local address and port, and the time an earlier reason comes back within one outage.
- The row still takes turns between reasons, so the pages still get a snapshot at each change of reason.

## Risk

High by the brief's own scale, since this is stage control code that runs in production, though the change is small and
easy to undo. The stage gets it only once the playback Mac is updated by hand.
