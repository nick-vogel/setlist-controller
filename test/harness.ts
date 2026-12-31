import { randomBytes } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import WebSocket from 'ws';
import { startFakeLive, type CuePoint, type FakeLive, type FakeLiveOptions } from '../src/fake-live/fake-live.ts';
import { manualClock, type Clock, type ManualClock } from '../src/server/clock.ts';
import { PROBE_INTERVAL_MS } from '../src/server/live-bridge.ts';
import { manualMidiInput, type ManualMidiInput } from '../src/server/midi-input.ts';
import type { ManualPowerSource } from '../src/server/power.ts';
import { startServer, type Server } from '../src/server/server.ts';
import { parseSet } from '../src/server/set-parser.ts';
import type { TargetKinds } from '../src/server/connections-config.ts';
import type { FlagDefinition } from '../src/server/flags.ts';
import type { Target } from '../src/server/target.ts';
import { PROBE } from '../src/shared/abletonosc.ts';
import { isReload } from '../src/shared/devices.ts';
import { readMessageFrame, type BandMessage } from '../src/shared/messages.ts';
import { SET_MANIFEST_FILE, type ManifestSong } from '../src/shared/set-manifest.ts';
import { isHeartbeat } from '../src/shared/heartbeat.ts';
import { cueClipName, cueSlots, CUES_TRACK } from '../src/shared/spoken-cues.ts';
import type { OscMessage } from '../src/shared/osc.ts';
import { leaderSocketPath, producerSocketPath, SETUP_CONNECTIONS_API, SETUP_DEVICES_API, SETUP_FLAGS_API, SETUP_PEDAL_API, SOCKET_PATHS } from '../src/shared/routes.ts';
import type { Device } from '../src/shared/devices.ts';
import type { ConnectionsStatus, FlagsStatus, PedalStatus } from '../src/shared/setup.ts';
import type { ProducerSnapshot, Snapshot } from '../src/shared/snapshot.ts';

// Every start_listen the server sends Live when it connects, in the order it sends them. Written out, not
// read from LISTENED_PROPERTIES, so a listener dropped from the server fails the tests that read it.
export const EVERY_START_LISTEN = [
  '/live/song/start_listen/current_song_time',
  '/live/song/start_listen/is_playing',
  '/live/song/start_listen/tempo',
  '/live/song/start_listen/signature_numerator',
  '/live/song/start_listen/signature_denominator',
  '/live/song/start_listen/loop_start',
  '/live/song/start_listen/loop_length',
  '/live/song/start_listen/loop',
  '/live/song/start_listen/metronome',
  '/live/song/start_listen/count_in_duration',
];

// A connections config that does not exist, for a test about something else: the server starts no target.
export const NO_CONNECTIONS = resolve(import.meta.dirname, 'fixtures/connections/missing.json');

