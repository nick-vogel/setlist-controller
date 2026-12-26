import { createConnection, type Socket } from 'node:net';
import { countOffIndex, hasCountOff } from '../shared/count-in.ts';
import { nameKey, namesMatch } from '../shared/match-name.ts';
import { decode, encode, type OscMessage, type OscOutArgument } from '../shared/osc.ts';
import { songTitle, type SetList, type Song } from '../shared/snapshot.ts';
import { realClock, type Clock } from './clock.ts';
import type { TargetKind } from './connections-config.ts';
import type { Cue } from './cues.ts';
import { lightsPicksStore, type LightsPicksStore } from './lights-picks.ts';
import { frame, packetReader } from './osc-tcp.ts';
import type { Target, TargetReport } from './target.ts';

// The lights: an ETC Eos console, over OSC on TCP.

// The lights' section in the connections config file: Eos's address, its OSC TCP port (3032 when
// left out, Eos's default), and the number of the cue list the lights follow.
//
//   { "targets": { "eos": { "host": "192.168.10.50", "cueList": 1 } } }
//
// Or, in place of "host", a "hosts" list of the Macs that run Eos, each with a name, an address and
// its own optional "port", 3032 when left out:
//
//   "eos": {
//     "hosts": [
//       { "name": "iMac", "host": "192.0.2.21" },
//       { "name": "Production Mac", "host": "192.0.2.22" }
//     ],
//     "cueList": 1
//   }
//
// The section-level "port" is the "host" form's alone, and the "hosts" form ignores it. The section
// is read as a list of Macs, each with a name, an address and a port, and the cue list; the "host"
// form is a list of one Mac with no name. The lights follow the first Mac. Each of these disables
// the lights alone: an empty "hosts" list, an entry with no name or no host, two entries whose names
// match by the shared name rule, a port out of range, and a section with both "host" and "hosts".
// When the Mac the lights follow has a name, each problem line names it by name and address, and
// with one named Mac the row names it as its first line; the "host" form's one Mac has no name, so
// nothing names it.
//
// With two or more Macs, the row offers the Macs as a pick, labelled "Mac", each
// choice a Mac's name, the one followed picked, which names the Mac on the row in place of a state
// line, and the pick does not depend on the set, so the
// producer can make it offline and with no set known. Each choice carries the question the page asks
// before it sends it, which names the Mac and asks the producer to move the Gadget II and open the
// show file there first. A pick of another Mac moves the lights there,
// online or offline, armed or not: they leave the connection and any connect again, forget the old
// Eos's cue list, live cue, the live cue kept from before a drop and every command of their own,
// report themselves offline with no problem line, and connect to the new Mac at once, through the
// same connect, ping and reconnect, and they report the move, which pauses them, naming the Mac,
// until the producer arms them, so nothing fires on a show nobody has checked. The new Mac's active
// cue on connect is never judged a change by hand, since the old one's live cue is forgotten. The
// set their last check held is kept. A pick of the Mac they follow changes nothing. With one Mac, the
// row offers no pick.
//
// Given a store (`statePath`, lights-picks.ts), the pick survives a restart: each pick of another
// Mac is kept by its name, per connections config file, so the dev and production configs keep
// picks of their own, and at start the lights follow the kept Mac when its name is in the "hosts"
// list by the shared name rule, and the first Mac otherwise. A start on the kept Mac is not a move:
// it does not pause the lights. A missing, unreadable or malformed store, or a failed write, is no
// pick, logged, and never stops the server. With one Mac, the lights neither read nor write the
// store, so a kept pick is ignored. With no store, as in the set build, nothing is
// kept.
//
// Its target pauses on a Fade out, and on a cue fired at the console: a fire event that answers
// none of its own commands, is not the cue the live cue's follow or hang fires next, and is not the
// second fire event Eos sends, within the window, of a cue they fired by number as the live cue's
// follow fired it, judged again after a fresh read of the cue list while one of its Go or Back presses is pending, since
// the list may have changed at the console since it was read; and on a reconnect, the cue Eos is on unless it is the live cue from before the drop, one of the lights'
// own fires whose fire event the drop ate, a cue Eos may be on by the cue list after one of their
// own Go or Back presses whose fire event the drop ate, or a cue that one of those Eos fires by
// itself after it. A song's cue is the first cue in the list whose whole label is the song title,
// by the shared name rule. The lights fire the song cue on the song's song-start section (its Count
// Off, its first section when it has no Count Off), judged on the set their last check held, for a
// section played into, Play from start, or a jump from another song, judged by the song of the last
// cue the server handed them at or past its song-start section, forgotten on Arm and on a drop. A
// Count Off on the End of the song before is played into, so it fires too, and so does a count-in
// onto the Count Off or the section after it, which is Play from start. Fire again fires the song
// cue of the song it names, whatever section. Nothing else fires: a loop wrap, a jump inside the
// song, a start in the middle of a song, a count-in onto a later section, whose landing is never on
// the Count Off, any other section and a song's End. They act only on a cue they fire on playback,
// and acknowledge each one through Eos's fire event for that cue, so the server measures how late
// the lights get a song cue and how late Eos fires it, one lights line per song cue fired. It
// subscribes on every connect, and reads the cue list again whenever Eos notifies it that a cue changed, then runs its check again once that read finishes in full, so a
// cue recorded, moved or deleted at the console needs no Refresh. It is online only while Eos
// answers: a connect with no answer within a few seconds, a connection that goes silent, a refused
// connect and a closed connection each show offline with the reason on the row.
export function eosKind({ clock = realClock, statePath }: { clock?: Pick<Clock, 'every' | 'now'>; statePath?: string } = {}): TargetKind {
  return {
    label: LABEL,
    create(section, _flags, place) {
      const read = readEosSection(section);
      if ('problems' in read) return read;
      // The pick is kept only with a store and the config file the section came from, which keys it.
      const keep = statePath !== undefined && place !== undefined ? { store: lightsPicksStore(statePath), configPath: place.configPath } : null;
      return { target: eosTarget(clock, read, keep) };
    },
  };
}

const LABEL = 'Lights';
const DEFAULT_PORT = 3032;
// The line the page shows when the lights' check finds a cue for every song of the set.
const PASS_TEXT = 'Every song has a cue.';

const whole = (value: unknown, min: number, max = Infinity) => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

// The section's problems, in either form: the "host" form's, word for word as before the "hosts"
// form came, the "hosts" form's, or the one for a section with both, which checks no entry; then
// the cue list's.
function sectionProblems(section: Record<string, unknown>): string[] {
  const problems: string[] = [];
  if (section.host !== undefined && section.hosts !== undefined) problems.push('The lights\' section takes "host" for one Mac or "hosts" for a list of Macs, not both.');
  else if (section.hosts !== undefined) problems.push(...hostsProblems(section.hosts));
  else {
    if (!filled(section.host)) problems.push('The lights\' "host" must be the Eos console\'s address, such as "192.168.10.50".');
    if (section.port !== undefined && !whole(section.port, 1, 65535)) problems.push('The lights\' "port" must be Eos\'s OSC TCP port, a whole number from 1 to 65535. Leave it out for 3032.');
  }
  if (!whole(section.cueList, 1)) problems.push('The lights\' "cueList" must be the number of the cue list to follow, a whole number such as 1.');
  return problems;
}

