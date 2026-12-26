import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint, Track } from '../src/fake-live/fake-live.ts';
import { PROBE_INTERVAL_MS } from '../src/server/live-bridge.ts';
import type { ProducerSnapshot, Snapshot } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { stageStatus } from '../web/src/stage-status.ts';
import { fakeTarget, type FakeTarget } from './fake-target.ts';
import { loaded, startRig, type Client, type Rig } from './harness.ts';

// A skipped section (`+SKIP`) and a planned jump (`>>> <target>`) on a Sunday locator play on their own, in time: the
// controller fires the spoken cue of the section that plays next in the bar before the section's last bar, sends Live
// the jump in its last bar, as a count-in sends its jump, and Live lands it on the next downbeat. A planned jump is made
// once per play of its song, so a step back then plays on in file order.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// Two songs in 4/4 at 120 BPM, in time order, so a cue's index is its place in the list. Song 1 skips its Verse 2 and
// jumps from its Bridge back to its Chorus; song 2 skips its Outro, so it ends early after its Verse.
const SET: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Verse 1', time: 8 },
  { name: '1 - Verse 2 +SKIP', time: 16 },
  { name: '1 - Chorus', time: 24 },
  { name: '1 - Bridge >>> Chorus', time: 32 },
  { name: '1 - Tag', time: 40 },
  { name: '1 - Outro', time: 44 },
  { name: '1 - End', time: 52 },
  { name: '2 - Count Off (Song Two)', time: 60 },
  { name: '2 - Intro', time: 68 },
  { name: '2 - Verse', time: 76 },
  { name: '2 - Outro +SKIP', time: 84 },
  { name: '2 - End', time: 92 },
];
// Sections of song 1, by index into its sections.
const VERSE_1 = 1;
const VERSE_2 = 2;
const CHORUS = 3;
const BRIDGE = 4;
const TAG = 5;
// Song 2's skipped Outro, by index into its sections.
const SONG_2_OUTRO = 3;
// Cue point indexes, as a jump names them.
const VERSE_2_CUE = 2;
const CHORUS_CUE = 3;
const BRIDGE_CUE = 4;
const SONG_2_OUTRO_CUE = 11;
const SONG_2_END_CUE = 12;

// The slots the shared rule gives: song 1's Verse 1 0, Verse 2 1, Chorus 2, Bridge 3, Tag 4, Outro 5, then song 2's
// Intro 6, Verse 7 and Outro 8. Written out here, so the test never agrees with the controller by calling the same rule.
const VERSE_2_SLOT = 1;
const CHORUS_SLOT = 2;
const BRIDGE_SLOT = 3;

// GUIDE first, the click second, CUES third, as in Live's list.
const GUIDE = 0;
const CUES = 2;
const TRACKS: Track[] = [
  { name: 'GUIDE', grouped: false, volume: 1 },
  { name: 'MT CLICK', grouped: false, volume: 1 },
  { name: 'CUES', grouped: false, volume: 1 },
];

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;

const JUMP = '/live/song/cue_point/jump';
const FIRE = '/live/clip_slot/fire';
const STOP = '/live/song/stop_playing';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const tap = (section: number, song = 1) => ({ kind: 'jump', song, section });

const jumps = () => (rig?.received(JUMP) ?? []).map(({ args }) => args[0]);
const fires = () => (rig?.received(FIRE) ?? []).map(({ args }) => args);
const guideMuted = () => rig?.live.mutes()[GUIDE];

// A rig with the set playing from `position`, the CUES track known, and a leader connected; with `target`, the target
// armed by the producer too.
async function playingFrom(position: number, cuePoints = SET, target?: FakeTarget): Promise<Client> {
  rig = await startRig(cuePoints, { playing: true, position, tracks: TRACKS }, target ? { targets: [target] } : {});
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && snapshot.cuesTrack === 'found');
  if (target) {
    const producer = await rig.connectProducer();
    await producer.snapshot((snapshot) => loaded(snapshot) && snapshot.connections[0]?.connection === 'online');
    const armed = producer.snapshot((snapshot: ProducerSnapshot) => snapshot.connections[0]?.arm === 'armed');
    producer.send({ kind: 'arm', target: target.name });
    await armed;
  }
  return leader;
}

