import { COUNT_IN_LANDING_MS, LANDING_TOLERANCE_BEATS as EPSILON } from '../shared/abletonosc.ts';
import type { Command } from '../shared/command.ts';
import { COUNT_OFF, countInFor, countInLandsOn, countStart, hasCountOff, isPad, songTop } from '../shared/count-in.ts';
import { activeSong } from '../shared/safe-mode.ts';
import { withSkip } from '../shared/locator-flags.ts';
import { skipChange } from '../shared/section-skip.ts';
import { countInStep, sectionAfterSkip, stepTarget } from '../shared/section-step.ts';
import {
  sameSection,
  gapAfter,
  sectionAt,
  type EndToggle,
  type JumpTarget,
  type Loop,
  type NowPlaying,
  type SectionAddress,
  type PlaybackState,
  type Section,
  type SetList,
  type Song,
} from '../shared/snapshot.ts';
import type { Clock } from './clock.ts';
import type { LiveEvent } from './live-bridge.ts';
import { parseSet } from './set-parser.ts';
import { checkCueClips, cueClipName, CUES_TRACK, GUIDE_TRACK, speaksCue, type CueClipCheck } from '../shared/spoken-cues.ts';
import { plannedNext } from '../shared/planned-order.ts';

// The core of the server: Live's events and the leader's commands in, one playback state out, and the
// commands Live must carry out.

export type PlaybackController = {
  fromLive(event: LiveEvent): void;
  command(command: Command): void;
  // Whether Safe Mode refuses this command while Live plays, or it is a Count in that comes while Live
  // plays or a start is on its way, so the server drops it before the cue engine or connection schedule
  // reacts to it.
  refuses(command: Command): boolean;
  snapshot(): PlaybackState;
  // The clock time the beat is due, or was: the playhead's last reported position at the clock time
  // the controller took it, carried on to the beat at Live's tempo. Null while the position is not
  // known, and when that report is half a bar or more from the beat: past it, the playhead was dragged
  // there and never played across the beat; short of it, the playhead has not reached the beat. The
  // tempo is the controller's own and no page's business, so it stays out of the snapshot.
  dueAt(beat: number): number | null;
  // The clock time the playhead will reach the beat, or reached it: the playhead's last reported
  // position at the clock time the controller took it, carried on to the beat at Live's tempo, however
  // far the beat is from it. Null unless Live plays with the position known, no jump waiting and no
  // count-in held, when the playhead is not carried on by playback alone. Kept out of the snapshot,
  // as dueAt is.
  predict(beat: number): number | null;
  // Live's tempo in BPM, 120 until Live reports it. Kept out of the snapshot.
  tempo(): number;
  // Live's tempo in BPM once Live has reported one, and null before, for a reader that must not take the 120 BPM
  // stand-in for Live's own. Kept out of the snapshot, as the tempo is.
  reportedTempo(): number | null;
  // The beats in a bar, from the time signature Live last reported: 4 for 4/4 until it reports one.
  // Kept out of the snapshot, as the tempo is.
  barLength(): number;
  // The beats in a bar of each song of the set, by song number: the time signature Live last reported
  // while the playhead sat inside that song, outside its Pad and Pad Out, which carry the next song's
  // meter, given once Live has reported both its parts since the server started, and once Live's
  // reports for a move have settled, so never the song before's or half of one. While Live plays, a
  // signature reported ahead of the playhead's move goes to the song of the playhead's next report,
  // or, with none, to the song the playhead has reached by then (setlist-controller#304). A song the
  // playhead has not been in since the set was read has none. A new set from Live forgets every
  // song's, then takes Live's for the song the playhead sits in.
  // Replaced, never changed in place, whenever a song's arrives or changes, so a new map tells a
  // change. Kept out of the snapshot, as the tempo is.
  meters(): ReadonlyMap<number, number>;
  // The loop as the controller's decisions see it: the one the leader's Loop press asked for while
  // Live has not reported it, and Live's own otherwise, or null while it is off. Kept out of the
  // snapshot, whose loop keeps to Live's word, as the pages do.
  loop(): Loop | null;
  // The CUES track's index in Live's track list, the first track named CUES, which holds the spoken
  // cues; 'missing' when Live's set has none, and 'unknown' until Live has named its tracks and the
  // CUES track's clips since the set was read, or the read of the clips has failed. Kept out of
  // PlaybackState; the server puts it on the snapshot for the setup screen.
  cuesTrack(): CuesTrack;
  // Whether Live has named its tracks since the set was read, with no GUIDE track among them, so the
  // guide is never muted. False while the tracks are not known. Kept out of PlaybackState; the server
  // puts it on the snapshot for the setup screen.
  guideMissing(): boolean;
  // How the clips on the CUES track match the set's locators (checkCueClips), 'failed' when Live never
  // answered the read of their names for this set, and null while the CUES track is not known or the
  // set has none. Kept out of PlaybackState; the server puts it on the snapshot for the setup screen.
  cueClips(): CueClips;
  // The section the song plays after the one at that index, by its skip and jump flags and the
  // planned jumps already made in this play of the song (plannedNext): an index into its sections, or
  // 'end' for its End. Undefined for a song or section not in the set.
  following(song: number, index: number): number | 'end' | undefined;
  close(): void;
};

export type CuesTrack = number | 'missing' | 'unknown';

export type CueClips = CueClipCheck | 'failed' | null;

export type ControllerOutput = {
  onChange(snapshot: PlaybackState): void;
  // Asks Live to jump to the cue point at that index in the list it reported.
  jump(cue: number): void;
  // Asks Live to resume from where it last stopped. While playing it changes nothing.
  continuePlaying(): void;
  // Asks Live to play from its start marker, which a jump while stopped moves.
  startPlaying(): void;
  stopPlaying(): void;
  // Asks Live to move its playhead to the beat. Where Live then plays from depends on what it is sent
  // beside, and in which tick (abletonosc.ts setSongTime).
  setSongTime(beat: number): void;
  // Asks Live to loop from start for length beats.
  loopOn(start: number, length: number): void;
  loopOff(): void;
  setMetronome(on: boolean): void;
  // Asks Live for its cue points, which come back as a cue-points event.
  requestCuePoints(): void;
  // Asks Live to rename the cue point at that index in the list it reported. Live sends no reply; the next read of the
  // cue points has the new name.
  renameCuePoint(cue: number, name: string): void;
  // Fades the music out to silence. Live plays on.
  fadeOut(): void;
  // Fades the music back in from silence.
  fadeIn(): void;
  // The playhead has entered a song's Count Off, or Play from start while stopped starts the song
  // from it, which runs for ms more before the song's first downbeat, or a count-in starts its count,
  // which runs for ms before its target's downbeat. A faded song comes back in over it. A song with no
  // Count Off sends 0 on its first locator, and comes back at once. countIn says the word came from a
  // count-in.
  countOff(ms: number, countIn?: boolean): void;
  // Fires the clip in that Session slot of that track: a spoken cue on the CUES track. Live starts it
  // on the next bar line.
  fireCue(track: number, slot: number): void;
  // Stops the Session clips of that track, the CUES track: a spoken cue Live has not started never
  // starts, and one that plays stops on the next bar line, where its one bar ends.
  stopCue(track: number): void;
  // Asks Live for the names of the clips on that track, the CUES track, which come back as a
  // clip-names event.
  requestClipNames(track: number): void;
  // Mutes or unmutes the GUIDE track, at that index in Live's track list, and asks Live for its mute,
  // which comes back as a track-mute event. Only GUIDE's index is ever passed, so the click and the CUES
  // track are never muted.
  muteGuide(track: number, muted: boolean): void;
};

// The name of the locator a song counts off from, which count-in.ts keeps beside the count-in's rule.
export { COUNT_OFF };

const near = (a: number, b: number) => Math.abs(a - b) < EPSILON;

// A tap this close to the bar line may reach Live after it: the last report of the playhead is up to
// one listener interval old, AbletonOSC reads what it is sent on its own tick, and the leader is on
// Wi-Fi. Live then makes the jump on the bar line after.
const LATE_TAP_MS = 250;

// While stopped Live jumps at once and reports the playhead within a listener interval, so a jump
// still waiting this long after the tap was lost on its way to Live.
export const LOST_WHILE_STOPPED_MS = 1000;

// Live reports a change to its loop within a listener interval, so a loop the controller asked for
// that Live has not reported this long after was lost on its way to Live.
export const LOOP_REPORT_MS = 1000;

// Live answers the read of the guide's mute on AbletonOSC's next tick, so a mute with no answer this long
// after may be lost, and goes out again. The controller stops after GUIDE_TRIES, for a Live that never
// answers or never takes it (setlist-controller#181).
const GUIDE_READ_MS = 1500;
const GUIDE_TRIES = 5;

// Live answers a read of a track's clip names on AbletonOSC's next tick, so a read with no answer
// this long after was lost, or asked for a track Live does not have.
export const CUE_CLIPS_READ_MS = 1000;

// Live reports a move of the playhead, its tempo and the two parts of its signature as separate
// reports, all within a millisecond (setlist-controller#284), so a song's meter waits this long after
// the last of them for the rest, unless another report of Live's comes first.
export const METER_SETTLE_MS = 50;

// The controller times the guide's mute to a bar line only from a report this close to it: a little over
// one AbletonOSC tick, about 100 ms, so a playing Live always reports once inside it, and a tempo change
// or a stop on the way has at most this long to put the time out.
const GUIDE_BAR_LINE_MS = 120;

