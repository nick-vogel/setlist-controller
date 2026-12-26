import type { OscOutArgument } from './osc.ts';

// The AbletonOSC messages the controller sends and the shared constants describing AbletonOSC's
// reports, in one place, so the bridge, the controller and the contract check share the same facts
// and a fix in one place fixes all of them.
// https://github.com/ideoforms/AbletonOSC/tree/0ca68214bd62c9b5cb641ca34006cfd70ba94430
// With one local patch: `"count_in_duration"` added to `properties_r` in abletonosc/song.py, which
// neither the pin nor upstream main lists (docs/install.md section 1). A new pin must carry it again;
// without it Live never reports the setting, and a count-in counts 1 bar.

export type OutMessage = { address: string; args: OscOutArgument[] };

// The song properties the controller listens to, in the order it registers them. The brace
// registers before the loop, so its first reports come first, and a loop that is on never shows
// with a brace Live has not reported yet. Live's count-in setting comes last, by the local patch.
export const LISTENED_PROPERTIES = [
  'current_song_time',
  'is_playing',
  'tempo',
  'signature_numerator',
  'signature_denominator',
  'loop_start',
  'loop_length',
  'loop',
  'metronome',
  'count_in_duration',
] as const;

export type ListenedProperty = (typeof LISTENED_PROPERTIES)[number];

// AbletonOSC answers start_listen, and every change after, on `/live/song/get/<property>`.
export const LISTEN_REPLY_PREFIX = '/live/song/get/';

// The address a listened property's reports come in on.
export const listenReply = (property: ListenedProperty) => `${LISTEN_REPLY_PREFIX}${property}`;

export const CUE_POINTS = '/live/song/get/cue_points';

// The probe that tells the controller Live is there. AbletonOSC answers it with no side effect in
// Live, where /live/test shows a message in Live's status bar on every call.
export const PROBE = '/live/application/get/version';

export const probe = (): OutMessage => ({ address: PROBE, args: [] });

// AbletonOSC sends this, with no arguments, each time it loads (abletonosc/application.py), and again
// on /live/api/reload, which first drops every listener. Live sends it; the controller never does.
export const STARTUP = '/live/startup';

export const getCuePoints = (): OutMessage => ({ address: CUE_POINTS, args: [] });

export const startListen = (property: ListenedProperty): OutMessage => ({
  address: `/live/song/start_listen/${property}`,
  args: [],
});

// AbletonOSC jumps only for an int index (or a name); a float does nothing, so the index goes out as
// int32. Live makes the jump on the next bar line while playing and at once while stopped, and sends
// no reply.
export const jump = (cue: number): OutMessage => ({ address: '/live/song/cue_point/jump', args: [{ int: cue }] });

// Renames the cue point at that index, the index as int32 as jump sends it, then the name. Live renames the locator in
// place, at the same index and beat, leaves every other locator alone, and sends no reply; a get/cue_points sent straight
// after it reads the new name on the next tick (setlist-controller-archive#619 section 3, Live 12.4.16). Edit mode's
// skip and restore send it (setlist-controller#61).
export const setCuePointName = (cue: number, name: string): OutMessage => ({
  address: '/live/song/cue_point/set/name',
  args: [{ int: cue }, name],
});

// Live keeps two positions while stopped (setlist-controller#13, Live Lite 12.4.6). continue_playing
// resumes from where playback last stopped, and ignores a jump or a playhead move made while stopped.
// start_playing plays from the start marker, which a jump while stopped moves. None of the three
// transport messages takes arguments, and none sends a reply.
export const continuePlaying = (): OutMessage => ({ address: '/live/song/continue_playing', args: [] });

export const startPlaying = (): OutMessage => ({ address: '/live/song/start_playing', args: [] });

export const stopPlaying = (): OutMessage => ({ address: '/live/song/stop_playing', args: [] });

// Moves Live's playhead to the beat, a float, and sends no reply; the playhead listener reports it.
// While stopped it moves the playhead alone: neither start_playing nor continue_playing plays from it,
// and an arrangement loop stays on. Sent straight after start_playing, in the same tick, it moves the
// start to the beat (setlist-controller-archive#619, Live 12.4.16). In the tick of a cue_point/jump
// made while stopped, Live 12.4.16 honoured it on the contract test set (the contract run of
// 2026-12-03, setlist-controller#195) but ignored it and played from the jump's locator on
// setlist-controller-archive#619's three-song set with a 2/4 bar, for a reason not yet known, so the
// controller sends the jump on an earlier tick.
export const setSongTime = (beat: number): OutMessage => ({ address: '/live/song/set/current_song_time', args: [beat] });

// Live's song time is float32, so a position on a bar line or locator may arrive a hair off it.
// Positions this close to a boundary or landing count as on it.
export const LANDING_TOLERANCE_BEATS = 1e-4;

// Live reports a jump while stopped on AbletonOSC's next tick, about 110 ms on (setlist-controller-
// archive#619), so a count-in whose start waits for that report sends it once this long has passed
// with none: Live already sat on the locator, which a listener does not report, or the report or the
// jump was lost. It is more than two ticks, so the start never shares the jump's tick on a late one,
// where Live may lose the set sent with it (setSongTime above).
export const COUNT_IN_LANDING_MS = 250;

// AbletonOSC sets each property to its argument as python-osc decodes it. The brace takes floats in
// beats. Live's loop is a bool, which takes a Python int but not a float, so 1 and 0 go out as
// int32. The brace goes first, so the loop never turns on over the old one.
export const loopOn = (start: number, length: number): OutMessage[] => [...loopBrace(start, length), { address: '/live/song/set/loop', args: [{ int: 1 }] }];