// Seam 1: the real server against the fake Live, on ports the OS assigns.
export type Rig = {
  // The fake Live running now, or the last one stopped.
  live: FakeLive;
  // The messages that fake Live has received at the OSC address, in order.
  received(address: string): OscMessage[];
  server: Server;
  // The leader secret this rig's server was started with, new for every rig.
  leaderSecret: string;
  // The producer secret this rig's server was started with, new for every rig and never the leader's.
  producerSecret: string;
  // The server's clock. Only advance() moves it, so the bridge's probe never waits on real time.
  clock: ManualClock;
  // Moves the server's clock on by ms, a second at most at a time, and after each step waits for the
  // probes it sent to reach the fake Live, which answers each at once. One long advance sends several
  // probes with no answer read in between, and the bridge takes Live for lost. For a running fake
  // Live, and a clock that has only ever advanced. It counts the probes Live receives, so it works
  // while the fake Live holds its replies; hold for less than 3 probes, or the bridge takes Live for
  // lost.
  advanceConnected(ms: number): Promise<void>;
  // The server's MIDI input. send() delivers a message as the foot pedal would.
  midi: ManualMidiInput;
  // The foot pedal's status as the setup screen reads it, from the laptop itself. Resolves with the
  // first read that matches, asking again until one does. Rejects after WAIT_TIMEOUT_MS.
  pedal(matches?: (status: PedalStatus) => boolean): Promise<PedalStatus>;
  // The connections config and each target's row as the setup screen reads them, from the laptop
  // itself. Resolves with the first read that matches, asking again until one does. Rejects after
  // WAIT_TIMEOUT_MS.
  connectionsStatus(matches?: (status: ConnectionsStatus) => boolean): Promise<ConnectionsStatus>;
  // Every feature flag and its value, with each problem with the features block, as the setup screen
  // reads them, from the laptop itself. Resolves with the first read that matches, asking again until
  // one does. Rejects after WAIT_TIMEOUT_MS.
  flags(matches?: (status: FlagsStatus) => boolean): Promise<FlagsStatus>;
  // Every device in the hub's registry as the setup screen reads it, from the laptop itself. Resolves
  // with the first read that matches, asking again until one does. Rejects after WAIT_TIMEOUT_MS.
  devices(matches?: (devices: Device[]) => boolean): Promise<Device[]>;
  // Stops the fake Live, as Live quitting does. It answers nothing until startLive(), and the server has
  // read every reply it sent, so none reaches the server later as word from a Live that is gone.
  stopLive(): Promise<void>;
  // Starts a new fake Live on the same port with the same set and transport, and no listeners
  // registered, as a restarted Live has. It replies on the server's OSC receive port, where it sends
  // /live/startup when the changes ask for it. Changes, such as each track's volume, replace the start
  // setup's. Nothing the server sent while Live was gone reaches the new fake Live: under load,
  // loopback delivers a datagram sent to the closed port late, to whatever holds the port by then,
  // so startLive drains the port before the new fake Live binds it. A real Live takes seconds to
  // restart, so production never sees this.
  startLive(changes?: LiveSetup): Promise<void>;
  // The view-only connection, as on the band's phones.
  connectViewer(): Promise<Client>;
  // The control connection, as on the leader's iPad, on the leader socket for the rig's secret.
  connectLeader(): Promise<Client>;
  // The producer's connection, on the producer socket for the rig's producer secret.
  connectProducer(): Promise<Client<ProducerSnapshot>>;
  close(): Promise<void>;
};

// S is the snapshot shape the client's role receives: a producer's carries the connections part.
export type Client<S extends Snapshot = Snapshot> = {
  // Resolves with the first snapshot, received or still to come, that matches.
  // Rejects after WAIT_TIMEOUT_MS, so a server that stops answering fails the test plainly.
  snapshot(matches?: (snapshot: S) => boolean): Promise<S>;
  // Resolves with the first snapshot received from now on that matches. One received before the call never counts.
  next(matches: (snapshot: S) => boolean): Promise<S>;
  // Every snapshot this client has received, in order. Heartbeats are not snapshots and are left out.
  received: S[];
  // How many heartbeats this client has received.
  readonly heartbeats: number;
  // How many reload frames this client has received.
  readonly reloads: number;
  // Every message frame this client has received, in order: the message, or null where it cleared one.
  messages: (BandMessage | null)[];
  // Sends a command as JSON, whatever its shape.
  send(command: unknown): void;
  // Resolves once the server has handled every message this client sent before it.
  flush(): Promise<void>;
  close(): void;
};

// The fake Live's transport at startup, such as its tempo and time signature. A CUES track given no
// clips holds the ones a build of the rig's locators lays out (builtCues), so a test reads a set as
// built unless it gives the clips itself.
export type LiveSetup = Omit<FakeLiveOptions, 'cuePoints' | 'host' | 'port' | 'replyPort' | 'clock'>;

// The setup with a CUES track given no clips holding a clip per spoken cue of the locators, named and
// in the slots a build gives them (cueSlots, cueClipName). A test's own expectations, such as the slot
// a tap fires, stay written out, so they still catch a change to the build's layout.
function builtCues(cuePoints: CuePoint[], setup: LiveSetup): LiveSetup {
  if (!setup.tracks?.some((track) => track.name === CUES_TRACK && track.clips === undefined)) return setup;
  const clips = cueSlots(parseSet(cuePoints).songs).map(({ song, name }) => cueClipName(song, name));
  return { ...setup, tracks: setup.tracks.map((track) => (track.name === CUES_TRACK && track.clips === undefined ? { ...track, clips } : track)) };
}

