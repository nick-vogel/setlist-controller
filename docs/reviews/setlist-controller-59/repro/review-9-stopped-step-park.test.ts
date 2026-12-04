import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, startRig, type Rig } from './harness.ts';

// setlist-controller#59 pre-PR review 9. A stopped step from Timeline view parks at its target, so Play starts
// Live where the page shows the playhead (review 7 investigation B, 4a40b96). Each case below is a stopped
// Timeline step after which the page and Play disagree, or a rule of the park that no test in test/ pins.
// The set is test/timeline-step.test.ts's: three songs in 4/4, song 2 with no End, song 3 ending on its End.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

const SET: CuePoint[] = [
  { name: '1 - Count Off', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Ending', time: 40 },
  { name: '1 - Pad', time: 56 },
  { name: '1 - End', time: 64 },
  { name: '2 - Count Off', time: 72 },
  { name: '2 - Intro', time: 80 },
  { name: '2 - Chorus', time: 96 },
  { name: '3 - Count Off', time: 112 },
  { name: '3 - Intro', time: 120 },
  { name: '3 - Verse', time: 136 },
  { name: '3 - End', time: 152 },
];
const SONG_TWO_CHORUS_CUE = 8;
const SONG_THREE_INTRO_CUE = 10;
const SONG_THREE_END_CUE = 12;

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;
const JUMP = '/live/song/cue_point/jump';
const START = '/live/song/start_playing';
const CONTINUE = '/live/song/continue_playing';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const across = (kind: 'next' | 'previous') => ({ kind, across: true });
const jumps = () => (rig?.received(JUMP) ?? []).map((message) => message.args[0]);

async function playingAt(position: number) {
  rig = await startRig(SET, { playing: true, position });
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && snapshot.playing);
  return { rig, leader };
}

// Live plays from `position`, then stops two beats on, which is where continue_playing resumes.
async function stoppedFrom(position: number) {
  const { rig, leader } = await playingAt(position);
  rig.live.advance(2 * BEAT_MS);
  await leader.snapshot(at(position + 2));
  leader.send({ kind: 'stop' });
  await leader.snapshot((snapshot) => at(position + 2)(snapshot) && !snapshot.playing);
  return { rig, leader };
}

async function playStarts(rig: Rig) {
  await vi.waitFor(() => expect(rig.received(START).length + rig.received(CONTINUE).length).toBe(1));
  expect(rig.received(CONTINUE)).toEqual([]);
  expect(rig.received(START)).toHaveLength(1);
}

describe('review 9: a stopped Timeline step, then Play', () => {
  it("finding 1: Next from a song's last section to its End parks on the End, so Play starts Live there", async () => {
    const { rig, leader } = await stoppedFrom(138);

    leader.send(across('next'));
    await vi.waitFor(() => expect(jumps()).toEqual([SONG_THREE_END_CUE]));
    await leader.snapshot((snapshot) => at(152)(snapshot) && snapshot.jump === null);

    leader.send({ kind: 'play' });
    await playStarts(rig);
  });

  it('finding 2: a second step before the first one lands steps from the section the page shows', async () => {
    const { rig, leader } = await stoppedFrom(98);

    rig.live.holdReplies();
    leader.send(across('next'));
    await leader.snapshot(at(120));
    leader.send(across('previous'));
    await vi.waitFor(() => expect(jumps()).toHaveLength(2));
    rig.live.releaseReplies();

    expect(jumps()).toEqual([SONG_THREE_INTRO_CUE, SONG_TWO_CHORUS_CUE]);
  });

  it('finding 3: a Stop pressed while Live is already stopped does not keep the next step from parking', async () => {
    const { rig, leader } = await stoppedFrom(98);

    leader.send({ kind: 'stop' });
    leader.send(across('next'));
    await vi.waitFor(() => expect(jumps()).toEqual([SONG_THREE_INTRO_CUE]));
    await leader.snapshot((snapshot) => at(120)(snapshot) && snapshot.jump === null);

    leader.send({ kind: 'play' });
    await playStarts(rig);
  });

  it("finding 4 A: a Timeline step while Live plays parks nothing, so the page keeps Live's playhead", async () => {
    const { leader } = await playingAt(82);

    leader.send(across('next'));
    const stepped = await leader.snapshot((snapshot) => snapshot.jump !== null);
    expect(stepped.position).toBe(82);
  });

  it('finding 4 B: a Timeline step while a Play is on its way to Live parks nothing', async () => {
    const { rig, leader } = await stoppedFrom(98);

    rig.live.holdReplies();
    leader.send({ kind: 'play' });
    leader.send(across('next'));
    const stepped = await leader.snapshot((snapshot) => snapshot.jump !== null);
    expect(stepped.position).toBe(100);
    rig.live.releaseReplies();
  });

  it("finding 4 C: a seek's landing reported after a step's park keeps the step's park", async () => {
    const { rig, leader } = await stoppedFrom(98);

    rig.live.holdReplies();
    leader.send({ kind: 'seek', beat: 84 });
    await leader.snapshot(at(84));
    leader.send(across('next'));
    await vi.waitFor(() => expect(jumps()).toHaveLength(2));
    const parkedOn = jumps()[1] === SONG_THREE_INTRO_CUE ? 120 : 96;
    rig.live.releaseReplies();
    await leader.snapshot((snapshot) => at(parkedOn)(snapshot) && snapshot.jump === null);

    leader.send({ kind: 'play' });
    await playStarts(rig);
  });
});
