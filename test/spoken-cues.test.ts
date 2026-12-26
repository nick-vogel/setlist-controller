import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint, Track } from '../src/fake-live/fake-live.ts';
import { PROBE_INTERVAL_MS } from '../src/server/live-bridge.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { heardCountIn, loaded, startRig, type Client, type Rig } from './harness.ts';

// A spoken cue is the one-bar call on the CUES track, "Bridge, 2, 3, 4". When the leader jumps to a
// section that is not the next one in the song file, the controller fires its cue clip, which Live
// starts on the next bar line B, and holds the jump until that cue bar, so Live lands it on the bar
// line after the call. On a loop it fires the looped section's cue in the bar before its last, once
// a pass, so the call plays in the last bar before each wrap.

let rig: Rig | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

// Two songs in 4/4 at 120 BPM, in time order, so a cue's index is its place in the list. Song 1's
// Tag is one bar.
const SET: CuePoint[] = [
  { name: '1 - Count Off (Song One)', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - Bridge', time: 48 },
  { name: '1 - Tag', time: 56 },
  { name: '1 - Pad', time: 60 },
  { name: '1 - End', time: 64 },
  { name: '2 - Count Off (Song Two)', time: 72 },
  { name: '2 - Intro', time: 80 },
  { name: '2 - Verse', time: 88 },
  { name: '2 - End', time: 104 },
];
// Sections of song 1, by index into its sections.
const COUNT_OFF = 0;
const VERSE = 2;
const CHORUS = 3;
const BRIDGE = 4;
const TAG = 5;
const PAD = 6;
// Cue point indexes, as a jump names them.
const VERSE_CUE = 2;
const CHORUS_CUE = 3;
const BRIDGE_CUE = 4;
const TAG_CUE = 5;
const SONG_2_VERSE_CUE = 10;

// The slots the shared rule gives: song 1's Intro 0, Verse 1, Chorus 2, Bridge 3, Tag 4, then song
// 2's Intro 5 and Verse 6. Written out here, so the test never agrees with the controller by calling
// the same rule.
const VERSE_SLOT = 1;
const CHORUS_SLOT = 2;
const BRIDGE_SLOT = 3;
const TAG_SLOT = 4;
const SONG_2_VERSE_SLOT = 6;

// The CUES track is the third in Live's list.
const CUES = 2;
const TRACKS: Track[] = [
  { name: 'GUIDE', grouped: false, volume: 1 },
  { name: 'MT CLICK', grouped: false, volume: 1 },
  { name: 'CUES', grouped: false, volume: 1 },
];
const NO_CUES_TRACKS: Track[] = TRACKS.slice(0, 2);

// At 120 BPM a beat is 500 ms.
const BEAT_MS = 500;

const JUMP = '/live/song/cue_point/jump';
const FIRE = '/live/clip_slot/fire';
const STOP_CLIPS = '/live/track/stop_all_clips';

const at = (beats: number) => (snapshot: Snapshot) => loaded(snapshot) && snapshot.position === beats;
const cuesFound = (snapshot: Snapshot) => loaded(snapshot) && snapshot.cuesTrack === 'found';
const tap = (section: number, song = 1) => ({ kind: 'jump', song, section });

const jumps = () => (rig?.received(JUMP) ?? []).map(({ args }) => args[0]);
const fires = () => (rig?.received(FIRE) ?? []).map(({ args }) => args);
const callStops = () => (rig?.received(STOP_CLIPS) ?? []).map(({ args }) => args);

// A rig with the set playing from `position`, the CUES track known, and a leader connected.
async function playingFrom(
  position: number,
  tracks = TRACKS,
  loop?: { on: boolean; start: number; length: number },
  cuePoints = SET,
): Promise<Client> {
  rig = await startRig(cuePoints, { playing: true, position, tracks, ...(loop && { loop }) });
  const leader = await rig.connectLeader();
  await leader.snapshot((snapshot) => at(position)(snapshot) && snapshot.cuesTrack === (tracks === TRACKS ? 'found' : 'missing'));
  return leader;
}

// Advances the fake Live by `beats` and waits until the leader sees the playhead at `to`.
async function advance(leader: Client, beats: number, to: number): Promise<Snapshot> {
  rig?.live.advance(beats * BEAT_MS);
  return leader.snapshot(at(to));
}

// Waits until the fake Live has received everything the server sent so far: the probe goes to Live
// after anything the server sent on the reports before it.
async function settled(): Promise<void> {
  await rig?.advanceConnected(PROBE_INTERVAL_MS);
}

describe('a jump to a section that is not the next one in the song file', () => {
  it('fires the target cue at the tap, before the bar line, and holds the jump, which shows at once', async () => {
    const leader = await playingFrom(17);

    leader.send(tap(BRIDGE));

    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
    const shown = await leader.snapshot((snapshot) => snapshot.jump?.section === BRIDGE);
    expect(shown.position).toBe(17);
    await settled();
    expect(jumps()).toEqual([]);
    // Live starts the clip on the bar line at 20, not at once.
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
  });

  it('sends the jump in the cue bar, and lands on the bar line after the call', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));

    // Before the bar line at 20, no jump goes.
    await advance(leader, 2.75, 19.75);
    await settled();
    expect(jumps()).toEqual([]);

    // In the cue bar, from 20 to 24, the call plays and the jump goes to Live.
    const inCueBar = await advance(leader, 0.5, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(BRIDGE_SLOT);
    expect(inCueBar.now?.section).toBe(VERSE);
    expect(inCueBar.jump).toEqual({ song: 1, section: BRIDGE });

    // Still in the Verse until the bar line at 24, where the jump lands on the Bridge.
    const before = await advance(leader, 3.5, 23.75);
    expect(before.now?.section).toBe(VERSE);
    expect(before.jump).toEqual({ song: 1, section: BRIDGE });
    const landed = await advance(leader, 0.5, 48.25);
    expect(landed.now?.section).toBe(BRIDGE);
    expect(landed.jump).toBeNull();
    expect(fires()).toHaveLength(1);
  });

  it('sends the jump on the first report after the cue bar when none comes inside it, so it lands a bar later', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));

    await advance(leader, 2.5, 19.5);
    await advance(leader, 5, 24.5);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));
    const landed = await advance(leader, 4, 48.5);
    expect(landed.now?.section).toBe(BRIDGE);
    expect(landed.jump).toBeNull();
  });

  it('fires a late tap on the first report past the bar line, so the call plays in the bar after and the jump lands a bar later still', async () => {
    // A quarter beat, 125 ms, before the bar line at 20: within the 250 ms a tap may reach Live late.
    const leader = await playingFrom(19.75);

    leader.send(tap(BRIDGE));
    await leader.snapshot((snapshot) => snapshot.jump?.section === BRIDGE);
    await settled();
    expect(fires()).toEqual([]);
    expect(jumps()).toEqual([]);

    await advance(leader, 0.5, 20.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
    // The clip waits for the bar line at 24, and the jump for the cue bar from 24 to 28.
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
    await advance(leader, 3.5, 23.75);
    await settled();
    expect(jumps()).toEqual([]);

    await advance(leader, 0.5, 24.25);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(BRIDGE_SLOT);
    const before = await advance(leader, 3.5, 27.75);
    expect(before.now?.section).toBe(VERSE);
    const landed = await advance(leader, 0.5, 48.25);
    expect(landed.now?.section).toBe(BRIDGE);
    expect(fires()).toHaveLength(1);
  });

  it('cues a jump into another song with that song own call', async () => {
    const leader = await playingFrom(17);
    // Safe Mode refuses a jump into another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send(tap(2, 2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, SONG_2_VERSE_SLOT]]));
    await advance(leader, 3.25, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([SONG_2_VERSE_CUE]));
  });

  it('cues Previous, whose section is not the next one in the file', async () => {
    const leader = await playingFrom(33);
    leader.send({ kind: 'previous' });
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, VERSE_SLOT]]));
    await settled();
    expect(jumps()).toEqual([]);
  });

  it('cues a tap on the section playing, a restart', async () => {
    const leader = await playingFrom(33);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 3.25, 36.25);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    const landed = await advance(leader, 4, 32.25);
    expect(landed.now?.section).toBe(CHORUS);
    expect(landed.jump).toBeNull();
  });
});