// The clock times a jump tapped while stopped, which no report of the playhead may ever clear, and a
// loop asked for, which no report of the loop may ever answer.
export function startPlaybackController(
  { onChange, jump, continuePlaying, startPlaying, stopPlaying, setSongTime, loopOn: sendLoopOn, loopOff: sendLoopOff, setMetronome, requestCuePoints, renameCuePoint, fadeOut, fadeIn, countOff, fireCue, stopCue, requestClipNames, muteGuide }: ControllerOutput,
  clock: Clock,
): PlaybackController {
  let closed = false;
  let live: PlaybackState['live'] = 'not-connected';
  let set: SetList | null = null;
  let playing = false;
  let position: number | null = null;
  // Live reports the signature as two properties. 4/4 until it does.
  const signature = { numerator: 4, denominator: 4 };
  // Which parts of the signature Live has reported since the server started. The 4/4 above is no
  // report, so no song's meter is taken from it.
  const reported = { numerator: false, denominator: false };
  // Each song's beats in a bar, by song number (meters on PlaybackController).
  let meters: ReadonlyMap<number, number> = new Map();
  // The song whose meter waits for Live's reports to settle (settleMeter), null for none, whether a
  // signature reported while Live played chose it, so the playhead's next report chooses it again
  // (signaturePlayhead), and the function that stops its timer, while one runs.
  let settlingSong: number | null = null;
  let settlingCarried = false;
  let stopSettle: (() => void) | null = null;
  // Live's tempo, which turns a time into beats. 120 BPM until Live reports it.
  let tempo = 120;
  let tempoReported = false;
  // The bars a count-in counts, from Live's count-in setting (countInBars). 1 until Live reports it,
  // as for None, so an AbletonOSC without the local patch still counts in.
  let countInLength = 1;
  // The playhead's position and the clock time it held it: each report of the playhead, and Live going
  // from stopped to playing, since a start's cue comes on that report and a position reported while
  // stopped, maybe minutes before, would make it minutes late. Null while the position is not known.
  // tempo is Live's tempo then, which the meter of a signature report goes by (signaturePlayhead).
  let anchor: { position: number; at: number; tempo: number } | null = null;
  // The jump the leader asked for that Live has not made yet, and the bar line Live makes it on.
  // Null for the bar line when Live jumps at once, while stopped.
  let waitingJump: PlaybackState['jump'] = null;
  let barLine: number | null = null;
  // Whether the waiting jump leaves the file order (leavesFileOrder), judged when the leader asks for
  // it, since playback may carry the playhead on before Live makes it; a count-in's, when its jump
  // goes, since a stopped playhead before Live reports the count says nothing of where the count plays.
  // Read only while a jump waits.
  let waitingLeaves = false;
  // Whether the waiting jump that has gone to Live is a planned one, came with a spoken call, or took the
  // place of such a one, so the band has heard a call for the bar line, or expects one there (cueJump).
  // Read only while such a jump waits.
  let waitingCalled = false;
  let waitingSpend: SectionAddress | null = null;
  // The last bar line Live may make the jump on: the bar line after barLine for a late tap, which may
  // reach Live after barLine, and barLine itself for any other tap, or for a target over by then.
  let lateBarLine: number | null = null;
  // The old targets a late jump replaced, which Live may have jumped to on barLine already, by their
  // start beats, an old End by its End beat: Live then makes the late jump a bar later, so a report in
  // an old target's first bar is no proof it was lost. Every late change on the same bar line adds one,
  // since any of them may be the one Live made. Null while no late jump replaced a waiting one.
  // leaves is whether the late jump leaves the file order by itself (waitingLeaves).
  let replaced: { barLine: number; starts: number[]; leaves: boolean } | null = null;
  // Stops the timer that clears a jump tapped while stopped once it has waited too long, while one runs.
  let stopLostTimer: (() => void) | null = null;
  // The song whose End playback reached while a jump to a section waited and the report was no proof
  // the jump was lost, as a report on End when End is the bar line is not. A later report that proves
  // it lost, within a bar of that End, still stops there. A jump to End lands on that report instead.
  let heldEnd: Song | null = null;
  // Each song's end toggle, by song number. Every song starts on its default, and starts there again
  // whenever a read finds the set changed.
  let endToggles: Record<number, EndToggle> = {};
  // Server-wide Safe Mode. Always starts true on every server start and is never persisted across
  // restarts.
  let safeMode = true;
  // Live's arrangement loop as its listeners last reported it. These reports are the only source of
  // the loop state the pages show, so a loop set at the laptop, or left on from last time, shows too.
  const liveLoop = { on: false, start: 0, length: 0 };
  // The loop the controller last asked Live for, until Live reports its loop back. Live reports a
  // change only on AbletonOSC's tick, so a command in between that read liveLoop would decide on the
  // loop as it was before the leader's press. Null while nothing is asked.
  let askedLoop: { on: boolean; start: number; length: number } | null = null;
  // Stops the timer that forgets the asked-for loop once Live has had time to report it, while one runs.
  let stopLoopTimer: (() => void) | null = null;
  // The starts from stopped and the stops the controller sent that Live has not reported yet, oldest
  // first, each with the function that stops its timer: a lost one gets no report, so it is forgotten
  // after LOOP_REPORT_MS. A Play from start carries its song. Live takes messages in order, so the last
  // of them says what Live does by the time it takes the next one (liveRuns), whatever a report of an
  // earlier one says in between (setlist-controller#312).
  let unreported: { kind: 'start' | 'stop'; song: number | null; cancel: () => void }[] = [];
  // Stops the timer of a Play from a parked bar whose start waits for the seek's landing (holdPlay),
  // while one waits.
  let heldPlay: (() => void) | null = null;
  // Whether Live has a start on its way that it has not reported, one still held for a landing included:
  // the snapshot still says stopped, and a second Play would send Live a second start behind the first.
  const startSent = () => heldPlay !== null || unreported.some(({ kind }) => kind === 'start');
  // Whether a stop is the last of them, so Live is stopped for any message sent now.
  const stopSent = () => unreported.at(-1)?.kind === 'stop';
  // Whether Live's transport runs once it has taken every message sent: by the last start or stop on its
  // way, or with none, by Live's last report. The one rule for what a press meets in Live.
  const liveRuns = () => (unreported.length > 0 ? !stopSent() : playing);
  // Live's metronome as its listener last reported it. Null while Live is not connected.
  let metronome: boolean | null = null;
  // Whether the next start from stopped turns Live's metronome on first. A set opens with the
  // metronome off, since the .als holds no metronome state, so the first start after a set loads
  // (AbletonOSC's startup) or after Live comes back turns it on. Later starts leave it as the leader
  // set it, at the laptop or with Click, so a click turned off mid-song stays off
  // (setlist-controller-archive#605). A Click press before that first start is the leader's choice
  // too, so the start leaves it (setlist-controller#50).
  let metronomeDue = true;
  // The count-in the leader pressed while Live was stopped, while it is held: the count Live plays
  // through, the bars from where it started Live up to the downbeat of the section the press counted
  // in to, and whether a jump to the target, which waitingJump holds, has been sent. Playback carries
  // the playhead onto that first target with no jump. A target the leader moves it to needs one,
  // which goes to Live in the count's last bar, so Live's 1-bar launch quantization lands it where the
  // count ends. Until then barLine is null, and no lost timer runs: Live plays through the count. Null
  // while no count-in is held. A change sent late keeps its old target in replaced, as a late tap does.
  // reached is whether a report has put the playhead inside the count, which proves the move to its
  // start was made. landing is the start of the section that holds the count's start, which the
  // count-in's jump while stopped moved Live's start marker to, so start_playing plays from there until
  // the set of the playhead sent with it moves Live into the count. started is whether the start has
  // gone to Live: a count that needs that set holds its start until Live reports the jump's move to the
  // landing, or until COUNT_IN_LANDING_MS passes (landingWait), since a set in the jump's tick may be
  // lost (abletonosc.ts setSongTime).
  type CountIn = { count: { time: number; end: number }; sent: boolean; reached: boolean; landing: number; started: boolean };
  let countIn: CountIn | null = null;
  // Whether a count-in is held whose start has not gone to Live, which waits for its landing.
  const startWaits = (held: CountIn | null): held is CountIn => held !== null && !held.started;
  // Stops the timer that ends a held count-in Live never reported starting, once its whole count
  // would have played, or once a Stop's report would have come, while one runs.
  let startWait: (() => void) | null = null;
  // The count that timer runs for, its beats and the clock time its start went, so a tempo Live reports
  // since works its length out again. Null while no timer runs, and for a Stop's.
  let countWait: { beats: number; since: number } | null = null;
  const cancelStartWait = () => {
    startWait?.();
    startWait = null;
    countWait = null;
  };
  // Stops the timer that sends a held count-in's start once Live has had time to report its jump,
  // while one runs.
  let landingWait: (() => void) | null = null;
  const cancelLandingWait = () => {
    landingWait?.();
    landingWait = null;
  };
  // The CUES track (cuesTrack on PlaybackController), known only once the names of its clips have been
  // read with it, or their read has failed, so no call fires from a track whose clips are not known.
  let cuesTrack: CuesTrack = 'unknown';
  // The names of the CUES track's clips, by slot, as Live last gave them for the set held: each spoken
  // cue's clip is found by its name (cueClipName), never by where the locators would put it, so a
  // locator added, renamed or deleted in Live after the build never moves a call onto another section.
  // 'failed' when Live never answered the first read for the set, and null while not known. A read
  // Live never answers for a set whose names are known keeps them, since the clips change only with a
  // build or an edit, which Live opens as a new set.
  let clipNames: (string | null)[] | 'failed' | null = null;
  // The read of the CUES track's clip names that Live has not answered: the track asked for, and the
  // function that stops its timer (CUE_CLIPS_READ_MS).
  let clipRead: { track: number; stop: () => void } | null = null;
  const cancelClipRead = () => {
    clipRead?.stop();
    clipRead = null;
  };
  // A jump to a section that is not the next one in the song file, held while its spoken cue plays:
  // the jump waits in waitingJump, and barLine stays null until it goes. `at` is the bar line the wait
  // waits for, and wraps whether Live's loop wraps there, which puts the playhead back at the loop's
  // start instead of on past it. Until fired, it waits to fire the cue there, a late tap's; once
  // fired, it waits to send the jump, which jumpTo sends on the first report past `at`, inside the
  // cue bar Live plays the call in, so Live lands it on the bar line after the call. Null while none
  // waits.
  let cueWait: { target: SectionAddress; section: Section; slot: number; track: number; at: number; wraps: boolean; fired: boolean } | null = null;
  // The spoken cue fired last, until Live has started it: the section it calls, what it calls it for,
  // and the bar line Live starts it on. It is for the jump that waits, over the bar that jump lands on
  // when it went to Live with it, for the pass of the loop braced on that section, or for the planned
  // next of the section at `from`. The CUES track plays one clip at a time and a newer fire replaces a
  // waiting one, so there is one at most. Null while none waits.
  type Call = { target: SectionAddress; track: number; at: number; reason: { kind: 'jump' | 'over' | 'pass' } | { kind: 'plan'; from: SectionAddress } };
  let waitingCall: Call | null = null;
  // The call Live started last, until its bar is over or the playhead moves back: the section it calls
  // and the bar line it started on. Null while none plays.
  let playingCall: { target: SectionAddress; at: number } | null = null;
  // The GUIDE track's index in Live's track list, the first track named GUIDE, found as the CUES
  // track is, and the mute last sent to it: null when Live's mute is not known to match, on a
  // connection, on /live/startup and on a new set, so the next sync sends the wanted mute, an unmute
  // unless a mute window is open. That is what unmutes GUIDE on connect and on set load.
  let guideTrack: CuesTrack = 'unknown';
  let guideSent: boolean | null = null;
  // Whether the last names Live sent for the set held no GUIDE track. A lost Live keeps it, as it
  // keeps the CUES track, since the set stays.
  let guideMissing = false;
  // The bar line the clock says Live has reached, ahead of Live's report past it (followBarLine), where
  // the guide's mute changes. Null once a report past it is in, and while none is near.
  let clockedLine: number | null = null;
  // Stops the timer that waits for that bar line, while one runs.
  let stopLineTimer: (() => void) | null = null;
  // The mutes sent whose read Live has not answered yet, how often the last one went out, and what stops
  // the timer that waits for the answer, while one runs.
  let guideReads = 0;
  let guideTries = 0;
  let stopGuideTimer: (() => void) | null = null;
  const forgetGuideReads = () => {
    stopGuideTimer?.();
    stopGuideTimer = null;
    guideReads = 0;
  };
  const forgetGuide = () => {
    guideTrack = 'unknown';
    guideSent = null;
    forgetGuideReads();
  };
  // The looped section whose pass has had its spoken cue (loopPassCue), until the playhead leaves the
  // window it fires in or the loop wraps. Null while no pass has had one.
  let passCued: SectionAddress | null = null;
  // The planned loop the playhead is in (followPlannedLoop): its section, the pass playing, from 1,
  // whether its count still runs, which it does while the loop the controller sees braces the section,
  // and whether the visit's own brace is on its way, until Live reports it. Null while the playhead is
  // in no planned loop's section, and while it sits in one it reached with Live stopped or a jump
  // waiting, until a report there with Live playing and no jump waiting starts the visit.
  let visit: { section: SectionAddress; pass: number; counting: boolean; bracing: boolean } | null = null;
  // The planned jumps the controller has made in the song the playhead is in, by the index of the
  // section that carries each, so a step back then plays on in file order (planned-order.ts). Kept
  // for spentSong alone, and forgotten when a report puts the playhead in another song, on Play from
  // start, on a new set and on a lost Live.
  const spent = new Set<number>();
  let spentSong: number | null = null;
  const spentIn = (song: number): ReadonlySet<number> => (song === spentSong ? spent : NONE_SPENT);
  const forgetSpent = () => {
    spent.clear();
    spentSong = null;
  };
  // The section whose planned next's spoken cue has fired (followPlannedJump, callAhead), until the playhead
  // leaves it, moves back inside it, or the leader's command replaces the plan. Null while none has.
  let plannedCued: SectionAddress | null = null;

  // Each locator's name as Live's last cue-points read the controller took gave it, flags and all, by cue index, which
  // Edit mode's rename keeps every other part of (setlist-controller#61).
  let locatorNames: string[] = [];
  // Whether a set-skip waits for the cue-points read that aims its rename, or the rename sent for the read after it,
  // which askedSkip tells apart. One rename at a time: the last active section's protection reads the set held, so a
  // second rename before the read would judge an old set. The next read, or a lost Live, ends the wait; the set poll
  // reads again while Live is stopped.
  let renameWaiting = false;
  let askedSkip: { name: string; time: number; skip: boolean } | null = null;

  // The bar a seek, or a step from Timeline view, parked the playhead on while Live is stopped, and the
  // start of the section that holds it, or a step's End itself, where the jump moved Live's start marker.
  // Live never plays from a beat set while stopped, so the server holds the bar itself, shows it as the
  // playhead on every page, and Play starts Live from it (setlist-controller-archive#619). Live's report of a landing
  // keeps it: the start of any section a seek or step since the bar was first parked jumped to, since
  // Live may report an earlier landing after a later one, and the bar itself. Any other report while
  // stopped is a move by hand at the laptop, which forgets it. Null while nothing is parked.
  // jumpedAt is the clock time of its jump, and landed whether Live has reported the playhead on its start
  // since, which Play waits for (holdPlay).
  let parked: { beat: number; start: number; landings: number[]; jumpedAt: number; landed: boolean } | null = null;
  const park = (beat: number, start: number, landings: number[]) => {
    parked = { beat, start, landings: [...landings, start], jumpedAt: clock.now(), landed: false };
  };
  // How far on a report after Live's stop may still be the end of the playback before it, whether Live
  // sends that report before its stop's or after, an order not yet measured: the playhead as last reported
  // before the stop, and on from it by the late window, which holds more than one listener interval. Such a
  // report keeps a bar parked since the stop (setlist-controller#79). Null while Live plays, and from the
  // first report anywhere else, which is a move made since the stop.
  let stopTail: number | null = null;
  // The playhead the pages see: the parked bar while there is one, and Live's position otherwise.
  const shown = () => parked?.beat ?? position;

  const now = (at: number | null) => nowPlaying(set, at, signature, spentIn);
  // The song Play from start last jumped to, until the playhead enters it or another jump replaces it.
  let startedSong: number | null = null;
  // Whether the leader pressed Fade out after that Play from start.
  let fadedSinceStart = false;
  // The playhead at `at`, in that section, brings the music back: a song's Count Off says how long it
  // has left at Live's tempo, and the first locator of a song with no Count Off says 0, as does the
  // section Play from start begins it on (songTop). Any other section says nothing.
  const comesBack = (address: SectionAddress, at: number, fromStart: boolean) => {
    const song = set?.songs.find((candidate) => candidate.number === address.song);
    const section = song?.sections[address.section];
    if (!song || !section) return;
    if (section.name === COUNT_OFF && section.end !== null) countOff(((section.end - at) * 60_000) / tempo);
    else if (!hasCountOff(song) && (address.section === 0 || (fromStart && address.section === songTop(song)))) countOff(0);
  };
  // A report that moves the playhead into a song's Count Off, from another song or by Play from
  // start, brings the music back, and so does Play from start's jump back to the start of the section
  // that plays, `landing`, unless a Fade out came after the press. Any other jump inside the song that
  // plays leaves it as it is, and so does a report on the brace end of a loop that is going round (onBraceEnd), which never leaves the looped
  // section: the report after it is judged against the section from before it, kept in wrapFrom. A
  // held count-in sent its own word for the whole count, so a count that starts inside a Count Off,
  // reached from another song, sends no second, shorter one that would restart the fade in.
  const enteredCountOff = (before: NowPlaying | null, after: NowPlaying | null, at: number, landing: boolean) => {
    if (!after || countIn) return;
    const fromStart = startedSong === after.song;
    if (sameSection(before, after) && !(fromStart && landing && !fadedSinceStart)) return;
    if (before?.song === after.song && !fromStart) return;
    startedSong = null;
    comesBack(after, at, fromStart);
  };
  // The section the playhead was in before a report on the brace end, until the next report, which is
  // judged against it. Null while no such report is the last one; `from` is null when one is and the
  // playhead was in no section before it, as in the gap between two songs (cues.ts keeps `now: null`).
  let wrapFrom: { from: NowPlaying | null } | null = null;
  // Whether a report at `at` is Live's loop going round: playing, with Live's reported loop on and the
  // playhead on its brace end, as reachedEnd reads Live's loop too. A report there may sit in the
  // section that starts on the brace end, as the next song's Count Off does in an overlap, but Live
  // wraps there and never plays into it. A waiting jump landing there is a landing, not a wrap, as in
  // the cue module (cues.ts onBraceEnd).
  const onBraceEnd = (at: number) => {
    if (!playing || !liveLoop.on || liveLoop.length <= 0 || !near(at, liveLoop.start + liveLoop.length)) return false;
    const lands = waitingJump !== null && position !== at && (waitingJump.section === 'end' || sameSection(now(at), waitingJump));
    return !lands;
  };
  // Song time counts quarter notes, so a bar of n/d holds n * 4 / d beats.
  const barLength = () => (signature.numerator * 4) / signature.denominator;
  // The song whose meter Live's signature is with the playhead there: the song it sits in, or none
  // in a song's Pad or Pad Out, where the set builder starts the next song's meter.
  const meterSong = (playhead: number | null) => {
    const at = now(playhead);
    return !at || isPad(sectionAt(set, at)?.name ?? '') ? null : at.song;
  };
  // Takes Live's signature as the song's meter, once Live has reported both its parts. Whether a
  // meter arrived or changed.
  const takeMeter = (song: number | null) => {
    if (song === null || !reported.numerator || !reported.denominator || meters.get(song) === barLength()) return false;
    meters = new Map(meters).set(song, barLength());
    return true;
  };
  // Holds the song's meter, in place of any song's waiting, until Live's reports for the move settle:
  // the next report of Live's that does not come with a move or a start commits it, and so does
  // METER_SETTLE_MS on the clock with none, so a song never takes the song before's meter, or half of
  // its own (setlist-controller#304). Live reports the signature only when it changes, so it goes to
  // the song at the playhead on each report of the playhead too, and a song entered from one of the
  // same meter is still read.
  const settleMeter = (song: number | null) => {
    dropMeter();
    settlingSong = song;
    if (song === null) return;
    stopSettle = clock.every(METER_SETTLE_MS, () => {
      if (commitMeter()) onChange(snapshot());
    });
  };
  // Takes the waiting song's meter. Whether a meter arrived or changed.
  const commitMeter = () => {
    const song = settlingSong;
    dropMeter();
    return takeMeter(song);
  };
  const dropMeter = () => {
    stopSettle?.();
    stopSettle = null;
    settlingSong = null;
    settlingCarried = false;
  };
  // Where the playhead is for the meter a signature report gives. While Live plays, it reports the
  // next song's signature before the first position past the change, with the last position it
  // reported still inside the song it leaves (setlist-controller#284), so the playhead is that report
  // carried on at the tempo Live had then: Live reports the next song's tempo first, which would carry
  // it short of a change into a slower song. That carried playhead can fall a hair short of the
  // change, so the position report Live sends next chooses the song in its place, and it stands only
  // when none comes before the meter settles. Stopped, or with no report, it is the last report. While
  // a jump waits on a bar line it is nowhere: Live moves the playhead to the target there, not on past
  // it, and the landing's report gives the target its signature, as every report of the playhead does.
  const signaturePlayhead = () => {
    if (waitingJump !== null && barLine !== null) return null;
    return playing && anchor ? anchor.position + ((clock.now() - anchor.at) * anchor.tempo) / 60_000 : position;
  };
  // How far before a bar line, in beats at Live's tempo, a tap may reach Live after it.
  const lateWindow = () => (LATE_TAP_MS * tempo) / 60000;
  const snapshot = (): PlaybackState => ({
    live,
    set,
    playing,
    position: shown(),
    now: now(shown()),
    jump: waitingJump,
    ...jumpBars(),
    countIn: countIn !== null,
    ...countInBeats(),
    ...countInNext(),
    ...jumpsMade(),
    ...(waitingJump && waitingSpend && { jumpMakes: waitingSpend }),
    ...passesLeft(),
    starting: startSent(),
    ...(renameWaiting && { renaming: true as const }),
    endToggles,
    loop: withPassesLeft(loop(liveLoop)),
    safeMode,
    metronome,
  });

  // Whether Safe Mode refuses this command while Live plays: any jump or Play from start aimed at
  // another song is blocked while safeMode is true and Live is playing, and so is a Previous or Next
  // from Timeline view or the pedal that would cross into another song. A held count-in keeps Previous and Next
  // inside its song, so they are never refused then. Play from start after a Stop whose report has
  // not arrived yet starts Live from stopped rather than jumping while playing, so it is not guarded.
  // Whatever Safe Mode, a Count in is refused unless Live is stopped with no start on its way, as Play
  // is: a second start's jump could reach a Live that plays by then (setlist-controller#167,
  // setlist-controller#175). A stop sent but not yet reported counts as playing still, since its report
  // would end the count-in at once. A held count-in refuses one too, before its start goes: a second
  // start could go on the first jump's report while its own jump is still in Live's tick.
  const refuses = (command: Command): boolean => {
    if (command.kind === 'count-in') return playing || countIn !== null || startSent();
    if (!safeMode || !playing) return false;
    const song = activeSong(countIn !== null, waitingJump, now(shown()));
    if (command.kind === 'jump') return command.song !== song;
    if (command.kind === 'play-from-start') return liveRuns() && command.song !== song;
    if ((command.kind === 'next' || command.kind === 'previous') && command.across && !heldCountIn()) {
      const target = set ? stepTarget(set, now(shown()), shown(), command.kind, true) : null;
      return target !== null && target.song !== song;
    }
    return false;
  };

  // The section the song plays after a held count-in's target, by the planned jumps still to make, as the
  // snapshot carries it. Nothing while no count-in is held.
  const countInNext = (): Pick<PlaybackState, 'countInNext'> => {
    const target = countIn && waitingJump;
    const song = target && set?.songs.find((candidate) => candidate.number === target.song);
    if (!target || target.section === 'end' || !song) return {};
    return { countInNext: plannedNext(song.sections, target.section, spentIn(song.number)) };
  };

  // A held count-in's count: the beat Live has reported in it, or its start before the first one, and the beat it lands
  // on, its end or the start of a target inside it that playback enters first. Null while no count-in is held.
  const countLeft = () => {
    if (!countIn || !waitingJump) return null;
    const { time, end } = countIn.count;
    const at = playing && countIn.reached && position !== null ? Math.max(position, time) : time;
    const start = startOf(waitingJump);
    const to = !countIn.sent && start !== undefined && start > at + EPSILON && start < end ? start : end;
    return { from: time, at, to };
  };
  // The count's beats as the snapshot carries them, the start and not the beat playing, so they do not change with every
  // report of the playhead.
  const countInBeats = (): Pick<PlaybackState, 'countInBeats'> => {
    const count = countLeft();
    return count ? { countInBeats: { from: count.at < count.to - EPSILON ? count.from : count.to, to: count.to } } : {};
  };

  // The bars left until the waiting jump lands, as the snapshot carries them, the one playing included. A jump sent to
  // Live lands on barLine, or a bar later for a tap that reached Live too late. One held for its spoken cue lands a bar
  // after the bar line it waits for, or two while that bar line only fires the cue. A loop that wraps on the way changes
  // nothing, since it wraps on the bar line waited for. A count-in lands where its count ends, or on a target moved to a
  // section that starts before that, which playback enters first: all of the count until Live reports a beat of it, in its
  // song's meter, since a stopped Live's playhead and signature say nothing of it. Nothing for a jump that waits for no bar
  // line, and none once a late jump's bar line has passed with the playhead in a target that starts there: Live made it, or
  // playback got there by itself, and the section playing is not what comes next.
  const jumpBars = (): Pick<PlaybackState, 'jumpBars'> => {
    if (!waitingJump || position === null) return {};
    const start = startOf(waitingJump);
    const count = countLeft();
    if (count && !countIn?.sent) {
      return { jumpBars: Math.max(1, Math.ceil((count.to - count.at) / (meters.get(waitingJump.song) ?? barLength()) - EPSILON)) };
    }
    const line = cueWait?.at ?? barLine;
    if (line === null) return {};
    if (!cueWait && position >= line - EPSILON && start !== undefined && start >= line - lateWindow() - EPSILON && inTarget(position)) return {};
    const after = cueWait ? (cueWait.fired ? 1 : 2) : 0;
    return { jumpBars: Math.max(1, Math.ceil((line - position) / barLength() - EPSILON) + after) };
  };

  // The planned jumps made in this play of the song, as the snapshot carries them. Nothing while none is.
  const jumpsMade = (): Pick<PlaybackState, 'jumpsMade'> => {
    const song = spentSong;
    return song === null || spent.size === 0 ? {} : { jumpsMade: [...spent].map((section) => ({ song, section })) };
  };

  // Whether a count-in holds its target, which Previous and Next move inside its song.
  const heldCountIn = () => countIn !== null && waitingJump !== null && waitingJump.section !== 'end';

  // Jumps where Previous or Next goes from the section the pages show (section-step.ts), the parked bar's
  // before Live reports its landing (setlist-controller#93, setlist-controller#206): Next inside the song
  // to the planned next, which the snapshot shows as Next. Next to a planned jump's target makes that
  // jump, so it is spent once it lands, which jumpTo and cueJump carry as spendOnLanding. A step to a
  // section gets its spoken cue as a tap does (cueJump). A step that goes nowhere is ignored, and so
  // is one to a section or End the set does not have. A step from Timeline view, `across`, made while
  // Live is stopped with nothing on its way, parks at the start of its target section, or on the End, as
  // a seek does, so Play starts there; a bare step, and one from the foot pedal, leaves Play to
  // resume from the stop point (setlist-controller#13).
  const step = ({ kind: direction, across, pedal }: Extract<Command, { kind: 'next' | 'previous' }>) => {
    const current = now(shown());
    const target = set ? stepTarget(set, current, shown(), direction, across === true) : null;
    if (!target) return false;
    const parks = across && !pedal && !playing && !stopSent() && !startSent() && !countIn;
    const landings = parked?.landings ?? [];
    if (target.section !== 'end') {
      const section = sectionAt(set, target);
      if (!section) return false;
      let spendOnLanding: SectionAddress | null = null;
      if (direction === 'next' && current && current.song === target.song && current.next === target.section) {
        const song = set?.songs.find((candidate) => candidate.number === current.song);
        if (song?.sections[current.section]?.jump === target.section) spendOnLanding = { song: current.song, section: current.section };
      }
      const address = { song: target.song, section: target.section };
      if (cueJump(address, section, null, spendOnLanding)) return true;
      jumpTo(address, section, waitingJump, leavesFileOrder(address), spendOnLanding);
      if (parks) park(section.time, section.time, landings);
      return true;
    }
    // The jump to End, where the end toggle decides, waits as a jump to a section does, and replaces
    // any that waited, as in Live.
    const song = set?.songs.find((candidate) => candidate.number === target.song);
    if (!song || song.endCue === null || song.end === null) return false;
    jumpTo(target, { cue: song.endCue, time: song.end });
    if (parks) park(song.end, song.end, landings);
    return true;
  };

  // Live's loop with the passes a counted planned loop still plays after this one, while its count
  // runs and Live's brace is on its section. Any other loop shows as Live has it.
  const withPassesLeft = (shown: Loop | null): Loop | null => {
    if (!shown || !visit?.counting || !sameSection(shown.section, visit.section)) return shown;
    const passes = sectionAt(set, visit.section)?.plannedLoop?.passes ?? null;
    return passes === null || passes - visit.pass < 1 ? shown : { ...shown, left: passes - visit.pass };
  };

  // The passes the planned loop of the section playing still has to come, as the snapshot carries them: by its visit
  // while its count runs, and all but the first with no visit yet, as for a stopped playhead (followPlannedLoop).
  const passesLeft = (): Pick<PlaybackState, 'passesLeft'> => {
    const here = now(shown());
    const section = here && sectionAt(set, here);
    if (!section?.plannedLoop || section.end === null) return {};
    const visited = visit !== null && sameSection(here, visit.section) ? visit : null;
    if (visited && !(visited.counting && sameSection(intended()?.section, visited.section))) return {};
    const { passes } = section.plannedLoop;
    if (passes === null) return { passesLeft: 'open' };
    const left = passes - (visited?.pass ?? 1);
    return left > 0 ? { passesLeft: left } : {};
  };

  // The loop while it is on, and the section its brace matches.
  const loop = ({ on, start, length }: { on: boolean; start: number; length: number }): Loop | null => {
    if (!on) return null;
    let section: SectionAddress | null = null;
    for (const song of set?.songs ?? []) {
      const index = song.sections.findIndex(
        (candidate) => candidate.end !== null && near(candidate.time, start) && near(candidate.end, start + length),
      );
      if (index !== -1) section = { song: song.number, section: index };
    }
    return { start, length, section };
  };

  // The loop as the controller's decisions see it: the one asked for while Live has not reported it,
  // and Live's own otherwise. The pages keep to Live's word, so they change only on its report.
  const intended = () => loop(askedLoop ?? liveLoop);

  const loopOn = (start: number, length: number) => {
    ask({ on: true, start, length });
    sendLoopOn(start, length);
  };

  const loopOff = () => {
    if (visit) visit.bracing = false;
    ask({ on: false, start: liveLoop.start, length: liveLoop.length });
    sendLoopOff();
  };

  // Records the loop asked for until Live reports its loop. AbletonOSC takes the loop over UDP, so no
  // report may ever come for a lost one; past LOOP_REPORT_MS the controller goes back to Live's word,
  // or the toggle and every jump would keep deciding on a loop Live never got. The asked-for loop is
  // on no page, so forgetting it publishes nothing.
  const ask = (asked: { on: boolean; start: number; length: number }) => {
    forgetAskedLoop();
    askedLoop = asked;
    stopLoopTimer = clock.every(LOOP_REPORT_MS, () => {
      forgetAskedLoop();
      checkBrace();
    });
  };

  // With the planned loop's own brace asked for, and Live's word on it in or its time for one up, sends
  // a brace Live does not have again, while the playhead is in the section, no jump out of it waits, and
  // the section's end is far enough for Live to take it in time (setlist-controller#186).
  const checkBrace = () => {
    if (!visit?.bracing) return;
    const section = sectionAt(set, visit.section);
    const braced = sameSection(intended()?.section, visit.section);
    const leaves = waitingJump !== null && !sameSection(waitingJump, visit.section);
    if (braced || leaves || !section || section.end === null || position === null || position >= section.end - lateWindow()) {
      visit.bracing = false;
      return;
    }
    loopOn(section.time, section.end - section.time);
  };

  const forgetAskedLoop = () => {
    stopLoopTimer?.();
    stopLoopTimer = null;
    askedLoop = null;
  };

  // Records a start or a stop sent to Live until Live reports it, or its time to is up. That timer fires
  // outside fromLive and command, so it publishes a start's end itself; a stop on its way is on no page.
  const awaitReport = (kind: 'start' | 'stop', song: number | null = null) => {
    const message = {
      kind,
      song,
      cancel: clock.every(LOOP_REPORT_MS, () => {
        forget((other) => other === message);
        if (kind === 'start') onChange(snapshot());
      }),
    };
    unreported.push(message);
  };

  const forget = (which: (message: (typeof unreported)[number]) => boolean) => {
    for (const message of unreported) if (which(message)) message.cancel();
    unreported = unreported.filter((message) => !which(message));
  };

  // Live's report that it started or stopped answers the oldest message of that kind, any others of it
  // right behind, which change nothing in Live, and every message before it, which Live took first. The
  // ones after it still wait for reports of their own. A report no message asked for is the laptop's.
  const settleReport = (kind: 'start' | 'stop') => {
    let last = unreported.findIndex((message) => message.kind === kind);
    if (last === -1) return;
    while (unreported[last + 1]?.kind === kind) last += 1;
    const answered = unreported.slice(0, last + 1);
    forget((message) => answered.includes(message));
  };

  // A call Live has not started goes too: what Live does with a waiting clip on a stop is not known.
  const askStop = () => {
    takeBackCall();
    awaitReport('stop');
    stopPlaying();
  };

  const startFromStopped = (start: () => void, song: number | null = null) => {
    if (metronomeDue) {
      setMetronome(true);
      metronomeDue = false;
    }
    start();
    awaitReport('start', song);
  };

  // Plays from the parked bar: the seek's or step's jump moved Live's start marker to its section's start,
  // so start_playing plays from there, and a set of the playhead straight after it, with nothing in
  // between, moves the start to the bar (setlist-controller-archive#619). The playhead is the bar from
  // here, so the start's report is a start mid-section, and a later Stop then Play resumes through
  // continue_playing again.
  const playParked = () => {
    cancelHeldPlay();
    if (!parked) return;
    const { beat, start } = parked;
    parked = null;
    startFromStopped(() => {
      startPlaying();
      if (beat > start + EPSILON) setSongTime(beat);
    });
    position = beat;
    if (waitingJump) clearJump();
  };

  // Holds a Play from a parked bar while its jump may still be in Live's tick, since Live may lose the set
  // of the playhead sent in the tick of a jump and play from the section's start (abletonosc.ts
  // setSongTime, setlist-controller#77), as a count-in's start waits: until Live reports the landing, or
  // COUNT_IN_LANDING_MS after the jump. A bar on the section's start needs no set, so it waits for nothing.
  // Whether it holds. The timer fires outside fromLive and command, so it publishes the change itself.
  const holdPlay = () => {
    if (!parked || parked.landed || parked.beat <= parked.start + EPSILON) return false;
    const left = COUNT_IN_LANDING_MS - (clock.now() - parked.jumpedAt);
    if (left <= 0) return false;
    heldPlay = clock.every(left, () => {
      playParked();
      onChange(snapshot());
    });
    return true;
  };

  // Parks the stopped playhead on that beat of the section, for a seek, or on its start once the section
  // that held the bar is skipped.
  const parkOn = (beat: number, section: Section) => {
    clearJump();
    startedSong = null;
    // Live's set leaves the loop on, so a bar outside the brace turns it off.
    const current = intended();
    if (current && (beat < current.start - EPSILON || beat >= current.start + current.length - EPSILON)) loopOff();
    jump(section.cue);
    park(beat, section.time, parked?.landings ?? []);
  };

  // Moves the parked bar out of the section at that address, skipped since the bar was parked there.
  const leaveSkipped = (address: SectionAddress) => {
    const song = set?.songs.find((candidate) => candidate.number === address.song);
    const target = song && sectionAfterSkip(song, address.section);
    const section = song && typeof target === 'number' ? song.sections[target] : undefined;
    if (section) parkOn(section.time, section);
  };

  const cancelHeldPlay = () => {
    heldPlay?.();
    heldPlay = null;
  };

  // Whether the playhead is on a song's End: on it, or less than a bar past it, as a late report of the
  // playhead may be.
  const onEnd = (song: Song | null | undefined, at: number) =>
    !!song && song.end !== null && at >= song.end - EPSILON && at < song.end + barLength();

  // Whether the playhead is where the waiting jump goes: in its section, or on its song's End.
  const inTarget = (at: number | null) => {
    if (!waitingJump || at === null) return false;
    if (waitingJump.section !== 'end') return sameSection(now(at), waitingJump);
    const { song } = waitingJump;
    return onEnd(set?.songs.find((candidate) => candidate.number === song), at);
  };

  // The count-in jumps a stopped Live to the locator of the section that holds the count's start, then
  // starts it and moves the playhead to the count's start together, so until the count-in sends a jump
  // to its target, every report while Live plays is in the count, or on that locator, the landing,
  // where start_playing plays from before the set moves Live on. A report anywhere else while Live
  // plays is proof a move was lost, as a UDP datagram may be: a lost set leaves Live playing on from
  // the landing, and a lost jump leaves it playing from its old start marker, so the count-in ends
  // there. A report while stopped is no proof: it is the jump's move, or a move Live made before the
  // press, a tap's report still on its way. Once a report has put the playhead in the count, the move
  // was made, and a report in the bar after it, outside a target the leader moved the count-in to, is
  // Live playing out of the count with no report in its last bar: the count-in holds, and sendCountIn
  // sends its jump late. A report on the landing is no proof there either: Live may report the start's
  // landing after the set's beat, an order not seen on real Live, and a playhead moved there by hand
  // plays on past it, which the next report shows (setlist-controller#171). A report anywhere else but
  // the target is the playhead moved away, and the count-in ends.
  // The stopped lost timer must never clear a count-in that is counting, and a stopped Live sends no
  // report, so startWait ends a count-in whose start Live never reported.
  const countLost = (after: number) => {
    if (!countIn || countIn.sent) return false;
    const { time, end } = countIn.count;
    if (after >= time - EPSILON && after < end - EPSILON) {
      countIn.reached = true;
      return false;
    }
    if (!playing) return false;
    if (near(after, countIn.landing)) return false;
    if (!countIn.reached) return true;
    return !inTarget(after) && (after < time - EPSILON || after >= end + barLength() - EPSILON);
  };

  // Live sends nothing back for a jump, so the playhead tells when it has happened: it is in the
  // target section now, and it either moved backwards, or reached the last bar line Live may jump on
  // from outside the target or from before that bar line. A jump to the section already playing never
  // leaves it, and lands on its start, which is the backwards move. Playback moving forward short of
  // that bar line is only playback, even when it enters the target on its own, as a section on a
  // pickup does, or as the section starting on the bar line does after a late tap. A late tap to that
  // section which Live made in time looks like playing on, so its mark stays up one more bar. A jump to
  // End lands on any report on that End, by playback or by Live's jump, since End is a single point
  // and getting there is all the leader asked for. A count-in whose jump to the target is not yet sent
  // lands only by playback, with Live playing, once it has reached its count, on a report that
  // enters the target from outside it. A report while Live is stopped is a move Live made before the
  // press, a tap's report still on its way, even one that moves the playhead backwards into the target.
  const landed = (before: number | null, after: number) => {
    if (!waitingJump || !inTarget(after)) return false;
    // A jump held for its spoken cue has not gone to Live, so the playhead reaching its target, as a
    // loop wrapping back into it does, is playback alone.
    if (cueWait) return false;
    if (waitingJump.section === 'end') return true;
    if (countIn && !countIn.sent) return playing && countIn.reached && !inTarget(before);
    if (before !== null && after < before) return true;
    if (barLine === null) return !inTarget(before);
    const last = lateBarLine ?? barLine;
    if (after < last - EPSILON) return false;
    return !inTarget(before) || (before !== null && before < last - EPSILON);
  };

  // Whether a report is in the first bar of a target a late jump replaced (replaced).
  const inReplaced = (after: number) => !!replaced?.starts.some((start) => after >= start - EPSILON && after < start + barLength() - EPSILON);

  // Live sends nothing back for a jump, and AbletonOSC takes it over UDP, so a lost datagram is a
  // jump Live never makes. While playing, Live makes a jump on barLine, or on the bar line after for a
  // late tap. A report outside the target past that later bar line is proof the jump did not happen.
  // It counts from barLine, not lateBarLine, since for a late tap lateBarLine already is the bar
  // after. A report on a bar line itself may come while Live is jumping, so it is no proof.
  // Playback onto a song's End past barLine is proof too, a bar sooner, since a stop at End must come
  // within a bar of it: a jump tapped in the song's last bar then stops there, and so does a late tap
  // to End's bar line, which Live might still have made a bar later. A report on End when End is
  // barLine, or on an End off the bar grid before barLine, is no proof yet, since the jump may still
  // come; heldEnd keeps that End for the reports after it. A jump to End is never lost on its own End,
  // where it lands.
  // A late jump, a count-in's late change included, is no proof lost in the first bar of a target it
  // replaced, where Live may still be on its way to the new one (replaced). On a song set to stop at
  // End, the End proof comes first, since that stop must come within a bar of End whatever Live may be
  // on its way to, even when an old target starts on that End, as the next song's Count Off does in an
  // overlap.
  const lost = (after: number, end: Song | null) => {
    if (!waitingJump || barLine === null) return false;
    if (inTarget(after)) return false;
    if (after >= barLine + EPSILON && end !== null && endToggles[end.number] === 'stop') return true;
    if (inReplaced(after)) return false;
    if (after >= barLine + barLength() + EPSILON) return true;
    return after >= barLine + EPSILON && end !== null;
  };

  // A loop never carries to a different section, so a jump anywhere but the looped section turns
  // Live's loop off first. A jump to the looped section itself, a restart, keeps it. A loop asked for
  // and not yet reported counts, or Live would get the jump with its brace still on.
  const leaveLoopFor = (address: JumpTarget | null) => {
    const current = intended();
    if (current && (!address || !sameSection(current.section, address))) loopOff();
  };

  // The beat a jump target starts on: its section's start, or for a song's End, the End itself.
  // Undefined when the set has no such section, or the song no End.
  const startOf = (address: JumpTarget) => {
    if (address.section !== 'end') return sectionAt(set, address)?.time;
    return set?.songs.find((song) => song.number === address.song)?.end ?? undefined;
  };

  // The beat Live's bars run from at `at`. Live starts a new bar on each time-signature marker, and the
  // set builder writes one at each song's handoff, in the next song's meter, then whole bars of it up to
  // that song's first locator (timeline.ts placeSongs, write-set.ts stitch), so the bars are not on a
  // grid from beat 0. In a song they run from its first locator; in a Pad or a Pad Out from its own
  // start, a handoff; between songs from the song before up to its handoff, the first of its bar lines
  // at or after its End, then from the song after. A meter change inside a song starts a bar too, which
  // this does not follow, as the controller keeps one meter per song.
  const barsFrom = (at: number) => {
    const here = now(at);
    const songs = set?.songs ?? [];
    if (here) {
      const song = songs.find((candidate) => candidate.number === here.song);
      const section = song?.sections[here.section];
      return section && isPad(section.name) ? section.time : (song?.sections[0]?.time ?? 0);
    }
    const starts = songs.flatMap((song) => (song.sections[0] ? [{ song, from: song.sections[0].time }] : [])).sort((a, b) => a.from - b.from);
    const previous = starts.findLast(({ from }) => from <= at + EPSILON);
    const next = starts.find(({ from }) => from > at + EPSILON);
    if (previous && previous.song.end !== null) {
      const bar = meters.get(previous.song.number) ?? barLength();
      const handoff = previous.from + Math.ceil((previous.song.end - previous.from - EPSILON) / bar) * bar;
      if (at + EPSILON < handoff || !next) return previous.from;
    }
    return next?.from ?? previous?.from ?? 0;
  };
  // The first bar line after the playhead, as Live makes a jump and starts a fired clip on.
  const nextBarLine = (at: number) => {
    const from = barsFrom(at);
    return from + (Math.floor((at + EPSILON - from) / barLength()) + 1) * barLength();
  };

  // Fires the spoken cue of that section, in that slot, in place of any call Live has not started.
  const fireCall = (track: number, slot: number, target: SectionAddress, reason: Call['reason']) => {
    fireCue(track, slot);
    if (position !== null) waitingCall = { target, track, at: nextBarLine(position), reason };
  };
  // Takes back the call Live has not started, if any, so Live never plays it. The window it fired in
  // may fire one again.
  const takeBackCall = () => {
    if (!waitingCall) return;
    stopCue(waitingCall.track);
    if (waitingCall.reason.kind === 'pass') passCued = null;
    if (waitingCall.reason.kind === 'plan') plannedCued = null;
    waitingCall = null;
  };
  // A report of the playhead past the bar line the waiting call starts on, or back from where it was,
  // which a landing or a wrap makes on that bar line: Live has started the call, which nothing takes
  // back. A call that went with a late jump (cueJump) waits on while that jump does, since Live took both
  // after the bar line.
  const followCall = (before: number | null, after: number) => {
    const movedBack = before !== null && after < before - EPSILON;
    if (playingCall && (movedBack || after >= playingCall.at + barLength() - EPSILON)) playingCall = null;
    if (!waitingCall || (!movedBack && after < waitingCall.at - EPSILON)) return;
    if (waitingCall.reason.kind === 'over' && waitingJump && lateBarLine !== barLine) {
      waitingCall = { ...waitingCall, at: nextBarLine(after) };
      return;
    }
    if (!movedBack) playingCall = { target: waitingCall.target, at: waitingCall.at };
    waitingCall = null;
  };
  // Whether what the waiting call calls still comes next: the jump that waits goes to its section, or,
  // with none waiting, the loop still braces the section for a pass's call. For a planned one's, the
  // section it is planned from plays, or comes next and is one bar long (callAhead), and still plays it
  // next. A jump to a longer one, as a restart, takes the call back, for its window to fire it again.
  const callHolds = ({ target, reason }: Call) => {
    if (waitingJump && sameSection(waitingJump, target)) return true;
    if (reason.kind === 'plan') {
      const leaving = plannedLeave(reason.from);
      const plays = waitingJump === null && sameSection(now(position), reason.from);
      const ahead = !!leaving && oneBar(leaving.section) && sameSection(comesNext(position)?.address, reason.from);
      return (plays || ahead) && leaving?.next === target.section;
    }
    return waitingJump === null && reason.kind === 'pass' && sameSection(intended()?.section, target);
  };
  // Runs after every report of Live's and every command, as syncGuide does, so whatever ended the jump,
  // the loop or the plan, the call for it goes with it.
  const syncCall = () => {
    if (waitingCall && !callHolds(waitingCall)) takeBackCall();
    // A planned next's call that still waits keeps its mark (plannedCued), which a command clears, and so
    // does a report before the section of a call fired ahead. Else the section would fire it again.
    if (waitingCall?.reason.kind === 'plan') plannedCued = waitingCall.reason.from;
  };

  // The playhead now, for a press: its last report, carried on at Live's tempo, since Live may be past a
  // bar line it has not reported yet, and then makes the jump a bar later, from the section after that bar
  // line (setlist-controller#124). A report comes from Live a moment after the playhead was there, so
  // this never runs ahead of Live at a steady tempo. The last report alone stands while stopped, once it is
  // older than the late window, since Live then sends none, and while a jump that has gone to Live waits,
  // whose landing the time does not show, or a loop asked for that Live has not reported, since it may or
  // may not have wrapped.
  const pressedAt = () => {
    if (!playing || position === null || !anchor || askedLoop || (waitingJump !== null && barLine !== null)) return position;
    const passed = clock.now() - anchor.at;
    if (passed > LATE_TAP_MS) return position;
    const at = position + (passed * tempo) / 60_000;
    const current = intended();
    const end = current && current.length > 0 ? current.start + current.length : Infinity;
    if (current && position < end - EPSILON && at >= end) return current.start + (at - end);
    // Past the End of a song set to stop there, the next report stops Live, whatever the press asks for, so
    // the press is judged before that End, or a lost jump would leave the stop waiting too long.
    const last = position;
    const stops = set?.songs.some((song) => song.end !== null && endToggles[song.number] === 'stop' && last < song.end - EPSILON && at >= song.end - EPSILON);
    return stops ? last : at;
  };

  // Asks Live to jump, and records the jump as waiting until the playhead shows it has landed.
  // A jump the leader asks for ends a count-in; the count-in's own jump to its target keeps it.
  // A late jump keeps the target of the waiting jump it replaces, old, in replaced, beside the starts
  // already gathered on the same bar line. A count-in's change passes old in, since it moves
  // waitingJump first. A press is judged against the file order as it is asked for; the jump a held
  // call sends for the target already waiting passes the judgement made at its press. A count-in's
  // jump is judged as it goes (sendTarget), from the count Live is playing. A late jump that replaces one
  // to another start leaves the file order too until a report past the bar line shows which one Live made
  // (judgeReplaced), since Live may be in the old target by then (setlist-controller#124).
  const jumpTo = (
    address: JumpTarget,
    target: { cue: number; time: number },
    old: JumpTarget | null = waitingJump,
    leaves = leavesFileOrder(address),
    spendOnLanding: SectionAddress | null = null,
  ) => {
    cueWait = null;
    const from = pressedAt();
    const oldBarLine = barLine;
    startedSong = null;
    countIn = null;
    parked = null;
    cancelLandingWait();
    leaveLoopFor(address);
    jump(target.cue);
    if (!playing && position !== null && Math.abs(position - target.time) < EPSILON) {
      if (spendOnLanding) spend(spendOnLanding.song, spendOnLanding.section);
      clearJump();
      return;
    }
    // A new jump replaces the waiting one, as it does in Live, and its timer with it.
    cancelLostTimer();
    heldEnd = null;
    waitingCalled = (waitingJump !== null && oldBarLine !== null && waitingCalled) || sameSection(waitingCall?.target, address);
    waitingJump = address;
    waitingLeaves = leaves;
    waitingSpend = spendOnLanding;
    // While playing, Live jumps on the next bar line.
    barLine = playing && from !== null ? nextBarLine(from) : null;
    if (barLine === null) startLostTimer(address);
    // A tap within LATE_TAP_MS of the bar line may reach Live after it, so Live may make the jump on
    // either bar line.
    const late = barLine !== null && from !== null && barLine - from <= lateWindow();
    const oldStart = old && oldBarLine !== null ? startOf(old) : undefined;
    const gathered = late && replaced?.barLine === barLine ? replaced.starts : [];
    const starts = oldStart === undefined ? [] : [...gathered, oldStart];
    replaced = late && barLine !== null && starts.length > 0 ? { barLine, starts, leaves } : null;
    if (starts.some((start) => late && !near(start, target.time))) waitingLeaves = true;
    if (!late || barLine === null) {
      lateBarLine = barLine;
      return;
    }
    // A jump made in time must still have the playhead in the target at the bar line after, or the
    // mark never clears. A target over by then, as a one-bar Tag before End is, or a Turn shorter
    // than a bar, counts from barLine as a tap well before it does. That holds for a target that
    // starts a hair before barLine or on a pickup too, since Live's jump back to its start is shorter
    // than the late window and seldom shows as a backward move. When Live gets such a tap late, the
    // mark clears a bar before Live jumps, which leaves only the page early; a later bar line would
    // leave the mark up for good and hold the stop at End. A target that starts earlier than the late
    // window before barLine, as the section playing does on a restart, shows Live's jump as a backward
    // move, so it keeps the later bar line even when it ends by then.
    const next = barLine + barLength();
    const forwardShort =
      target.time >= barLine - lateWindow() - EPSILON && target.time < next - EPSILON && !sameSection(now(next), address);
    lateBarLine = forwardShort ? barLine : next;
  };

  // A report past the bar line outside every old target a late jump replaced: Live made none of them, so
  // the late jump leaves the file order only if it does so by itself.
  const judgeReplaced = (before: number | null, after: number) => {
    if (!waitingJump || !replaced) return;
    const past = after >= replaced.barLine - EPSILON || (before !== null && after < before - EPSILON);
    if (past && !inReplaced(after)) waitingLeaves = replaced.leaves;
  };

  // While stopped, no report of the playhead comes for a jump Live never made, so a timer clears it.
  // It fires outside fromLive and command, so it publishes the change itself. It clears only the jump
  // it was started for, so it never clears a newer one.
  const startLostTimer = (address: JumpTarget) => {
    stopLostTimer = clock.every(LOST_WHILE_STOPPED_MS, () => {
      cancelLostTimer();
      if (waitingJump !== address) return;
      clearJump();
      onChange(snapshot());
    });
  };

  const cancelLostTimer = () => {
    stopLostTimer?.();
    stopLostTimer = null;
  };

  // No jump waits any more, so no count-in and no Play is held either, and no jump waits for its spoken cue.
  const clearJump = () => {
    cueWait = null;
    cancelHeldPlay();
    cancelStartWait();
    cancelLandingWait();
    cancelLostTimer();
    countIn = null;
    heldEnd = null;
    waitingJump = null;
    waitingLeaves = false;
    waitingSpend = null;
    barLine = null;
    lateBarLine = null;
    replaced = null;
  };

  // Ends the held count-in once that many ms pass with Live still stopped, in place of any such timer
  // running. It fires outside fromLive and command, so it publishes the change itself.
  const waitForStart = (ms: number) => {
    cancelStartWait();
    startWait = clock.every(ms, () => {
      cancelStartWait();
      if (!countIn || playing) return;
      clearJump();
      onChange(snapshot());
    });
  };

  // Sends the held count-in's start: start_playing and, for a count that does not start on the
  // landing, the set of the playhead to the count's start, with nothing in between, which moves Live
  // into the count (abletonosc.ts setSongTime). The music comes back over the whole count, once: the
  // reports that move the playhead through it say nothing while the count-in is held
  // (enteredCountOff). The count, and the timer that ends a count-in Live never reports starting,
  // run from here, where Live's count begins. Live reports a move's tempo after the move, so into a
  // song at another tempo the timer is set again on that report (retimeStartWait). The fade in is not:
  // none runs here, since a count-in starts from stopped, and a stop ends any fade.
  const startCount = () => {
    cancelLandingWait();
    if (!startWaits(countIn)) return false;
    countIn.started = true;
    const { landing } = countIn;
    const { time: from, end } = countIn.count;
    startFromStopped(() => {
      startPlaying();
      if (from > landing + EPSILON) setSongTime(from);
    });
    const ms = ((end - from) * 60_000) / tempo;
    countOff(ms, true);
    waitForStart(ms);
    countWait = { beats: end - from, since: clock.now() };
    return true;
  };

  // Runs the timer of the count's start to the end of the count at Live's new tempo.
  const retimeStartWait = () => {
    if (!countWait) return;
    const held = countWait;
    waitForStart(Math.max(1, held.since + (held.beats * 60_000) / tempo - clock.now()));
    countWait = held;
  };

  // Sends the held count-in's start once COUNT_IN_LANDING_MS passes with no report of its landing. It
  // fires outside fromLive and command, so it publishes the change itself.
  const waitForLanding = () => {
    cancelLandingWait();
    landingWait = clock.every(COUNT_IN_LANDING_MS, () => {
      if (startCount()) onChange(snapshot());
    });
  };

  // Whether a jump to End made while playing has just landed on the End of a song set to stop there.
  // reachedEnd sees the jump still waiting on that report, so this is where the stop at End comes
  // from. The jump lands on the same report, so a later one cannot stop Live again.
  const landedOnEnd = (after: number) => {
    if (!playing || waitingJump?.section !== 'end' || !inTarget(after)) return false;
    return endToggles[waitingJump.song] === 'stop';
  };

  // The song whose End playback has just carried the playhead to, or null. Only forward playback
  // counts: less than a bar on from the last report, from inside the song to its End or less than a
  // bar past it, as a late report of the playhead may be. A move by hand is a longer move, even onto a
  // next song that starts on End. The End a waiting jump held still counts on the reports after it,
  // once the playhead has left that song.
  const endReached = (before: number | null, after: number): Song | null => {
    if (before === null || !set) return null;
    if (after < before || after - before >= barLength()) return null;
    if (onEnd(heldEnd, after)) return heldEnd;
    const song = set.songs.find((candidate) => {
      const start = candidate.sections[0]?.time;
      return start !== undefined && candidate.end !== null && start <= before + EPSILON && before + EPSILON < candidate.end;
    });
    return song && onEnd(song, after) ? song : null;
  };

  // Whether playback has just carried the playhead to the End of a song set to stop there. A stopped
  // Live needs no stop, and a waiting jump is the leader's choice of what comes next, which a stop
  // would drop. A waiting jump to End stops there through landedOnEnd instead. Live wraps its loop at
  // the brace's end, so while a loop whose brace ends on that End is on, playback never passes End: a
  // report within EPSILON before the wrap, or on the loop end itself, is the loop going round, and a
  // stop would lose it. Only the brace's end counts, whatever its start, since a loop braced by hand
  // across the last two sections wraps at End too.
  // In the count's last bar, with Live playing, the jump to a target the leader moved the count-in to
  // goes to Live through jumpTo, so the bar-line prediction, the late-tap window and the lost-jump proof apply as
  // they do to a tap. With no report in that bar, it goes on the first report in the bar after it, and
  // Live makes it on the bar line after, as it does a late tap. Once it is sent, the count-in waits for
  // the landing like any other jump.
  const sendCountIn = () => {
    if (!countIn || countIn.sent || !playing || position === null) return;
    const { end } = countIn.count;
    if (position < end - barLength() - EPSILON || position >= end + barLength() - EPSILON) return;
    sendTarget();
  };

  // Sends Live the jump to the count-in's target, or a new target's in place of the one sent. The
  // count-in's own first jump never goes while a stop waits: Live takes messages in order, so a jump
  // after the stop would move a stopped Live's playhead out of the count at once. A change to a jump
  // already sent is the leader's, and goes: should the stop reach Live, Live drops the jump it holds,
  // and the change moves the stopped playhead to the new target, as a tap right after the stop's report
  // would. Nor does a first jump go to a target that starts where the count ends, the one the count-in
  // was pressed for, where playback lands with no jump; one already sent to another target is replaced.
  // A change sent late, within LATE_TAP_MS of the bar line, keeps the old target it replaces, which
  // Live may have jumped to by then (replaced).
  const sendTarget = (old: JumpTarget | null = null) => {
    if (!countIn || !waitingJump || (stopSent() && !countIn.sent)) return;
    const target = sectionAt(set, waitingJump);
    if (!target) return;
    const held = countIn;
    if (!held.sent && near(target.time, held.count.end)) return;
    jumpTo(waitingJump, target, old);
    countIn = { ...held, sent: true };
  };

  // Whether a held count-in can land on that section of its song (countInLandsOn).
  const landsOn = (address: SectionAddress) => {
    const song = set?.songs.find((candidate) => candidate.number === address.song);
    return !!song && countInLandsOn(song, address.section);
  };

  // Moves a held count-in's target. A brace anywhere but the new target goes off, as for any jump to
  // another section. The count stays the one Live is playing. Before a jump to an old target was sent,
  // the new one's goes in the count's last bar, at once when the playhead is in it already, and none
  // goes for the target the count ends on; after, it replaces the one Live holds.
  const retarget = (address: SectionAddress) => {
    if (!countIn || !waitingJump || sameSection(waitingJump, address)) return;
    const old = waitingJump;
    leaveLoopFor(address);
    waitingJump = { song: address.song, section: address.section };
    if (countIn.sent) sendTarget(old);
    else sendCountIn();
  };

  // Moves a held count-in's target where Previous or Next goes from it (countInStep), and says whether
  // there was anywhere to go.
  const stepCountIn = (direction: 'next' | 'previous') => {
    const held = waitingJump;
    const song = held && set?.songs.find((candidate) => candidate.number === held.song);
    if (!held || held.section === 'end' || !song) return false;
    const section = countInStep(song, held.section, direction, countInNext().countInNext ?? 'end');
    if (section === null) return false;
    retarget({ song: held.song, section });
    return true;
  };

  // Play from start while Live is stopped: Live jumps at once, and the jump moves its start marker,
  // which start_playing plays from; continue_playing would resume where Live last stopped and ignore
  // the jump (setlist-controller#13). No jump is kept waiting: when the playhead already sits on the
  // locator the song starts on, no position event would come to clear it. The new jump replaces any
  // that waited.
  const startFromTop = (top: SectionAddress, first: Section) => {
    parked = null;
    leaveLoopFor(top);
    jump(first.cue);
    clearJump();
    startFromStopped(startPlaying, top.song);
    // Live starts the song from its top, so the music comes back, the song playing included, and the
    // playhead already on that locator, which no report then moves it into.
    comesBack(top, first.time, true);
  };

  // The slot of the section's spoken cue, when it gets one: Live has a CUES track, the section speaks
  // one (speaksCue), and a clip on the CUES track carries its name (cueClipName). Undefined otherwise,
  // as for a section whose locator was added or renamed in Live after the build, and while the clips'
  // names are not known. Read from the names held, so a tap never waits on Live.
  const cueSlotOf = (address: SectionAddress) => {
    const section = sectionAt(set, address);
    if (typeof cuesTrack !== 'number' || !Array.isArray(clipNames) || !section || !speaksCue(section.name)) return undefined;
    const slot = clipNames.indexOf(cueClipName(address.song, section.name));
    return slot === -1 ? undefined : slot;
  };

  // Whether the section at that address speaks a spoken cue that the CUES track has no clip for, so no
  // call takes the guide's place there. False for a song's End and for a section that speaks none,
  // which keep today's mute.
  const callMissing = (address: JumpTarget | null | undefined) => {
    const section = address ? sectionAt(set, address) : undefined;
    return !!address && !!section && speaksCue(section.name) && !(Array.isArray(clipNames) && clipNames.includes(cueClipName(address.song, section.name)));
  };

  // Whether Live's loop, as the controller's decisions see it, wraps on that bar line: on, and braced
  // to end there.
  const wrapsAt = (beat: number) => {
    const current = intended();
    return !!current && current.length > 0 && near(current.start + current.length, beat);
  };

  // A tap, Next or Previous to that section while Live plays: when its spoken cue plays, the cue fires
  // and the jump waits for it (cueWait), and the function says so. The cue plays for a section that is
  // not the next one in the song file, which the MultiTracks guide calls wrong, and which has a cue
  // (cueSlotOf), with no count-in held and no jump already gone to Live. In place of such a jump the
  // new one goes at once, and the section's own call plays over its first bar (setlist-controller#119),
  // for the next section in the file too when the jump replaced was planned or had a call, which stays
  // once it has started (setlist-controller#142). While a call that has fired waits, the band expects a
  // call on the bar line, so the next section in the file takes its own call in its place too, as it
  // does once the planned call fired for the section playing (planCalled, the plannedCued the command
  // cleared). A tap within LATE_TAP_MS of the bar line fires its cue on the first report past it
  // instead, so the call plays whole in the bar after. Any other jump keeps today's timing, and the two
  // branches below that fire a call in place of the queued one still return false, so the caller sends
  // their jump at once.
  const cueJump = (address: SectionAddress, section: Section, planCalled: SectionAddress | null = null, spendOnLanding: SectionAddress | null = null) => {
    if (!playing || position === null || countIn) return false;
    if (waitingJump !== null && barLine !== null) {
      const over = cueSlotOf(address);
      const called = sameSection(waitingJump, address) || sameSection(playingCall?.target, address);
      const wanted = !called && (waitingCalled || leavesFileOrder(address));
      if (wanted && over !== undefined && typeof cuesTrack === 'number') fireCall(cuesTrack, over, address, { kind: 'over' });
      return false;
    }
    const playingNow = now(position);
    const fileNext = playingNow && playingNow.song === address.song && playingNow.section + 1 === address.section;
    if (fileNext && !cueWait?.fired && !sameSection(planCalled, playingNow)) return false;
    const slot = cueSlotOf(address);
    if (slot === undefined || typeof cuesTrack !== 'number') return false;
    const at = nextBarLine(position);
    // A restart in the last bar of the loop braced on it: the loop wraps into the section on that bar
    // line, so the jump goes at once and lands on the wrap, and the pass call is its call. A held jump
    // would play the section's first bar twice. A call fired for another target would play over the
    // wrap, so the section's own call takes its place, or, with the section's own playing in this last
    // bar already, nothing does (setlist-controller#117).
    if (wrapsAt(at) && sameSection(intended()?.section, address)) {
      const called = playingCall !== null && sameSection(playingCall.target, address) && playingCall.at >= at - barLength() - EPSILON;
      if (cueWait?.fired && called) takeBackCall();
      else if (cueWait?.fired) fireCall(cuesTrack, slot, address, { kind: 'jump' });
      return false;
    }
    // The next section in the file starting before the end of the bar the queued call plays in, on a
    // pickup, on that call's bar line, or inside its bar: playback enters it before a held jump could
    // land, so Live would jump back and play part of it twice. The jump goes at once, as it would with
    // no call waiting, and the section's own call takes the queued one's place, fired at once even for
    // a late tap, so it plays over the section's first bar.
    if (fileNext && section.time < at + barLength() - EPSILON) {
      fireCall(cuesTrack, slot, address, { kind: 'jump' });
      return false;
    }
    startedSong = null;
    cancelLostTimer();
    heldEnd = null;
    replaced = null;
    // A landed jump leaves its bar line behind, and the jump held here has gone to Live on none.
    barLine = null;
    lateBarLine = null;
    // Judged from the last report, as the call above is, so the guide is muted under every call held here.
    waitingLeaves = leavesFileOrder(address, position);
    waitingSpend = spendOnLanding;
    waitingJump = { song: address.song, section: address.section };
    // A late tap keeps a waiting call for its own section, which calls it already. A waiting call for any
    // other section is taken back (syncCall), so it never plays a bar before the tap's own
    // (setlist-controller#118).
    const late = at - position <= lateWindow();
    const fired = !late || sameSection(waitingCall?.target, address);
    cueWait = { target: address, section, slot, track: cuesTrack, at, wraps: wrapsAt(at), fired };
    if (!late) fireCall(cuesTrack, slot, address, { kind: 'jump' });
    return true;
  };

  // A report of the playhead while a jump waits for its spoken cue. The first report past the bar line
  // it waits for, past it or, where Live's loop wraps there, back at the loop's start, fires a late
  // tap's cue, which Live starts on the bar line after, and then waits for that one; for a cue that
  // has fired, it is inside the cue bar, or past it with no report inside, and the jump goes to Live.
  // A report on the brace end itself is the loop going round, not yet past.
  const followCue = (before: number | null, after: number) => {
    if (!cueWait || !playing) return;
    const { at, wraps } = cueWait;
    const past = wraps ? (before !== null && after < before - EPSILON) || after > at + EPSILON : after >= at - EPSILON;
    if (!past) return;
    if (!cueWait.fired) {
      fireCall(cueWait.track, cueWait.slot, cueWait.target, { kind: 'jump' });
      const next = nextBarLine(after);
      cueWait = { ...cueWait, at: next, wraps: wrapsAt(next), fired: true };
      return;
    }
    jumpTo(cueWait.target, cueWait.section, waitingJump, waitingLeaves, waitingSpend);
    waitingCalled = true;
  };

  // A report of the playhead on a loop: while Live plays with the loop the controller sees on, braced
  // on a section, the playhead in it and no jump waiting, the section's spoken cue fires once a pass,
  // on the first report in the bar before the section's last bar and earlier than the late window
  // before that bar's end, so Live plays the call in the last bar and the loop wraps into the section
  // after it. A section of one bar fires from its own start, so the call plays in the pass after. A
  // pass whose window has gone by when the loop goes on gets none. The playhead leaving the window, or
  // the loop wrapping, ends the pass.
  const loopPassCue = (before: number | null, after: number) => {
    const current = intended();
    const looped = current?.section ?? null;
    const section = looped && sectionAt(set, looped);
    if (!playing || waitingJump || !looped || !section || section.end === null || !sameSection(now(after), looped)) {
      passCued = null;
      return;
    }
    const bar = barLength();
    const start = Math.max(section.time, section.end - 2 * bar);
    const inWindow = after >= start - EPSILON && after < start + bar - lateWindow() - EPSILON;
    const wrapped = before !== null && after < before - EPSILON;
    if (!inWindow || wrapped || !sameSection(passCued, looped)) passCued = null;
    // With a stop on its way the pass never plays on, and a call fired now would reach a stopped Live.
    if (!inWindow || passCued || stopSent()) return;
    const slot = cueSlotOf(looped);
    if (slot === undefined || typeof cuesTrack !== 'number') return;
    fireCall(cuesTrack, slot, looped, { kind: 'pass' });
    passCued = looped;
  };

  // Whether a jump to that target leaves the file order, asked for with the playhead at that beat, now
  // (pressedAt) when none is given: it goes anywhere but the section after the one playing in its song,
  // or, for End, from anywhere but the song's last section.
  const leavesFileOrder = (address: JumpTarget, from = pressedAt()) => {
    const here = now(from);
    if (!here || here.song !== address.song) return true;
    const sections = set?.songs.find((song) => song.number === here.song)?.sections.length ?? 0;
    if (address.section === 'end') return here.section + 1 < sections;
    return here.section + 1 !== address.section;
  };
  // Whether the playhead sits inside the loop the controller sees on, its brace's start and end both
  // included, so the report on the brace end and the one after the wrap keep the guide muted on
  // every pass.
  const inLoop = () => {
    const current = intended();
    if (!current || current.length <= 0 || position === null) return false;
    return position >= current.start - EPSILON && position <= current.start + current.length + EPSILON;
  };
  // The start of the cue bar the playhead is on its way to, the last bar of a section whose planned next
  // leaves the file order, which mutes the guide from its downbeat: this section's, or, for a one-bar
  // section playback carries it into next, that one's own start. Null when there is none, or when the call
  // it makes room for has no clip.
  const cueBarStart = () => {
    const here = now(position);
    if (!here || waitingJump || countIn) return null;
    const leaving = plannedLeave(here);
    if (leaving) return mutesFor(leaving) ? leaving.end - barLength() : null;
    if (here.next === 'end' || sameSection(intended()?.section, here)) return null;
    const ahead = plannedLeave({ ...here, section: here.next });
    return ahead && !ahead.section.plannedLoop && mutesFor(ahead) && ahead.end - barLength() <= ahead.section.time + EPSILON ? ahead.section.time : null;
  };
  // Whether the planned jump out of a section goes, and mutes the guide.
  const mutesFor = ({ song, next }: { song: Song; next: number | 'end' }) =>
    next === 'end' ? song.endCue !== null && song.end !== null : !callMissing({ song: song.number, section: next });
  // The bar line Live lands the waiting jump on, which unmutes the guide from its downbeat: null with no
  // jump gone to Live that muted it, for one Live may make on either of two bar lines, and for a target
  // that mutes the guide itself from its first bar, a loop or a one-bar cue bar, where the guide would
  // sound for a moment. The report of the landing decides for those.
  const landingLine = () => {
    if (!waitingJump || !waitingLeaves || barLine === null || lateBarLine !== barLine) return null;
    const { song, section } = waitingJump;
    if (section === 'end') return barLine;
    const target = sectionAt(set, { song, section });
    if (!target || target.plannedLoop || sameSection(intended()?.section, waitingJump)) return null;
    const leaving = plannedLeave({ song, section });
    return leaving && leaving.end - barLength() <= target.time + EPSILON ? null : barLine;
  };
  // Runs after every report of Live's and every command: with the playhead reported close before a bar
  // line where the guide's mute changes, a timer takes the change to that bar line, since the report past
  // it comes up to a tick late (setlist-controller#139, setlist-controller#182). The time runs from the last report at Live's
  // tempo, so each report, and a new tempo, sets it again. A report reaches the controller a moment after
  // the playhead was there, so at a steady tempo the timer never comes before the bar line. The report
  // past the bar line then decides, as with no timer, and a stopped Live ends the wait.
  const followBarLine = () => {
    stopLineTimer?.();
    stopLineTimer = null;
    const line = playing && position !== null && anchor ? (landingLine() ?? cueBarStart()) : null;
    const left = line === null || !anchor ? Infinity : ((line - anchor.position) * 60_000) / tempo;
    if (left <= 0 || left > GUIDE_BAR_LINE_MS) {
      clockedLine = null;
      return;
    }
    if (clockedLine === line) return;
    clockedLine = null;
    // The timer fires outside fromLive and command. The mute is on no page, so it publishes nothing.
    stopLineTimer = clock.every(Math.max(0, left - (clock.now() - anchor!.at)), () => {
      stopLineTimer?.();
      stopLineTimer = null;
      clockedLine = line;
      syncGuide();
    });
  };
  // The mute window: the guide is muted while Live plays, with both a CUES track and a GUIDE track
  // found, and either a jump that leaves the file order waits or a loop plays. A set with no CUES
  // track has no spoken cue to fill the gap, so its guide never mutes, and neither does a jump to or a
  // loop of a section whose call has no clip on the CUES track (callMissing).
  const guideMuted = () => {
    if (live !== 'connected' || !playing || typeof cuesTrack !== 'number' || typeof guideTrack !== 'number') return false;
    // A held count-in whose jump has not gone to Live never leaves it, since playback carries it onto
    // its target in file order.
    const jumpLeaves = waitingJump !== null && waitingLeaves && (clockedLine === null || clockedLine !== landingLine()) && !(countIn && !countIn.sent) && !callMissing(waitingJump);
    const inCueBar = clockedLine !== null && clockedLine === cueBarStart();
    return jumpLeaves || inCueBar || (inLoop() && !callMissing(intended()?.section));
  };
  // Sends the wanted mute to GUIDE when it differs from the one last sent. Runs after every report of
  // Live's and every command, whichever way either returns. While the first read of the CUES track's
  // clip names for the set waits, it waits too, so the mute it sends is judged with the calls known.
  const syncGuide = () => {
    if (typeof guideTrack !== 'number' || (cuesTrack === 'unknown' && clipRead)) return;
    const wanted = guideMuted();
    if (wanted === guideSent) return;
    guideSent = wanted;
    guideTries = 0;
    sendGuide();
  };
  // Sends the mute last wanted, again when Live's answer shows it lost or no answer comes. AbletonOSC
  // takes it over UDP, and a lost unmute would leave the band with no guide until the next mute window.
  // Only the answers to the controller's own messages are checked, so a mute the operator sets at the
  // laptop stays.
  const sendGuide = () => {
    if (typeof guideTrack !== 'number' || guideSent === null || guideTries >= GUIDE_TRIES) return;
    guideTries += 1;
    guideReads += 1;
    stopGuideTimer?.();
    stopGuideTimer = clock.every(GUIDE_READ_MS, () => {
      forgetGuideReads();
      sendGuide();
    });
    muteGuide(guideTrack, guideSent);
  };

  // Asks Live for the names of the CUES track's clips, found at that index. A read Live never answers
  // within CUE_CLIPS_READ_MS leaves the names held for the set as they are; with none held, the CUES
  // track is known with no names, so no call plays and the guide is never muted for one, until a read
  // of the set, the poll's while Live is stopped, asks again.
  const readClipNames = (track: number) => {
    cancelClipRead();
    const stop = clock.every(CUE_CLIPS_READ_MS, () => {
      cancelClipRead();
      if (cuesTrack !== 'unknown') return;
      cuesTrack = track;
      clipNames = 'failed';
      onChange(snapshot());
      syncGuide();
    });
    clipRead = { track, stop };
    requestClipNames(track);
  };

  // A report of the playhead and a planned loop, a section whose locator carries a loop flag. A report
  // on the brace end changes nothing: Live wraps there and never plays the section after. A report
  // outside the visit's section ends the visit. While Live plays with no jump waiting, a report in a
  // planned loop's section with a known end and no visit starts one, and braces the section, unless
  // the loop the controller sees braces it already: however the playhead got there, by playback, a
  // landed jump or a count-in's landing. In a visit, a move back inside the section while Live plays,
  // a wrap or a restart, is the next pass, and a counted loop goes off at the start of its last pass,
  // so Live plays it out and goes on in file order. A move back while stopped, a tap that restarts
  // the section, replays nothing, so it counts no pass. Once the loop the controller sees no longer braces the
  // section, by a release or a jump away, the count stops for the rest of the visit, so a release holds
  // and a later Loop press there is a manual loop. A brace lost on its way goes out again (checkBrace).
  const followPlannedLoop = (before: number | null, after: number, wrapping: boolean) => {
    if (wrapping) return;
    const here = now(after);
    if (visit && !sameSection(here, visit.section)) visit = null;
    if (visit) {
      if (!sameSection(intended()?.section, visit.section)) visit.counting = false;
      if (!playing || before === null || after >= before - EPSILON) return;
      visit.pass += 1;
      const passes = sectionAt(set, visit.section)?.plannedLoop?.passes ?? null;
      if (visit.counting && passes !== null && visit.pass >= passes) {
        loopOff();
        visit.counting = false;
      }
      return;
    }
    if (!playing || waitingJump || !here) return;
    const section = sectionAt(set, here);
    if (!section?.plannedLoop || section.end === null) return;
    const address = { song: here.song, section: here.section };
    const bracing = !sameSection(intended()?.section, address);
    visit = { section: address, pass: 1, counting: true, bracing };
    if (bracing) loopOn(section.time, section.end - section.time);
  };

  // The section at that address while its planned next leaves the file order (plannedNext: not the
  // next section in the file, nor End from the last section), it has a known end, and the loop the
  // controller sees does not brace it; with its song and that next. Undefined otherwise.
  const plannedLeave = (address: SectionAddress | null) => {
    const song = address && set?.songs.find((candidate) => candidate.number === address.song);
    const section = address && song?.sections[address.section];
    if (!address || !song || !section || section.end === null) return undefined;
    const next = plannedNext(song.sections, address.section, spentIn(song.number));
    const fileNext = address.section + 1 < song.sections.length ? address.section + 1 : 'end';
    const here = { song: song.number, section: address.section };
    if (next === fileNext || sameSection(intended()?.section, here)) return undefined;
    return { song, address: here, section, end: section.end, next };
  };

  // A report of the playhead and a planned next that leaves the file order: a skip, a planned jump or
  // an early end. While Live plays with no jump waiting, no count-in held and no call held for a jump,
  // in such a section, the first report in the bar before its last bar, earlier than the late window
  // before that bar's end, fires the spoken cue of the section that plays next, as loopPassCue fires a
  // pass's, so Live plays it in the last bar; End has no cue. The first report in the last bar sends
  // the jump, firing the call first when none fired, as for a section entered late, so the call plays
  // over the bar it lands on; a section of one bar has its call fired before it (callAhead). A report in the bar after the section's end that playback
  // carried there, less than a bar on from one inside it and with none in its last bar, still sends
  // it, and Live makes it a bar late, as a late count-in's jump; one that lands a jump, or proves one
  // lost, is the leader's or the plan's move, not playback, so it sends none. jumpTo makes it as for
  // a tap, so the landing, a lost jump, the stop at End, the target's cues and the guide's mute
  // follow, and a planned jump is spent once it lands. A loop braced on the section holds the plan
  // until its last pass or its release, and then the jump goes from that pass's last bar.
  const followPlannedJump = (before: number | null, after: number, wrapping: boolean, landing: boolean, jumpLost: boolean) => {
    if (wrapping) return;
    const here = now(after);
    let leaving = plannedLeave(here);
    if (!leaving && !landing && !jumpLost && before !== null && after > before && after - before < barLength()) {
      const left = plannedLeave(now(before));
      if (left && !sameSection(here, left.address) && after < left.end + barLength() - EPSILON) leaving = left;
    }
    const movedBack = before !== null && after < before - EPSILON;
    // The landing may be a move back too, into a section whose call was fired ahead (callAhead).
    if (!leaving || (movedBack && !landing) || !sameSection(plannedCued, leaving.address)) plannedCued = null;
    // With a stop on its way neither the call nor the jump goes, as for a loop pass.
    if (!playing || !leaving || waitingJump || countIn || cueWait || stopSent()) return;
    const { song, address, section, end, next } = leaving;
    const bar = barLength();
    const call = () => {
      if (next === 'end' || sameSection(plannedCued, address)) return;
      const slot = cueSlotOf({ song: song.number, section: next });
      if (slot === undefined || typeof cuesTrack !== 'number') return;
      plannedCued = address;
      fireCall(cuesTrack, slot, { song: song.number, section: next }, { kind: 'plan', from: address });
    };
    if (after >= end - bar - EPSILON) {
      if (next === 'end' && (song.endCue === null || song.end === null)) return;
      call();
      if (next === 'end') jumpTo({ song: song.number, section: 'end' }, { cue: song.endCue!, time: song.end! });
      else {
        const target = { song: song.number, section: next };
        jumpTo(target, song.sections[next]!, waitingJump, leavesFileOrder(target), section.jump === next ? address : null);
      }
      waitingCalled = true;
      return;
    }
    const callStart = Math.max(section.time, end - 2 * bar);
    if (after >= callStart - EPSILON && after < end - bar - lateWindow() - EPSILON) call();
  };

  // The section that plays from the next section change on, and the bar line it starts on: the target of
  // a jump gone to Live, or else the one the section playing plays next, by playback or by its plan. Null
  // for End, while the loop holds the section playing, and while a jump waits that Live does not have.
  const comesNext = (beat: number | null): { address: SectionAddress; line: number } | null => {
    if (waitingJump) return waitingJump.section === 'end' || barLine === null ? null : { address: { song: waitingJump.song, section: waitingJump.section }, line: barLine };
    const here = now(beat);
    const song = here && set?.songs.find((candidate) => candidate.number === here.song);
    const end = here && song?.sections[here.section]?.end;
    if (!here || !song || typeof end !== 'number' || sameSection(intended()?.section, here)) return null;
    const section = plannedNext(song.sections, here.section, spentIn(song.number));
    return section === 'end' ? null : { address: { song: song.number, section }, line: end };
  };

  // Whether the section is over within a bar, so its first bar is its last.
  const oneBar = (section: Section) => section.end !== null && section.end - section.time <= barLength() + EPSILON;

  // A planned next out of a section of one bar: its call has only that bar to play in, so it goes to Live
  // from the last bar of what plays before it, once any call for that section itself has started
  // (setlist-controller#143). With no report there in time, the section's own first report fires it with
  // the jump (followPlannedJump), and it plays over the bar the jump lands on.
  const callAhead = (after: number) => {
    if (!playing || countIn || cueWait || waitingCall || stopSent()) return;
    const coming = comesNext(after);
    const bar = barLength();
    if (!coming || after < coming.line - bar - EPSILON || after >= coming.line - lateWindow() - EPSILON) return;
    const leaving = plannedLeave(coming.address);
    if (!leaving || leaving.next === 'end' || leaving.section.plannedLoop || sameSection(plannedCued, leaving.address)) return;
    if (!oneBar(leaving.section)) return;
    const target = { song: leaving.song.number, section: leaving.next };
    const slot = cueSlotOf(target);
    if (slot === undefined || typeof cuesTrack !== 'number') return;
    plannedCued = leaving.address;
    fireCall(cuesTrack, slot, target, { kind: 'plan', from: leaving.address });
  };

  // Records the planned jump of the section at that index of the song as made.
  const spend = (song: number, index: number) => {
    if (spentSong !== song) forgetSpent();
    spentSong = song;
    spent.add(index);
  };

  const reachedEnd = (end: Song | null) => {
    if (!playing || waitingJump || end === null || end.end === null) return false;
    if (liveLoop.on && liveLoop.length > 0 && near(liveLoop.start + liveLoop.length, end.end)) return false;
    return endToggles[end.number] === 'stop';
  };

  const controller: PlaybackController = {
    fromLive(event) {
      // Every report of Live's but those that come with a move or a start (COMES_WITH_MOVE) settles the
      // waiting meter first, except a lost Live, which drops it.
      const comesWithMove = COMES_WITH_MOVE.has(event.kind) || (event.kind === 'playing' && event.playing);
      const goneAway = event.kind === 'connection' && !event.connected;
      if (event.kind === 'position' && settlingCarried) settlingSong = meterSong(event.beats);
      const settled = !comesWithMove && !goneAway && commitMeter();
      // A report that changes nothing on any page still publishes a meter it settled.
      const unchanged = () => {
        if (settled) onChange(snapshot());
      };
      switch (event.kind) {
        case 'connection':
          live = event.connected ? 'connected' : 'not-connected';
          metronomeDue = true;
          // Either way, Live's mute of GUIDE is not known to match any more, and its track list may
          // have changed.
          forgetGuide();
          // Only Live can say where the playhead is, so a lost Live leaves none of it known. The
          // listeners Live registers on reconnect report the current values at once.
          if (!event.connected) {
            playing = false;
            position = null;
            anchor = null;
            tempoReported = false;
            liveLoop.on = false;
            metronome = null;
            wrapFrom = null;
            visit = null;
            forgetSpent();
            plannedCued = null;
            waitingCall = null;
            playingCall = null;
            dropMeter();
            forgetAskedLoop();
            forget(() => true);
            clearJump();
            cancelClipRead();
            parked = null;
            renameWaiting = false;
            askedSkip = null;
          }
          break;
        case 'cue-points': {
          // A read that finds the same set changes nothing, a reconnect included, so the leader's
          // choices stay. A changed set, or the first one, starts every song on its default. The
          // parser builds a set in a fixed key order, so equal sets give equal JSON. Once a set is
          // loaded, a read answered while Live plays is dropped, so the set cannot change mid-song,
          // a read sent on reconnecting included; the poll reads it again once Live stops.
          const asked = askedSkip;
          askedSkip = null;
          const at = asked && !playing ? event.cuePoints.findIndex((cuePoint) => cuePoint.name === asked.name && near(cuePoint.time, asked.time)) : -1;
          if (asked && at >= 0) {
            renameCuePoint(at, withSkip(asked.name, asked.skip));
            requestCuePoints();
          }
          if (set && playing) return unchanged();
          locatorNames = event.cuePoints.map((cuePoint) => cuePoint.name);
          const waited = renameWaiting;
          renameWaiting = at >= 0;
          const read = parseSet(event.cuePoints);
          if (set && JSON.stringify(read) === JSON.stringify(set)) {
            if (waited !== renameWaiting) break;
            return unchanged();
          }
          // A set that differs only in which sections are skipped, as Edit mode's rename or a +SKIP typed at the
          // laptop leaves it, keeps every index and beat, so the leader's choices stay: the end toggles, the parked
          // bar, the song meters and the CUES track (setlist-controller#61). Only a bar parked in a section
          // skipped now moves, or Play would start inside it (setlist-controller#202).
          if (set && sameButSkips(set, read)) {
            const bar = parked && now(parked.beat);
            const wasSkipped = bar && sectionAt(set, bar)?.skip;
            set = read;
            if (bar && !wasSkipped && sectionAt(set, bar)?.skip) leaveSkipped(bar);
            break;
          }
          set = read;
          endToggles = defaultEndToggles(set);
          // The track names Live sends after the set say which track holds its spoken cues, and the read
          // of that track's clip names they start says which clip holds each call.
          cuesTrack = 'unknown';
          clipNames = null;
          cancelClipRead();
          forgetGuide();
          guideMissing = false;
          passCued = null;
          // The meters were read against the old set's songs. The song the playhead sits in takes
          // Live's at once.
          meters = new Map();
          takeMeter(meterSong(position));
          // A waiting jump names a section of the old set, which may be another section now, and so
          // may the section kept from before a report on the brace end.
          clearJump();
          parked = null;
          wrapFrom = null;
          // The visit names a section of the old set too, and so do the planned jumps made.
          visit = null;
          forgetSpent();
          plannedCued = null;
          break;
        }
        case 'position': {
          // While stopped, a report of the seek's landing, or of the parked bar, keeps it parked, and so
          // does the end of the playback before the stop. Any other is a move by hand that forgets it.
          const trailsStop = stopTail !== null && position !== null && event.beats >= position - EPSILON && event.beats < stopTail;
          if (!trailsStop) stopTail = null;
          if (parked && !trailsStop && !heldPlay && (playing || ![parked.beat, ...parked.landings].some((beat) => near(event.beats, beat)))) parked = null;
          // Judged on the jump still waiting, before this report lands it.
          const wrapping = onBraceEnd(event.beats);
          // A jump the report shows lost clears first, so the stop at End sees no jump waiting.
          // Before the first report in a count-in's count, the move is its jump and its start, never playback
          // that carries a song to its End, which the landing may share (setlist-controller#173).
          const beforeCount = countIn !== null && !countIn.sent && !countIn.reached;
          const end = beforeCount ? null : endReached(position, event.beats);
          const jumpLost = lost(event.beats, end);
          if (jumpLost || countLost(event.beats)) clearJump();
          const reached = reachedEnd(end);
          const landedEnd = landedOnEnd(event.beats);
          if (reached || landedEnd) askStop();
          const landing = landed(position, event.beats);
          const spendOnLanding = landing ? waitingSpend : null;
          if (landing) {
            waitingJump = null;
            waitingSpend = null;
            heldEnd = null;
            countIn = null;
            replaced = null;
          } else if (waitingJump && playing && end) heldEnd = end;
          const before = wrapFrom ? wrapFrom.from : now(position);
          const previous = position;
          position = event.beats;
          anchor = { position, at: clock.now(), tempo };
          // A report in another song forgets the planned jumps made in the one before.
          const song = now(position)?.song;
          if (song !== undefined && song !== spentSong) forgetSpent();
          if (song !== undefined) spentSong = song;
          if (spendOnLanding) spend(spendOnLanding.song, spendOnLanding.section);
          wrapFrom = wrapping ? { from: before } : null;
          if (!wrapping) enteredCountOff(before, now(position), event.beats, landing);
          // Live has made the count-in's jump, on a tick before this report, so its start can go. A
          // report anywhere else while it waits is a move Live made before the press.
          if (startWaits(countIn) && !playing && near(event.beats, countIn.landing)) startCount();
          // Live has made the parked bar's jump, so a Play held for it can go, and a later one need not wait.
          if (parked && !playing && near(event.beats, parked.start)) {
            parked.landed = true;
            if (heldPlay) playParked();
          }
          judgeReplaced(previous, event.beats);
          sendCountIn();
          followCall(previous, event.beats);
          followCue(previous, event.beats);
          followPlannedLoop(previous, event.beats, wrapping);
          followPlannedJump(previous, event.beats, wrapping, landing, jumpLost);
          if (!wrapping) callAhead(event.beats);
          loopPassCue(previous, event.beats);
          settleMeter(meterSong(position));
          break;
        }
        case 'playing': {
          if (event.playing && !playing && position !== null) anchor = { position, at: clock.now(), tempo };
          if (event.playing) cancelStartWait();
          settleReport(event.playing ? 'start' : 'stop');
          // Live started at the laptop while a count-in's start, or a Play's, waits: Live plays from
          // wherever that start began, and a start_playing now would restart it, so the wait ends.
          if (event.playing && (startWaits(countIn) || heldPlay)) clearJump();
          const stops = playing && !event.playing;
          playing = event.playing;
          if (playing) stopTail = null;
          else if (stops && position !== null) stopTail = position + lateWindow();
          // A stopped Live starts no call.
          if (!playing) waitingCall = playingCall = null;
          // A stop ends a wrap, so the report after it is judged from where the playhead is.
          if (!playing) wrapFrom = null;
          // Live drops a jump that waits for the bar line when it stops, so the jump no longer waits,
          // and neither does one held for its spoken cue, which Live never got.
          if (!playing && (barLine !== null || cueWait)) {
            clearJump();
          }
          // Live stopping during the count ends the count-in, before its jump is sent too, when
          // barLine is still null.
          if (stops && countIn) clearJump();
          break;
        }
        // Live's count-in setting, which only the next count-in reads, and no page shows.
        case 'count-in-length':
          countInLength = event.bars;
          return unchanged();
        case 'tempo': {
          const first = !tempoReported;
          if (event.bpm > 0) {
            tempo = event.bpm;
            tempoReported = true;
            retimeStartWait();
          }
          if (first && tempoReported && playing) break;
          return;
        }
        case 'track-names': {
          const guide = event.names.indexOf(GUIDE_TRACK);
          guideTrack = guide === -1 ? 'missing' : guide;
          const guideTold = guideMissing === (guideTrack === 'missing');
          guideMissing = guideTrack === 'missing';
          const index = event.names.indexOf(CUES_TRACK);
          if (index === -1) {
            cancelClipRead();
            if (cuesTrack === 'missing' && guideTold) return unchanged();
            cuesTrack = 'missing';
            clipNames = null;
            break;
          }
          // Every read of the set reads the CUES track's clip names again, so a build or an edit that Live
          // opens shows. A CUES track at another index holds the clips the names were read from no more.
          readClipNames(index);
          if (cuesTrack === index || cuesTrack === 'unknown') {
            if (guideTold) return unchanged();
            break;
          }
          cuesTrack = 'unknown';
          clipNames = null;
          break;
        }
        case 'clip-names': {
          // An answer for a track other than the one asked for, or with none asked for the CUES track
          // known, as for a read sent before a new set, says nothing of the CUES track's clips.
          if (event.track !== (clipRead?.track ?? cuesTrack)) return unchanged();
          cancelClipRead();
          if (cuesTrack === event.track && JSON.stringify(clipNames) === JSON.stringify(event.names)) return unchanged();
          cuesTrack = event.track;
          clipNames = event.names;
          break;
        }
        // The answer to an older read says nothing of the mute sent after it.
        case 'track-mute':
          if (event.track !== guideTrack || guideReads === 0) return unchanged();
          guideReads -= 1;
          if (guideReads > 0) return unchanged();
          forgetGuideReads();
          if (event.muted !== guideSent) sendGuide();
          return unchanged();
        // The fade's reads, which change nothing on any page.
        case 'track-data':
        case 'track-volume':
          return unchanged();
        // The listener reports that follow carry Live's new state, so the announcement itself changes
        // nothing on any page.
        case 'startup':
          tempoReported = false;
          metronomeDue = true;
          forgetGuide();
          return unchanged();
        case 'signature-numerator':
          if (!(event.numerator > 0)) return;
          signature.numerator = event.numerator;
          reported.numerator = true;
          settleMeter(meterSong(signaturePlayhead()));
          settlingCarried = playing;
          break;
        case 'signature-denominator':
          if (!(event.denominator > 0)) return;
          signature.denominator = event.denominator;
          reported.denominator = true;
          settleMeter(meterSong(signaturePlayhead()));
          settlingCarried = playing;
          break;
        case 'loop':
          // Live reports the brace before the loop, in the order the controller sends them, so this
          // report carries Live's whole loop and ends any wait for it.
          liveLoop.on = event.on;
          forgetAskedLoop();
          checkBrace();
          break;
        case 'loop-start':
          liveLoop.start = event.beats;
          break;
        case 'loop-length':
          liveLoop.length = event.beats;
          break;
        case 'metronome':
          metronome = event.on;
          break;
      }
      onChange(snapshot());
    },
    command(command) {
      // A command for Live while Live is not connected would go nowhere, and a jump would leave a
      // waiting jump behind, so it is ignored. End toggles and Safe Mode are the server's own, and
      // need no Live.
      if (live !== 'connected' && command.kind !== 'set-end-toggle' && command.kind !== 'set-safe-mode') return;
      if (refuses(command)) return;
      // The leader's command in place of the plan: a call fired for a planned next is spent, so the
      // section's window fires one again should the playhead come back to it. A tap's own call takes the
      // place of one Live has not started (cueJump), and any other change of what comes next takes it
      // back (syncCall). A refused command replaces
      // nothing, and the server's own toggles and the metronome leave the playhead where it is.
      const planCalled = plannedCued;
      if (!KEEPS_PLANNED_CALL.has(command.kind)) plannedCued = null;
      // A command that moves a playing Live comes after the Play before it, so a Play still held for its
      // landing goes first.
      if (heldPlay && AFTER_HELD_PLAY.has(command.kind)) playParked();
      switch (command.kind) {
        case 'jump': {
          // A target that is not in the set, or no set yet, is ignored.
          const section = sectionAt(set, command);
          if (!section) return;
          // During a count-in, a tap in its song moves the target, to a section a count-in can land
          // on, and any other tap there is ignored. A tap in another song is an ordinary jump.
          if (countIn && waitingJump?.song === command.song) {
            if (!landsOn(command)) return;
            retarget(command);
            break;
          }
          if (cueJump({ song: command.song, section: command.section }, section, planCalled)) break;
          jumpTo({ song: command.song, section: command.section }, section);
          break;
        }
        case 'play-from-start': {
          // A song that is not in the set, or has no sections, is ignored.
          const song = set?.songs.find((candidate) => candidate.number === command.song);
          if (!song) return;
          const top = { song: command.song, section: songTop(song) };
          const first = sectionAt(set, top);
          if (!first) return;
          // A second tap while the first one's start is on its way: Live is starting this song from its
          // top already, and a jump there would play its first bar twice.
          const sentLast = unreported.at(-1);
          if (sentLast?.kind === 'start' && sentLast.song === command.song) return;
          // Playing, the jump waits for the bar line, as a tap does, and continue_playing changes
          // nothing: start_playing would restart Live from its start marker at once. Stopped, Live
          // jumps at once, and the jump moves its start marker, which start_playing plays from;
          // continue_playing would resume where Live last stopped and ignore the jump
          // (setlist-controller#13).
          // The song plays again from its top, with every planned jump to make.
          forgetSpent();
          if (liveRuns()) {
            jumpTo(top, first);
            startedSong = command.song;
            fadedSinceStart = false;
            // Not with a start still on its way: were that one lost, this would resume Live mid-song.
            if (unreported.length === 0) continuePlaying();
          } else startFromTop(top, first);
          break;
        }
        case 'play':
          // Only while Live is stopped, with no start sent that Live has not reported yet, a
          // count-in's included. Live resumes where it last stopped, and ignores any jump made while
          // stopped (setlist-controller#13), or plays from the parked bar when there is one (playParked).
          // A stopped jump still waiting on its report clears too, since Live plays from the stop point
          // instead.
          if (playing || countIn || startSent()) return;
          startedSong = null;
          if (parked) {
            if (!holdPlay()) playParked();
            break;
          }
          startFromStopped(continuePlaying);
          if (waitingJump) clearJump();
          break;
        case 'seek': {
          // Only while Live is stopped, with no start or stop on its way to Live and no count-in held:
          // Live is playing then, or about to. The server has snapped the beat to a bar line, so it
          // sits in a section; one that sits in none is ignored.
          if (playing || stopSent() || startSent() || countIn) return;
          const address = now(command.beat);
          const section = address && sectionAt(set, address);
          if (!section) return;
          parkOn(command.beat, section);
          break;
        }
        case 'count-in': {
          // Only from stopped, with no start on its way (refuses). A song that is not in the set is
          // ignored, and so is a section countInFor refuses.
          const song = set?.songs.find((candidate) => candidate.number === command.song);
          if (!song) return;
          const rule = countInFor(song, command.section);
          if (rule.kind === 'refused') return;
          // The top of the song has one behaviour, Play from start's.
          if (rule.kind === 'play-from-start') {
            const top = songTop(song);
            forgetSpent();
            startFromTop({ song: song.number, section: top }, song.sections[top]!);
            break;
          }
          // Live plays the bars before the target, as many as its count-in setting gives, in the
          // target song's meter, which may not be the signature a stopped Live reports from another
          // song, and never from before the song's first locator. The count-in jumps to the locator of
          // the section that holds the count's start, the landing, which moves Live's start marker
          // there, then sends start_playing and a set of the playhead to the count's start together,
          // which moves the start into the count (abletonosc.ts setSongTime, setlist-controller#97).
          // The start waits for the jump's report, or COUNT_IN_LANDING_MS, since Live may ignore a
          // set in the tick of the jump. A count that starts on the landing needs no set, so its start
          // goes with the jump, as Play from start's does. The holder is always in the target's song,
          // since the count never starts before the song's first locator, even where the song before
          // ends on it. Playback then lands on the target's downbeat with no jump. A brace on the
          // target stays on, so the section loops once the count lands; a brace anywhere else goes
          // off first, as for any jump to another section.
          const target = song.sections[command.section]!;
          const from = countStart(song, command.section, countInLength, meters.get(song.number) ?? barLength());
          const holder = song.sections.findLast((section) => section.time <= from + EPSILON)!;
          parked = null;
          leaveLoopFor({ song: song.number, section: command.section });
          jump(holder.cue);
          clearJump();
          forget((message) => message.kind === 'stop');
          startedSong = null;
          waitingJump = { song: song.number, section: command.section };
          countIn = { count: { time: from, end: target.time }, sent: false, reached: false, landing: holder.time, started: false };
          if (from > holder.time + EPSILON) waitForLanding();
          else startCount();
          break;
        }
        case 'stop':
          // A count-in or a Play whose start still waits for its landing has started nothing, so it ends
          // at once, and the stop goes as every Stop does.
          if (!playing && (startWaits(countIn) || heldPlay)) {
            clearJump();
            askStop();
            break;
          }
          // A count-in held on a Live the server has stopped is one whose start Live has not reported,
          // maybe lost. A stopped Live reports nothing for a Stop, so the count-in ends once the stop's
          // report would have come; a start report before then is the start on its way, and the stop's
          // report after it ends the count-in.
          if (!playing && countIn) waitForStart(LOOP_REPORT_MS);
          // Live reports the stop back, and only then does the snapshot change.
          askStop();
          return;
        case 'loop': {
          // Live reports the loop back, and only then does the snapshot change. A second press before
          // that report turns off the loop the first one asked for.
          if (intended()) {
            loopOff();
            return;
          }
          // Live is on its way out of the section, to End, which is not a section to brace.
          if (waitingJump?.section === 'end') return;
          // With no section playing, or a section with no known end, there is nothing to brace.
          const current = waitingJump ?? now(position);
          const section = current && sectionAt(set, current);
          if (!section || section.end === null) return;
          loopOn(section.time, section.end - section.time);
          // A restart held for its spoken cue, braced now: the loop wraps into the section on the bar
          // line the call waits for, so the playhead never passes it and the held jump would never go.
          // The jump goes at once and lands on the wrap, as a restart tapped after the loop does. Its
          // call, if fired, would start on the wrap and play over the pass's first bar, so it is taken back
          // (setlist-controller#114). A late restart's has not fired, and no pass call came before the
          // loop, so it fires now.
          if (cueWait && sameSection(cueWait.target, current) && wrapsAt(cueWait.at)) {
            if (cueWait.fired) takeBackCall();
            else fireCall(cueWait.track, cueWait.slot, cueWait.target, { kind: 'jump' });
            jumpTo(cueWait.target, cueWait.section, waitingJump, waitingLeaves, waitingSpend);
          }
          return;
        }
        // Both count from the section playing, not from a waiting jump, so a second press before the
        // downbeat asks for the same section again. With no section playing both are ignored, but from
        // a song's End. A bare Previous or Next never leaves the song; one from Timeline view or the pedal, with
        // `across`, crosses into the neighbouring song by the rule in section-step.ts, which Safe Mode
        // refuses while Live plays (refuses). During a count-in both count from its target instead, with
        // or without `across`, and move it by countInStep, Next to the section the Next line names and
        // Previous back one, both past skipped sections, or are ignored: Next never reaches a Pad or End,
        // Previous never the Count Off, and neither another song.
        case 'next': {
          if (heldCountIn()) {
            if (!stepCountIn('next')) return;
            break;
          }
          if (!step(command)) return;
          break;
        }
        case 'previous': {
          if (heldCountIn()) {
            if (!stepCountIn('previous')) return;
            break;
          }
          if (!step(command)) return;
          break;
        }
        case 'refresh':
          // The set is never read while Live plays, so it cannot change under the band mid-song.
          // The reply, not the request, changes the snapshot.
          if (playing) return;
          requestCuePoints();
          return;
        case 'fade-out':
          // There is no music to fade while Live is stopped.
          if (!playing) return;
          fadedSinceStart = true;
          fadeOut();
          return;
        case 'fade-in':
          // Live stopping sets every volume back, so while it is stopped there is no silence to end.
          if (!playing) return;
          fadeIn();
          return;
        case 'set-end-toggle':
          // A song that is not in the set is ignored. Live hears nothing of it.
          if (!(command.song in endToggles)) return;
          endToggles = { ...endToggles, [command.song]: command.toggle };
          break;
        case 'set-safe-mode':
          if (safeMode === command.enabled) return;
          safeMode = command.enabled;
          break;
        case 'set-metronome':
          // Live reports the metronome back, and only then does the snapshot change.
          metronomeDue = false;
          setMetronome(command.on);
          return;
        case 'set-skip': {
          // Only while Live is stopped, with no start or stop on its way to Live, no count-in held and no rename of
          // its own still waiting for its read. A section skipChange protects, or one already as asked, is ignored.
          // The rename waits for a fresh read and goes to the locator in it with the section's name and beat, or to none:
          // a locator added, moved or deleted at the laptop since the last read shifts the indexes, and AbletonOSC
          // reports no such edit. It keeps every other part of the locator's name as Live holds it, and the read
          // straight after it changes the set, and only then the sections on the pages (setlist-controller#61). The wait
          // itself is on the snapshot, so the page shows a second tap would do nothing (setlist-controller#201).
          if (playing || stopSent() || startSent() || countIn || renameWaiting) return;
          const song = set?.songs.find((candidate) => candidate.number === command.song);
          const section = song?.sections[command.section];
          const name = section && locatorNames[section.cue];
          if (!song || !section || name === undefined) return;
          if (skipChange(song, command.section) !== (command.skip ? 'skip' : 'restore')) return;
          askedSkip = { name, time: section.time, skip: command.skip };
          renameWaiting = true;
          requestCuePoints();
          break;
        }
      }
      onChange(snapshot());
    },
    refuses,
    snapshot,
    dueAt(beat) {
      // A listener report comes well within half a bar of the playhead crossing a beat, at any tempo a
      // song is played at. Live snaps a drag to a bar line, so a report a whole bar past is a drag.
      if (!anchor || Math.abs(anchor.position - beat) >= barLength() / 2 - EPSILON) return null;
      return anchor.at + ((beat - anchor.position) * 60_000) / tempo;
    },
    predict(beat) {
      if (!playing || position === null || !anchor || waitingJump !== null || countIn !== null) return null;
      return anchor.at + ((beat - anchor.position) * 60_000) / tempo;
    },
    tempo: () => tempo,
    reportedTempo: () => (tempoReported ? tempo : null),
    barLength,
    meters: () => meters,
    loop: intended,
    cuesTrack: () => cuesTrack,
    guideMissing: () => guideMissing,
    cueClips: () => {
      if (typeof cuesTrack !== 'number' || !set) return null;
      return clipNames === 'failed' ? 'failed' : checkCueClips(set.songs, clipNames ?? []);
    },
    following(number, index) {
      const song = set?.songs.find((candidate) => candidate.number === number);
      if (!song?.sections[index]) return undefined;
      return plannedNext(song.sections, index, spentIn(number));
    },
    close() {
      closed = true;
      stopLineTimer?.();
      forgetGuideReads();
      dropMeter();
      forgetAskedLoop();
      forget(() => true);
      clearJump();
      cancelClipRead();
    },
  };
  // The waiting call and the guide's mute follow every report of Live's and every command, whichever way
  // either returns.
  return {
    ...controller,
    fromLive(event) {
      if (closed) return;
      controller.fromLive(event);
      syncCall();
      followBarLine();
      syncGuide();
    },
    command(command) {
      if (closed) return;
      controller.command(command);
      syncCall();
      followBarLine();
      syncGuide();
    },
  };
}

