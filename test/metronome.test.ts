import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, startRig, type Client, type Rig } from './harness.ts';

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// One song in 4/4 that opens on a Count Off, so Count in to its Verse takes the count-in's own start.
const SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - End', time: 40 },
];

const METRONOME = '/live/song/set/metronome';
const START = '/live/song/start_playing';
const CONTINUE = '/live/song/continue_playing';
const LISTEN = '/live/song/start_listen/is_playing';

const playing = (snapshot: Snapshot) => snapshot.playing;
const stopped = (snapshot: Snapshot) => loaded(snapshot) && !snapshot.playing && !snapshot.starting;

// Each press that starts Live from stopped, and the transport message it sends.
const PRESSES = [
  { press: 'Play', command: { kind: 'play' }, sends: CONTINUE },
  { press: 'Play from start', command: { kind: 'play-from-start', song: 1 }, sends: START },
  { press: 'Count in', command: { kind: 'count-in', song: 1, section: 2 }, sends: START },
] as const;

// The metronome sets and transport starts Live received, in order.
const starts = () => (rig?.live.received ?? []).filter(({ address }) => address === METRONOME || address === START || address === CONTINUE).map(({ address, args }) => ({ address, args }));

async function stoppedRig() {
  rig = await startRig(SET, { playing: false, position: 26 });
  const leader = await rig.connectLeader();
  await leader.snapshot(stopped);
  return leader;
}

// Presses Play, waits for Live to report playing, then stops Live and waits for the stop.
async function playThenStop(leader: Client) {
  const from = leader.received.length;
  leader.send({ kind: 'play' });
  await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= from && playing(snapshot));
  leader.send({ kind: 'stop' });
  await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= from && stopped(snapshot));
}

describe("Live's metronome", () => {
  it.each(PRESSES)('turns on before Live starts at the first $press after the set loads', async ({ command, sends }) => {
    const leader = await stoppedRig();

    leader.send(command);
    await vi.waitFor(() => expect(rig?.received(sends)).toHaveLength(1));

    expect(starts()).toEqual([
      { address: METRONOME, args: [1] },
      { address: sends, args: [] },
    ]);
    expect(rig?.live.metronome()).toBe(true);
  });

  it('stays as the leader left it in Live at a later press', async () => {
    const leader = await stoppedRig();
    await playThenStop(leader);
    rig?.live.setMetronome(false);

    leader.send({ kind: 'play' });
    await vi.waitFor(() => expect(rig?.received(CONTINUE)).toHaveLength(2));

    expect(rig?.received(METRONOME)).toHaveLength(1);
    expect(rig?.live.metronome()).toBe(false);
  });

  it('turns on again at the first press after Live loads a set', async () => {
    const leader = await stoppedRig();
    await playThenStop(leader);
    // A set load turns Live's metronome off, and AbletonOSC announces itself again.
    rig?.live.setMetronome(false);
    const listens = rig?.received(LISTEN).length ?? 0;
    rig?.live.sendStartup();
    await vi.waitFor(() => expect(rig?.received(LISTEN).length).toBeGreaterThan(listens));

    leader.send({ kind: 'play' });
    await vi.waitFor(() => expect(rig?.received(CONTINUE)).toHaveLength(2));

    expect(starts().slice(2)).toEqual([
      { address: METRONOME, args: [1] },
      { address: CONTINUE, args: [] },
    ]);
    expect(rig?.live.metronome()).toBe(true);
  });

  it('turns on again at the first press after Live comes back', async () => {
    const leader = await stoppedRig();
    await playThenStop(leader);
    await rig?.stopLive();
    rig?.clock.advance(SILENT_BEFORE_LOST_MS);
    await leader.snapshot((snapshot) => snapshot.live === 'not-connected');
    const lost = leader.received.length;
    await rig?.startLive();
    rig?.clock.advance(1000);
    await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= lost && snapshot.live === 'connected' && stopped(snapshot));

    leader.send({ kind: 'play' });
    await vi.waitFor(() => expect(rig?.received(CONTINUE)).toHaveLength(1));

    expect(starts()).toEqual([
      { address: METRONOME, args: [1] },
      { address: CONTINUE, args: [] },
    ]);
  });
});