// The "hosts" list's problems: a list with at least one Mac, each an object with a name and a host
// that are not blank, and a port, when it has one, that is a TCP port, and no two names that match
// by the shared name rule. Each names the Mac by its name, with its address where it has one, or by
// its place in the list when it has no name.
function hostsProblems(hosts: unknown): string[] {
  if (!Array.isArray(hosts) || hosts.length === 0) return ['The lights\' "hosts" must list the Macs that run Eos, each with a "name" and a "host", such as [{ "name": "iMac", "host": "192.0.2.21" }].'];
  const problems: string[] = [];
  // The first name of each name key, as written, so a later name that matches it names both.
  const names = new Map<string, string>();
  hosts.forEach((entry: unknown, index) => {
    const place = `Mac ${index + 1} in the lights' "hosts"`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      problems.push(`${place} must have a "name" and a "host", such as { "name": "iMac", "host": "192.0.2.21" }.`);
      return;
    }
    const { name, host, port } = entry as Record<string, unknown>;
    const mac = filled(name) ? `the lights' Mac "${name}"` : place;
    if (!filled(name)) problems.push(`${place} needs a "name", such as "iMac".`);
    if (!filled(host)) problems.push(`${capitalized(mac)} needs a "host", the address of the Mac that runs Eos, such as "192.0.2.21".`);
    if (port !== undefined && !whole(port, 1, 65535)) problems.push(`The "port" of ${mac}${filled(host) ? ` at ${host}` : ''} must be Eos's OSC TCP port, a whole number from 1 to 65535. Leave it out for 3032.`);
    if (!filled(name)) return;
    const first = names.get(nameKey(name));
    if (first === undefined) names.set(nameKey(name), name);
    else problems.push(`The lights' Macs "${first}" and "${name}" have the same name. Give each Mac a name of its own.`);
  });
  return problems;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// One Mac that runs Eos: its name, null for the one Mac of the "host" form, and its address and OSC
// TCP port.
export type EosMac = { name: string | null; host: string; port: number };

// The lights' section as read: the Macs, in the file's order, never none, and the cue list the
// lights follow.
export type EosSettings = { macs: [EosMac, ...EosMac[]]; cueList: number };

// The lights' section read as a list of Macs, or its problems. The "host" form is a list of one Mac
// with no name, at the section's "port", 3032 when it is left out.
export function readEosSection(section: Record<string, unknown>): EosSettings | { problems: string[] } {
  const problems = sectionProblems(section);
  if (problems.length > 0) return { problems };
  const cueList = section.cueList as number;
  if (section.hosts === undefined) return { macs: [{ name: null, host: section.host as string, port: (section.port as number | undefined) ?? DEFAULT_PORT }], cueList };
  // The "hosts" form: each Mac by its trimmed name, its host as written and its own port, 3032 when
  // left out. The section's "port" is the "host" form's alone, and is ignored here.
  const [first, ...rest] = (section.hosts as { name: string; host: string; port?: number }[]).map(({ name, host, port }) => ({ name: name.trim(), host, port: port ?? DEFAULT_PORT }));
  return { macs: [first!, ...rest], cueList };
}

// How long after a connect that failed, or a connection that closed, the lights connect again. A
// refused connect fails in milliseconds, so the pause bounds the retries, not the wait.
const RETRY_MS = 5000;

// How long after the lights start a connect Eos has to send its first OSC packet, before the lights
// give the connect up as failed. Eos on the stage network answers in milliseconds; the limit bounds a
// connect to a host that drops it, which macOS would otherwise hold about 75 s, one that a host
// accepts but never answers over OSC, such as an Eos with OSC TX off, and one that answers in
// another framing, such as an Eos whose OSC TCP mode is OSC 1.1, whose bytes frame no packet.
const CONNECT_TIMEOUT_MS = 3000;

// Liveness, once online: the lights send Eos an OSC ping, /eos/ping, this often, which Eos answers
// with /eos/out/ping (ETC's Eos Family online help, "Using OSC with Eos"). Any packet from Eos
// answers it. This many pings in a row with no word from Eos mean the connection has gone silent,
// as behind a pulled cable or a dropped Wi-Fi, which closes nothing: 3 to 4 seconds of silence. The
// lights count pings instead of timing the silence, as the Live bridge counts its probes
// (live-bridge.ts), so after an event loop stall the one late tick never takes the server's own
// deafness for Eos's silence.
const PING_MS = 1000;
const LOST_AFTER_PINGS = 3;
const PING = '/eos/ping';
const PONG = '/eos/out/ping';
// Subscribes a connection to Eos's notifies of a change to the show, with the int 1, sent on every
// connect, since nothing recorded shows whether a subscribe outlives a drop.
const SUBSCRIBE = '/eos/subscribe';

// How long a read of the cue list may take before it is abandoned, keeping the cues read before. Eos
// answered the recorded read of nine cues in about 100 ms; the limit only bounds a read whose last
// reply never comes.
const READ_TIMEOUT_MS = 10000;

// How long after one of the lights' own commands a fire event may come and still be its answer.
// Eos answered every recorded command in 33 to 47 ms (test/fixtures/eos/), on loopback; the window
// leaves the stage network and a busy Eos twenty times that, and bounds a command whose answer never
// comes, such as a fire of a cue deleted at the console. It runs from Eos's answer to the first ping
// sent after the command, not from the command: Eos answers in command order over one connection, so
// until that answer comes the command or its fire event may still be on its way, as over a Wi-Fi that
// loses packets and sends them again seconds late (setlist-controller#330).
const OWN_COMMAND_WINDOW_MS = 1000;

// A cue in the cue list: its number as Eos gives it, such as "3.5", and its label as Eos gives it,
// "" for none, which a song's cue matches whole against the song title. Then its link, which Go
// takes: the cue of this list it names, which Go fires next, a cue outside this list, which Go
// fires in place of any cue of it, or none, when Go fires the next cue. Then what Eos fires by itself after it: nothing, when it has neither a follow
// nor a hang, else by its link, or the next cue in the list when it has no link.
type ListedCue = { number: string; label: string; link: Link; then: { link: Link } | null };

// A cue's link: the number of the cue of this list it names, a cue outside this list, or null for
// none.
type Link = { cue: string } | Outside | null;

// A link to a cue outside this list: the list and the cue it names, as numbers, or null when the
// lights cannot read them from the link.
type Outside = { outside: { list: number; cue: number } | null };

const isOutside = (link: Link): link is Outside => link !== null && 'outside' in link;

// What Eos fires by itself after a cue, from its list reply's link, follow time and hang time
// (arguments 19 to 21, test/fixtures/eos/README.md "Follows and links"): by its link, read by
// linkOf, when it has a follow or a hang, in ms, -1 for none, else nothing.
function thenOf(link: Link, follow: unknown, hang: unknown): ListedCue['then'] {
  const timed = (time: unknown) => typeof time === 'number' && time >= 0;
  if (!timed(follow) && !timed(hang)) return null;
  return { link };
}

// A cue's link, from its list reply's argument 19, as Go, a follow and a hang take it (ETC's Eos
// Family online help, "Link / Loop"), read once for all of them. A link in the same list is the
// target cue's number, 0 for none, recorded as an int; a link to a decimal cue is not recorded, so
// a float is read to three places, as Eos numbers a cue. A link to a cue in another list is a
// string, "99/1" for cue 1 of list 99 (link-to-another-list.json), which names that cue outside
// this list, never cue 1 of it: the list before the first "/" and the cue after it, read as
// numbers. A string whose list is this one names that cue of it, read as the int is; any other
// string is outside this list, and one with no "/", no cue number after it or no list number before
// it names no cue the lights can read, so a link the lights cannot read never predicts a cue of the
// list. Anything else is none.
function linkOf(link: unknown, cueList: number): Link {
  const cueOf = (number: number): Link => ({ cue: String(Number(number.toFixed(3))) });
  if (typeof link === 'number') return link === 0 ? null : cueOf(link);
  if (typeof link !== 'string') return null;
  const at = link.indexOf('/');
  const list = at < 0 ? NaN : Number(link.slice(0, at));
  const cue = at < 0 ? NaN : Number(link.slice(at + 1));
  const readable = Number.isFinite(cue) && cue > 0;
  if (list === cueList && readable) return cueOf(cue);
  return { outside: readable && Number.isInteger(list) && list > 0 ? { list, cue } : null };
}