describe('a jump with no spoken cue keeps today timing', () => {
  it('sends a jump to the next section in the file at once, with no call', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    const landed = await advance(leader, 3.25, 32.25);
    expect(landed.now?.section).toBe(CHORUS);
    await settled();
    expect(fires()).toEqual([]);
  });

  it('sends Next at once, with no call', async () => {
    const leader = await playingFrom(17);
    leader.send({ kind: 'next' });
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await settled();
    expect(fires()).toEqual([]);
  });

  it.each([
    { what: 'a Count Off', song: 2, section: COUNT_OFF, cue: 8 },
    { what: 'a Pad', song: 1, section: PAD, cue: 6 },
  ])('sends a jump to $what at once, with no call', async ({ song, section, cue }) => {
    const leader = await playingFrom(17);
    // Safe Mode refuses a jump into another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send(tap(section, song));
    await vi.waitFor(() => expect(jumps()).toEqual([cue]));
    await settled();
    expect(fires()).toEqual([]);
  });

  it('sends Play from start while playing at once, with no call', async () => {
    const leader = await playingFrom(17);
    // Safe Mode refuses Play from start of another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send({ kind: 'play-from-start', song: 2 });
    await vi.waitFor(() => expect(jumps()).toEqual([8]));
    await settled();
    expect(fires()).toEqual([]);
  });

  it('jumps at once while stopped, with no call', async () => {
    rig = await startRig(SET, { playing: false, position: 17, tracks: TRACKS });
    const leader = await rig.connectLeader();
    await leader.snapshot(cuesFound);
    leader.send(tap(BRIDGE));
    await leader.snapshot(at(48));
    await settled();
    expect(jumps()).toEqual([BRIDGE_CUE]);
    expect(fires()).toEqual([]);
  });

  // A count-in plays the bars before its target and lands on it by playback. With Live's count-in
  // setting at 2 bars, the count to the Bridge, from beat 40, plays the Chorus's last two bars, and a
  // jump to a target the leader moves it to goes in the count's last bar, from 44.
  it('counts in with no call, before or after the jump to a moved target goes', async () => {
    rig = await startRig(SET, { playing: false, position: 40, tracks: TRACKS, countInDuration: 2 });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => cuesFound(snapshot) && snapshot.position === 40);
    await heardCountIn(rig, leader, 41);
    leader.send({ kind: 'count-in', song: 1, section: BRIDGE });
    await leader.snapshot((snapshot) => at(40)(snapshot) && snapshot.playing && snapshot.countIn);
    // A tap in its song in the count's first bar moves its target, with no call and no jump yet.
    await advance(leader, 2, 42);
    leader.send(tap(TAG));
    await leader.snapshot((snapshot) => snapshot.countIn && snapshot.jump?.section === TAG);
    await settled();
    // The count-in's own jump to the Chorus, where its count starts, and none to the Tag yet.
    expect(jumps()).toEqual([CHORUS_CUE]);
    expect(fires()).toEqual([]);
    // The count's last bar sends the jump to the Tag, still with no call.
    await advance(leader, 2, 44);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, TAG_CUE]));
    const landed = await advance(leader, 4.5, 56.5);
    expect(landed.now?.section).toBe(TAG);
    await settled();
    expect(fires()).toEqual([]);
  });

  // With Live's count-in setting at None, which counts 1 bar, the count to the Bridge plays from 44.
  it('takes a tap into another song during a count-in at once, with no call', async () => {
    rig = await startRig(SET, { playing: false, position: 40, tracks: TRACKS });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => cuesFound(snapshot) && snapshot.position === 40);
    await heardCountIn(rig, leader, 41);
    leader.send({ kind: 'count-in', song: 1, section: BRIDGE });
    await leader.snapshot((snapshot) => at(44)(snapshot) && snapshot.playing && snapshot.countIn);
    await advance(leader, 1, 45);

    // The Verse of song 2 is not the next section in the file, and still gets no call. Safe Mode refuses a jump into
    // another song while Live plays.
    leader.send({ kind: 'set-safe-mode', enabled: false });
    leader.send(tap(2, 2));
    // After the count-in's own jump to the Chorus, where its count starts.
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, SONG_2_VERSE_CUE]));
    const landed = await advance(leader, 3.25, 88.25);
    expect(landed.now).toMatchObject({ song: 2, section: 2 });
    await settled();
    expect(fires()).toEqual([]);
  });
});

