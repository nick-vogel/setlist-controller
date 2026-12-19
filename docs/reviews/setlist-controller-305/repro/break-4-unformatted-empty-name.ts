import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import type { TargetReport } from '../../../../src/server/target.ts';
import { fakeSwitcher } from '../../../../test/fake-switcher.ts';

const switcher = fakeSwitcher({
  recording: {
    state: 'idle',
    error: 'unformatted',
    timeLeft: 0,
    iso: true,
    elapsed: 0,
    disks: [{ name: '', status: 'unformatted', timeLeft: 0, working: true }],
  },
});
const created = atemKind({ client: () => switcher }).create({ host: '192.168.10.117', pro: 1, camera: 2 });
assert('target' in created);
const report: TargetReport = {
  status() {},
  changedByHand() {},
  movedOut() {},
  state() {},
  indicator() {},
  actedOn() {},
  missed() {},
  problem() {},
  pick() {},
  switched() {},
  fileChanged() {},
};
await created.target.start(report);

const check = await created.target.check({ songs: [], warnings: [] });
assert('problems' in check);
assert.deepEqual(check.problems, ["The ATEM's recording disk is not formatted. Format it in ATEM Software Control."]);