// Resolves with the first snapshot the client receives from now on that matches. A snapshot it received before never
// counts.
function next(client: Client, matches: (snapshot: Snapshot) => boolean) {
  const start = client.received.length;
  return client.snapshot((snapshot) => client.received.indexOf(snapshot) >= start && matches(snapshot));
}

// Advances the fake Live by `beats` and waits until the leader sees the playhead at `to` on a snapshot still to come.
function advance(leader: Client, beats: number, to: number): Promise<Snapshot> {
  const seen = next(leader, at(to));
  rig?.live.advance(beats * BEAT_MS);
  return seen;
}

// Waits until the fake Live has received everything the server sent so far: the probe goes to Live after anything the
// server sent on the reports before it.
async function settled(): Promise<void> {
  await rig?.advanceConnected(PROBE_INTERVAL_MS);
}

describe('a skipped section', () => {
  it("is passed over: the call in the bar before the section's last bar, the jump in its last, the landing on the downbeat", async () => {
    const target = fakeTarget({ name: 'propresenter', label: 'ProPresenter' });
    const leader = await playingFrom(7, SET, target);
    await settled();
    expect(fires()).toEqual([]);

    // Verse 1 runs 8 to 16: the bar before its last is 8 to 12, where the Chorus's call fires and the next shows it.
    const inVerse = await advance(leader, 3, 10);
    expect(inVerse.now).toMatchObject({ section: VERSE_1, next: CHORUS });
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    expect(jumps()).toEqual([]);
    await settled();
    expect(guideMuted()).toBe(false);

    // Its last bar, 12 to 16: the jump goes, and the guide goes quiet until the landing.
    const lastBar = await advance(leader, 3, 13);
    expect(lastBar.jump).toEqual({ song: 1, section: CHORUS });
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await vi.waitFor(() => expect(guideMuted()).toBe(true));

    // Live lands it on the bar line at 16.
    const landed = await advance(leader, 3.5, 24.5);
    expect(landed.now?.section).toBe(CHORUS);
    expect(landed.jump).toBeNull();
    await vi.waitFor(() => expect(guideMuted()).toBe(false));
    expect(fires()).toEqual([[CUES, CHORUS_SLOT]]);
    await vi.waitFor(() => expect(target.cues.map(({ name, cause }) => `${name} ${cause}`)).toContain('Chorus jump'));
    expect(target.cues.map(({ name }) => name)).not.toContain('Verse 2');
  });

  it("mutes the guide from the downbeat of the section's last bar, not from the first report after it", async () => {
    const leader = await playingFrom(7);
    await advance(leader, 3, 10);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 1.875, 11.875);

    // Live reaches the downbeat at 12, where the call starts, and its report has not come yet.
    rig!.live.holdReplies();
    rig!.live.advance(0.125 * BEAT_MS);
    rig!.clock.advance(0.125 * BEAT_MS);
    expect(rig!.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    await vi.waitFor(() => expect(guideMuted()).toBe(true));
  });

  // Live started by hand in Verse 1's last bar, so no report there finds it playing: the first one that does is in
  // Verse 2, less than a bar on, and the jump still goes, a bar late, so Verse 2 plays one bar and not all of it.
  it('is still passed over, a bar late, when the first report playing comes in the bar after the section before it', async () => {
    rig = await startRig(SET, { playing: false, position: 13, tracks: TRACKS });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(13)(snapshot) && snapshot.cuesTrack === 'found');
    const started = next(leader, (snapshot) => snapshot.playing);
    rig.live.setPlaying(true);
    await started;

    const late = await advance(leader, 3.25, 16.25);
    expect(late.now?.section).toBe(VERSE_2);
    expect(late.jump).toEqual({ song: 1, section: CHORUS });
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    expect(fires()).toEqual([[CUES, CHORUS_SLOT]]);

    const landed = await advance(leader, 4, 24.25);
    expect(landed.now?.section).toBe(CHORUS);
  });

  // The Chorus's planned call has fired, and Live would play it on the bar line whatever the jump does, so the tap's own
  // call takes its place, as for a tap while any fired call waits, though the section is the next one in the file.
  it('plays its call in place of the planned one when the leader taps it as the next section in the file, then its planned next', async () => {
    const leader = await playingFrom(7);
    await advance(leader, 2, 9);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));

    leader.send(tap(VERSE_2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT], [CUES, VERSE_2_SLOT]]));
    await advance(leader, 3.5, 12.5);
    expect(rig?.live.playingClip(CUES)).toBe(VERSE_2_SLOT);
    await vi.waitFor(() => expect(jumps()).toEqual([VERSE_2_CUE]));
    const landed = await advance(leader, 4, 16.5);
    expect(landed.now).toMatchObject({ section: VERSE_2, next: CHORUS });

    const chorus = await advance(leader, 8, 24.5);
    expect(chorus.now?.section).toBe(CHORUS);
    expect(jumps()).toEqual([VERSE_2_CUE]);
    expect(fires()).toEqual([[CUES, CHORUS_SLOT], [CUES, VERSE_2_SLOT]]);
  });

  // The Chorus's call fires in the bar before Verse 1's last, which is what prompts a leader to call Verse 2 back, and
  // the tap lands in the last bar, after the planned jump went: the tap replaces it, and the landing keeps it. The
  // Chorus's call has started, so it stays, and Verse 2's own plays over its first bar (setlist-controller#142).
  it('plays whole when the leader taps it after the planned jump went, with no second jump on the landing', async () => {
    const leader = await playingFrom(7);
    await advance(leader, 3, 10);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 3, 13);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));

    leader.send(tap(VERSE_2));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, VERSE_2_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    const landed = await advance(leader, 3.25, 16.25);
    expect(landed.now).toMatchObject({ section: VERSE_2, next: CHORUS });
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE, VERSE_2_CUE]);
    expect(rig?.live.playingClip(CUES)).toBe(VERSE_2_SLOT);

    const lastBar = await advance(leader, 4, 20.25);
    expect(lastBar.now?.section).toBe(VERSE_2);
    const chorus = await advance(leader, 4, 24.25);
    expect(chorus.now?.section).toBe(CHORUS);
    expect(jumps()).toEqual([CHORUS_CUE, VERSE_2_CUE]);
    expect(fires()).toEqual([[CUES, CHORUS_SLOT], [CUES, VERSE_2_SLOT]]);
  });

  it('is not called again, and the tapped section is not called, when the leader taps back to the planned next', async () => {
    const leader = await playingFrom(7);
    await advance(leader, 3, 10);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 3, 13);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));

    leader.send(tap(VERSE_2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT], [CUES, VERSE_2_SLOT]]));
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, VERSE_2_CUE, CHORUS_CUE]));
    const landed = await advance(leader, 3.25, 24.25);
    expect(landed.now?.section).toBe(CHORUS);
    expect(fires()).toHaveLength(2);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
  });

  it('plays its call and holds the jump for it when the leader taps it from elsewhere, as for any section', async () => {
    const leader = await playingFrom(25);

    leader.send(tap(VERSE_2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, VERSE_2_SLOT]]));
    expect(jumps()).toEqual([]);
    await advance(leader, 3.5, 28.5);
    await vi.waitFor(() => expect(jumps()).toEqual([VERSE_2_CUE]));
    const landed = await advance(leader, 4, 16.5);
    expect(landed.now).toMatchObject({ section: VERSE_2, next: CHORUS });
    expect(landed.set?.songs[0]?.sections[VERSE_2]).toMatchObject({ name: 'Verse 2', skip: true });

    // From the skipped section, its planned next is the Chorus right after it in the file, so playback carries on.
    const chorus = await advance(leader, 8, 24.5);
    expect(chorus.now?.section).toBe(CHORUS);
    expect(jumps()).toEqual([VERSE_2_CUE]);
  });
});

