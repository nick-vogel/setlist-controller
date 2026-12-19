import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

function makeClock() {
  let now = 1000;
  const timers: { id: number; every: number; next: number; fn: () => void }[] = [];
  let seq = 0;
  return {
    now: () => now,
    every(ms: number, fn: () => void) {
      const id = ++seq;
      timers.push({ id, every: ms, next: now + ms, fn });
      return () => {
        const idx = timers.findIndex((t) => t.id === id);
        if (idx >= 0) timers.splice(idx, 1);
      };
    },
    advance(ms: number) {
      const target = now + ms;
      while (true) {
        timers.sort((a, b) => a.next - b.next);
        const first = timers[0];
        if (!first || first.next > target) break;
        now = first.next;
        first.next += first.every;
        first.fn();
      }
      now = target;
    },
  };
}

function makeReport() {
  const rec = { problem: null as string | null };
  const report: TargetReport = {
    status() {},
    changedByHand() {},
    movedOut() {},
    state() {},
    indicator() {},
    actedOn() {},
    missed() {},
    problem(p) {
      rec.problem = p;
    },
    pick() {},
    switched() {},
    fileChanged() {},
  };
  return { rec, report };
}

// 1. Recording stopped cleanly while offline -> reconnect idle must grey Stop and not flag later idle disk removal.
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'recording' } });
  const created = atemKind({ client: () => switcher, clock: makeClock() }).create({ host: '192.168.10.117', pro: 1, camera: 2 });
  assert('target' in created);
  const { rec, report } = makeReport();
  await created.target.start(report);

  switcher.goOffline();
  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: null });
  switcher.goOnline();

  const stop = created.target.buttons.find((b) => b.id === 'stop-recording');
  assert.equal(stop?.disabled, true, `Stop recording stayed enabled after reconnecting to cleanly stopped idle switcher (disabled=${stop?.disabled})`);

  switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'idle', error: 'no-disk', disks: [] });
  assert.equal(rec.problem, null, `Idle disk pull after clean stop while offline turned row red: ${rec.problem}`);
}

// 2. Pending startCheck timer and pressProblem must not survive disconnect + reconnect.
{
  const clock = makeClock();
  const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
  switcher.ignoreRecordingCommands();
  const created = atemKind({ client: () => switcher, clock }).create({ host: '192.168.10.117', pro: 1, camera: 2 });
  assert('target' in created);
  const { rec, report } = makeReport();
  await created.target.start(report);

  created.target.runButton('start-recording');
  clock.advance(1000);
  switcher.goOffline();
  clock.advance(3000);
  switcher.goOnline();
  clock.advance(1000);
  assert.equal(rec.problem, null, `Pre-disconnect startCheck fired after reconnect: ${rec.problem}`);

  // Even if a pressProblem was set before disconnect, reconnecting cleanly idle must not restore it.
  created.target.runButton('start-recording');
  clock.advance(5000);
  assert.notEqual(rec.problem, null);
  switcher.goOffline();
  switcher.goOnline();
  assert.equal(rec.problem, null, `Stale pressProblem re-appeared after disconnect and reconnect: ${rec.problem}`);
}