export type RigOptions = {
  // False starts the server while Live is down, as when the app starts it before Live opens. Defaults to true.
  liveRunning?: boolean;
  // The pedal config file the server reads at start. With none, the pedal has no mapping.
  pedalConfig?: string;
  // The connection targets the server starts with, such as a fake target (fake-target.ts). None by
  // default.
  targets?: Target[];
  // The connections config file the server reads at start. Defaults to NO_CONNECTIONS, so no target
  // starts from a file.
  connectionsConfig?: string;
  // The target kinds that file may name, such as a fake kind (fake-target.ts). None by default.
  targetKinds?: TargetKinds;
  // The feature flag registry, such as one a flagged epic's test turns on with a features fixture.
  // The real registry by default, so with the default connections config every flag reads its
  // registry default.
  flags?: FlagDefinition[];
  // The lateness log the server writes. None by default, so no test writes one unless it asks.
  latenessLog?: { path: string; maxBytes?: number };
  // The set manifest the server reads and watches, always inside the worktree. None by default, so no
  // song has a chart and no test reads the home folder.
  setManifest?: string;
  // Times the hub's position-only broadcast pacing (~20 Hz). Defaults to real time, matching
  // production, while tests of the pacing pass a manual clock they move by hand.
  hubClock?: Clock;
  heartbeatMs?: number;
  // The playback Mac's power source, such as manualPowerSource() (power.ts), which the test sets by
  // hand. Given, the server adds the Playback Mac row after the others. None by default, so the power
  // is not known and no test's rows change.
  power?: ManualPowerSource;
};

export async function startRig(
  cuePoints: CuePoint[],
  setup: LiveSetup = {},
  { liveRunning = true, pedalConfig, targets, connectionsConfig = NO_CONNECTIONS, targetKinds, flags, latenessLog, setManifest, hubClock, heartbeatMs, power }: RigOptions = {},
): Promise<Rig> {
  let live = await startFakeLive({ cuePoints, ...builtCues(cuePoints, setup) });
  let running = true;
  const closeLive = async () => {
    if (!running) return;
    running = false;
    await live.close();
  };
  // The port stays reserved for the fake Live that starts later.
  if (!liveRunning) await closeLive();
  const clock = manualClock();
  const midi = manualMidiInput();
  const leaderSecret = randomBytes(16).toString('hex');
  const producerSecret = randomBytes(16).toString('hex');
  const { result: server, sockets } = await withUdpSockets(() => startServer({
    httpHost: '127.0.0.1',
    httpPort: 0,
    oscSendPort: live.port,
    oscReceivePort: 0,
    clock,
    hubClock,
    heartbeatMs,
    midiInput: midi,
    pedalConfigPath: pedalConfig,
    targets,
    connectionsConfigPath: connectionsConfig,
    targetKinds,
    flags,
    setManifestPath: setManifest,
    leaderSecret,
    producerSecret,
    latenessLog,
    powerSource: power,
  }));
  const bridge = sockets.find((socket) => portOf(socket) === server.oscReceivePort);
  if (!bridge) throw new Error("The harness found no UDP socket at the server's OSC receive port.");
  const clients: { close(): void }[] = [];
  const open = async <S extends Snapshot = Snapshot>(path: string) => {
    const client = await connect<S>(`ws://127.0.0.1:${server.httpPort}${path}`);
    clients.push(client);
    return client;
  };

  return {
    get live() {
      return live;
    },
    received: (address) => live.received.filter((message) => message.address === address),
    server,
    leaderSecret,
    producerSecret,
    clock,
    async advanceConnected(ms) {
      const probes = () => live.received.filter((message) => message.address === PROBE).length;
      for (let left = ms; left > 0; ) {
        const step = Math.min(PROBE_INTERVAL_MS, left);
        left -= step;
        const [before, sent] = [clock.now(), probes()];
        clock.advance(step);
        // The clock starts at 0 with the bridge, so the bridge probes on each whole interval.
        const due = Math.floor(clock.now() / PROBE_INTERVAL_MS) - Math.floor(before / PROBE_INTERVAL_MS);
        await until(() => probes() >= sent + due, `the fake Live to receive ${due} more probes`);
      }
    },
    midi,
    pedal: (matches = any) => readUntil<PedalStatus>(server.httpPort, SETUP_PEDAL_API, 'a pedal status', matches),
    connectionsStatus: (matches = any) => readUntil<ConnectionsStatus>(server.httpPort, SETUP_CONNECTIONS_API, 'a connections status', matches),
    flags: (matches = any) => readUntil<FlagsStatus>(server.httpPort, SETUP_FLAGS_API, 'the flags', matches),
    devices: (matches = any) => readUntil<Device[]>(server.httpPort, SETUP_DEVICES_API, 'the devices', matches),
    async stopLive() {
      if (!running) return;
      await closeLive();
      // A server that has closed reads nothing more.
      if (portOf(bridge) !== null) await readAll(bridge);
    },
    async startLive(changes = {}) {
      if (running) throw new Error('The fake Live is already running');
      await drain(live.port);
      live = await startFakeLive({ cuePoints, ...builtCues(cuePoints, { ...setup, ...changes }), port: live.port, replyPort: server.oscReceivePort });
      running = true;
    },
    connectViewer: () => open(SOCKET_PATHS.viewer),
    connectLeader: () => open(leaderSocketPath(leaderSecret)),
    connectProducer: () => open<ProducerSnapshot>(producerSocketPath(producerSecret)),
    close: () =>
      closeInOrder([
        { what: 'the harness clients', close: () => clients.forEach((client) => client.close()) },
        { what: 'the server', close: () => server.close() },
        { what: 'the fake Live', close: closeLive },
      ]),
  };
}