// One song, so it stops at its End (no song follows), whose last section jumps back to its Chorus.
const LAST_SECTION_JUMPS: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Chorus', time: 8 },
  { name: '1 - Bridge >>> Chorus', time: 16 },
  { name: '1 - End', time: 24 },
];

describe('a planned jump back', () => {
  it('goes back once, on its own and in time, and then the song plays on in file order', async () => {
    const leader = await playingFrom(31);

    // The Bridge runs 32 to 40: the Chorus's call in 32 to 36, the jump in 36 to 40.
    const bridge = await advance(leader, 2, 33);
    expect(bridge.now).toMatchObject({ section: BRIDGE, next: CHORUS });
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 4, 37);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    const landed = await advance(leader, 3.5, 24.5);
    expect(landed.now?.section).toBe(CHORUS);

    // The jump is spent, so the Bridge's next is the Tag, and playback carries on into it.
    const again = await advance(leader, 8, 32.5);
    expect(again.now).toMatchObject({ section: BRIDGE, next: TAG });
    await advance(leader, 4, 36.5);
    const tag = await advance(leader, 4, 40.5);
    expect(tag.now?.section).toBe(TAG);
    expect(jumps()).toEqual([CHORUS_CUE]);
    expect(fires()).toEqual([[CUES, CHORUS_SLOT]]);
  });

  describe('once made, in a count-in to its section after a Stop', () => {
    const nextLine = (snapshot: Snapshot) => {
      const status = stageStatus(snapshot, true);
      return status.kind === 'active' ? status.next : undefined;
    };

    // The Bridge's jump back made once, a Stop on its second pass, and a count-in to it, playing.
    async function countingIn() {
      const leader = await playingFrom(31);
      await advance(leader, 2, 33);
      await advance(leader, 4, 37);
      await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
      await advance(leader, 3.5, 24.5);
      const again = await advance(leader, 8, 32.5);
      expect(again.now).toMatchObject({ section: BRIDGE, next: TAG });

      const stopped = next(leader, (snapshot) => !snapshot.playing);
      leader.send({ kind: 'stop' });
      await stopped;
      // The count to the Bridge plays the Chorus's last bar, from beat 28.
      const counting = next(leader, (snapshot) => at(28)(snapshot) && snapshot.playing && snapshot.countIn);
      leader.send({ kind: 'count-in', song: 1, section: BRIDGE });
      const held = await counting;
      expect(held.jump).toEqual({ song: 1, section: BRIDGE });
      return { leader, held };
    }

    it('the Next line names what plays after the count lands', async () => {
      const { leader, held } = await countingIn();
      const landed = await advance(leader, 4.5, 32.5);
      expect(landed).toMatchObject({ now: { section: BRIDGE }, countIn: false });

      expect(nextLine(held)).toBe('Tag');
      expect(nextLine(landed)).toBe('Tag');
    });

    it('Next goes where the Next line says', async () => {
      const { leader } = await countingIn();
      const moved = next(leader, (snapshot) => snapshot.jump?.section !== BRIDGE);
      leader.send({ kind: 'next' });

      expect(await moved).toMatchObject({ countIn: true, jump: { song: 1, section: TAG } });
    });
  });

  it('is marked on its section until it is made, and again once the song plays from its top', async () => {
    // Every mark for where a jump goes, on the setlist, the tap targets, Timeline view and the chart view.
    const marks = (snapshot: Snapshot) =>
      [{ role: 'leader' as const, leaderView: 'setlist' as const }, { role: 'leader' as const, leaderView: 'timeline' as const }, { role: 'viewer' as const, part: 'Keys' as const }].map((props) =>
        [...renderToStaticMarkup(createElement(Page, { snapshot, connected: true, send: () => {}, ...props })).matchAll(/<span class="(?:section-mark|timeline-section-badge jump)">(to [^<]*)<\/span>/g)].map(([, found]) => found),
      );
    const MARKED = [['to Chorus', 'to Chorus'], ['to Chorus'], ['to Chorus']];
    const leader = await playingFrom(31);

    const bridge = await advance(leader, 2, 33);
    expect(bridge.now).toMatchObject({ section: BRIDGE, next: CHORUS });
    expect(marks(bridge)).toEqual(MARKED);
    // The jump is on its way, not made.
    const lastBar = await advance(leader, 4, 37);
    expect(lastBar.jump).toEqual({ song: 1, section: CHORUS });
    expect(marks(lastBar)).toEqual(MARKED);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));

    // Back in the Chorus, with the Bridge still to come, which now plays on into the Tag.
    const chorus = await advance(leader, 3.5, 24.5);
    expect(marks(chorus)).toEqual([[], [], []]);
    const again = await advance(leader, 8, 32.5);
    expect(again.now).toMatchObject({ section: BRIDGE, next: TAG });
    expect(marks(again)).toEqual([[], [], []]);

    const restarted = next(leader, (snapshot) => snapshot.jump?.section === 0);
    leader.send({ kind: 'play-from-start', song: 1 });
    expect(marks(await restarted)).toEqual(MARKED);
  });

  it('is replaced by a tap before it goes, which plays as a tap does', async () => {
    const leader = await playingFrom(31);
    await advance(leader, 2, 33);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));

    // A restart of the Bridge in place of the jump back: its own call, and Live lands it on the Bridge's start.
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT], [CUES, BRIDGE_SLOT]]));
    await advance(leader, 3.5, 36.5);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));
    const restarted = await advance(leader, 4, 32.5);
    expect(restarted.now).toMatchObject({ section: BRIDGE, next: CHORUS });

    // The planned jump was never made, so it plays on this pass.
    await advance(leader, 4, 36.5);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE, CHORUS_CUE]));
  });

  it('is still the target of a second Next before the downbeat, and lands there', async () => {
    const leader = await playingFrom(31);
    await advance(leader, 2, 33);

    const waiting = next(leader, (snapshot) => snapshot.jump !== null);
    leader.send({ kind: 'next' });
    expect((await waiting).jump).toEqual({ song: 1, section: CHORUS });
    leader.send({ kind: 'next' });
    await advance(leader, 3.5, 36.5);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    const landed = await advance(leader, 4, 24.5);
    expect(landed.now?.section).toBe(CHORUS);
  });

  it('is still the target of Next pressed in the last bar after it went', async () => {
    const leader = await playingFrom(31);
    await advance(leader, 2, 33);
    await advance(leader, 4, 37);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));

    leader.send({ kind: 'next' });
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, CHORUS_CUE]));
    const landed = await advance(leader, 3.5, 24.5);
    expect(landed.now?.section).toBe(CHORUS);
  });

  it('is made on the next pass when a restart replaces it after it went', async () => {
    const leader = await playingFrom(31);
    await advance(leader, 2, 33);
    await advance(leader, 4, 37);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));

    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, BRIDGE_CUE]));
    const restarted = await advance(leader, 3.5, 32.5);
    expect(restarted.now).toMatchObject({ section: BRIDGE, next: CHORUS });
    await advance(leader, 4, 36.5);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, BRIDGE_CUE, CHORUS_CUE]));
  });

  it('is made on the next pass when a restart replaces the Next that asked for it', async () => {
    const leader = await playingFrom(31);
    await advance(leader, 2, 33);

    leader.send({ kind: 'next' });
    leader.send(tap(BRIDGE));
    await advance(leader, 3.5, 36.5);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));
    const restarted = await advance(leader, 4, 32.5);
    expect(restarted.now).toMatchObject({ section: BRIDGE, next: CHORUS });
  });

  it("is not sent again when it is lost on the way to Live from the song's last section, which stops at End", async () => {
    const leader = await playingFrom(19, LAST_SECTION_JUMPS);
    rig?.live.loseNext(JUMP);
    await advance(leader, 2, 21);
    await vi.waitFor(() => expect(rig?.live.lost.map(({ address }) => address)).toEqual([JUMP]));

    rig?.live.advance(3.5 * BEAT_MS);
    await vi.waitFor(() => expect(rig?.received(STOP)).toHaveLength(1));
    await leader.snapshot((snapshot) => !snapshot.playing);
    await settled();
    expect(jumps()).toEqual([]);
  });
});