describe('a change while a cue waits', () => {
  it('starts over from a new tap before the jump goes: its own call, and its jump in its own cue bar', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 1, 18);

    leader.send(tap(TAG));
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, BRIDGE_SLOT],
      [CUES, TAG_SLOT],
    ]));
    await advance(leader, 2.25, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([TAG_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(TAG_SLOT);
    const landed = await advance(leader, 4, 56.25);
    expect(landed.now?.section).toBe(TAG);
  });

  // A quarter beat, 125 ms, before the bar line at 20, the new tap is within the 250 ms late window.
  it('does not play the old target call on the bar line after a late tap to a new target', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
    await advance(leader, 2.75, 19.75);

    leader.send(tap(TAG));
    await leader.snapshot((snapshot) => snapshot.jump?.section === TAG);
    await settled();

    await advance(leader, 0.5, 20.25);
    expect(rig?.live.playingClip(CUES)).not.toBe(BRIDGE_SLOT);
  });

  // The call fired already is the right one, so a second tap on the same section changes nothing, however late.
  it.each([
    ['a tap on it', 17, tap(BRIDGE), 48.25, BRIDGE_SLOT],
    ["its section's loop pass", 39, null, 32.25, CHORUS_SLOT],
  ])('plays a call that waits once for a late tap on the section it calls, fired for %s', async (_name, from, first, lands, slot) => {
    const leader = await playingFrom(from, TRACKS, first ? undefined : { on: true, start: 32, length: 16 });
    if (first) leader.send(first);
    else await advance(leader, 1.25, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, slot]]));
    const barLine = first ? 20 : 44;
    await advance(leader, first ? 2.75 : 3.5, barLine - 0.25);

    leader.send(tap(first ? BRIDGE : CHORUS));
    await leader.snapshot((snapshot) => at(barLine - 0.25)(snapshot) && snapshot.jump !== null);
    await settled();
    await advance(leader, 0.5, barLine + 0.25);
    expect(rig?.live.playingClip(CUES)).toBe(slot);
    await vi.waitFor(() => expect(jumps()).toHaveLength(1));
    const landed = await advance(leader, 4, lands);
    expect(landed.jump).toBeNull();
    expect(fires()).toHaveLength(1);
    expect(callStops()).toEqual([]);
  });

  // The call already queued in Live plays on the bar line whatever the jump does, so a new target
  // takes its own call in its place, even the next section in the file, which lands a bar later.
  it('gives a new tap to the next section in the file its own call in place of the queued one', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 1, 18);

    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, BRIDGE_SLOT],
      [CUES, CHORUS_SLOT],
    ]));
    await settled();
    expect(jumps()).toEqual([]);
    await advance(leader, 2.25, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    const landed = await advance(leader, 4, 32.25);
    expect(landed.now?.section).toBe(CHORUS);
  });

  it('gives Next its own call in place of the queued one', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 1, 18);

    leader.send({ kind: 'next' });
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, BRIDGE_SLOT],
      [CUES, CHORUS_SLOT],
    ]));
    await settled();
    expect(jumps()).toEqual([]);
    await advance(leader, 2.25, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    const landed = await advance(leader, 4, 32.25);
    expect(landed.now?.section).toBe(CHORUS);
  });

  // In the Verse's last bar the queued call plays on the bar line the Chorus starts on, where playback
  // enters it with no jump. A held jump would go in the Chorus's first bar and Live would play that
  // bar twice, so the jump goes at once, and the Chorus's call takes the queued one's place.
  it.each([
    ['a tap to the next section in the file', tap(CHORUS)],
    ['Next', { kind: 'next' }],
  ])('sends %s at once when it starts on the bar line the queued call plays on, so no bar plays twice', async (_name, command) => {
    const leader = await playingFrom(29);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 1, 30);

    leader.send(command);
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, BRIDGE_SLOT],
      [CUES, CHORUS_SLOT],
    ]));
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
    const landed = await advance(leader, 2.25, 32.25);
    expect(landed.now?.section).toBe(CHORUS);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    await advance(leader, 4, 36.25);
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
  });

  // A tap within the late window would otherwise hold its call to the first report past the bar
  // line, so the queued call would play over the Chorus's first bar and the Chorus's over its second.
  it.each([
    ['a tap to the next section in the file', tap(CHORUS)],
    ['Next', { kind: 'next' }],
  ])('fires the call for %s late in the bar at once, in place of the queued one', async (_name, command) => {
    const leader = await playingFrom(29);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 2.75, 31.75);

    leader.send(command);
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, BRIDGE_SLOT],
      [CUES, CHORUS_SLOT],
    ]));
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
    await advance(leader, 0.5, 32.25);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    const landed = await advance(leader, 4, 36.25);
    expect(landed.now?.section).toBe(CHORUS);
    expect(landed.jump).toBeNull();
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
  });

  // Playback enters a next section that starts inside the bar after the queued call's bar line, on a
  // pickup at 31 or a beat late at 33, before a held jump could land, so the jump goes at once there
  // too, and Live makes it on the bar line at 32 as it would with no call waiting.
  it.each([
    ['a tap on a pickup', 31, tap(CHORUS)],
    ['Next on a pickup', 31, { kind: 'next' }],
    ['a tap a beat after the bar line', 33, tap(CHORUS)],
    ['Next a beat after the bar line', 33, { kind: 'next' }],
  ])('sends %s to the next section in the file at once while a fired call waits', async (_name, chorus, command) => {
    const cuePoints = SET.map((cue) => (cue.name === '1 - Chorus' ? { ...cue, time: chorus } : cue));
    const leader = await playingFrom(29, TRACKS, undefined, cuePoints);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 1, 30);

    leader.send(command);
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, BRIDGE_SLOT],
      [CUES, CHORUS_SLOT],
    ]));
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
    await advance(leader, 1.75, 31.75);
    const landed = await advance(leader, 0.5, chorus + 0.25);
    expect(landed.now?.section).toBe(CHORUS);
    expect(landed.jump).toBeNull();
    await advance(leader, 4, chorus + 4.25);
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
  });

  // An earlier jump that has landed leaves nothing waiting on a bar line, so it changes none of this.
  it('holds a cue jump to its cue bar after an earlier jump has landed', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await advance(leader, 3.25, 32.25);

    leader.send(tap(TAG));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_SLOT]]));
    const waiting = await advance(leader, 1, 33.25);
    expect(waiting.jump).toEqual({ song: 1, section: TAG });
    await advance(leader, 3, 36.25);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, TAG_CUE]));
    const landed = await advance(leader, 4, 56.25);
    expect(landed.now?.section).toBe(TAG);
  });

  it('starts over from a new tap after an earlier jump has landed', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await advance(leader, 3.25, 32.25);

    leader.send(tap(TAG));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    leader.send(tap(VERSE));
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, TAG_SLOT],
      [CUES, VERSE_SLOT],
    ]));
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
    await advance(leader, 4, 36.25);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, VERSE_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(VERSE_SLOT);
  });

  // The Bridge's call has started, so it stays, and the Tag's own plays over its first bar (setlist-controller#142).
  it('changes the waiting jump on the same bar line once it has gone, with the new call over the bar it lands on', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 3.25, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));

    leader.send(tap(TAG));
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE, TAG_CUE]));
    const landed = await advance(leader, 3.75, 56);
    expect(landed.now?.section).toBe(TAG);
    await settled();
    expect(fires()).toEqual([[CUES, BRIDGE_SLOT], [CUES, TAG_SLOT]]);
    expect(rig?.live.playingClip(CUES)).toBe(TAG_SLOT);
  });

  // The Chorus is the next section in the file, so its jump goes to Live at once with no call (setlist-controller#119).
  describe('to a section further away, once a jump with no call has gone', () => {
    async function chorusThenBridge(): Promise<Client> {
      const leader = await playingFrom(17);
      leader.send(tap(CHORUS));
      await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
      await advance(leader, 1, 18);
      leader.send(tap(BRIDGE));
      await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE, BRIDGE_CUE]));
      await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
      return leader;
    }

    it('lands on the same bar line, with its call over the bar it lands on and the guide off until then', async () => {
      const leader = await chorusThenBridge();
      await vi.waitFor(() => expect(rig?.live.mutes()[0]).toBe(true));
      const landed = await advance(leader, 2.25, 48.25);
      expect(landed.now?.section).toBe(BRIDGE);
      expect(rig?.live.playingClip(CUES)).toBe(BRIDGE_SLOT);
      await vi.waitFor(() => expect(rig?.live.mutes()[0]).toBe(false));
      expect(fires()).toHaveLength(1);
    });

    it('calls only the last section for a second change of mind', async () => {
      const leader = await chorusThenBridge();
      leader.send(tap(TAG));
      await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT], [CUES, TAG_SLOT]]));
      expect((await advance(leader, 2.25, 56.25)).now?.section).toBe(TAG);
      expect(rig?.live.playingClip(CUES)).toBe(TAG_SLOT);
    });

    it('takes the call back for a second change to a section with no call', async () => {
      const leader = await chorusThenBridge();
      leader.send(tap(PAD));
      await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
      expect((await advance(leader, 2.25, 60.25)).now?.section).toBe(PAD);
      expect(rig?.live.playingClip(CUES)).toBeUndefined();
    });

    it('takes the call back before a Stop', async () => {
      const leader = await chorusThenBridge();
      leader.send({ kind: 'stop' });
      await leader.snapshot((snapshot) => loaded(snapshot) && !snapshot.playing);
      const ended = (rig?.live.received ?? []).map(({ address }) => address).filter((address) => address === STOP_CLIPS || address === '/live/song/stop_playing');
      expect(ended).toEqual([STOP_CLIPS, '/live/song/stop_playing']);
    });

    it('keeps the one call when Loop holds the section it lands on', async () => {
      const leader = await chorusThenBridge();
      leader.send({ kind: 'loop' });
      await leader.snapshot((snapshot) => loaded(snapshot) && snapshot.loop?.section?.section === BRIDGE);
      expect((await advance(leader, 2.25, 48.25)).now?.section).toBe(BRIDGE);
      expect(rig?.live.playingClip(CUES)).toBe(BRIDGE_SLOT);
      expect(callStops()).toEqual([]);
    });

    // Live is past the bar line when the tap comes, so it makes the first jump, plays a bar of the Chorus, and takes the
    // tap's jump and its call on the bar line after.
    it('takes the call back for a change made in the bar a late tap waits in', async () => {
      const leader = await playingFrom(17);
      leader.send(tap(CHORUS));
      await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
      await advance(leader, 2.875, 19.875);
      rig!.live.holdReplies();
      rig!.live.advance(0.25 * BEAT_MS);
      leader.send(tap(BRIDGE));
      await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));
      rig!.live.releaseReplies();
      expect((await advance(leader, 1, 33.125)).now?.section).toBe(CHORUS);
      expect(callStops()).toEqual([]);

      leader.send(tap(PAD));
      await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
      expect((await advance(leader, 3, 60.125)).now?.section).toBe(PAD);
      expect(rig?.live.playingClip(CUES)).toBeUndefined();
    });
  });

  it('plays no call for the next section in the file in place of a jump with no call that has gone', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(PAD));
    await vi.waitFor(() => expect(jumps()).toEqual([PAD]));
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([PAD, CHORUS_CUE]));
    expect((await advance(leader, 3.25, 32.25)).now?.section).toBe(CHORUS);
    expect(fires()).toEqual([]);
  });

  it('calls each section once when the leader changes the jump that has gone twice', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 3.25, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));

    leader.send(tap(TAG));
    leader.send(tap(TAG));
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE, TAG_CUE, TAG_CUE, CHORUS_CUE]));
    const landed = await advance(leader, 4, 32.25);
    expect(landed.now?.section).toBe(CHORUS);
    expect(fires()).toEqual([[CUES, BRIDGE_SLOT], [CUES, TAG_SLOT], [CUES, CHORUS_SLOT]]);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
  });

  it('drops the wait on Stop, so no jump goes', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await leader.snapshot((snapshot) => snapshot.jump?.section === BRIDGE);
    const seen = leader.received.length;
    leader.send({ kind: 'stop' });
    const stopped = await leader.snapshot((snapshot) => leader.received.indexOf(snapshot) >= seen && !snapshot.playing);
    expect(stopped.jump).toBeNull();
    await settled();
    expect(jumps()).toEqual([]);
  });
});

