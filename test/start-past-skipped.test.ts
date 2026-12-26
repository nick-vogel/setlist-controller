import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint, Track } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { startPlaybackController } from '../src/server/playback-controller.ts';
import type { Command } from '../src/shared/command.ts';
import type { ProducerSnapshot, Snapshot } from '../src/shared/snapshot.ts';
import { fakeTarget } from './fake-target.ts';
import { loaded, startRig, type Client, type Rig } from './harness.ts';

// Play from start, and Count in on the first section after the Count Off that is not skipped, in a song whose first
// section carries `+SKIP`: the Count Off still plays, then that section, and a song with no Count Off begins on it.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// What the controller sends for one command from stopped, with the playhead on `position`: the transport, the jumps by
// their locator's name, and in how many ms the music is back.
function sentFor(cuePoints: CuePoint[], position: number, command: Command) {
  const sent: string[] = [];
  const noop = () => {};
  const controller = startPlaybackController(
    {
      onChange: noop,
      jump: (cue) => sent.push(`jump ${cuePoints[cue]?.name}`),
      continuePlaying: () => sent.push('continue'),
      startPlaying: () => sent.push('start'),
      stopPlaying: () => sent.push('stop'),
      setSongTime: (beats) => sent.push(`set ${beats}`),
      loopOn: noop,
      loopOff: () => sent.push('loop off'),
      setMetronome: noop,
      requestCuePoints: noop,
      renameCuePoint: noop,
      fadeOut: noop,
      fadeIn: noop,
      countOff: (ms) => sent.push(`music back in ${ms}`),
      fireCue: noop,
      stopCue: noop,
      requestClipNames: noop,
      muteGuide: noop,
    },
    manualClock(),
  );
  controller.fromLive({ kind: 'connection', connected: true });
  controller.fromLive({ kind: 'cue-points', cuePoints });
  controller.fromLive({ kind: 'playing', playing: false });
  controller.fromLive({ kind: 'position', beats: position });
  sent.length = 0;
  controller.command(command);
  return { sent, controller };
}

// A song in 4/4, each section 8 beats long, from the names of its locators.
const songOf = (...names: string[]): CuePoint[] => [...names, 'End'].map((name, index) => ({ name: `1 - ${name}`, time: index * 8 }));

const playFromStart: Command = { kind: 'play-from-start', song: 1 };
const countIn = (section: number): Command => ({ kind: 'count-in', song: 1, section });

// At 120 BPM, Live's stand-in tempo, a Count Off of 8 beats is 4000 ms.
const FROM_COUNT_OFF = ['jump 1 - Count Off', 'start', 'music back in 4000'];

describe('a song with a Count Off and its first section skipped', () => {
  const SKIPPED_INTRO = songOf('Count Off', 'Intro +SKIP', 'Verse', 'Bridge');

  it('Count in on the first section that is not skipped sends what Play from start sends', () => {
    expect(sentFor(SKIPPED_INTRO, 16, playFromStart).sent).toEqual(FROM_COUNT_OFF);
    const counted = sentFor(SKIPPED_INTRO, 16, countIn(2));
    expect(counted.sent).toEqual(FROM_COUNT_OFF);
    expect(counted.controller.snapshot()).toMatchObject({ countIn: false, jump: null, starting: true });
    // Only there: a later section, and one the Count Off jumps away from, get the bars before them.
    expect(sentFor(SKIPPED_INTRO, 0, countIn(3)).sent).toEqual(['jump 1 - Verse']);
    expect(sentFor(songOf('Count Off >>> Bridge', 'Intro +SKIP', 'Verse', 'Bridge'), 0, countIn(2)).sent).toEqual(['jump 1 - Intro +SKIP']);
  });

  it('plays its Count Off, then jumps over every skipped section on the downbeat', () => {
    const { sent, controller } = sentFor(songOf('Count Off', 'Intro +SKIP', 'Verse +SKIP', 'Bridge'), 24, countIn(3));
    controller.fromLive({ kind: 'position', beats: 0 });
    controller.fromLive({ kind: 'playing', playing: true });
    controller.fromLive({ kind: 'position', beats: 2 });
    expect(sent).toEqual(FROM_COUNT_OFF);
    controller.fromLive({ kind: 'position', beats: 5 });
    expect(sent).toEqual([...FROM_COUNT_OFF, 'jump 1 - Bridge']);
  });

  // The Bridge's jump back to the Verse is made once a play of the song, and this is a new play of it.
  it('Count in there makes a planned jump the song has made already, as Play from start does', () => {
    for (const command of [playFromStart, countIn(2)]) {
      const { sent, controller } = sentFor(songOf('Count Off', 'Intro +SKIP', 'Verse', 'Bridge >>> Verse'), 24, { kind: 'play' });
      const played = (...beats: number[]) => beats.forEach((at) => controller.fromLive({ kind: 'position', beats: at }));
      const playing = (on: boolean) => controller.fromLive({ kind: 'playing', playing: on });
      playing(true);
      played(26, 29, 16);
      expect(sent, command.kind).toEqual(['continue', 'jump 1 - Verse']);
      controller.command({ kind: 'stop' });
      playing(false);
      sent.length = 0;

      controller.command(command);
      played(0);
      playing(true);
      played(2, 5, 16, 21, 24, 26, 29);
      expect(sent, command.kind).toEqual([...FROM_COUNT_OFF, 'jump 1 - Verse', 'jump 1 - Verse']);
    }
  });
});