// The whole budget for a rig's close. Far under Vitest's test timeout (vitest.config.ts) and Playwright's
// 30s, so a close that cannot finish fails with what is still open, not with the test timeout. A
// healthy close takes milliseconds.
export const CLOSE_TIMEOUT_MS = 3000;
// What each step after the deadline still gets, so every socket and server has its close called.
const CLOSE_GRACE_MS = 200;

export type CloseStep = { what: string; close: () => void | Promise<void> };

// Closes each step in order against one shared deadline. A step still open when its time runs out
// is recorded, and the steps after it still run. Rejects once at the end, naming every step still
// open, or with the first step's own error when every step settled. The harness serves Playwright
// too, so it times with setTimeout, not Vitest, and it clears every timer it sets.
export async function closeInOrder(steps: CloseStep[], timeoutMs = CLOSE_TIMEOUT_MS): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  const open: string[] = [];
  const errors: unknown[] = [];
  for (const step of steps) {
    // Inside the shared deadline, the message names the whole budget; past it, the step's grace.
    const left = deadline - performance.now();
    const [waitMs, waited] = left > CLOSE_GRACE_MS ? [left, timeoutMs] : [CLOSE_GRACE_MS, CLOSE_GRACE_MS];
    // A step that rejects after its time ran out is caught here, so it never goes unhandled.
    const closed = Promise.resolve()
      .then(step.close)
      .then(
        () => 'closed' as const,
        (error: unknown) => ({ error }),
      );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'open'>((resolve) => (timer = setTimeout(() => resolve('open'), waitMs)));
    const outcome = await Promise.race([closed, timedOut]);
    clearTimeout(timer);
    if (outcome === 'open') open.push(`The rig's close waited ${waited}ms for ${step.what} to close; it is still open.`);
    else if (outcome !== 'closed') errors.push(outcome.error);
  }
  if (open.length > 0) throw new Error(open.join(' '), errors.length > 0 ? { cause: errors[0] } : undefined);
  if (errors.length > 0) throw errors[0];
}

// Long enough for the file rename in a save, which a busy Mac held up for more than 4.8 s (2026-12-29), and shorter than
// Vitest's own test timeout (vitest.config.ts), so this error is the one a test reports.
const WAIT_TIMEOUT_MS = 8000;

