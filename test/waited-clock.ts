import { writeFileSync } from 'node:fs';

// Loaded into a command with node's --import, this gives it a clock that moves only when the command waits: each timer
// and each AbortSignal.timeout ends almost at once and moves the clock on by the time it was asked to wait. Whatever
// the command runs takes no time on it, so a slow machine changes nothing. On exit it writes the milliseconds waited to
// the file WAITED_FILE names.

let waited = 0;
const start = Date.now();
const realTimeout = globalThis.setTimeout;
// Real time for a request to reach the page before its signal cuts it.
const SIGNAL_MS = 10;

Date.now = () => start + waited;

// Node's own fetch sets timers through the same global. Those are not the command's waits, so they stay real.
const fromCommand = () => new Error().stack?.includes(process.argv[1]!) ?? false;

globalThis.setTimeout = ((done: () => void, ms = 0) => {
  if (!fromCommand()) return realTimeout(done, ms);
  return realTimeout(() => {
    waited += ms;
    done();
  }, 0);
}) as typeof setTimeout;

AbortSignal.timeout = (ms) => {
  const controller = new AbortController();
  realTimeout(() => {
    waited += ms;
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  }, SIGNAL_MS);
  return controller.signal;
};

process.on('exit', () => writeFileSync(process.env.WAITED_FILE!, String(waited)));