// Live starts a fired call on the next bar line. Until then the controller can take it back, so a change of mind never
// leaves the band hearing a section that does not come next (setlist-controller#178).
describe('a fired call whose jump or loop no longer happens', () => {
  // None of these has a call of its own to put in the Bridge's place.
  it.each([
    ['a tap to a Pad', tap(PAD), 60.25],
    ['Play from start', { kind: 'play-from-start', song: 1 }, 0.25],
  ])('never plays after %s made while it waits', async (_name, command, lands) => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));

    leader.send(command);
    await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
    await advance(leader, 3.25, lands);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
    expect(fires()).toHaveLength(1);
  });

  it("never plays after Next to the song's End made while it waits", async () => {
    const leader = await playingFrom(60.5);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));

    leader.send({ kind: 'next' });
    await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
  });

  // The Chorus's call takes the Bridge's place and its jump goes at once, both for the bar line at 32.
  it('never plays after a jump with no call replaces a jump that has gone to Live before the bar line', async () => {
    const leader = await playingFrom(29);
    leader.send(tap(BRIDGE));
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    expect(fires()).toEqual([[CUES, BRIDGE_SLOT], [CUES, CHORUS_SLOT]]);

    leader.send(tap(PAD));
    await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
    await advance(leader, 3.25, 60.25);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
  });

  it('never plays after the loop goes off before its pass ends, and plays again for a loop pressed back on in time', async () => {
    const leader = await playingFrom(39.75, TRACKS, { on: true, start: 32, length: 16 });
    await advance(leader, 0.5, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));

    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
    leader.send({ kind: 'loop' });
    await advance(leader, 1, 41.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT], [CUES, CHORUS_SLOT]]));
    await leader.snapshot((snapshot) => at(41.25)(snapshot) && snapshot.loop !== null);

    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(callStops()).toHaveLength(2));
    await advance(leader, 3, 44.25);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
  });

  it('never plays after the loop is turned off in Live', async () => {
    const leader = await playingFrom(39.75, TRACKS, { on: true, start: 32, length: 16 });
    await advance(leader, 0.5, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));

    rig?.live.setLoop({ on: false });
    await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
    await advance(leader, 4, 44.25);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
  });

  // Loop holds the section, so its planned next does not follow, and the section's own call comes in its place.
  it("never plays for a section's planned next after Loop holds the section", async () => {
    const cuePoints = SET.map((cue) => (cue.name === '1 - Chorus' ? { ...cue, name: '1 - Chorus +SKIP' } : cue));
    const leader = await playingFrom(23.75, TRACKS, undefined, cuePoints);
    await advance(leader, 0.5, 24.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT]]));

    leader.send({ kind: 'loop' });
    await vi.waitFor(() => expect(callStops()).toEqual([[CUES]]));
    await advance(leader, 1, 25.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_SLOT], [CUES, VERSE_SLOT]]));
    await advance(leader, 3, 28.25);
    expect(rig?.live.playingClip(CUES)).toBe(VERSE_SLOT);
  });

  it('goes to Live before the Stop that ends its jump', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));

    leader.send({ kind: 'stop' });
    await leader.snapshot((snapshot) => loaded(snapshot) && !snapshot.playing);
    const ended = (rig?.live.received ?? []).map(({ address }) => address).filter((address) => address === STOP_CLIPS || address === '/live/song/stop_playing');
    expect(ended).toEqual([STOP_CLIPS, '/live/song/stop_playing']);
  });

  // Live can report the playhead once more before it takes a stop. A lost stop message holds that open here.
  it.each([
    ['a loop pass', SET, { on: true, start: 32, length: 16 }, 39.75, CHORUS_SLOT],
    [
      "a section's planned next",
      SET.map((cue) => (cue.name === '1 - Chorus' ? { ...cue, name: '1 - Chorus +SKIP' } : cue)),
      undefined,
      23.75,
      BRIDGE_SLOT,
    ],
  ])('is not fired again for %s by a report that comes before Live takes the Stop', async (_name, cuePoints, loop, from, slot) => {
    const leader = await playingFrom(from, TRACKS, loop, cuePoints);
    await advance(leader, 0.5, from + 0.5);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, slot]]));

    rig?.live.loseNext('/live/song/stop_playing');
    leader.send({ kind: 'stop' });
    await vi.waitFor(() => expect(rig?.live.lost).toHaveLength(1));
    await advance(leader, 1, from + 1.5);
    // On into the section's last bar, where a planned jump goes.
    await advance(leader, 3, from + 4.5);
    expect(callStops()).toEqual([[CUES]]);
    expect(fires()).toEqual([[CUES, slot]]);
    expect(jumps()).toEqual([]);
  });

  // A call that has started is out, so nothing cuts it: it plays its bar while the jump changes.
  it('is left to play once it has started', async () => {
    const leader = await playingFrom(17);
    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(fires()).toHaveLength(1));
    await advance(leader, 3.25, 20.25);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));

    leader.send(tap(PAD));
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE, 6]));
    await settled();
    expect(callStops()).toEqual([]);
    expect(rig?.live.playingClip(CUES)).toBe(BRIDGE_SLOT);
  });
});