// Resolves once condition holds. The harness serves Playwright too, so it polls without Vitest.
async function until(condition: () => boolean, what: string): Promise<void> {
  const start = performance.now();
  while (!condition()) {
    if (performance.now() - start > WAIT_TIMEOUT_MS) throw new Error(`Waited ${WAIT_TIMEOUT_MS}ms for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// Not OSC, whose packets start with '/' or '#bundle', so nothing can mistake it for a message.
const DRAIN_MARKER = Buffer.from('drain');

// Takes every datagram still on its way to the 127.0.0.1 port and drops it. A sink binds the port and
// sends itself a marker; loopback delivers in order, so once the marker arrives, everything sent to
// the port before it has arrived too. Then the sink closes, freeing the port.
async function drain(port: number): Promise<void> {
  const sink = createSocket('udp4');
  let marked = false;
  sink.on('message', (message) => {
    if (message.equals(DRAIN_MARKER)) marked = true;
  });
  await new Promise<void>((resolve, reject) => {
    sink.once('error', reject);
    sink.bind(port, '127.0.0.1', () => {
      sink.off('error', reject);
      resolve();
    });
  });
  try {
    await new Promise<void>((resolve, reject) => sink.send(DRAIN_MARKER, port, '127.0.0.1', (error) => (error ? reject(error) : resolve())));
    await until(() => marked, `the drain marker to come back on port ${port}`);
  } finally {
    await new Promise<void>((resolve) => sink.close(() => resolve()));
  }
}

// Runs start and gives its result with every UDP socket this process made meanwhile, from the
// diagnostics channel node:dgram reports each on.
async function withUdpSockets<T>(start: () => Promise<T>): Promise<{ result: T; sockets: Socket[] }> {
  const sockets: Socket[] = [];
  const made = (message: unknown) => void sockets.push((message as { socket: Socket }).socket);
  subscribe('udp.socket', made);
  try {
    return { result: await start(), sockets };
  } finally {
    unsubscribe('udp.socket', made);
  }
}

// The port a UDP socket is bound to, or null for one not bound, such as a target's own.
function portOf(socket: Socket): number | null {
  try {
    return socket.address().port;
  } catch {
    return null;
  }
}

// Resolves once this process has read every datagram already sent to the bound socket: it sends the
// socket a marker, which loopback delivers after them. The server's bridge drops the marker unseen,
// since it is not OSC.
async function readAll(socket: Socket): Promise<void> {
  let marked = false;
  const read = (message: Buffer) => {
    if (message.equals(DRAIN_MARKER)) marked = true;
  };
  const { port } = socket.address();
  const sender = createSocket('udp4');
  socket.on('message', read);
  try {
    await new Promise<void>((resolve, reject) => sender.send(DRAIN_MARKER, port, '127.0.0.1', (error) => (error ? reject(error) : resolve())));
    await until(() => marked, `the drain marker to come back on port ${port}`);
  } finally {
    socket.off('message', read);
    sender.close();
  }
}

// Reads a laptop-only setup route until a read matches. Rejects after WAIT_TIMEOUT_MS.
async function readUntil<T>(port: number, path: string, what: string, matches: (value: T) => boolean): Promise<T> {
  const start = performance.now();
  for (;;) {
    const value = await readSetup<T>(port, path, what);
    if (matches(value)) return value;
    if (performance.now() - start > WAIT_TIMEOUT_MS) {
      throw new Error(`Waited ${WAIT_TIMEOUT_MS}ms for ${what} matching \`${matches.name || 'the given predicate'}\`.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

// A GET of a setup route from 127.0.0.1, which is the laptop to the server. No keep-alive, so
// closing the server does not wait on an idle connection. Exported for a server started without a rig.
export function readSetup<T>(port: number, path: string, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, path, agent: false }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.once('end', () => {
        if (response.statusCode !== 200) reject(new Error(`${what} answered ${response.statusCode}: ${body.slice(0, 200)}`));
        else resolve(JSON.parse(body) as T);
      });
    });
    outgoing.once('error', reject);
    outgoing.end();
  });
}

// A set that has loaded, as opposed to the empty snapshot before Live answers.
export const loaded = (snapshot: Snapshot) => snapshot.set !== null;

// The server hears Live's count-in setting on the last listener it registers, and no page shows it.
// Once the fake Live has answered that listener, a move of the stopped playhead to that beat, which
// the fake Live reports after it, shows the server has heard the setting too. Resolves with the
// client's snapshot of the move.
export async function heardCountIn(rig: Rig, client: Client, beats: number): Promise<Snapshot> {
  await until(() => rig.received('/live/song/start_listen/count_in_duration').length > 0, "the fake Live's count_in_duration listener");
  rig.live.setPosition(beats);
  return client.snapshot((snapshot) => loaded(snapshot) && snapshot.position === beats);
}
const any = () => true;

export function connect<S extends Snapshot = Snapshot>(url: string): Promise<Client<S>> {
  const socket = new WebSocket(url);
  const received: S[] = [];
  const waiting: { matches: (snapshot: S) => boolean; resolve: (snapshot: S) => void }[] = [];
  let heartbeats = 0;
  let reloads = 0;
  const messages: (BandMessage | null)[] = [];

  socket.on('message', (data) => {
    // A heartbeat would read as a snapshot whose set is not null, so it is counted and never offered.
    if (isHeartbeat(data)) {
      heartbeats += 1;
      return;
    }
    if (isReload(data)) {
      reloads += 1;
      return;
    }
    const message = readMessageFrame(data);
    if (message !== undefined) {
      messages.push(message);
      return;
    }
    const snapshot = JSON.parse(String(data)) as S;
    received.push(snapshot);
    for (const waiter of [...waiting]) {
      if (waiter.matches(snapshot)) {
        waiting.splice(waiting.indexOf(waiter), 1);
        waiter.resolve(snapshot);
      }
    }
  });

  const snapshot = (matches: (snapshot: S) => boolean = any): Promise<S> => {
    const found = received.find(matches);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const waiter = {
        matches,
        resolve(snapshot: S) {
          clearTimeout(timer);
          resolve(snapshot);
        },
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(waiter), 1);
        const wanted = matches.name || 'the given predicate';
        reject(new Error(`Waited ${WAIT_TIMEOUT_MS}ms for a snapshot matching \`${wanted}\`; got ${received.length} that did not.`));
      }, WAIT_TIMEOUT_MS);
      waiting.push(waiter);
    });
  };

  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.once('open', () =>
      resolve({
        snapshot,
        next(matches) {
          const start = received.length;
          return snapshot((candidate) => received.indexOf(candidate) >= start && matches(candidate));
        },
        received,
        get heartbeats() {
          return heartbeats;
        },
        get reloads() {
          return reloads;
        },
        messages,
        send: (command) => socket.send(JSON.stringify(command)),
        // The server reads a connection's frames in order and answers a ping as it reads it, so the
        // pong comes back only after every earlier message has been handled.
        flush: () =>
          new Promise((resolve) => {
            socket.once('pong', () => resolve());
            socket.ping();
          }),
        close: () => socket.close(),
      }),
    );
  });
}

