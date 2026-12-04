import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { manualClock } from '../../../../src/server/clock.ts';
import { startConnections } from '../../../../src/server/connections.ts';
import type { Cue } from '../../../../src/server/cues.ts';
import { startPlaybackController } from '../../../../src/server/playback-controller.ts';
import { parseSet } from '../../../../src/server/set-parser.ts';
import { child, childElements, readAls, setValue, writeAls } from '../../../../src/set-builder/als.ts';
import { buildSet } from '../../../../src/set-builder/build-set.ts';
import type { PlaybackState, SetList } from '../../../../src/shared/snapshot.ts';
import { fakeTarget } from '../../../../test/fake-target.ts';
import { addCuesTrack, createWorkspace, DATE, GRACE, readStemMap, removeWorkspaces } from '../../../../test/set-builder-harness.ts';

afterEach(removeWorkspaces);

const JUMP_SET = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Verse 1', time: 8 },
  { name: '1 - Chorus', time: 16 },
  { name: '1 - Bridge >>> Chorus', time: 24 },
  { name: '1 - Tag', time: 32 },
  { name: '1 - End', time: 40 },
];
const CHORUS = 2;
const BRIDGE = 3;
const TAG = 4;

function makeController(cuePoints = JUMP_SET, tracks = ['GUIDE', 'MT CLICK', 'CUES']) {
  const clock = manualClock();
  const jumps: number[] = [];
  const fires: [number, number][] = [];
  const mutes: [number, boolean][] = [];
  let last: PlaybackState | undefined;
  const noop = () => {};
  const controller = startPlaybackController(
    {
      onChange: (snapshot) => {
        last = snapshot;
      },
      jump: (cue) => jumps.push(cue),
      continuePlaying: noop,
      startPlaying: noop,
      stopPlaying: noop,
      setSongTime: noop,
      loopOn: noop,
      loopOff: noop,
      setMetronome: noop,
      requestCuePoints: noop,
      fadeOut: noop,
      fadeIn: noop,
      countOff: noop,
      fireCue: (track, slot) => fires.push([track, slot]),
      muteGuide: (track, muted) => mutes.push([track, muted]),
    },
    clock,
  );
  controller.fromLive({ kind: 'connection', connected: true });
  controller.fromLive({ kind: 'cue-points', cuePoints });
  controller.fromLive({ kind: 'track-names', names: tracks });
  controller.fromLive({ kind: 'tempo', bpm: 120 });
  controller.fromLive({ kind: 'signature-numerator', numerator: 4 });
  controller.fromLive({ kind: 'signature-denominator', denominator: 4 });
  return { controller, clock, jumps, fires, mutes, state: () => last! };
}

describe('finding 1: a planned jump is marked spent on send rather than landing', () => {
  it('keeps Chorus as the target when Next is pressed twice before the downbeat in Bridge >>> Chorus', () => {
    const r = makeController();
    r.controller.fromLive({ kind: 'playing', playing: true });
    r.controller.fromLive({ kind: 'position', beats: 25 });

    r.controller.command({ kind: 'next' });
    r.controller.command({ kind: 'next' });

    expect(r.state().jump).toEqual({ song: 1, section: CHORUS });
  });

  it('keeps Chorus as the target when Next is pressed in Bridge >>> Chorus last bar after the planned jump went', () => {
    const r = makeController();
    r.controller.fromLive({ kind: 'playing', playing: true });
    r.controller.fromLive({ kind: 'position', beats: 25 });
    r.controller.fromLive({ kind: 'position', beats: 29 });

    r.controller.command({ kind: 'next' });

    expect(r.state().jump).toEqual({ song: 1, section: CHORUS });
    expect(r.jumps).toEqual([CHORUS, CHORUS]);
  });

  it('does not spend Bridge >>> Chorus when Next is cancelled by restarting Bridge before the jump lands', () => {
    const r = makeController();
    r.controller.fromLive({ kind: 'playing', playing: true });
    r.controller.fromLive({ kind: 'position', beats: 25 });

    r.controller.command({ kind: 'next' });
    r.controller.command({ kind: 'jump', song: 1, section: BRIDGE });

    expect(r.controller.following(1, BRIDGE)).toBe(CHORUS);
  });
});

describe('finding 2: cueWait.wraps is snapshotted at tap time and misses a loop turned on before the bar line', () => {
  it('still sends the held jump after Live turns the loop on over the playing section before the wrap', () => {
    const r = makeController();
    r.controller.fromLive({ kind: 'playing', playing: true });
    r.controller.fromLive({ kind: 'position', beats: 21 });
    r.controller.command({ kind: 'jump', song: 1, section: TAG });

    r.controller.fromLive({ kind: 'loop-start', beats: 16 });
    r.controller.fromLive({ kind: 'loop-length', beats: 8 });
    r.controller.fromLive({ kind: 'loop', on: true });
    r.controller.fromLive({ kind: 'position', beats: 23.9 });
    r.controller.fromLive({ kind: 'position', beats: 16.1 });

    expect(r.jumps).toEqual([TAG]);
  });
});