describe('a planned jump whose target is skipped', () => {
  // Song 1 with its Chorus, the Bridge's target, skipped in Edit mode.
  const SKIPPED_TARGET = SET.map((cue) => (cue.name === '1 - Chorus' ? { ...cue, name: '1 - Chorus +SKIP' } : cue));

  it('is not made and not called, and the Bridge plays on into the Tag', async () => {
    const leader = await playingFrom(33, SKIPPED_TARGET);
    expect((await leader.snapshot(at(33))).now?.next).toBe(TAG);

    await advance(leader, 2, 35);
    await advance(leader, 2, 37);
    const landed = await advance(leader, 4, 41);

    expect(landed.now).toMatchObject({ song: 1, section: TAG });
    await settled();
    expect(jumps()).toEqual([]);
    expect(fires()).toEqual([]);
  });

  it('is made again once its target is restored', async () => {
    rig = await startRig(SKIPPED_TARGET, { playing: false, position: 32, tracks: TRACKS });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(32)(snapshot) && snapshot.cuesTrack === 'found');
    leader.send({ kind: 'set-skip', song: 1, section: CHORUS, skip: false });
    await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.set?.songs[0]?.sections[CHORUS]?.skip === undefined);
    leader.send({ kind: 'play' });
    await leader.snapshot((snapshot) => snapshot.playing);

    await advance(leader, 5, 37);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    expect((await advance(leader, 4, 25)).now).toMatchObject({ song: 1, section: CHORUS });
  });
});