describe('a loop pass', () => {
  // The Chorus, from 32 to 48, is four bars: its last bar starts at 44, and the bar before it at 40.
  const CHORUS_LOOP = { on: true, start: 32, length: 16 };

  it('fires the looped section cue once a pass, in the bar before its last, so the call plays before each wrap', async () => {
    const leader = await playingFrom(33, TRACKS, CHORUS_LOOP);

    await advance(leader, 6.75, 39.75);
    await settled();
    expect(fires()).toEqual([]);

    await advance(leader, 0.5, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 1, 41.25);
    await advance(leader, 2.5, 43.75);
    // The call plays in the last bar, from 44.
    await advance(leader, 0.5, 44.25);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    await advance(leader, 3.5, 47.75);
    // The loop wraps at 48 into the Chorus again, and the next pass fires its own call.
    await advance(leader, 0.5, 32.25);
    await advance(leader, 7.75, 40);
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, CHORUS_SLOT],
      [CUES, CHORUS_SLOT],
    ]));
    await advance(leader, 1, 41);
    await settled();
    expect(fires()).toHaveLength(2);
    expect(jumps()).toEqual([]);
  });

  it('fires nothing in a pass whose window has gone by when the loop goes on, and fires the next pass', async () => {
    const leader = await playingFrom(43.75);
    leader.send({ kind: 'loop' });
    await leader.snapshot((snapshot) => snapshot.loop !== null);
    await advance(leader, 0.25, 44);
    await advance(leader, 3.75, 47.75);
    await settled();
    expect(fires()).toEqual([]);

    await advance(leader, 0.5, 32.25);
    await advance(leader, 8, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
  });

  it('fires a one-bar section from its own start, so the call plays in the pass after', async () => {
    const leader = await playingFrom(55.75, TRACKS, { on: true, start: 56, length: 4 });
    await settled();
    expect(fires()).toEqual([]);
    await advance(leader, 0.5, 56.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_SLOT]]));
    await advance(leader, 3.5, 59.75);
    await advance(leader, 0.5, 56.25);
    await vi.waitFor(() => expect(fires()).toHaveLength(2));
  });

  it('fires no pass cue while a jump out of the loop waits', async () => {
    const leader = await playingFrom(37, TRACKS, CHORUS_LOOP);
    leader.send(tap(TAG));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_SLOT]]));
    await advance(leader, 3.25, 40.25);
    await vi.waitFor(() => expect(jumps()).toEqual([TAG_CUE]));
    const landed = await advance(leader, 4, 56.25);
    expect(landed.now?.section).toBe(TAG);
    await settled();
    expect(fires()).toEqual([[CUES, TAG_SLOT]]);
  });

  // The pass call fired at 40.25 waits in Live for the bar line at 44. The tap at 41 turns the loop off, so no pass
  // follows and the Bridge comes next: the Chorus's call must not play from there.
  it('plays no call for the looped section once a tap to the next section in the file leaves the loop', async () => {
    const leader = await playingFrom(39.75, TRACKS, CHORUS_LOOP);
    await advance(leader, 0.5, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 0.75, 41);

    leader.send(tap(BRIDGE));
    await leader.snapshot((snapshot) => snapshot.jump?.section === BRIDGE && snapshot.loop === null);
    await settled();
    rig?.live.advance(3.25 * BEAT_MS);
    expect(rig?.live.playingClip(CUES)).not.toBe(CHORUS_SLOT);
  });

  it('holds a jump tapped in the looped section last bar through the wrap: the call plays in the first bar back, and the jump lands after it', async () => {
    const leader = await playingFrom(45, TRACKS, CHORUS_LOOP);
    leader.send(tap(TAG));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_SLOT]]));
    await advance(leader, 2.75, 47.75);
    await settled();
    expect(jumps()).toEqual([]);

    // Live wraps at 48 back to 32, and starts the call there: the cue bar is 32 to 36.
    const wrapped = await advance(leader, 0.5, 32.25);
    expect(wrapped.now?.section).toBe(CHORUS);
    await vi.waitFor(() => expect(jumps()).toEqual([TAG_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(TAG_SLOT);
    const landed = await advance(leader, 4, 56.25);
    expect(landed.now?.section).toBe(TAG);
    expect(landed.jump).toBeNull();
    expect(fires()).toHaveLength(1);
  });

  it('fires a late tap in the looped section last bar on the wrap, and lands a bar after the call', async () => {
    const leader = await playingFrom(47.75, TRACKS, CHORUS_LOOP);
    leader.send(tap(TAG));
    await leader.snapshot((snapshot) => snapshot.jump?.section === TAG);
    await settled();
    expect(fires()).toEqual([]);

    await advance(leader, 0.5, 32.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_SLOT]]));
    await advance(leader, 3.5, 35.75);
    await settled();
    expect(jumps()).toEqual([]);
    await advance(leader, 0.5, 36.25);
    await vi.waitFor(() => expect(jumps()).toEqual([TAG_CUE]));
    const landed = await advance(leader, 4, 56.25);
    expect(landed.now?.section).toBe(TAG);
  });

  // The loop wraps into the section on the bar line the restart would call on, so the restart takes
  // the wrap, as it would with no CUES track, and the pass call already playing is its call.
  it('takes a restart tapped in the looped section last bar on the wrap, with no second call', async () => {
    const leader = await playingFrom(39.75, TRACKS, CHORUS_LOOP);
    await advance(leader, 0.5, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 4.75, 45);

    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await advance(leader, 2.75, 47.75);
    const wrapped = await advance(leader, 0.5, 32.25);
    expect(wrapped.now?.section).toBe(CHORUS);
    expect(wrapped.jump).toBeNull();
    // No jump lands at 36 to play the first bar again.
    const on = await advance(leader, 4, 36.25);
    expect(on.now?.section).toBe(CHORUS);
    await settled();
    expect(fires()).toEqual([[CUES, CHORUS_SLOT]]);
    expect(jumps()).toEqual([CHORUS_CUE]);
  });

  it('puts the section own call in place of a call fired for another target, for a restart on the wrap', async () => {
    const leader = await playingFrom(45, TRACKS, CHORUS_LOOP);
    leader.send(tap(TAG));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, TAG_SLOT]]));
    await advance(leader, 1, 46);

    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(fires()).toEqual([
      [CUES, TAG_SLOT],
      [CUES, CHORUS_SLOT],
    ]));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await advance(leader, 1.75, 47.75);
    const wrapped = await advance(leader, 0.5, 32.25);
    expect(wrapped.jump).toBeNull();
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);
    const on = await advance(leader, 4, 36.25);
    expect(on.now?.section).toBe(CHORUS);
  });

  // The pass call has played over the last bar by then, so the restart needs no call of its own, and
  // the call queued for the other target must not play over the wrap either.
  it('calls the section once for a restart that corrects a tap elsewhere after the pass call has played', async () => {
    const leader = await playingFrom(39.75, TRACKS, CHORUS_LOOP);
    await advance(leader, 0.5, 40.25);
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    await advance(leader, 4.75, 45);
    expect(rig?.live.playingClip(CUES)).toBe(CHORUS_SLOT);

    leader.send(tap(TAG));
    await vi.waitFor(() => expect(fires()).toContainEqual([CUES, TAG_SLOT]));
    await advance(leader, 1, 46);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await advance(leader, 1.75, 47.75);
    const wrapped = await advance(leader, 0.5, 32.25);
    expect(wrapped.now?.section).toBe(CHORUS);
    expect(wrapped.jump).toBeNull();
    await settled();
    expect(fires().filter(([, slot]) => slot === CHORUS_SLOT)).toHaveLength(1);
    expect(rig?.live.playingClip(CUES)).not.toBe(TAG_SLOT);
  });

  // A restart held for its call, then Loop braced on it: the loop wraps into the section on the bar
  // line the call waits for, so the jump goes with the loop and lands on the wrap, as a restart tapped
  // after the loop does, and every pass after it gets its call. A late restart's call has not fired,
  // and no pass call came before the loop, so it fires with the loop.
  it.each([
    ['a restart', 45, [[CUES, CHORUS_SLOT]]],
    ['a late restart', 47.75, []],
  ])('sends %s held for its call with the loop pressed after it, and calls every pass', async (_name, from, firedAtTap) => {
    const leader = await playingFrom(from);
    leader.send(tap(CHORUS));
    await leader.snapshot((snapshot) => snapshot.jump?.section === CHORUS);
    await settled();
    expect(fires()).toEqual(firedAtTap);

    leader.send({ kind: 'loop' });
    await leader.snapshot((snapshot) => snapshot.loop !== null);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    expect(fires()).toEqual([[CUES, CHORUS_SLOT]]);
    await advance(leader, 47.75 - from, 47.75);
    const wrapped = await advance(leader, 0.5, 32.25);
    expect(wrapped.now?.section).toBe(CHORUS);
    expect(wrapped.jump).toBeNull();
    await advance(leader, 8, 40.25);
    await vi.waitFor(() => expect(fires()).toHaveLength(2));
    await settled();
    expect(jumps()).toEqual([CHORUS_CUE]);
  });

  // The restart's call, fired at 45, waits in Live for the bar line at 48, where the loop now wraps. Played there, it
  // would come over the first bar of the pass it calls, not in the bar before it.
  it('plays no call over the first bar of the next pass for a restart held for its call with the loop pressed after it', async () => {
    const leader = await playingFrom(45);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    leader.send({ kind: 'loop' });
    await leader.snapshot((snapshot) => snapshot.loop !== null);
    await settled();

    const wrapped = await advance(leader, 3.25, 32.25);
    expect(wrapped.now?.section).toBe(CHORUS);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();
  });

  it('fires no second call for a pass a restart cue already called, and calls the pass after it', async () => {
    const leader = await playingFrom(37, TRACKS, CHORUS_LOOP);
    leader.send(tap(CHORUS));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, CHORUS_SLOT]]));
    // In the bar before the Chorus's last, the restart's jump goes, and no pass call with it.
    await advance(leader, 3.25, 40.25);
    await vi.waitFor(() => expect(jumps()).toEqual([CHORUS_CUE]));
    await advance(leader, 3.5, 43.75);
    const landed = await advance(leader, 0.5, 32.25);
    expect(landed.jump).toBeNull();
    await settled();
    expect(fires()).toHaveLength(1);
    // The pass the restart started gets its own call before it wraps.
    await advance(leader, 7.75, 40);
    await vi.waitFor(() => expect(fires()).toHaveLength(2));
  });
});