// Each song's end toggle as a read of the set starts it. A song whose End sits on the next song's
// first locator flows into it, as an overlap or a pad is built, so it starts on "Continue into next
// song". Every other song starts on "Stop at end": one followed by a gap, the last song, and a song
// with no End.
function defaultEndToggles(set: SetList): Record<number, EndToggle> {
  return Object.fromEntries(
    set.songs.map((song, index): [number, EndToggle] => {
      const gap = gapAfter(set.songs, index);
      const flows = gap !== null && Math.abs(gap.end - gap.start) < EPSILON;
      return [song.number, flows ? 'continue' : 'stop'];
    }),
  );
}

// Whether two sets differ in nothing but which sections are skipped.
function sameButSkips(a: SetList, b: SetList): boolean {
  const withoutSkips = (set: SetList) => ({
    ...set,
    songs: set.songs.map((song) => ({ ...song, sections: song.sections.map((section) => ({ ...section, skip: undefined })) })),
  });
  return JSON.stringify(withoutSkips(a)) === JSON.stringify(withoutSkips(b));
}

// No planned jump made, for a song the playhead is not in.
const NONE_SPENT: ReadonlySet<number> = new Set();

// The reports Live may send between a move of the playhead and the signature it moved into, in an order
// not measured for a jump and a start sent together: the tempo and the signature, and the metronome and
// the loop, which the messages beside that start change, and the guide's mute, which a landing changes.
// Nor does the start's own report, that Live plays, settle a song's meter, or a song started from stopped
// would take the song before's (setlist-controller#314).
const COMES_WITH_MOVE: ReadonlySet<LiveEvent['kind']> = new Set([
  'tempo',
  'signature-numerator',
  'signature-denominator',
  'metronome',
  'loop',
  'loop-start',
  'loop-length',
  'track-mute',
]);

