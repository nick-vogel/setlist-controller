import assert from 'node:assert/strict';
import { atemKind } from '../../../../src/server/atem.ts';
import { manualClock } from '../../../../src/server/clock.ts';
import { startConnections } from '../../../../src/server/connections.ts';
import { fakeSwitcher, PRO_ISO_RECORDING } from '../../../../test/fake-switcher.ts';

const SET = { songs: [], warnings: [] };

async function startRig(switcher: ReturnType<typeof fakeSwitcher>) {
  const clock = manualClock();
  const created = atemKind({ client: () => switcher, clock }).create({ host: '192.0.2.10', pro: 1, camera: 2 });
  if (!('target' in created)) throw new Error(`unexpected config problems: ${created.problems.join(', ')}`);
  const connections = startConnections({
    targets: [{ kind: 'ready', target: created.target }],
    clock,
    set: () => SET,
    current: () => null,
    bar: () => 4,
    meters: () => new Map(),
    position: () => null,
    dueAt: () => null,
    predict: () => null,
    tempo: () => 120,
    loop: () => null,
    playsOn: () => false,
    following: () => 'end',
    onChange() {},
  });
  await connections.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { connections, row: () => connections.rows()[0]! };
}

// Case A: error === 'unformatted' with no disk entry in disks[] is misreported as no disk plugged in.
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, disks: [], error: 'unformatted', timeLeft: 0 } });
  const { connections, row } = await startRig(switcher);
  try {
    const check = row().check;
    assert.equal(check.kind, 'device');
    assert.deepEqual(
      check.problems,
      ["The ATEM's recording disk is not formatted. Format it in ATEM Software Control."],
      'Expected pre-service check to name unformatted disk rather than no disk plugged in',
    );
  } finally {
    await connections.stop();
  }
}

// Case B: error === 'no-disk' with a listed disk entry says no disk in check but shows disk time on the row line.
{
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, error: 'no-disk' } });
  const { connections, row } = await startRig(switcher);
  try {
    const check = row().check;
    assert.equal(check.kind, 'device');
    assert.deepEqual(check.problems, ['No recording disk is plugged into the ATEM.']);
    assert.ok(
      row().state.includes('Not recording, no disk plugged in'),
      `Expected row state to report no disk plugged in, got ${JSON.stringify(row().state)}`,
    );
  } finally {
    await connections.stop();
  }
}
