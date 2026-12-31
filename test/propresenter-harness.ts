import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, expect, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { METER_SETTLE_MS } from '../src/server/playback-controller.ts';
import { proPresenterKind } from '../src/server/propresenter.ts';
import type { Connection, PreServiceCheck, ProducerSnapshot } from '../src/shared/snapshot.ts';
import { startFakeProPresenter, writeProPresenterConfig, type FakeProPresenter } from './fake-propresenter.ts';
import { loaded, startRig, type LiveSetup, type Rig } from './harness.ts';

// What the ProPresenter target's test files share: the rig through the real server against the fake Live and the fake
// ProPresenter (fake-propresenter.ts), configured through a connections config file the test writes, and the songs and
// playlists they play. The tests sit in several files so that the shards and the workers run them side by side: nearly
// all their time is waiting, and one file runs its tests one after the other. Each test file calls closeAfterEach. A
// test checks only the requests the fake ProPresenter received and what the producer's row shows.

export let rig: Rig | undefined;
export let pro: FakeProPresenter | undefined;
// The folder a test's connections config and picks file go in, inside the worktree's dist, never the
// OS temp folder or ~/Library.
export let folder: string | undefined;

export const closeAfterEach = () => afterEach(async () => {
  await rig?.close();
  rig = undefined;
  await pro?.close();
  pro = undefined;
  vi.restoreAllMocks();
  // A pick's save that a busy Mac holds up can still write its file while the folder goes, so the removal is tried again.
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  folder = undefined;
});

export const REPO_ROOT = resolve(import.meta.dirname, '..');
export const POLL_MS = 2000;
// The wait before a presentation read that answered 5xx is asked again: a real timer, kept short.
export const READ_RETRY_MS = 20;

// A new, empty folder for the test's files, removed after the test.
export async function newFolder(): Promise<string> {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/propresenter-'));
  return folder;
}