// The folders writeManifestFile made, which removeManifestFiles removes.
const manifestFolders: string[] = [];

// Writes a set manifest of these songs to a new folder under dist/, for a rig's setManifest, and gives its path.
export async function writeManifestFile(songs: ManifestSong[]): Promise<string> {
  const dist = resolve(import.meta.dirname, '../dist');
  await mkdir(dist, { recursive: true });
  const folder = await mkdtemp(join(dist, 'set-manifest-'));
  manifestFolders.push(folder);
  const path = join(folder, SET_MANIFEST_FILE);
  await writeFile(path, JSON.stringify({ songs }));
  return path;
}

// Removes every folder writeManifestFile made, for a test's clean-up.
export async function removeManifestFiles(): Promise<void> {
  await Promise.all(manifestFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
}

const logFolders: string[] = [];

// A new, empty folder for a test's lateness log, under dist/, never the OS temp folder.
export async function newLogDir(): Promise<string> {
  const dist = resolve(import.meta.dirname, '../dist');
  await mkdir(dist, { recursive: true });
  const folder = await mkdtemp(join(dist, 'lateness-'));
  logFolders.push(folder);
  return folder;
}

// Removes every folder newLogDir made, for a test's clean-up. Call it once the rig has closed, since an open rig still writes.
export async function removeLogDirs(): Promise<void> {
  await Promise.all(logFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
}

// The options of a vi.waitFor on the lateness log, on a file of picks, or on anything else a busy Mac holds up for longer
// than Vitest's default of 1 s: the server moves and writes each file, and a rename can stall for seconds.
export const LOG_WAIT = { timeout: WAIT_TIMEOUT_MS };

// The lateness log's lines, each parsed, or none while there is no file.
export async function linesOf(path: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(path, 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

// The log's lines but for each one's wall-clock time.
export const withoutTime = (lines: Record<string, unknown>[]) => lines.map((line) => Object.fromEntries(Object.entries(line).filter(([key]) => key !== 'time')));