// Moves the brace and leaves the loop on or off as it is.
export const loopBrace = (start: number, length: number): OutMessage[] => [
  { address: '/live/song/set/loop_start', args: [start] },
  { address: '/live/song/set/loop_length', args: [length] },
];

export const loopOff = (): OutMessage => ({ address: '/live/song/set/loop', args: [{ int: 0 }] });

// Live's metronome is a bool, as the loop is, so 1 and 0 go out as int32. Live turns it on before a
// start_playing sent right after it, and the click sounds from the first beat (Live 12.4,
// setlist-controller-archive#605, 2026-11-30). No reply.
export const setMetronome = (on: boolean): OutMessage => ({ address: '/live/song/set/metronome', args: [{ int: on ? 1 : 0 }] });

// Live's metronome, which AbletonOSC answers on this address with T or F.
export const METRONOME = '/live/song/get/metronome';

export const getMetronome = (): OutMessage => ({ address: METRONOME, args: [] });

// The track list: each track's name and whether it sits inside a group, for every track (a max of
// -1). AbletonOSC answers on this address with one flat list, name then is_grouped (T or F) for each
// track in Live's order, which is the index every track address takes. The list holds group tracks
// and the tracks inside them, never the returns or the master.
export const TRACK_DATA = '/live/song/get/track_data';

export const getTrackData = (): OutMessage => ({
  address: TRACK_DATA,
  args: [{ int: 0 }, { int: -1 }, 'track.name', 'track.is_grouped'],
});

// A track's mixer volume, 0 to 1. AbletonOSC answers on this address with the track's index (an int)
// and its volume. Its `*` index answers only the first track at the pinned commit, so the volume is
// read one track at a time.
export const TRACK_VOLUME = '/live/track/get/volume';

export const getTrackVolume = (track: number): OutMessage => ({ address: TRACK_VOLUME, args: [{ int: track }] });

// Sets a track's mixer volume, and sends no reply. AbletonOSC has no master volume and no ramp, so a
// fade is a run of these.
export const setTrackVolume = (track: number, volume: number): OutMessage => ({
  address: '/live/track/set/volume',
  args: [{ int: track }, volume],
});

// Every track's name, in Live's order, which is the index every track address takes. AbletonOSC
// answers on this address with one flat list of names (abletonosc/song.py). It holds group tracks and
// the tracks inside them, never the returns or the master. The controller finds the CUES track in it.
export const TRACK_NAMES = '/live/song/get/track_names';

export const getTrackNames = (): OutMessage => ({ address: TRACK_NAMES, args: [] });

// The names of the clips in a track's Session slots, the track as an int32 index. AbletonOSC answers on this address
// with the track's index (an int), then one name per slot, in slot order, and nil for an empty slot, as python-osc
// sends None (abletonosc/track.py, track_get_clip_names, and its tests/test_track.py). A track index out of range gets
// no answer. The controller reads the CUES track's with the set, and finds each spoken cue's clip by its name.
export const CLIP_NAMES = '/live/track/get/clips/name';

export const getClipNames = (track: number): OutMessage => ({ address: CLIP_NAMES, args: [{ int: track }] });

// Fires the clip in a Session slot, the track and the slot as int32 indexes (abletonosc/clip_slot.py).
// Live starts it on the next bar line while playing, by its 1-bar global launch quantization, and
// sends no reply.
export const fireClipSlot = (track: number, slot: number): OutMessage => ({
  address: '/live/clip_slot/fire',
  args: [{ int: track }, { int: slot }],
});

// Stops a track's Session clips, and sends no reply (abletonosc/track.py at the pinned commit, which calls the track's
// stop_all_clips with no argument, so Live's default, Quantized=True). Live's API documents it as "Stop running and
// triggered clip and slots on this track", so it takes back a clip that waits for the bar line, and a clip that plays
// stops by the 1-bar launch quantization, on the next bar line. AbletonOSC's /live/clip_slot/stop is not enough: Live
// documents a slot's stop for clips that play or record, and says nothing of one that only waits. Read in the source
// and the docs, not yet seen on real Live: the contract check's clip-stop step is what confirms it.
export const stopTrackClips = (track: number): OutMessage => ({ address: '/live/track/stop_all_clips', args: [{ int: track }] });

// Whether the clip in a Session slot plays. AbletonOSC answers on this address with the track's index,
// the slot's index and the value. Only the contract check reads it.
export const CLIP_SLOT_IS_PLAYING = '/live/clip_slot/get/is_playing';

export const getClipSlotIsPlaying = (track: number, slot: number): OutMessage => ({
  address: CLIP_SLOT_IS_PLAYING,
  args: [{ int: track }, { int: slot }],
});

// Mutes or unmutes a track, and sends no reply. Live's mute is a bool, which takes a Python int but
// not a float, as the loop does, so 1 and 0 go out as int32. The controller mutes only the GUIDE track.
export const setTrackMute = (track: number, muted: boolean): OutMessage => ({
  address: '/live/track/set/mute',
  args: [{ int: track }, { int: muted ? 1 : 0 }],
});

// A track's mute. AbletonOSC answers on this address with the track's index (an int) and the value,
// Live's bool going out as T or F. The controller reads GUIDE's back after each mute it sends.
export const TRACK_MUTE = '/live/track/get/mute';

export const getTrackMute = (track: number): OutMessage => ({ address: TRACK_MUTE, args: [{ int: track }] });