// One song in 4/4 at 120 BPM: There Is Freedom, as the October 25 playlist has it, with a section
// named in other letter case than its group, and one with no group of its name.
export const SET: CuePoint[] = [
  { name: '1 - Verse 1 (There Is Freedom)', time: 0 },
  { name: '1 - pre chorus', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - Outro', time: 48 },
  { name: '1 - End', time: 64 },
];

export const proRow = (snapshot: ProducerSnapshot): Connection | undefined => snapshot.connections.find((row) => row.name === 'propresenter');

// A rig with ProPresenter from a written connections config naming the fake ProPresenter, which is
// started first unless the test gives one, and the producer connected, once the producer sees the
// set. The ProPresenter polls on its own manual clock, which only the test moves. Given a lateness
// log, the server writes it there. Its section sets leadBeats to 0, so every slide goes on its beat,
// unless the test gives a lead, or 'default' to leave leadBeats out of the file. Given a slide timing
// path, ProPresenter reads its slide timing file there; with none, it has no exceptions.
export async function proRig({
  cuePoints = SET,
  setup = { playing: false, position: 8 },
  statePath,
  latenessLog,
  leadBeats = 0,
  slideTiming,
}: { cuePoints?: CuePoint[]; setup?: LiveSetup; statePath?: string; latenessLog?: { path: string }; leadBeats?: number | 'default'; slideTiming?: string } = {}) {
  const dir = folder ?? (await newFolder());
  pro ??= await startFakeProPresenter();
  const clock = manualClock();
  const config = await writeProPresenterConfig(dir, pro.port, leadBeats === 'default' ? {} : { leadBeats });
  const kind = proPresenterKind({ statePath: statePath ?? join(dir, 'propresenter-picks.json'), clock, pollMs: POLL_MS, requestTimeoutMs: 1000, readRetryMs: READ_RETRY_MS, slideTimingPath: slideTiming });
  rig = await startRig(cuePoints, setup, { connectionsConfig: config, targetKinds: { propresenter: kind }, latenessLog });
  const producer = await rig.connectProducer();
  await producer.snapshot(loaded);
  // Resolves with the first snapshot the producer receives from now on that matches.
  const next = (matches: (snapshot: ProducerSnapshot) => boolean) => {
    const start = producer.received.length;
    return producer.snapshot((snapshot) => producer.received.indexOf(snapshot) >= start && matches(snapshot));
  };
  return {
    producer,
    clock,
    next,
    // ProPresenter's row in the first snapshot, received or still to come, where it matches.
    row: async (matches: (row: Connection) => boolean) => proRow(await producer.snapshot((snapshot) => !!proRow(snapshot) && matches(proRow(snapshot)!)))!,
    // ProPresenter's row as the producer last received it, once the server has handled every command
    // the producer sent.
    async latest() {
      await producer.flush();
      return proRow(producer.received.at(-1)!)!;
    },
  };
}

// The status stream: the slide text on the row, the stream's drop putting ProPresenter offline until
// it reconnects, and its silence asking /version and opening it again while ProPresenter answers.
// Times are the chunks' in the recording, stream-status-updates.json.
export const STREAM = '/v1/status/updates';
export const streamRequests = () => pro!.requests.filter(({ method, path }) => method === 'POST' && path === STREAM);
// The Chorus of There Is Freedom, a slide pressed by hand.
export const CHORUS = 251835;
export const CHORUS_TEXT = [
  'Current slide: There Is Freedom / Chorus / slide 1 line 1 / There Is Freedom / Chorus / slide 1 line 2',
  'Next slide: There Is Freedom / Chorus / slide 2 line 1 / There Is Freedom / Chorus / slide 2 line 2 / There Is Freedom / Chorus / slide 2 line 3',
];
// A Verse 3 slide pressed by hand.
export const VERSE_3 = 448784;
export const VERSE_3_TEXT = [
  'Current slide: There Is Freedom / Verse 3 / slide 1 line 1 / There Is Freedom / Verse 3 / slide 1 line 2',
  'Next slide: There Is Freedom / Verse 1 / slide 2 line 1 / There Is Freedom / Verse 1 / slide 2 line 2',
];
export const sameLines = (a: string[], b: string[]) => a.length === b.length && a.every((line, index) => line === b[index]);

// A rig with ProPresenter online and its status stream open.
export async function streamRig() {
  const started = await proRig();
  await started.row((row) => row.connection === 'online');
  await pro!.streaming();
  return started;
}

// The heartbeat back to every second for the 10 s the server waits before it takes the stream as
// recovered.
export async function steadyHeartbeat(clock: { advance(ms: number): void }) {
  await pro!.heartbeat();
  for (let second = 0; second < 10; second += 1) {
    clock.advance(1000);
    await pro!.heartbeat();
  }
}

// The live slide on each open of the stream. A stream opened over a slide with words sends it at once,
// as the home ProPresenter's did on 2026-11-10, and the adapter also reads GET /v1/status/slide once on
// each open, which answers 204 when no slide with words shows, and shows its text as a frame would. The
// read's text shows only when no frame came before its answer, so the tests of what it shows open the
// stream with its opening status/slide late (lateOpeningSlide()).
export const LIVE_SLIDE = '/v1/status/slide';

export const OCTOBER_25 = { id: '49F3C197-E743-45AB-8670-C53959B82BDC', label: 'Series One - October 25, 2026' };
export const OCTOBER_11 = { id: '6E51EFFD-0E26-43D9-A4AA-DF43A41C18B5', label: 'Series One - October 11, 2026' };
export const THERE_IS_FREEDOM = '894B40A0-42FE-411E-B915-F1919C6DA33E';
export const HOUSE_OF_THE_LORD = 'E7B9D242-CF4D-40B2-A570-BA1AB638C967';
// The playlist ProPresenter pulled for 8 November on 2026-11-02, which the fake lists after
// listNovember8(), and its first song, whose groups start at an unnamed title slide 0, Verse 1 1,
// Verse 2 3 and Chorus 1 5, and which has no End or Ending group.
export const NOVEMBER_8 = { id: '306E3B2A-D71A-40B2-ACBD-DE96FC9FA5F5', label: 'November 8, 2026' };
export const ANCIENT_GATES = '5A606BC5-9279-4509-983E-88092AE567F0';
export const ANCIENT_GATES_CUE_POINTS: CuePoint[] = [
  { name: '1 - Intro (Ancient Gates)', time: 0 },
  { name: '1 - Verse 1', time: 16 },
  { name: '1 - Verse 2', time: 32 },
  { name: '1 - Chorus 1', time: 48 },
  { name: '1 - End', time: 64 },
];
// The third song of listNovember8(), read 2026-11-06, whose groups start at Intro 0, Verse 1 1,
// Chorus 4, Verse 1 8, Chorus 11, Chorus 14, Bridge 18, Bridge 22, Chorus 26 and Chorus 29: one slide
// of Intro, two Verse 1 groups and five Chorus groups, and no End or Ending group. Its sections, 16
// beats each, start on Verse 1, with no Intro, and repeat Chorus six times.
export const WORTHY_OF_IT_ALL = 'AA8F2F17-09BE-44ED-A618-C645D5EC8AAB';
export const WORTHY_OF_IT_ALL_CUE_POINTS: CuePoint[] = [
  { name: '1 - Verse 1 (Worthy Of It All)', time: 0 },
  { name: '1 - Chorus', time: 16 },
  { name: '1 - Verse 1', time: 32 },
  { name: '1 - Chorus', time: 48 },
  { name: '1 - Chorus', time: 64 },
  { name: '1 - Bridge', time: 80 },
  { name: '1 - Chorus', time: 96 },
  { name: '1 - Chorus', time: 112 },
  { name: '1 - Chorus', time: 128 },
  { name: '1 - End', time: 144 },
];
// A cue's trigger: the presentation's slide at that index, from 0, counting every slide in the order its
// read lists its groups and their slides. There Is Freedom's groups start at Intro 0, Verse 1 1,
// Verse 2 3, Pre Chorus 5, Chorus 6, Turnaround 10, Verse 3 11, Verse 4 13, the first Bridge 1 20, the
// first Bridge 2 22 and Ending 36.
export const trigger = (presentation: string, index: number) => `/v1/presentation/${presentation}/${index}/trigger`;
// The clear of the slide layer, which Clear slide sends and a cue sends for a section with no group of
// its name after the song's first section with one.
export const CLEAR = '/v1/clear/layer/slide';
// An index trigger, or a group trigger, which the adapter never sends: a test that got one would show it.
export const CUE_PATH = /^\/v1\/presentation\/[^/]+\/(group\/[^/]+|-?\d+)\/trigger$/;
// The second song of listNovember8(), whose groups start at Intro 0, a slide with no words, Verse 1 1
// and Chorus 1 9, and close on Ending 24.
export const HOLY_FOREVER = '27B59282-5C91-478D-B677-23BE463959BB';
// Ancient Gates then Holy Forever, each with a Count Off, from listNovember8(). Ancient Gates has no
// group named Count Off, Intro, Turnaround, Interlude, End or Ending, so its first section with a
// group is its Verse 1; Holy Forever's first is its Intro. The first Count Off comes after a gap,
// since a start already inside a section raises no cue, and Ancient Gates' End sits a bar before Holy
// Forever's Count Off, so the two songs' cues go out apart.
export const NOVEMBER_8_CUE_POINTS: CuePoint[] = [
  { name: '1 - Count Off (Ancient Gates)', time: 4 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse 1', time: 16 },
  { name: '1 - Turnaround', time: 24 },
  { name: '1 - Interlude', time: 32 },
  { name: '1 - End', time: 40 },
  { name: '2 - Count Off (Holy Forever)', time: 44 },
  { name: '2 - Intro', time: 48 },
  { name: '2 - Verse 1', time: 56 },
  { name: '2 - End', time: 64 },
];

// At 120 BPM in 4/4 a beat is 500 ms and a bar is 4 beats.
export const BEAT_MS = 500;
export const JUMP = '/live/song/cue_point/jump';
// Live reports the playhead as float32, so a position is compared within a hair.
export const near = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 1e-3;

// Moves the stopped playhead, then Live's time signature, as Live reports a click into a song in
// another meter, and once the producer sees both, the section's bars counted in the new meter, moves
// the server's clock on for the song's meter to settle. next is the rig's (proRig).
export async function walkStopped(
  next: (matches: (snapshot: ProducerSnapshot) => boolean) => Promise<ProducerSnapshot>,
  { position, numerator, denominator }: { position: number; numerator: number; denominator: number },
) {
  const bar = (numerator * 4) / denominator;
  const seen = next(({ position: at, now, set }) => {
    const section = now && set?.songs.find(({ number }) => number === now.song)?.sections[now.section];
    return near(at, position) && !!section && section.end !== null && now.bars === Math.ceil((section.end - section.time) / bar - 1e-4);
  });
  rig!.live.setPosition(position);
  rig!.live.setSignature(numerator, denominator);
  await seen;
  rig!.clock.advance(METER_SETTLE_MS);
}

// Four songs: There Is Freedom from the October 25 playlist, with a section in other letter case than
// its group and one with no group of its name; House of the Lord from the October 11 playlist, whose
// item there is "House of the Lord - [ Full ]"; Prayer, a placeholder in October 25; and a song in no
// playlist.
export const SONGS: CuePoint[] = [
  { name: '1 - Verse 1 (There Is Freedom)', time: 0 },
  { name: '1 - pre chorus', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - Outro', time: 48 },
  { name: '1 - End', time: 64 },
  { name: '2 - Chorus (House of the Lord)', time: 64 },
  { name: '2 - End', time: 80 },
  { name: '3 - Verse (Prayer)', time: 80 },
  { name: '3 - End', time: 96 },
  { name: '4 - Verse 1 (No Such Song)', time: 96 },
  { name: '4 - End', time: 112 },
];

// Whether the row's check was made with the picked playlist read. A check that ran while the pick was
// taken can say the playlist could not be read, with its read still to come.
export const checkedAgainstRead = ({ check }: Connection) =>
  check.kind !== 'not-checked' && !(check.kind === 'unmatched' && check.problems.some((problem) => problem === 'no playlist picked' || problem.endsWith(': could not be read from ProPresenter')));

// A rig playing from position in SONGS, ProPresenter online with its playlists listed and armed, and
// the playlist picked and read when one is given. Every helper waits for the producer to see the
// change it makes; a cue reaches ProPresenter before the pages hear of the change that raised it.
// Given a lateness log, the server writes it there. leadBeats and slideTiming are as for proRig, and
// setup changes Live's transport at startup, such as to stopped or to another signature.
export async function armedRig({
  position,
  playlist,
  cuePoints = SONGS,
  statePath,
  latenessLog,
  leadBeats,
  slideTiming,
  setup,
}: {
  position: number;
  playlist?: string;
  cuePoints?: CuePoint[];
  statePath?: string;
  latenessLog?: { path: string };
  leadBeats?: number | 'default';
  slideTiming?: string;
  setup?: Omit<LiveSetup, 'position'>;
}) {
  const started = await proRig({ cuePoints, setup: { playing: true, position, ...setup }, statePath, latenessLog, leadBeats, slideTiming });
  const { producer, row, next, clock, latest } = started;
  await row((row) => row.connection === 'online' && (row.pick?.options.length ?? 0) > 0);
  if (playlist) {
    producer.send({ kind: 'pick', target: 'propresenter', choice: playlist });
    // The row shows the pick before the server has read the playlist, and a cue handed before the read
    // is in sends nothing, so the rig waits for a check made from the read.
    await row((row) => row.pick?.picked?.id === playlist && checkedAgainstRead(row));
    await pro!.idle();
  }
  producer.send({ kind: 'arm', target: 'propresenter' });
  await row((row) => row.arm === 'armed');
  const leader = await rig!.connectLeader();
  await leader.snapshot(loaded);
  return {
    producer,
    leader,
    row,
    next,
    latest,
    clock,
    // Plays on for that many beats, and waits for the playhead where Live then puts it.
    async play(beats: number, landsOn: number) {
      const seen = next((snapshot) => near(snapshot.position, landsOn));
      rig!.live.advance(beats * BEAT_MS);
      await seen;
    },
    // The leader's command, once the producer sees the snapshot it gives.
    async lead(command: unknown, gives: (snapshot: ProducerSnapshot) => boolean) {
      const seen = next(gives);
      leader.send(command);
      await seen;
    },
    // The triggers the fake ProPresenter received, once it has answered every request.
    async triggers() {
      await pro!.idle();
      return pro!.triggers();
    },
    // The triggers and the clears the fake ProPresenter received, in order, once it has answered every
    // request.
    async sent() {
      await pro!.idle();
      return pro!.requests.map(({ path }) => path).filter((path) => CUE_PATH.test(path) || path === CLEAR);
    },
  };
}

// An armed rig on the November 8 playlist, as listNovember8() lists it.
export async function slidesRig(position: number, { cuePoints = SLIDES_CUE_POINTS, latenessLog }: { cuePoints?: CuePoint[]; latenessLog?: { path: string } } = {}) {
  setPro(await startFakeProPresenter());
  pro!.listNovember8();
  return armedRig({ position, playlist: NOVEMBER_8.id, cuePoints, latenessLog });
}

// An armed rig on October 25 with the stream open, played 8 beats on to landsOn, whose cue triggered There Is Freedom's
// slide at that index and nothing else.
export async function playedInto(landsOn: number, index: number, cuePoints?: CuePoint[]) {
  const started = await armedRig({ position: landsOn - 8, playlist: OCTOBER_25.id, cuePoints });
  await pro!.streaming();
  await started.play(8, landsOn);
  expect(await started.triggers()).toEqual([trigger(THERE_IS_FREEDOM, index)]);
  return started;
}

// Presses Arm, and waits until the producer sees ProPresenter armed.
export async function arm({ producer, next }: Pick<Awaited<ReturnType<typeof proRig>>, 'producer' | 'next'>) {
  const armed = next((snapshot) => proRow(snapshot)?.arm === 'armed');
  producer.send({ kind: 'arm', target: 'propresenter' });
  await armed;
}

// The stream dropped, `during` run while ProPresenter is offline, and the stream opened again.
export async function reconnect({ next, clock }: Pick<Awaited<ReturnType<typeof proRig>>, 'next' | 'clock'>, during = () => {}) {
  const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
  pro!.dropStreams();
  await offline;
  during();
  const online = next((snapshot) => proRow(snapshot)?.connection === 'online');
  clock.advance(POLL_MS);
  await online;
  await pro!.streaming();
}

export const NEXT = '/v1/presentation/active/next/trigger';
export const PREVIOUS = '/v1/presentation/active/previous/trigger';
// A press's line opens with "Pressed", so it never reads as the stream's "Next slide:" line.
export const NOTHING_TO_MOVE = {
  next: 'Pressed Next slide: nothing to move.',
  previous: 'Pressed Previous slide: nothing to move.',
};

// The slide commands and the triggers ProPresenter received, in order: a press sends one or the
// other, since Next slide and Previous slide after a clear send an index trigger.
export const commandsReceived = () => pro!.requests.map(({ path }) => path).filter((path) => path === NEXT || path === PREVIOUS || path === CLEAR || CUE_PATH.test(path));

// Presses each button in turn, each once ProPresenter has received the one before, so the fake
// receives them in press order.
export async function press(producer: Awaited<ReturnType<typeof proRig>>['producer'], ...buttons: string[]) {
  for (const button of buttons) {
    const before = commandsReceived().length;
    producer.send({ kind: 'run-button', target: 'propresenter', button });
    await vi.waitFor(() => expect(commandsReceived().length).toBe(before + 1), { interval: 5 });
  }
  await pro!.idle();
}
export const PRESSED_VERSE_3 = 448784;
// Past the window after a command's answer, by the adapter's clock.
export const PAST_WINDOW_MS = 1500;
export const COLD_BUTTON_FRAME_MS = 1122;
// How long after its answer a button's slide, or a trigger's, stays its own, by the adapter's clock.
export const BUTTON_FRAME_MS = 3000;
// The pre-service items of listNovember8(): the Loop, 14 slides with no words, and the Countdown, one.
export const LOOP = '15C678B7-4F41-4CD7-8280-E240623ECBA8';
export const COUNTDOWN = 'DFF092C1-8840-49DC-9450-6F04A10FA358';

// Four songs in 4/4 at 120 BPM, for the pre-service check: There Is Freedom, as the October 25
// playlist has it, with a Count Off and an Outro with no group of their names, a section in other
// letter case than its group, and an End that clears after its Outro cleared, though the
// presentation has an Ending group; House of the Lord, whose item in
// October 11 is "House of the Lord - [ Full ]" and whose presentation has a Chorus and an Ending group
// for its End; Prayer, a placeholder in October 25; and a song in no playlist.
export const CHECKED_SET: CuePoint[] = [
  { name: '1 - Count Off (There Is Freedom)', time: 0 },
  { name: '1 - Verse 1', time: 8 },
  { name: '1 - pre chorus', time: 24 },
  { name: '1 - Chorus', time: 40 },
  { name: '1 - Outro', time: 56 },
  { name: '1 - End', time: 72 },
  { name: '2 - Chorus (House of the Lord)', time: 72 },
  { name: '2 - End', time: 88 },
  { name: '3 - Verse (Prayer)', time: 88 },
  { name: '3 - End', time: 104 },
  { name: '4 - Verse 1 (No Such Song)', time: 104 },
  { name: '4 - End', time: 120 },
];
export const fileCheck = ({ names = [], problems = [], notes = [] }: { names?: string[]; problems?: string[]; notes?: string[] }): PreServiceCheck => ({ kind: 'unmatched', names, problems, notes });
export const matched = (...notes: string[]): PreServiceCheck => ({ kind: 'matched', passText: 'Every song and section matches.', notes });
export const sameCheck = (check: PreServiceCheck) => (row: Connection) => JSON.stringify(row.check) === JSON.stringify(check);

// Whether the row's check is the one before a pick: no playlist picked, first, and after it only the
// slide timing file's own problems, such as a title that matches no song in the set or the libraries.
export const beforePick = (row: Connection) => row.check.kind === 'unmatched' && row.check.problems[0] === 'no playlist picked' && row.check.names.length === 0 && row.check.notes.length === 0;

// A rig on the set given, ProPresenter online with its playlists listed, and the producer's pick of
// the playlist, once ProPresenter's row shows a check run after it. slideTiming, setup and leadBeats
// are as for proRig.
export async function pickedRig(playlist: string, cuePoints: CuePoint[] = CHECKED_SET, slideTiming?: string, setup?: LiveSetup, leadBeats?: number | 'default') {
  const started = await proRig({ cuePoints, slideTiming, leadBeats, ...(setup && { setup }) });
  await started.row((row) => row.connection === 'online' && (row.pick?.options.length ?? 0) > 0 && beforePick(row));
  started.producer.send({ kind: 'pick', target: 'propresenter', choice: playlist });
  const shown = await started.row((row) => row.pick?.picked?.id === playlist && row.check.kind !== 'not-checked' && !beforePick(row));
  return { ...started, shown };
}

// The server moves the slides inside a section, on an even split of its bars: Ancient Gates from the
// November 8 playlist, whose Verse 1 (indexes 1 and 2), Verse 2 (3 and 4) and Chorus 1 (5 and 6) hold
// two slides each and Verse 3 (7, 8 and 9) three, on 8-bar sections in 4/4 at 120 BPM.
export const SLIDES_CUE_POINTS: CuePoint[] = [
  { name: '1 - Intro (Ancient Gates)', time: 0 },
  { name: '1 - Verse 1', time: 16 },
  { name: '1 - Verse 2', time: 48 },
  { name: '1 - Chorus 1', time: 80 },
  { name: '1 - Verse 3', time: 112 },
  { name: '1 - End', time: 144 },
];

// SLIDES_CUE_POINTS with a 2-bar Verse 3, whose 3 slides go on beats.
export const SHORT_VERSE_3: CuePoint[] = [...SLIDES_CUE_POINTS.slice(0, 5), { name: '1 - End', time: 120 }];

// SLIDES_CUE_POINTS with no End, followed by Holy Forever from its Count Off on the beat given, so
// Ancient Gates' last section, Verse 3 from 112, runs to that first locator (setlist-controller#314).
export const noEndThenHolyForever = (countOff: number): CuePoint[] => [
  ...SLIDES_CUE_POINTS.slice(0, 5),
  { name: '2 - Count Off (Holy Forever)', time: countOff },
  { name: '2 - Intro', time: countOff + 4 },
  { name: '2 - Verse 1', time: countOff + 12 },
  { name: '2 - End', time: countOff + 20 },
];

// The lateness log's lines, each parsed, but for its wall-clock time, or none while there is no file.
export const latenessLines = async (path: string) =>
  (await readFile(path, 'utf8').catch(() => ''))
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => Object.fromEntries(Object.entries(JSON.parse(line) as Record<string, unknown>).filter(([key]) => key !== 'time')));

// The same lines once the rig is closed, which writes the ones still held.
export const closedLog = async (path: string) => {
  await rig!.close();
  setRig(undefined);
  return latenessLines(path);
};

// The check's notes for Holy Forever's groups with no name, which hold words.
export const UNNAMED_11 = 'Holy Forever: unnamed group 11 (1 slide), no section shows it';
export const UNNAMED_12 = 'Holy Forever: unnamed group 12 (2 slides), no section shows it';

// setlist-controller#561: Next slide and Previous slide cross into the next or previous presentation
// item of the picked playlist, skipping headers and placeholders. listNovember8()'s November 8
// playlist holds, after its WORSHIP SET header, Ancient Gates, Holy Forever and Worthy Of It All, then
// a FACETIME header, Facetime (three slides), a SERVICE HOST header and MC (eleven slides).
export const FACETIME = '58C14FDA-CBDF-4A9C-900D-FE7D88E0E597';
export const MC = '4CC08029-E3AF-43EB-AC89-DF1065966DA0';
export const SCRIPTURE_READING = 'E46CBF0C-156E-4791-9B72-01DDC0938758';

// Presses the button once, and waits until ProPresenter has received that many commands more than
// before it, since a press that crosses sends the active path and then an index trigger.
export async function pressSending(producer: Awaited<ReturnType<typeof proRig>>['producer'], button: string, commands: number) {
  const before = commandsReceived().length;
  producer.send({ kind: 'run-button', target: 'propresenter', button });
  await vi.waitFor(() => expect(commandsReceived().length).toBe(before + commands), { interval: 5 });
  await pro!.idle();
}

// Holy Forever then Worthy Of It All, two songs of the set that sit next to each other in November 8.
export const HOLY_THEN_WORTHY: CuePoint[] = [
  { name: '1 - Verse 1 (Holy Forever)', time: 0 },
  { name: '1 - End', time: 16 },
  { name: '2 - Verse 1 (Worthy Of It All)', time: 16 },
  { name: '2 - End', time: 32 },
];

// An import is read-only, so a test that starts its own rig or fake, or closes one early, hands it over here.
export const setRig = (next: Rig | undefined) => void (rig = next);
export const setPro = (next: FakeProPresenter | undefined) => void (pro = next);