describe("a song whose bar lines Live has moved off beat 0's grid", () => {
  // Song 1 is in 3/4, 33 bars from 0, and hands off at 99, where the set builder writes song 2's 4/4
  // and Live starts a new bar. After a 4-bar gap, song 2 starts at 115, so Live's bar lines in it fall
  // at 115, 119, ..., 131, 135, 139, and none on a grid of bars from beat 0 (132, 136, 140). Live
  // reports 4/4 the whole time here, which leaves song 2's bar lines where they are.
  const OFF_GRID_SET: CuePoint[] = [
    { name: '1 - Count Off (Song One)', time: 0 },
    { name: '1 - Intro', time: 6 },
    { name: '1 - End', time: 99 },
    { name: '2 - Count Off (Song Two)', time: 115 },
    { name: '2 - Intro', time: 123 },
    { name: '2 - Verse', time: 131 },
    { name: '2 - Chorus', time: 147 },
    { name: '2 - Bridge', time: 163 },
    { name: '2 - End', time: 179 },
  ];
  const SIGNATURE_MARKERS = [99];
  // Song 2's sections and cue points. Its slots follow song 1's Intro, 0.
  const VERSE_2 = 2;
  const BRIDGE_2 = 4;
  const VERSE_2_CUE = 5;
  const BRIDGE_2_CUE = 7;
  const BRIDGE_2_SLOT = 4;

  async function playingOffGrid(position: number, loop?: { on: boolean; start: number; length: number }): Promise<Client> {
    rig = await startRig(OFF_GRID_SET, { playing: true, position, tracks: TRACKS, signatureMarkers: SIGNATURE_MARKERS, ...(loop && { loop }) });
    const leader = await rig.connectLeader();
    await leader.snapshot((snapshot) => at(position)(snapshot) && snapshot.cuesTrack === 'found');
    return leader;
  }

  it("holds the jump for Live's own cue bar, so the call plays before the landing, not over it", async () => {
    // Past Live's bar line at 131 and before beat 0's at 132.
    const leader = await playingOffGrid(131.25);
    leader.send(tap(BRIDGE_2, 2));
    await vi.waitFor(() => expect(fires()).toEqual([[CUES, BRIDGE_2_SLOT]]));

    // Live starts the call on its bar line at 135, so a jump sent before it would land there too.
    await advance(leader, 1, 132.25);
    await settled();
    expect(jumps()).toEqual([]);
    expect(rig?.live.playingClip(CUES)).toBeUndefined();

    await advance(leader, 3, 135.25);
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_2_CUE]));
    expect(rig?.live.playingClip(CUES)).toBe(BRIDGE_2_SLOT);
    const before = await advance(leader, 3.5, 138.75);
    expect(before.now).toMatchObject({ song: 2, section: VERSE_2 });
    const landed = await advance(leader, 0.5, 163.25);
    expect(landed.now).toMatchObject({ song: 2, section: BRIDGE_2 });
    expect(landed.jump).toBeNull();
  });

  it("takes a restart in the looped section's last bar on Live's wrap, which is on Live's bar line", async () => {
    // The Verse, from 131 to 147, is looped. Its last bar starts at 143, so 145.5 is in it, past the
    // pass call's window.
    const leader = await playingOffGrid(145.5, { on: true, start: 131, length: 16 });
    leader.send(tap(VERSE_2, 2));
    await vi.waitFor(() => expect(jumps()).toEqual([VERSE_2_CUE]));
    const wrapped = await advance(leader, 2, 131.5);
    expect(wrapped.now).toMatchObject({ song: 2, section: VERSE_2 });
    expect(wrapped.jump).toBeNull();
    await settled();
    expect(fires()).toEqual([]);
  });
});

