import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

function makeClock() {
  let now = 1000;
  return {
    now: () => now,
    every: () => () => {},
    advance(ms: number) {
      now += ms;
    },
  };
}

const clock = makeClock();
const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'recording', elapsed: null } });
const created = atemKind({ client: () => switcher, clock }).create({ host: '192.168.10.117', pro: 1, camera: 2 });
assert('target' in created);

let indicator: string | null = null;
const report: TargetReport = {
  status() {},
  changedByHand() {},
  movedOut() {},
  state() {},
  indicator(text) {
    indicator = text;
  },
  actedOn() {},
  missed() {},
  problem() {},
  pick() {},
  switched() {},
  fileChanged() {},
};
await created.target.start(report);

// Follow-up elapsed report arriving after connect while already recording.
switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'recording', elapsed: 600 });
assert.equal(indicator, 'Recording 10:00', `Indicator ignored late elapsed report: ${indicator}`);

// Direct stopping -> recording transition without an intermediate idle report.
clock.advance(5000);
switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'stopping', elapsed: 605 });
clock.advance(5000);
switcher.setRecording({ ...PRO_ISO_RECORDING, state: 'recording', elapsed: 0 });
assert.equal(indicator, 'Recording 0:00', `Indicator kept old start time across stopping -> recording: ${indicator}`);
