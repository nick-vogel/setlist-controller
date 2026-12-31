import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { manualClock } from '../src/server/clock.ts';
import { eosKind } from '../src/server/eos.ts';
import { frame } from '../src/server/osc-tcp.ts';
import type { Target, TargetReport } from '../src/server/target.ts';
import { encode } from '../src/shared/osc.ts';

// What the lights log while they cannot reach Eos, from the target the server builds (eosKind), on a
// manual clock. Loopback gives no EHOSTDOWN, so node:net hands the lights a connection the test
// fails or answers, with Node's own error text. Nothing here opens a socket.

class FakeConnection extends EventEmitter {
  destroyed = false;
  readonly host: string;
  constructor(host: string) {
    super();
    this.host = host;
  }
  write() {
    return true;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('close');
  }
}

const net = vi.hoisted(() => ({ connections: [] as unknown[] }));
vi.mock('node:net', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:net')>()),
  createConnection: ({ host }: { host: string }) => {
    const connection = new FakeConnection(host);
    net.connections.push(connection);
    return connection;
  },
}));

const IMAC = '192.0.2.21';
const PRODUCTION = '192.0.2.22';
const RETRY_MS = 5000;
const CONNECT_TIMEOUT_MS = 3000;

let target: Target | undefined;
let logged: string[] = [];

beforeEach(() => {
  net.connections = [];
  logged = [];
  vi.spyOn(console, 'error').mockImplementation((line: string) => void logged.push(line));
});

afterEach(async () => {
  await target?.stop();
  target = undefined;
  vi.restoreAllMocks();
});

type Outcome = 'EHOSTDOWN' | 'ENETUNREACH' | 'no answer';

// The lights started on the first of two Macs, with each problem text their row was given.
async function startLights() {
  const clock = manualClock();
  const created = eosKind({ clock }).create({ hosts: [{ name: 'iMac', host: IMAC }, { name: 'Production Mac', host: PRODUCTION }], cueList: 1 });
  if (!('target' in created)) throw new Error(created.problems.join(' '));
  target = created.target;
  const row: string[] = [];
  const ignore = () => {};
  const report: TargetReport = {
    status: ignore,
    changedByHand: ignore,
    movedOut: ignore,
    state: ignore,
    indicator: ignore,
    actedOn: ignore,
    missed: ignore,
    problem: (problem) => void (problem !== null && row.push(problem)),
    pick: ignore,
    switched: ignore,
    fileChanged: ignore,
  };
  await target.start(report);

  const latest = () => net.connections.at(-1) as FakeConnection;
  // macOS picks a new local port for each try.
  let localPort = 50000;
  // Ends the try in hand that way.
  const end = (outcome: Outcome) => {
    if (outcome === 'no answer') return clock.advance(CONNECT_TIMEOUT_MS);
    localPort += 1;
    const connection = latest();
    connection.emit('error', new Error(`connect ${outcome} ${connection.host}:3032 - Local (192.0.2.9:${localPort})`));
    connection.destroy();
  };
  const retry = () => {
    const tries = net.connections.length;
    clock.advance(RETRY_MS);
    expect(net.connections).toHaveLength(tries + 1);
  };
  const answer = () => latest().emit('data', frame(encode('/eos/out/user', [{ int: 1 }])));
  return { row, end, retry, answer, close: () => latest().destroy(), pick: (name: string) => target!.pick!(name, null) };
}

const failed = (outcome: Outcome, mac = 'iMac', host = IMAC) =>
  outcome === 'no answer'
    ? `The lights could not reach Eos on ${mac} at ${host}:3032: no answer within 3 seconds. Check the address, that OSC RX and TX are on, and that the OSC TCP mode is OSC 1.0.`
    : `The lights could not connect to Eos on ${mac} at ${host}:3032: connect ${outcome} ${host}:3032.`;
const line = (text: string) => `Setlist server: ${text}`;

describe('the log while the lights cannot reach Eos', () => {
  it('holds each reason once per outage, while the row shows the reason of every try', async () => {
    const lights = await startLights();
    const outage: Outcome[] = ['EHOSTDOWN', 'EHOSTDOWN', 'no answer', 'EHOSTDOWN', 'ENETUNREACH', 'EHOSTDOWN'];

    outage.forEach((outcome, index) => {
      if (index > 0) lights.retry();
      lights.end(outcome);
    });

    expect(logged).toEqual([line(failed('EHOSTDOWN')), line(failed('no answer')), line(failed('ENETUNREACH'))]);
    expect(lights.row).toEqual(outage.map((outcome) => failed(outcome)));
  });

  it('holds a reason again in the next outage, after the line that says Eos answers', async () => {
    const lights = await startLights();
    lights.end('EHOSTDOWN');
    lights.retry();
    lights.end('no answer');
    lights.retry();

    lights.answer();
    lights.close();
    lights.retry();
    lights.end('EHOSTDOWN');

    expect(logged).toEqual([
      line(failed('EHOSTDOWN')),
      line(failed('no answer')),
      line(`Eos on iMac answers the lights at ${IMAC}:3032.`),
      line(`Eos on iMac at ${IMAC}:3032 closed the connection to the lights.`),
      line(failed('EHOSTDOWN')),
    ]);
  });

  it('holds a reason again after a move to another Mac, and says no Mac answers whose outage it never logged', async () => {
    const lights = await startLights();
    lights.end('EHOSTDOWN');

    lights.pick('Production Mac');
    lights.end('EHOSTDOWN');
    lights.pick('iMac');
    lights.end('EHOSTDOWN');
    lights.pick('Production Mac');
    lights.answer();

    expect(logged).toEqual([line(failed('EHOSTDOWN')), line(failed('EHOSTDOWN', 'Production Mac', PRODUCTION)), line(failed('EHOSTDOWN'))]);
  });
});