describe('an early end', () => {
  it("jumps to the song's End from the last section it plays, with no call, and stops there", async () => {
    const target = fakeTarget({ name: 'propresenter', label: 'ProPresenter' });
    const leader = await playingFrom(75, SET, target);

    const verse = await advance(leader, 2, 77);
    expect(verse.now).toMatchObject({ song: 2, next: 'end' });
    await advance(leader, 4, 81);
    await vi.waitFor(() => expect(jumps()).toEqual([SONG_2_END_CUE]));
    expect(fires()).toEqual([]);

    rig?.live.advance(3.5 * BEAT_MS);
    await vi.waitFor(() => expect(rig?.received(STOP)).toHaveLength(1));
    await leader.snapshot((snapshot) => !snapshot.playing);
    expect(target.cues.map(({ name }) => name)).not.toContain('Outro');
  });

  // An early end plays no call, so none plays over the bar line, and the skipped Outro after it is the next section in
  // the file, which the guide calls right: the leader's tap on it is a jump with no call, as anywhere in the set.
  it('lets a tap on the skipped section after it jump at once with no call, as the next section in the file', async () => {
    const leader = await playingFrom(75);
    await advance(leader, 2, 77);

    leader.send(tap(SONG_2_OUTRO, 2));
    await vi.waitFor(() => expect(jumps()).toEqual([SONG_2_OUTRO_CUE]));
    expect(fires()).toEqual([]);
    const landed = await advance(leader, 3.5, 84.5);
    expect(landed.now).toMatchObject({ song: 2, section: SONG_2_OUTRO });
    expect(fires()).toEqual([]);
  });
});