// The commands a held Play goes to Live ahead of (holdPlay). Another start or a Stop takes its place, and
// the rest ask nothing of the transport.
const AFTER_HELD_PLAY: ReadonlySet<Command['kind']> = new Set(['jump', 'next', 'previous', 'loop']);

// The commands that leave a fired planned call standing (the command case of the controller).
const KEEPS_PLANNED_CALL: ReadonlySet<Command['kind']> = new Set([
  'set-end-toggle',
  'set-skip',
  'set-safe-mode',
  'set-metronome',
  'refresh',
  'fade-out',
  'fade-in',
]);

function nowPlaying(
  set: SetList | null,
  position: number | null,
  signature: { numerator: number; denominator: number },
  spentIn: (song: number) => ReadonlySet<number>,
): NowPlaying | null {
  if (!set || position === null) return null;
  const at = position + EPSILON;
  const starts = set.songs.flatMap((song) => (song.sections[0] ? [song.sections[0].time] : []));

  for (const song of set.songs) {
    const start = song.sections[0]?.time;
    if (start === undefined || at < start) continue;
    // A song with no End runs to the next song's first locator, or on without limit for the last song.
    // Its last section runs, and is counted, to that locator.
    const end = song.end ?? Math.min(Infinity, ...starts.filter((time) => time > start));
    if (at >= end) continue;

    const index = song.sections.findLastIndex((section) => section.time <= at);
    const section = song.sections[index];
    if (!section) continue;

    // Song time counts quarter notes, so a bar of n/d holds n * 4 / d beats.
    const barLength = (signature.numerator * 4) / signature.denominator;
    const into = Math.max(0, position - section.time);
    // A section with no end in the set is the last of a song with no End, measured to the song's run-on
    // end. It has no length only when no song follows it.
    const sectionEnd = section.end ?? (Number.isFinite(end) ? end : null);
    const length = sectionEnd === null ? null : sectionEnd - section.time;
    return {
      song: song.number,
      section: index,
      // The section the flags play next (plannedNext), not always the next one in the file.
      next: plannedNext(song.sections, index, spentIn(song.number)),
      bar: Math.floor((into + EPSILON) / barLength) + 1,
      bars: length === null ? null : Math.ceil(length / barLength - EPSILON),
      fraction: length === null ? null : Math.min(1, into / length),
    };
  }
  return null;
}
