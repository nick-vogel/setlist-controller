import { writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers';
import timersPromises from 'node:timers/promises';

// Loaded into a command with node's --import, this gives it a clock that moves only when the command waits: each timer
// and each AbortSignal.timeout ends almost at once and moves the clock on by the time it was asked to wait. Whatever
// the command runs takes no time on it, so a slow machine changes nothing. On exit it writes the milliseconds waited to
// the file WAITED_FILE names.

let waited = 0;
const start = Date.now();
const realTimeout = globalThis.setTimeout;
const realWait = timersPromises.setTimeout;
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
timers.setTimeout = globalThis.setTimeout;

// Node's own fetch does not wait through node:timers/promises, so each of these waits is the command's.
timersPromises.setTimeout = async (ms = 0, value, options) => {
  const result = await realWait(0, value, options);
  waited += ms;
  return result;
};
timersPromises.scheduler.wait = (ms, options) => timersPromises.setTimeout(ms, undefined, options);
// Without this, an import by name from either module still gives the real one.
syncBuiltinESMExports();

AbortSignal.timeout = (ms) => {
  const controller = new AbortController();
  realTimeout(() => {
    waited += ms;
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  }, SIGNAL_MS);
  return controller.signal;
};

process.on('exit', () => writeFileSync(process.env.WAITED_FILE!, String(waited)));