describe('Next', () => {
  it('goes to the planned next, with its call, and the planned jump is not made twice', async () => {
    const leader = await playingFrom(7);
    await advance(leader, 2, 9);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));

    const waiting = next(leader, (snapshot) => snapshot.jump !== null);
    leader.send({ kind: 'next' });
    expect((await waiting).jump).toEqual({ song: 1, section: CHORUS });
    await advance(leader, 3.5, 12.5);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    const landed = await advance(leader, 4, 24.5);
    expect(landed.now?.section).toBe(CHORUS);
    expect(jumps()).toEqual([CHORUS_CUE]);
  });

  it("goes to the section the spent jump's song plays next in the file", async () => {
    const leader = await playingFrom(31);
    await advance(leader, 2, 33);
    await advance(leader, 4, 37);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await advance(leader, 3.5, 24.5);
    await advance(leader, 8, 32.5);

    const waiting = next(leader, (snapshot) => snapshot.jump !== null);
    leader.send({ kind: 'next' });
    expect((await waiting).jump).toEqual({ song: 1, section: TAG });
  });

  it("from the last section a skip leaves goes to the song's End", async () => {
    const leader = await playingFrom(77);

    const waiting = next(leader, (snapshot) => snapshot.jump !== null);
    leader.send({ kind: 'next' });
    expect((await waiting).jump).toEqual({ song: 2, section: 'end' });
  });
});