describe('a song with no Count Off', () => {
  it.each([
    { what: 'its first section skipped', names: ['Intro +SKIP', 'Verse', 'Bridge'], top: '1 - Verse' },
    { what: 'its first two skipped', names: ['Intro +SKIP', 'Verse +SKIP', 'Bridge'], top: '1 - Bridge' },
    { what: 'a Pad after the skipped one', names: ['Intro +SKIP', 'Pad', 'Verse'], top: '1 - Verse' },
  ])('plays from the first section that is not skipped, with $what, and brings the music back at once', ({ names, top }) => {
    expect(sentFor(songOf(...names), 0, playFromStart).sent).toEqual([`jump ${top}`, 'start', 'music back in 0']);
  });
});

describe('Play from start while Live plays the section the song starts on', () => {
  it.each([
    { what: 'a Count Off', names: ['Count Off', 'Verse'], position: 2, back: 'music back in 4000' },
    { what: 'its Intro, with no Count Off', names: ['Intro', 'Verse'], position: 2, back: 'music back in 0' },
    { what: 'the first section that is not skipped', names: ['Intro +SKIP', 'Verse'], position: 10, back: 'music back in 0' },
  ])('brings the music back where it lands, but not after a Fade out pressed since, on $what', ({ names, position, back }) => {
    const top = position - 2;
    const landing = (...presses: Command[]) => {
      const { sent, controller } = sentFor(songOf(...names), position, { kind: 'play' });
      controller.fromLive({ kind: 'playing', playing: true });
      sent.length = 0;
      for (const press of presses) controller.command(press);
      controller.fromLive({ kind: 'position', beats: position + 1.9 });
      controller.fromLive({ kind: 'position', beats: top });
      return sent.filter((message) => message.startsWith('music back'));
    };

    expect(landing({ kind: 'fade-out' }, playFromStart)).toEqual([back]);
    expect(landing(playFromStart, { kind: 'fade-out' })).toEqual([]);
    // The next Play from start is a new press.
    expect(landing(playFromStart, { kind: 'fade-out' }, playFromStart)).toEqual([back]);
  });
});

// Song 1 plays, and song 2 has no Count Off and starts on a skipped Intro.
const TWO_SONGS: CuePoint[] = [
  { name: '1 - Intro', time: 0 },
  { name: '1 - Verse', time: 8 },
  { name: '1 - End', time: 16 },
  { name: '2 - Intro +SKIP', time: 24 },
  { name: '2 - Verse', time: 32 },
  { name: '2 - Bridge', time: 48 },
  { name: '2 - End', time: 64 },
];
const VERSE_CUE = 4;
const TRACKS: Track[] = [
  { name: 'Drums', grouped: false, volume: 0.75 },
  { name: 'Bass', grouped: false, volume: 0.25 },
];
const VOLUMES = [0.75, 0.25];

const BEAT_MS = 500;
const JUMP = '/live/song/cue_point/jump';
const GET_VOLUME = '/live/track/get/volume';
const VERSE_CUED = { song: 2, title: null, section: 1, name: 'Verse', cause: 'play-from-start' };

const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-3;
const next = (client: Client, matches: (snapshot: Snapshot) => boolean) => {
  const start = client.received.length;
  return client.snapshot((snapshot) => client.received.indexOf(snapshot) >= start && matches(snapshot));
};