// A cue as one line of the lights row, such as "Cue 3: Goodness of God", or "Cue 8" for
// one with no label.
const cueLine = (lead: string, { number, label }: { number: string; label: string }) => (label === '' ? `${lead} ${number}` : `${lead} ${number}: ${label}`);

// A read of the cue list in flight: the count once Eos answers it, every index answered so far, and
// each base cue by its index. The count takes in the parts of a multipart cue, each at an index of
// its own, so the read ends once every index has answered, a part's included. It resolves true once
// it finishes in full, and false when it is cut short.
type Read = { done: Promise<boolean>; count: number | null; answered: Set<number>; found: Map<number, ListedCue>; end(full: boolean): void };

// One of the lights' own commands that fires a cue: a fire of a cue by its number, with the Cue it
// was sent for, Go or Back. Go and Back carry no cue; a close predicts every cue Eos may be on
// after each.
type Own = { cue: string; handed: Cue } | 'go' | 'back';

// `keep` is the store the pick is kept in, with the connections config file it is kept for, or null
// to keep none.
function eosTarget(clock: Pick<Clock, 'every' | 'now'>, { macs, cueList }: EosSettings, keep: { store: LightsPicksStore; configPath: string } | null): Target {
  // The Mac the lights follow, and connect, ping and reconnect to: the kept Mac, or the first, until
  // the producer picks another.
  let mac: EosMac = macs[0];
  // Whether the row offers the Macs as a pick, which the producer can move the lights with: only
  // with two or more.
  const offersPick = macs.length > 1;
  // The row's first state line with one named Mac, before the live cue; with two or more Macs the
  // pick names the Mac instead, and the "host" form's one Mac has no name.
  const macLines = (): string[] => (offersPick || mac.name === null ? [] : [`Mac: ${mac.name}`]);
  // A Mac as a choice of the row's pick, by its name, which the name rule keeps unique; a Mac with
  // no name, the "host" form's one, is never offered, since one Mac offers no pick.
  const choiceOf = ({ name, host, port }: EosMac) => {
    const id = name ?? `${host}:${port}`;
    return { id, label: id };
  };
  // The open connection, once Eos first answers on it, until it closes.
  let online: Socket | null = null;
  // The connection connecting or open, if any, and set by stop.
  let socket: Socket | null = null;
  let stopped = false;
  // The pending connect again, if any.
  let retry: (() => void) | null = null;
  // Stops the timers of the connection connecting or open: its connect timeout or its pings.
  let stopTimers: (() => void) | null = null;
  // Leaves the connection connecting or open, on a move to another Mac: from then on its packets
  // and its close do nothing, and it is destroyed.
  let leave: (() => void) | null = null;
  // The problem line on the row, as last logged, or null when none is. A failure is logged only when
  // its line is new, so a connect that fails the same way on every retry logs once.
  let shown: string | null = null;
  // The cue list as last read in full, in list order, whether a read has finished yet, and the read
  // in flight, if any.
  let cues: ListedCue[] = [];
  let listRead = false;
  let read: Read | null = null;
  // The read to start once the read in flight ends, asked for by a notify or a fresh judgement while
  // it was in flight, which began before the edit: resolves as that next read does.
  let again: { done: Promise<boolean>; resolve(full: boolean): void } | null = null;
  // The live cue: the cue Eos last fired in the cue list, its number and label, from its fire
  // event, or before the first one since the connection opened, the cue Eos is on when the lights
  // connect, from the active cue it sends on connect. That message carries no label, so its label
  // is null, which takes the label of that number in the cue list as last read in full. Null while
  // offline, and while Eos has named no cue. On a reconnect, when there was a live cue or a kept
  // cue before the drop, that cue is a change by hand unless it is the live cue from before the
  // drop, one of the lights' own unanswered fires or a cue Eos may be on after one of their
  // unanswered Go or Back presses, all kept below, or a cue that one of those Eos fires by itself
  // after it. With none, it is not judged. Cue 0, the list faded out by a Back on its first cue
  // (back-first-cue.json), is kept as the live cue to place the next Go and Back from, but the row
  // shows no line for it.
  let live: { number: string; label: string | null } | null = null;
  // The number of the live cue when a connection last closed, kept until a live cue is taken again or
  // the lights send a cue of their own, so the cue Eos is on when the lights connect again is judged
  // against it once. Null before the first live cue, and once judged.
  let before: string | null = null;
  // The numbers of the cues the lights' own commands fired whose fire event had not come when a
  // connection last closed, since a drop can eat a fire event of a cue Eos did fire: each cue fired
  // by number, and every cue Eos may be on after each Go or Back, predicted from the cue list as
  // last read in full. Kept and cleared with the live cue before (by a fire event, the lights' own command, or
  // the judgement), and judged on its own when there was no live cue before, so the cue Eos is on
  // when the lights connect again is their own when it is one of these or a cue that one Eos fires
  // by itself after it.
  let beforeOwn = new Set<string>();
  // The cues Eos named as its active cue since the last fire event, in order, as a cue recorded at
  // the console becomes with no fire event. Cleared on each fire event and on a close.
  let named: string[] = [];
  // The cue the lights fired by number as the live cue's follow fired it, with the time of its fire
  // event, since Eos then sends a second, identical fire event of it (fire-racing-follow.json). Used
  // up by that event within the window, and cleared by a fire event of any other cue, by one of it
  // that answers nothing, and on a close.
  let echo: { number: string; at: number } | null = null;
  // How the target reports to the server, once started.
  let reporter: TargetReport | null = null;
  // The set the lights' last check was handed, which the song-start rule is judged on, as
  // ProPresenter keeps the set it last planned. The server checks on coming online and on every
  // change of the set, before the lights are handed a cue of it, but for the first cue of a changed
  // set, which comes before its check and is judged on the set before. Null before any check.
  let held: SetList | null = null;
  // The song of the last cue the server handed the lights at or past its song-start section, acted
  // on or not, which tells a jump from another song from one inside the song. Forgotten on the
  // producer's Arm and when the connection closes; null, unknown, counts as another song.
  let lastSong: number | null = null;
  // The lights' own commands that fire a cue and whose answer has not come yet, oldest first, each
  // with the pings sent on its connection before it and the time Eos first answered a later one, null
  // until then: a fire of a cue by its number, or a Go or a Back, which fire whatever cue Eos picks. A Go also records the link outside the list of the cue it was sent from
  // (the cue goFrom names), or null for none, by the cue list as read when it was sent, since that
  // is the list Eos's Go was pressed against, and a read before its answer comes can renumber the
  // live cue or drop its link; any other command records null.
  // A close forgets them, keeping in beforeOwn the cues each may fire: the number of a fire by
  // number, and every cue Eos may be on after a Go or Back by the cue list. A fire event judged
  // again after a fresh read takes its Go or Back at once, so no later event can.
  let own: { command: Own; pings: number; heard: number | null; outside: Outside | null }[] = [];
  // The pings sent on the connection and the ones Eos answered, which it does in order.
  let pinged = 0;
  let ponged = 0;
  // The last command of the lights' own that fires a cue, for the reason a pause logs.
  let lastOwn: { command: Own; at: number } | null = null;

  const send = (address: string, args: OscOutArgument[] = []) => online?.write(frame(encode(address, args)));
  // Sends a command that fires a cue, and remembers it, only when it reaches an open connection,
  // with the link outside the list of the cue goFrom names, as the list reads now, when it is a Go.
  const sendOwn = (address: string, command: Own) => {
    if (!online) return;
    send(address);
    own.push({ command, pings: pinged, heard: null, outside: command === 'go' ? outsideLink(goFrom()) : null });
    lastOwn = { command, at: clock.now() };
    before = null;
    beforeOwn = new Set();
  };
  // Reports a change by hand, with what the server logs when it pauses the lights for it: what Eos
  // did, the cue before it, and the lights' own last command with its age.
  const byHand = (what: string, cueBefore: string | null) => {
    const last = lastOwn === null ? 'they have sent none' : `${typeof lastOwn.command === 'object' ? `a fire of cue ${lastOwn.command.cue}` : lastOwn.command === 'go' ? 'a Go' : 'a Back'}, sent ${Math.round(clock.now() - lastOwn.at)} ms before`;
    reporter?.changedByHand(`${what}. The live cue before it: ${cueBefore ?? 'none known'}. The lights' own last command: ${last}.`);
  };
  // Forgets the lights' own commands whose window has passed since Eos answered a ping sent after
  // them, once Eos sends anything: a command with no answer by then never gets one, such as a
  // Go whose fire event was the live cue's follow cue and so answered nothing.
  const forgetUnanswered = () => {
    const now = clock.now();
    own = own.filter(({ heard }) => heard === null || now - heard <= OWN_COMMAND_WINDOW_MS);
  };
  // The one of the lights' own commands sent within the window that an event answers, the first
  // that accounts for it, or a later one that accounts for it too when `rather` prefers it to that
  // first, or null when the event answers none. `accounts` gets each command with the link outside
  // the list it recorded when it was sent, or null. That command is used up, with every command
  // before it, since Eos answers over one connection in command order, so an earlier command with no
  // answer by now never gets one.
  const answers = (accounts: (command: Own, outside: Outside | null) => boolean, rather: (first: Own, later: Own) => boolean = () => false): Own | null => {
    const first = own.findIndex(({ command, outside }) => accounts(command, outside));
    if (first < 0) return null;
    const later = own.findIndex(({ command, outside }, at) => at > first && accounts(command, outside) && rather(own[first]!.command, command));
    const at = later < 0 ? first : later;
    const { command } = own[at]!;
    own = own.slice(at + 1);
    return command;
  };

  // Every cue whose whole label is the song title, by namesMatch, in list order. A label that holds
  // the title and more, such as "Goodness of God / Chorus", is not the song's. A song with no title
  // has no cue.
  const allLabelledFor = (title: string | null): ListedCue[] => {
    if (title === null) return [];
    return cues.filter((candidate) => namesMatch(candidate.label, title));
  };

  // The song's cue: the first cue in list order labelled with the song title, or undefined when none
  // is. The cue fired and the check both look up by allLabelledFor, so the check names exactly the
  // songs that fire nothing and the cues that never fire because an earlier one has the same label.
  const labelledFor = (title: string | null): ListedCue | undefined => allLabelledFor(title)[0];

  // The song cue a cue the server hands the lights fires, or undefined when it fires none. Fire
  // again fires the song cue of the song it names, whatever section it names. Any other cue fires it
  // only on the song's song-start section, for a song of the held set, when the playhead played
  // into it, Play from start landed on it, or a jump from another song did. A loop wrap, a jump
  // inside the song, a count-in, any other section and a song's End fire nothing. Play from start of
  // a song with no Count Off fires it on the section it begins on, a skipped first one passed over.
  const songCueFor = (cue: Cue): ListedCue | undefined => {
    if (cue.cause === 'fire-again') return labelledFor(cue.title);
    const song = held?.songs.find((candidate) => candidate.number === cue.song);
    if (!song || (cue.section !== songStart(song) && (cue.cause !== 'play-from-start' || hasCountOff(song)))) return undefined;
    const fires = cue.cause === 'played-into' || cue.cause === 'play-from-start' || (cue.cause === 'jump' && lastSong !== cue.song);
    return fires ? labelledFor(cue.title) : undefined;
  };

  const pastSongStart = (cue: Cue): boolean => {
    if (cue.cause === 'fire-again' || cue.section === 'end') return true;
    const song = held?.songs.find((candidate) => candidate.number === cue.song);
    const start = song ? songStart(song) : null;
    return start === null || cue.section >= start;
  };

  // Reads the cue list: its count, then every cue by index. The new list replaces the old one only
  // once every cue has answered, so a read during a service never leaves a gap with no cues. A read
  // already in flight is joined, not repeated, but a fresh read, for a list that changed since the
  // read in flight began, starts once it ends, if the connection is still online, and resolves as
  // that one does; every fresh read asked for during one read in flight is the same next read. A
  // read the connection's close or the time limit cuts short keeps the old list. Resolves once the
  // read ends, either way: true when it finished in full.
  const readCues = (fresh = false): Promise<boolean> => {
    if (read && fresh) {
      if (!again) {
        let resolve!: (full: boolean) => void;
        again = { done: new Promise<boolean>((given) => (resolve = given)), resolve };
      }
      return again.done;
    }
    if (read) return read.done;
    if (!online) return Promise.resolve(false);
    let resolve!: (full: boolean) => void;
    const done = new Promise<boolean>((given) => (resolve = given));
    const timeout = clock.every(READ_TIMEOUT_MS, () => thisRead.end(false));
    const thisRead: Read = {
      done,
      count: null,
      answered: new Set(),
      found: new Map(),
      end(full) {
        timeout();
        if (read === thisRead) read = null;
        resolve(full);
        const next = again;
        again = null;
        if (!next) return;
        if (online && !stopped) void readCues().then(next.resolve);
        else next.resolve(false);
      },
    };
    read = thisRead;
    send(`/eos/get/cue/${cueList}/count`);
    return done;
  };
  // A cue's place in the list, its number, its part, and its label, from the reply to an index read.
  // Only the list packet carries the label; the fx, links and actions packets do not. A part's label
  // fires nothing, since a fire names the cue, not the part: only a base cue (part 0) is kept.
  const LISTED = new RegExp(`^/eos/out/get/cue/${cueList}/([^/]+)/(\\d+)/list/0/\\d+$`);
  const COUNT = `/eos/out/get/cue/${cueList}/count`;
  // A cue of the cue list fired, by the app or at the console alike, with its label as argument 0.
  const FIRED = new RegExp(`^/eos/out/event/cue/${cueList}/([^/]+)/fire$`);
  // A cue of another cue list fired, which the lights follow only as the answer to a Go from a cue
  // linked to that cue outside their list (link-to-another-list.json), by the cue list as read when
  // the Go was sent or as read now; else it is ignored.
  const FIRED_ELSEWHERE = /^\/eos\/out\/event\/cue\/([^/]+)\/([^/]+)\/fire$/;
  // The cue of the cue list Eos is on, with its percent and no label: sent on connect, and again
  // after every fire, sometimes before the fire event (fire-follow-chain.json).
  const ACTIVE = new RegExp(`^/eos/out/active/cue/${cueList}/([^/]+)$`);
  // A Back during a fade answers with a stop of cue 0 (back-during-fade.json); it changes nothing on
  // the row and pauses nothing.
  const STOPPED = `/eos/out/event/cue/${cueList}/0/stop`;
  // A Go after a Back stopped a fade answers with a resume of cue 0, and the fade runs on
  // (back-during-fade-then-go.json); it changes nothing on the row and pauses nothing.
  const RESUMED = `/eos/out/event/cue/${cueList}/0/resume`;
  // A cue of the cue list recorded, moved or deleted, at the keypad or on any command line, sent to
  // a subscribed connection about 1 s after the edit with a sequence number and the cue
  // (cue-edit-at-keypad-subscribed.json, cue-edit-at-console-subscribed.json). The cue can be a
  // string, such as "11-12" for a move, so the whole list is read again, never one cue patched, and
  // once that read finishes in full the server runs the check again; a read cut short changes
  // nothing in it. The cue list notify that follows it, and every other notify, is ignored.
  const NOTIFIED = new RegExp(`^/eos/out/notify/cue/${cueList}/`);
  // Every packet Eos sends goes through here, and first forgets every command of the lights' own
  // whose window has passed. Everything but a fire event, a stop or resume event, a cue
  // notify, the active cue Eos is on at connect and the replies to a read in flight is ignored, such
  // as the rest of what Eos sends on connect, the pending cue and the active cue during a fade. A
  // cue notify starts a fresh read of the cue list and, once it finishes in full, the check again.
  // A fire event is the live cue, and a change by hand unless it answers one of the lights' own
  // commands or is the cue the live cue before it fires next by itself, whatever the arm state: the
  // server decides whether it pauses. A fire by number of the cue the live cue's follow fires as
  // it fires it gives two identical fire events of that cue (fire-racing-follow.json): the second,
  // within the window of the first and answering none of the lights' commands, is the same fire,
  // acts on no Cue and takes no pending Go or Back; a third, or one after the window, is a change
  // by hand. A Go or a Back answers only with a cue it fires from the live cue before the event,
  // past either end of the list included, and the cue that live cue's follow fires next included,
  // so the follow's event uses up a Go that could have fired it, and a cue fired at the console
  // after it pauses. A Go from a cue linked to a cue outside the list fires no cue of it, and
  // answers with the fire event of the cue the link names, in its list, list and cue compared as
  // numbers, or of a cue in any other list when the lights cannot read the link, which leaves the
  // live cue where it is, acts on no Cue and pauses nothing. Any other fire event of another list,
  // such as the walk-in list fired at the console, answers no Go and uses up no command before it.
  // The linked cue's event answers a Go pressed from a cue with that link by the cue list as read
  // when it was pressed, or by the list as read now, so a read between the Go and its answer that
  // renumbers the live cue or drops its link still leaves the answer the Go's; with no such Go
  // pending, that event is ignored. What Eos fires for that Go is not recorded
  // (test/fixtures/eos/README.md), so this is a stand-in until it is.
  // A fire by number of the cue answers in place of an earlier Go or Back that fires it only past
  // an end of the list, so a Go that fires nothing never hides a cue fired at the console, and
  // the fire is measured. With no live cue the lights can place, a Go or a Back answers with any
  // cue. A fire event that answers none of them while a Go or a Back is pending is judged again
  // once a fresh read of the cue list ends, from the live cue before the event: the first Go or
  // Back pending at the event, taken at once, answers it when the fresh list says it fires that
  // cue, or from the last cue Eos named as active since the last fire event, but the event's own,
  // as a cue recorded at the console becomes, or when the cue, or the live cue it is fired from, as
  // when that cue was moved, is not in the fresh list either; else,
  // and when the close or the time limit cuts the read short, it is a change by hand. So a cue edited at the console that Eos has not notified yet, about 1 s
  // after the edit, or never notifies, never pauses the producer's next Go or Back. A fire event
  // that answers the lights' fire of a cue by number is the lights acting on the Cue that fire was
  // sent for; the server counts it only for the Cue it last handed over and measured, so Fire again
  // and an older cue never count.
  // Go, Back, a follow and a fire by hand act on no Cue. A stop event answers a Back, and a resume
  // event a Go. The active cue is the live cue only while there is none and none of the lights'
  // own commands is pending, from the connect to the first fire event, so a follow after a
  // reconnect is judged against the cue Eos is on; any later one is ignored, since Eos can send a
  // cue's active cue before its fire event, which would judge a follow against itself. Until a
  // fire event places the live cue, the follow and the Go from a cue linked outside are judged from
  // the last cue Eos named, so one named while a command is pending still counts, and a pending Go
  // that Eos names a cue linked outside for, as the list reads then, is a Go from a cue with that
  // link, as one pressed after it is, unless it recorded a link when it was sent. It answers none of the lights' own commands.
  // On a reconnect, when there was a live cue or a kept cue before the drop, it is a change by
  // hand, judged once, unless it is the live cue from before the drop, a cue the lights' own
  // commands fired whose fire event had not come by the close, which a drop can eat though Eos
  // fired the cue (the cue of a fire by number, or a cue Eos may be on after a Go or Back by the
  // cue list), or a cue that one of those Eos fires by itself after it, one follow or hang after another,
  // since a drop lasts long enough for a chain of follows to run on, and a cue fired at the console
  // while the lights were offline sends them no fire event. A fire whose fire event never came is
  // acted on by no Cue. With neither, as on the first connect, or after a drop that ate only a Go
  // or Back with no live cue to predict it from, it is not judged.
  const receive = (message: OscMessage) => {
    forgetUnanswered();
    if (message.address === PONG) {
      ponged += 1;
      for (const sent of own) if (sent.pings < ponged) sent.heard ??= clock.now();
      return;
    }
    const fired = FIRED.exec(message.address);
    if (fired) {
      const [label] = message.args;
      const number = fired[1]!;
      const from = live?.number ?? null;
      const followed = firesNext(from ?? named.at(-1) ?? null) === number;
      const activeBefore = named.filter((cue) => cue !== number).slice(-1);
      named = [];
      live = { number, label: typeof label === 'string' ? label : '' };
      before = null;
      beforeOwn = new Set();
      showLines();
      // A fire of a cue accounts only for that cue. A Go or a Back accounts for a cue it fires from
      // the live cue, the one the live cue's follow fires included, and for any cue when the lights
      // cannot place the live cue, since Eos picks the cue. A later fire of the cue takes the event
      // from a Go or Back that accounts for it only past an end of the list, which with no Wrap
      // fires nothing (go-last-cue.json), so the fire is acted on and a cue fired at the console
      // after it still pauses.
      const command = answers(
        (command) => {
          if (typeof command === 'object') return command.cue === number;
          return !placed(from) || firesFrom(command, from).includes(number);
        },
        (first, later) => typeof first !== 'object' && typeof later === 'object' && pastEnd(first, from),
      );
      const byNumber = typeof command === 'object' && command !== null;
      if (byNumber) reporter?.actedOn(command.handed);
      // The second fire event Eos sends of a cue the lights fired by number as the live cue's follow
      // fired it (fire-racing-follow.json), within the window, answers nothing, and is the same fire.
      const repeat = !command && !followed && echo?.number === number && clock.now() - echo.at <= OWN_COMMAND_WINDOW_MS;
      if (byNumber && followed) echo = { number, at: clock.now() };
      else if (!command || echo?.number !== number) echo = null;
      if (command || followed || repeat) return;
      const at = own.findIndex(({ command }) => typeof command !== 'object');
      const what = `Eos fired cue ${number}, which answers none of the lights' own commands`;
      if (at < 0) {
        byHand(what, from);
        return;
      }
      const taken = own[at]!.command as 'go' | 'back';
      own = own.slice(at + 1);
      void readCues(true).then((full) => {
        if (full && (!placed(from) || !placed(number) || firesFrom(taken, from).includes(number) || activeBefore.some((cue) => placed(cue) && firesFrom(taken, cue).includes(number)))) return;
        byHand(what, from);
      });
      return;
    }
    const elsewhere = FIRED_ELSEWHERE.exec(message.address);
    if (elsewhere && elsewhere[1] !== String(cueList)) {
      const list = Number(elsewhere[1]);
      const cue = Number(elsewhere[2]);
      const names = (link: Outside | null) => link !== null && (link.outside === null || (link.outside.list === list && link.outside.cue === cue));
      answers((command, outside) => command === 'go' && (names(outside) || names(outsideLink(goFrom()))));
      return;
    }
    if (message.address === STOPPED) {
      answers((command) => command === 'back');
      return;
    }
    if (message.address === RESUMED) {
      answers((command) => command === 'go');
      return;
    }
    if (NOTIFIED.test(message.address)) {
      void readCues(true).then((full) => {
        if (full) reporter?.fileChanged();
      });
      return;
    }
    const active = ACTIVE.exec(message.address);
    if (active) {
      named.push(active[1]!);
      const link = live === null ? outsideLink(active[1]!) : null;
      if (link) for (const sent of own) if (sent.command === 'go') sent.outside ??= link;
      if (live !== null || own.length > 0) return;
      const number = active[1]!;
      const kept = before;
      const keptOwn = beforeOwn;
      live = { number, label: null };
      before = null;
      beforeOwn = new Set();
      showLines();
      const liveBefore = kept !== null && (number === kept || firedAfter(kept).has(number));
      const ownBefore = [...keptOwn].some((cue) => cue === number || firedAfter(cue).has(number));
      if ((kept !== null || keptOwn.size > 0) && !liveBefore && !ownBefore) byHand(`Eos is on cue ${number} once the lights connected again, with no fire event for it`, kept);
      return;
    }
    if (!read) return;
    if (message.address === COUNT && read.count === null) {
      const count = message.args[0];
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return;
      read.count = count;
      // A cue list that does not exist counts 0, as an empty one does.
      if (count === 0) finish(read);
      else for (let index = 0; index < count; index += 1) send(`/eos/get/cue/${cueList}/index`, [{ int: index }]);
      return;
    }
    const match = LISTED.exec(message.address);
    if (!match || read.count === null) return;
    const [index, , label] = message.args;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= read.count || typeof label !== 'string') return;
    read.answered.add(index);
    if (Number(match[2]) === 0) {
      const link = linkOf(message.args[19], cueList);
      read.found.set(index, { number: match[1]!, label, link, then: thenOf(link, message.args[20], message.args[21]) });
    }
    if (read.answered.size === read.count) finish(read);
  };
  // The number of the cue Eos fires by itself after that cue, on its follow or its hang, by the cue
  // list as last read in full, or undefined when it fires none of the list, a cue linked outside it
  // included, or the cue is not in the list. Whoever fired the cue, its follow or hang fires the next
  // one, so a chase that loops or a link that skips never pauses, and the operator firing any other
  // cue does.
  const firesNext = (number: string | null): string | undefined => {
    const at = cues.findIndex((cue) => cue.number === number);
    const then = cues[at]?.then;
    if (!then || isOutside(then.link)) return undefined;
    return then.link === null ? cues[at + 1]?.number : then.link.cue;
  };
  // The numbers of every cue Eos fires by itself after that cue, one follow or hang after another,
  // once each, so a chase that loops back ends.
  const firedAfter = (number: string): Set<string> => {
    const fired = new Set<string>();
    for (let next = firesNext(number); next !== undefined && !fired.has(next); next = firesNext(next)) fired.add(next);
    return fired;
  };
  // The number of the cue a Go from that cue fires, by the cue list as last read in full: the cue
  // of the list its link names, when it has one, else the next cue in list order. Undefined when the
  // cue is not in the list, is its last cue with no link, or links outside the list.
  const goesTo = (number: string): string | undefined => {
    const at = cues.findIndex((cue) => cue.number === number);
    if (at < 0) return undefined;
    const { link } = cues[at]!;
    if (isOutside(link)) return undefined;
    return link?.cue ?? cues[at + 1]?.number;
  };
  // That cue's link to a cue outside the list, by the cue list as last read in full, so a Go from it
  // fires no cue of the list, or null when it has none or is not in the list.
  const outsideLink = (number: string | null): Outside | null => {
    const link = cues.find((cue) => cue.number === number)?.link ?? null;
    return isOutside(link) ? link : null;
  };
  // Whether that cue links to a cue outside the list, by the cue list as last read in full.
  const linksOutside = (number: string | null): boolean => outsideLink(number) !== null;
  // The cue a Go from the lights is judged from for a link outside the list, by the cue list as last
  // read in full: the live cue when the lights can place it, or else the last cue Eos named as
  // active since the last fire event, as when the console renumbered the live cue or there is none.
  const goFrom = (): string | null => (live !== null && placed(live.number) ? live.number : (named.at(-1) ?? null));
  // The number of the cue a Back from that cue fires when no fade is running, by the cue list as
  // last read in full: the cue before it in list order, never across a link (ETC's Eos Family
  // online help, "Stop / Back"). Undefined when the cue is not in the list, or is its first cue.
  const backsTo = (number: string): string | undefined => {
    const at = cues.findIndex((cue) => cue.number === number);
    return at > 0 ? cues[at - 1]!.number : undefined;
  };
  // Whether the lights know where a Go or a Back from that cue lands, by the cue list as last read
  // in full: a cue of the list, or cue 0, the list faded out by a Back on its first cue, in a list
  // with cues.
  const placed = (number: string | null): number is string => number !== null && (number === '0' ? cues.length > 0 : cues.some((cue) => cue.number === number));
  // Whether a Go or a Back from that cue goes past an end of the list, by the cue list as last read
  // in full: a Go from its last cue with no link, or a Back from its first cue, which fire only by
  // the end's outcome, Wrap's or Cue Out's, if at all. A Go from a cue linked outside the list goes
  // to that cue, not past the end.
  const pastEnd = (command: 'go' | 'back', number: string | null): boolean => {
    if (!placed(number) || number === '0') return false;
    return command === 'go' ? goesTo(number) === undefined && !linksOutside(number) : number === cues[0]!.number;
  };
  // The numbers of the cues a Go or a Back from that cue fires, by the cue list as last read in
  // full. Go: the cue goesTo names, and from the last cue with no link the first, as Wrap fires it;
  // from cue 0 the first (back-first-cue.json pends cue 1); none from a cue linked outside the list,
  // which fires no cue of it. Back: the cue backsTo names, and from the
  // first cue cue 0, as Back From First's default Cue Out fires it (back-first-cue.json), and the
  // last, as Wrap fires it, and none from cue 0. OSC cannot read Wrap, Go From Last or Back From First
  // (test/fixtures/eos/README.md "Edge cases"), so each end expects every outcome. None for a cue
  // the lights cannot place.
  const firesFrom = (command: 'go' | 'back', number: string): string[] => {
    if (!placed(number)) return [];
    const first = cues[0]!.number;
    const last = cues.at(-1)!.number;
    if (command === 'go') return linksOutside(number) ? [] : [goesTo(number) ?? first];
    if (number === '0') return [];
    return number === first ? ['0', last] : [backsTo(number)!];
  };
  // The numbers of every cue Eos may be on after a Go or a Back from that cue, or from any cue that
  // cue fires by itself after it, since its follow may have run before the press reached Eos: each
  // cue it fires, and the cue it stays on, if any. A Go on the last cue stays on it, as Go From
  // Last's default Do Nothing leaves it (go-last-cue.json), and so does a Go from a cue linked
  // outside the list, which fires no cue of it, and a Back stays on its cue when it only
  // stopped a fade (back-during-fade.json). Cue 0 is kept too, harmlessly: Eos names no numbered
  // active cue on connect after the list faded out (back-first-cue.json), so none is judged against
  // it. None for a cue the lights cannot place.
  const landsOn = (command: 'go' | 'back', number: string): Set<string> => {
    const lands = new Set<string>();
    for (const from of [number, ...firedAfter(number)]) {
      if (!placed(from)) continue;
      for (const cue of firesFrom(command, from)) lands.add(cue);
      if (command === 'back' || goesTo(from) === undefined) lands.add(from);
    }
    return lands;
  };
  const finish = (done: Read) => {
    cues = [...done.found.entries()].sort(([a], [b]) => a - b).map(([, cue]) => cue);
    listRead = true;
    showLines();
    done.end(true);
  };
  // The lights row's read-only lines: for one named Mac (no pick), its Mac line, followed by the
  // live cue once Eos has named one, as the lines the row always shows, and under them each cue of
  // the list, in list order, once a read has finished, as the list the row caps in height and
  // scrolls, so a long cue list never hides the live cue. The live cue's line in that list is the
  // one the row marks and keeps in view, none while it is not listed. Cue 0, the list faded out by
  // a Back on its first cue (back-first-cue.json), shows no live cue line and marks no line, as
  // before the first fire.
  const showLines = () => {
    const listed = listRead && cues.length > 0;
    const list = !listRead ? [] : listed ? cues.map((cue) => cueLine('Cue', cue)) : [`Cue list ${cueList} has no cues.`];
    const shown = live && live.number !== '0' ? live : null;
    const at = listed && shown ? cues.findIndex((cue) => cue.number === shown.number) : -1;
    reporter?.state([...macLines(), ...(shown ? [cueLine('Live cue', { number: shown.number, label: shown.label ?? labelOf(shown.number) })] : [])], list, at === -1 ? null : at);
  };
  // The label of that number in the cue list as last read in full, "" when it is not in the list.
  const labelOf = (number: string) => cues.find((cue) => cue.number === number)?.label ?? '';

  // The Mac the lights follow now, as the problem lines name it: its address, Eos on it, by its
  // name when they name it, and where the lights reach Eos, by the Mac's name, when they name it,
  // and its address.
  const address = () => `${mac.host}:${mac.port}`;
  const eos = () => (mac.name === null ? 'Eos' : `Eos on ${mac.name}`);
  const reach = () => (mac.name === null ? `at ${address()}` : `on ${mac.name} at ${address()}`);
  const fail = (report: TargetReport, problem: string) => {
    report.problem(problem);
    if (problem === shown) return;
    shown = problem;
    console.error(`Setlist server: ${problem}`);
  };
  // Connects once, and sends Eos a ping once the connect lands. The connection is online at Eos's
  // first OSC packet on it, and subscribes and reads the cue list; from then on it pings Eos. A connect that fails or gets
  // no answer, a connection that goes silent, and one that closes are offline, with the reason on the
  // row and in the log, and connect again after a pause, until stop. The next connection online
  // clears the reason.
  const connect = (report: TargetReport) => {
    const connection = createConnection({ host: mac.host, port: mac.port });
    socket = connection;
    // Set once the lights leave this connection for another Mac.
    let left = false;
    leave = () => {
      left = true;
      stopTimers?.();
      stopTimers = null;
      connection.destroy();
    };
    const reader = packetReader();
    // Why the lights gave the connection up, once they have, and the error it closed with, if any.
    let failure: string | null = null;
    let error: unknown = null;
    let unanswered = 0;
    const drop = (problem: string) => {
      stopTimers?.();
      failure = problem;
      connection.destroy();
    };
    stopTimers = clock.every(CONNECT_TIMEOUT_MS, () => drop(`The lights could not reach Eos ${reach()}: no answer within ${CONNECT_TIMEOUT_MS / 1000} seconds. Check the address, that OSC RX and TX are on, and that the OSC TCP mode is OSC 1.0.`));
    const ping = () => {
      if (unanswered >= LOST_AFTER_PINGS) return drop(`${eos()} stopped answering the lights at ${address()}.`);
      send(PING);
      pinged += 1;
      unanswered += 1;
    };
    connection.on('connect', () => {
      if (stopped || left) return;
      connection.write(frame(encode(PING, [])));
      pinged = 1;
      ponged = 0;
    });
    connection.on('data', (chunk: Buffer) => {
      if (stopped || failure || left) return;
      for (const packet of reader.push(chunk)) {
        unanswered = 0;
        if (online !== connection) {
          stopTimers?.();
          stopTimers = clock.every(PING_MS, ping);
          online = connection;
          // The end of an outage, whose start fail logged, so a drop and a pause after it line up with
          // the lateness log by the log's own times.
          if (shown !== null) console.error(`Setlist server: ${eos()} answers the lights at ${address()}.`);
          shown = null;
          report.problem(null);
          report.status('online');
          // With one named Mac (no pick offered), report its Mac line as soon as the row is online,
          // before any cue or read arrives.
          const initial = macLines();
          if (initial.length > 0) report.state(initial, [], null);
          send(SUBSCRIBE, [{ int: 1 }]);
          void readCues();
        }
        const message = decode(packet);
        if (message) receive(message);
      }
    });
    // A failed connect, or an error on the open connection, closes it too; the close reports both.
    connection.on('error', (cause: unknown) => {
      error = cause;
    });
    connection.on('close', () => {
      // A connection the lights left for another Mac is forgotten already.
      if (left) return;
      const wasOnline = online === connection;
      if (socket === connection) {
        socket = null;
        stopTimers?.();
        stopTimers = null;
      }
      if (online === connection) online = null;
      lastSong = null;
      // A cue may fire while the lights are offline, so the live cue waits for the cue Eos is on
      // when the lights connect again, which is judged against the live cue kept from now and the
      // cues the lights' own commands still unanswered fire, and no command sent before the close
      // is answered after it. Eos answers in command order, so the commands are walked in order
      // from the set of cues Eos may be on, at first the live cue: a fire by number makes it its
      // cue, and a Go or Back every cue it may land on from a cue of the set, by landsOn, and every
      // cue of every step is kept. A Go or Back from no cue the lights can place keeps nothing, nor
      // does any Go or Back after it until a fire by number. Every such command still in own is
      // kept, past the window, since a connection that goes silent closes seconds after its last
      // fire; own is pruned to the window only when a packet from Eos comes. A connect that
      // fails closes with no live cue and no command, and keeps those kept before it.
      if (live !== null) before = live.number;
      let at = new Set(live === null ? [] : [live.number]);
      for (const { command } of own) {
        at = typeof command === 'object' ? new Set([command.cue]) : new Set([...at].flatMap((cue) => [...landsOn(command, cue)]));
        for (const cue of at) beforeOwn.add(cue);
      }
      live = null;
      named = [];
      echo = null;
      own = [];
      read?.end(false);
      if (stopped) return;
      fail(report, failure ?? (error !== null && !wasOnline ? `The lights could not connect to Eos ${reach()}: ${sentence(error)}` : mac.name === null ? 'Eos closed the connection to the lights.' : `${eos()} at ${address()} closed the connection to the lights.`));
      report.status('offline');
      connectLater(report);
    });
  };
  // The row's pick: the Macs, in the file's order, with the one the lights follow picked. It does not
  // depend on the set, so the producer can make it offline and with no set known. Each Mac carries the
  // question the page asks before it sends it, since the lights move only once the Gadget II and the
  // show file are on that Mac.
  const reportPick = (report: TargetReport) =>
    report.pick({
      label: 'Mac',
      options: macs.map((m) => {
        const choice = choiceOf(m);
        return { ...choice, question: `Move the lights to ${choice.label}? Move the Gadget II and open the show file there first.` };
      }),
      picked: choiceOf(mac),
      anyTime: true,
    });
  // Moves the lights to that Mac, online or offline, armed or not: leaves the connection and any
  // connect again, forgets the old Eos's cue list, live cue and every command of their own, reports
  // the lights offline with no problem line, the pick, and the move, which pauses them until Arm,
  // then connects to the new Mac at once. The set the last check held is kept.
  const moveTo = (report: TargetReport, to: EosMac) => {
    retry?.();
    retry = null;
    leave?.();
    leave = null;
    socket = null;
    online = null;
    mac = to;
    read?.end(false);
    read = null;
    again = null;
    cues = [];
    listRead = false;
    live = null;
    before = null;
    beforeOwn = new Set();
    named = [];
    echo = null;
    own = [];
    lastOwn = null;
    lastSong = null;
    shown = null;
    report.problem(null);
    report.status('offline');
    reportPick(report);
    report.switched(choiceOf(to).label);
    connect(report);
  };
  const connectLater = (report: TargetReport) => {
    if (retry || stopped) return;
    retry = clock.every(RETRY_MS, () => {
      retry?.();
      retry = null;
      connect(report);
    });
  };

  return {
    name: 'eos',
    label: LABEL,
    pausesOnFade: true,
    // The lights act only on a cue they fire on playback, by the very rule a cue fires by
    // (songCueFor): one on a song-start section with a firing cause, for a song that has a cue in
    // the cue list as last read in full. So the server measures one lights line per song cue fired,
    // and none for any other section, a Pad, Pad Out or End, nor for a song with no cue.
    // Fire again fires a song cue but is not acted on, so it writes no line. With no list read in
    // full yet, none is.
    acknowledges: true,
    actsOn: (cue: Cue) => cue.cause !== 'fire-again' && songCueFor(cue) !== undefined,
    // Connecting is never awaited: a connect that hangs never holds up the server's start. With the
    // pick offered and a store, the kept Mac is read first, a file read that never hangs; the lights
    // start on it when its name is a Mac's by the name rule, and on the first Mac otherwise. A pick
    // sent while it is read is not taken, as before start.
    async start(report) {
      if (offersPick && keep) {
        await keep.store.load();
        const kept = keep.store.get(keep.configPath);
        const found = kept === null ? undefined : macs.find(({ name }) => name !== null && namesMatch(name, kept));
        if (found) mac = found;
        else if (kept !== null) console.log(`Setlist server: the lights' kept Mac "${kept}" is not in the lights' "hosts", so they start on the first Mac, ${choiceOf(macs[0]).label}`);
        if (stopped) return;
      }
      reporter = report;
      if (offersPick) reportPick(report);
      connect(report);
    },
    // Cancels any connect again, any read and the connection's timers before it closes the
    // connection, so shutdown never races a reconnect, a ping or a problem line.
    async stop() {
      stopped = true;
      retry?.();
      retry = null;
      stopTimers?.();
      stopTimers = null;
      read?.end(false);
      socket?.destroy();
      socket = null;
      online = null;
    },
    // Fires the song cue the cue fires by the song-start rule (songCueFor), and nothing for any
    // other cue or a song with no cue, then keeps the cue's song when the cue is at or past the
    // song's song-start section, so the next jump is judged against it; the server calls actsOn just
    // before, which judges against the same song. Its fire event is the lights' own, and so is each
    // cue Eos fires by itself on a follow or hang after it, so neither pauses the lights. The fire
    // event that answers it is the lights acting on the cue, which the server measures.
    cue(cue: Cue) {
      const fired = songCueFor(cue);
      if (pastSongStart(cue)) lastSong = cue.song;
      if (fired) sendOwn(`/eos/cue/${cueList}/${fired.number}/fire`, { cue: fired.number, handed: cue });
    },
    // The producer's Arm hands the lights back to the server, so the song they were last handed no
    // longer tells where a jump came from.
    armed() {
      lastSong = null;
    },
    // Go fires the cue list's next cue, as [Go] on the console does. Back stops a fade running in
    // the cue list, or goes back a cue when none is, so during a fade a first press stops it and a
    // second goes back, as on the console. Each names the configured cue list, never the main
    // playback, with no argument. The server runs them whatever the arm state and never pauses the
    // lights for one (target.ts), and the fire or stop event that answers one is the lights' own,
    // so it never pauses them either, a cue edited at the console since the last read included.
    // When a drop eats that fire event, every cue Eos may be on after it by the cue list is kept,
    // so a reconnect to one never pauses them.
    buttons: [
      { id: 'go', label: 'Go' },
      { id: 'back', label: 'Back' },
    ],
    runButton(id) {
      if (id === 'go') sendOwn(`/eos/cues/${cueList}/fire`, 'go');
      if (id === 'back') sendOwn(`/eos/cues/${cueList}/stop`, 'back');
    },
    // The producer's pick of a Mac, offered only with two or more Macs: a pick of
    // another Mac moves the lights there (moveTo), then keeps it in the store, if any, unawaited, so
    // a write that fails never holds up or undoes the move; a pick of the Mac they follow, or of a
    // name that is no Mac, changes and keeps nothing. The set is ignored, since the pick does not
    // depend on it.
    ...(offersPick && {
      pick(choice: string) {
        const to = macs.find((candidate) => choiceOf(candidate).id === choice);
        if (!to || to === mac || !reporter || stopped) return;
        moveTo(reporter, to);
        if (keep && to.name !== null) void keep.store.save(keep.configPath, to.name);
      },
    }),
    // Refresh, a change of the set, coming online and a cue notify's read that finishes in full
    // each read the cue list again, then name as unmatched each song of the set, in set order, that
    // no cue is labelled with the title of, as "<song title>: no cue", by the very lookup a cue fires
    // by. A cue whose label holds a section name is no song's cue, and adds no line. A song that two
    // or more cues are labelled for is matched, but each cue after the first in list order never
    // fires, and is a problem, in set order, as "<song title>: cue <n> never fires, cue <m> has the
    // same label", with <m> the cue that does, save a cue Eos fires by itself after any cue of the
    // list on a follow or hang, which does fire. A line is given once, so a song in the set twice
    // has one. A cue list with no cues gives one problem and no unmatched song instead, since Eos
    // counts a list that does not exist 0, as an empty one, and a line for every song would bury
    // it. The check is against the cue list as last read in full; with none read in full yet it
    // throws, and the row reads not checked. It gives no notes,
    // and its pass text is the lights' own (PASS_TEXT).
    async check(set: SetList) {
      held = set;
      await readCues();
      if (!listRead) throw new Error(`The lights have not read cue list ${cueList} in full yet`);
      if (cues.length === 0) return { unmatched: [], problems: [`Cue list ${cueList} is not in the show file, or holds no cues.`], notes: [], passText: PASS_TEXT };
      const unmatched = new Set<string>();
      const problems = new Set<string>();
      const followed = new Set(cues.flatMap((cue) => [...firedAfter(cue.number)]));
      for (const song of set.songs) {
        const [fires, ...shadowed] = allLabelledFor(song.title);
        if (!fires) {
          unmatched.add(`${songTitle(song)}: no cue`);
          continue;
        }
        for (const cue of shadowed.filter((cue) => !followed.has(cue.number))) problems.add(`${songTitle(song)}: cue ${cue.number} never fires, cue ${fires.number} has the same label`);
      }
      return { unmatched: [...unmatched], problems: [...problems], notes: [], passText: PASS_TEXT };
    },
  };
}

// The index of the song's song-start section, the section its song cue fires on: its first Count
// Off, so the look is up as the band counts off, its first section when it has no Count Off, and
// null for a song with no section.
function songStart(song: Song): number | null {
  if (song.sections.length === 0) return null;
  const countOff = countOffIndex(song);
  return countOff === -1 ? 0 : countOff;
}

// An error's message as a sentence, ending in a period, or the thing thrown when it is no Error.
function sentence(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /[.!?]$/.test(message) ? message : `${message}.`;
}