// A planned loop on a section with a planned jump: the Bridge plays twice, then goes back to the Chorus.
const LOOPED: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Verse', time: 8 },
  { name: '1 - Chorus', time: 16 },
  { name: '1 - Bridge +LOOP:2 >>> Chorus', time: 24 },
  { name: '1 - Outro', time: 32 },
  { name: '1 - End', time: 40 },
];

describe('a planned loop and a planned jump on one section', () => {
  it('loops first, and makes the jump from the last pass', async () => {
    const leader = await playingFrom(23, LOOPED);

    // Pass 1: braced, the Bridge's own pass call, and no jump in its last bar.
    await advance(leader, 2, 25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, 2]]));
    await advance(leader, 4, 29);
    await settled();
    expect(jumps()).toEqual([]);

    // The wrap into pass 2, the last: the loop goes off, and the Chorus's call and the jump follow.
    await advance(leader, 3.5, 24.5);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, 2], [CUES, 1]]));
    await advance(leader, 4, 28.5);
    await vi.waitFor(() => expect(jumps()).toEqual([2]));
    const landed = await advance(leader, 4, 16.5);
    expect(landed.now?.section).toBe(2);
  });
});

// A one-bar Tag whose planned next skips the Verse 2.
const ONE_BAR: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Verse 1', time: 8 },
  { name: '1 - Tag', time: 16 },
  { name: '1 - Verse 2 +SKIP', time: 20 },
  { name: '1 - Chorus', time: 28 },
  { name: '1 - End', time: 36 },
];

// The Count Off plays on into Verse 1, whose call plays in its last bar, 4 to 8.
describe('a restart of a section whose planned call waits', () => {
  const FALSE_START: CuePoint[] = [
    { name: '1 - Count Off (Song One)', time: 0 },
    { name: '1 - Intro +SKIP', time: 8 },
    { name: '1 - Verse 1', time: 16 },
    { name: '1 - End', time: 32 },
  ];
  const VERSE_1_CALL = 1;

  it('takes the call back, so it plays before the jump and not over the restart', async () => {
    const leader = await playingFrom(0.25, FALSE_START);
    await advance(leader, 1, 1.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, VERSE_1_CALL]]));
    leader.send({ kind: 'play-from-start', song: 1 });
    await vi.waitFor(() => expect(rig?.received('/live/track/stop_all_clips')).toHaveLength(1));

    await advance(leader, 3, 0.25);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
    await vi.waitFor(() => expect(fires()).toHaveLength(2));
    await advance(leader, 4, 4.25);
    expect(rig?.live.playingClip(CUES)).toBe(VERSE_1_CALL);
    await vi.waitFor(() => expect(jumps()).toEqual([0, 2]));
    expect((await advance(leader, 4, 16.25)).now?.section).toBe(2);
    expect(fires()).toHaveLength(2);
  });
});