// The rig playing from `position` after a Fade out that is silent, a beat on, with one target the Fade out paused.
async function fadedOut(position: number) {
  const target = fakeTarget({ name: 'fading', label: 'Fading', pausesOnFade: true });
  const started = await startRig(TWO_SONGS, { playing: true, position, tracks: TRACKS }, { targets: [target] });
  rig = started;
  const producer = await started.connectProducer();
  const leader = await started.connectLeader();
  await leader.snapshot((snapshot) => loaded(snapshot) && near(snapshot.position, position));
  await producer.snapshot((snapshot) => loaded(snapshot) && snapshot.connections[0]?.connection === 'online');
  const arm = (snapshot: ProducerSnapshot) => snapshot.connections[0]?.arm;
  const armed = producer.snapshot((snapshot) => arm(snapshot) === 'armed');
  producer.send({ kind: 'arm', target: 'fading' });
  await armed;
  const paused = producer.snapshot((snapshot) => arm(snapshot) === 'paused');
  leader.send({ kind: 'fade-out' });
  await paused;
  await vi.waitFor(() => expect(started.received(GET_VOLUME)).toHaveLength(TRACKS.length));
  const moved = next(leader, (snapshot) => near(snapshot.position, position + 1));
  started.live.advance(BEAT_MS);
  await moved;
  await started.advanceConnected(6000);
  await vi.waitFor(() => expect(started.live.volumes()).toEqual([0, 0]));
  leader.send({ kind: 'set-safe-mode', enabled: false });
  return { started, producer, leader, target };
}

describe('Play from start of a song with no Count Off and its first section skipped, after a Fade out', () => {
  it.each([
    { from: 'song 1', position: 1 },
    { from: 'the Bridge of the same song', position: 49 },
    { from: 'the section it starts on', position: 41 },
  ])('while Live plays $from, lands on the first section that is not skipped with the music and the paused target back', async ({ position }) => {
    const { started, producer, leader, target } = await fadedOut(position);
    leader.send({ kind: 'play-from-start', song: 2 });
    await vi.waitFor(() => expect(started.received(JUMP).map(({ args }) => args)).toEqual([[VERSE_CUE]]));

    // Live lands it on the next bar line, 2 beats on.
    const landed = next(leader, (snapshot) => near(snapshot.position, 33));
    started.live.advance(3 * BEAT_MS);
    await landed;

    await vi.waitFor(() => expect(started.live.volumes()).toEqual(VOLUMES));
    expect(target.cues).toEqual([VERSE_CUED]);
    await producer.snapshot((snapshot) => producer.received.at(-1) === snapshot && snapshot.connections[0]?.arm === 'armed');
  });
});

describe('Play from start from stopped, of a song with no Count Off and its first section skipped', () => {
  it.each([
    { from: 'song 1', position: 9 },
    { from: 'its skipped Intro', position: 24 },
    { from: 'the middle of its Verse', position: 40 },
    { from: 'the start of its Verse', position: 32 },
    // Which of the jump and the start Live reports first is unconfirmed, so here the start comes first.
    { from: 'its skipped Intro, the start reported before the jump', position: 24, startFirst: true },
  ])("hands the targets that section's cue once, as Play from start's, from $from", async ({ position, startFirst = false }) => {
    const target = fakeTarget({ name: 'propresenter', label: 'ProPresenter' });
    const started = await startRig(TWO_SONGS, { playing: false, position }, { targets: [target] });
    rig = started;
    const producer = await started.connectProducer();
    const leader = await started.connectLeader();
    await producer.snapshot((snapshot) => loaded(snapshot) && near(snapshot.position, position) && snapshot.connections[0]?.connection === 'online');
    const armed = producer.snapshot((snapshot) => snapshot.connections[0]?.arm === 'armed');
    producer.send({ kind: 'arm', target: 'propresenter' });
    await armed;

    if (startFirst) started.live.loseNext(JUMP);
    const playing = next(leader, (snapshot) => snapshot.playing && near(snapshot.position, startFirst ? position : 32));
    leader.send({ kind: 'play-from-start', song: 2 });
    await playing;
    if (startFirst) {
      const jumped = next(leader, (snapshot) => near(snapshot.position, 32));
      started.live.setPosition(32);
      await jumped;
    }
    const on = next(leader, (snapshot) => near(snapshot.position, 34));
    started.live.advance(2 * BEAT_MS);
    await on;

    expect(target.cues).toEqual([VERSE_CUED]);
  });
});