describe('finding 3: connections look-ahead skips a planned self-jump and falls through to End', () => {
  it('schedules the repeated Chorus pickup slide instead of End on 1 - Chorus >>> Chorus', async () => {
    const clock = manualClock();
    const set: SetList = parseSet([
      { name: '1 - Intro (Song)', time: 0 },
      { name: '1 - Chorus >>> Chorus', time: 16 },
      { name: '1 - End', time: 32 },
    ]);
    const target = {
      ...fakeTarget({ name: 'propresenter', label: 'ProPresenter' }),
      lead: 2,
      plan: (cue: Cue) => {
        if (cue.section === 1) return [{ beat: -4, slide: 0 }, { beat: 8, slide: 1 }];
        if (cue.section === 'end') return [{ beat: 0, slide: 9 }];
        return [];
      },
    };
    let pos = 16;
    const connections = startConnections({
      targets: [{ kind: 'ready', target }],
      clock,
      set: () => set,
      current: () => ({ song: 1, title: 'Song', section: 1, name: 'Chorus', cause: 'fire-again' }),
      bar: () => 4,
      meters: () => new Map([[1, 4]]),
      position: () => pos,
      dueAt: () => clock.now(),
      predict: (beat) => clock.now() + ((beat - pos) * 60_000) / 120,
      tempo: () => 120,
      loop: () => null,
      playsOn: () => false,
      following: (_song, index) => (index === 1 ? 1 : 'end'),
      onChange: () => {},
    });
    await connections.start();
    connections.command({ kind: 'arm', target: 'propresenter' });
    const chorusCue: Cue = { song: 1, title: 'Song', section: 1, name: 'Chorus', cause: 'played-into' };
    connections.deliver(chorusCue, clock.now());
    pos = 25;
    connections.moved(chorusCue, 7, 9);
    const before = target.cues.length;

    clock.advance(500);
    expect(target.cues.slice(before).map(({ section, slide }) => ({ section, slide }))).toEqual([{ section: 1, slide: 0 }]);
    await connections.stop();
  });
});

describe('finding 4: buildSet throws EEXIST when two section names map to the same cue WAV path', () => {
  it('builds without EEXIST when two section names collide after replacing / or : with -', async () => {
    const workspace = await createWorkspace();
    await addCuesTrack(workspace);
    const alsPath = join(workspace.library, GRACE, 'MultiTrack.als');
    const doc = await readAls(alsPath);
    const locators = childElements(child(doc.root, 'LiveSet', 'Locators', 'Locators'), 'Locator');
    setValue(locators[1]!, ['Name'], 'Verse / Bridge');
    setValue(locators[2]!, ['Name'], 'Verse - Bridge');
    await rm(alsPath);
    await writeAls(alsPath, doc);

    const result = await buildSet({
      library: workspace.library,
      template: workspace.template,
      stemMap: await readStemMap(),
      songs: [GRACE],
      date: DATE,
      outputRoot: workspace.outputRoot,
      voice: { word: async () => ({ sampleRate: 48000, samples: new Int16Array(100).fill(5000) }) },
    });

    expect(result.ok).toBe(true);
  });
});

describe('finding 5: early-end slide look-ahead uses file End rather than the last played section end', () => {
  it('schedules the next song pickup from the early-end jump beat when trailing sections are skipped', async () => {
    const clock = manualClock();
    const set: SetList = parseSet([
      { name: '1 - Verse (Song One)', time: 0 },
      { name: '1 - Chorus', time: 16 },
      { name: '1 - Outro +SKIP', time: 32 },
      { name: '1 - End', time: 48 },
      { name: '2 - Intro (Song Two)', time: 48 },
      { name: '2 - End', time: 64 },
    ]);
    const target = {
      ...fakeTarget({ name: 'propresenter', label: 'ProPresenter' }),
      lead: 2,
      plan: (cue: Cue) => {
        if (cue.song === 1 && cue.section === 1) return [{ beat: 0, slide: 0 }];
        if (cue.song === 2 && cue.section === 0) return [{ beat: -4, slide: 10 }];
        return [];
      },
    };
    const pos = 16;
    const connections = startConnections({
      targets: [{ kind: 'ready', target }],
      clock,
      set: () => set,
      current: () => ({ song: 1, title: 'Song One', section: 1, name: 'Chorus', cause: 'fire-again' }),
      bar: () => 4,
      meters: () => new Map([[1, 4], [2, 4]]),
      position: () => pos,
      dueAt: () => clock.now(),
      predict: (beat) => clock.now() + ((beat - pos) * 60_000) / 120,
      tempo: () => 120,
      loop: () => null,
      playsOn: () => true,
      following: (song, index) => (song === 1 && index === 1 ? 'end' : index === 0 ? 1 : 'end'),
      onChange: () => {},
    });
    await connections.start();
    connections.command({ kind: 'arm', target: 'propresenter' });
    const chorusCue: Cue = { song: 1, title: 'Song One', section: 1, name: 'Chorus', cause: 'played-into' };
    connections.deliver(chorusCue, clock.now());
    const before = target.cues.length;

    clock.advance(5000);
    expect(target.cues.slice(before).map(({ song, section, slide }) => ({ song, section, slide }))).toEqual([
      { song: 2, section: 0, slide: 10 },
    ]);
    await connections.stop();
  });
});