describe('a one-bar section with a planned next', () => {
  // The slots of ONE_BAR's Tag and Chorus.
  const TAG_CALL = 1;
  const CHORUS_CALL = 3;
  // The Tag's index into song 1's sections, and the Chorus's.
  const [TAG_AT, CHORUS_AT] = [2, 4];

  // The controller knows the planned next ahead, so the call has a bar to play in: the Tag itself, 16 to 20. It has to
  // reach Live before the bar line at 16, while Verse 1 still plays (setlist-controller#143).
  it('plays the call in the bar before the landing, not over it', async () => {
    const leader = await playingFrom(11, ONE_BAR);
    await advance(leader, 2, 13);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_CALL]]));
    await advance(leader, 3.5, 16.5);
    await vi.waitFor(() => expect(jumps()).toEqual([4]));
    const lastBar = await advance(leader, 3, 19.5);
    expect(lastBar.now?.section).toBe(TAG_AT);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_CALL);
    const landed = await advance(leader, 1, 28.5);
    expect(landed.now?.section).toBe(CHORUS_AT);
    expect(fires()).toEqual([[CUES, CHORUS_CALL]]);
  });

  // From the Chorus the jump moves back, so the landing is a move back too, which starts no second call.
  it('calls the section, then its planned next in it, for a tap on it that waits for its own call', async () => {
    const leader = await playingFrom(29, ONE_BAR);
    leader.send(tap(TAG_AT));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_CALL]]));
    await advance(leader, 3.5, 32.5);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_CALL], [CUES, CHORUS_CALL]]));
    expect(rig?.live.playingClip(CUES)).toBe(TAG_CALL);
    const landed = await advance(leader, 4, 16.5);
    expect(landed.now?.section).toBe(TAG_AT);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_CALL);
    await vi.waitFor(() => expect(jumps()).toEqual([2, 4]));
    expect((await advance(leader, 4, 28.5)).now?.section).toBe(CHORUS_AT);
    expect(fires()).toHaveLength(2);
  });

  it('keeps the one call for a tap on it from the section before, which plays on into it anyway', async () => {
    const leader = await playingFrom(11, ONE_BAR);
    await advance(leader, 2, 13);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_CALL]]));
    leader.send(tap(TAG_AT));
    await vi.waitFor(() => expect(jumps()).toEqual([2]));
    await advance(leader, 1, 14);
    await advance(leader, 2.5, 16.5);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_CALL);
    await vi.waitFor(() => expect(jumps()).toEqual([2, 4]));
    await advance(leader, 4, 28.5);
    expect(fires()).toEqual([[CUES, CHORUS_CALL]]);
    expect(rig?.received('/live/track/stop_all_clips')).toEqual([]);
  });

  it.each([
    ['a tap to a section with no call of its own', { kind: 'jump', song: 1, section: 0 }],
    ['Loop, which holds the section before', { kind: 'loop' }],
  ])('takes the call back for %s', async (_name, command) => {
    const leader = await playingFrom(11, ONE_BAR);
    await advance(leader, 2, 13);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_CALL]]));
    leader.send(command);
    await vi.waitFor(() => expect(rig?.received('/live/track/stop_all_clips')).toHaveLength(1));
    await advance(leader, 1, 14);
    await advance(leader, 2.5, command.kind === 'loop' ? 8.5 : 0.5);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
    // The loop calls its own section on the next pass, never the Chorus.
    expect(fires().filter(([, slot]) => slot === CHORUS_CALL)).toHaveLength(1);
  });

  it('fires the call with the jump when Live reports no beat in time before the section, so the call plays over the first bar it lands on', async () => {
    const leader = await playingFrom(15, ONE_BAR);
    await settled();
    expect(fires()).toEqual([]);

    await advance(leader, 2, 17);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, 3]]));
    await vi.waitFor(() => expect(jumps()).toEqual([4]));
    const landed = await advance(leader, 3.5, 28.5);
    expect(landed.now?.section).toBe(4);
  });
});