describe('a set with no CUES track', () => {
  it('plays no call and keeps today timing, and says the set has no CUES track', async () => {
    // playingFrom waits for the snapshot that says the set has no CUES track.
    const leader = await playingFrom(17, NO_CUES_TRACKS);
    expect(leader.received.at(-1)?.cuesTrack).toBe('missing');

    leader.send(tap(BRIDGE));
    await vi.waitFor(() => expect(jumps()).toEqual([BRIDGE_CUE]));
    const landed = await advance(leader, 3.25, 48.25);
    expect(landed.now?.section).toBe(BRIDGE);
    await settled();
    expect(fires()).toEqual([]);
  });

  it('plays no loop pass call', async () => {
    const leader = await playingFrom(39.75, NO_CUES_TRACKS, { on: true, start: 32, length: 16 });
    await advance(leader, 0.5, 40.25);
    await settled();
    expect(fires()).toEqual([]);
  });

  it('knows no CUES track before Live names its tracks', async () => {
    // Live starts only once the viewer has its first snapshot, so its track names cannot come first.
    rig = await startRig(SET, { playing: false, position: 17, tracks: TRACKS }, { liveRunning: false });
    const viewer = await rig.connectViewer();
    const first = await viewer.snapshot();
    expect(first.cuesTrack).toBeNull();
    await rig.startLive();
    rig.clock.advance(PROBE_INTERVAL_MS);
    // The server reports the connection before it asks Live for anything, so no track name is in yet.
    const connected = await viewer.snapshot(({ live }) => live === 'connected');
    expect(connected.cuesTrack).toBeNull();
    await viewer.snapshot(cuesFound);
    expect(viewer.received.map(({ cuesTrack }) => cuesTrack)).not.toContain('missing');
  });
});
