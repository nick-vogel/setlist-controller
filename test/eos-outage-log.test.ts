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

// The lights started on the first of two Macs, at that host, with each problem text their row was given.
async function startLights(host = IMAC) {
  const clock = manualClock();
  const created = eosKind({ clock }).create({ hosts: [{ name: 'iMac', host }, { name: 'Production Mac', host: PRODUCTION }], cueList: 1 });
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
  const failWith = (error: Error) => {
    latest().emit('error', error);
    latest().destroy();
  };
  // Ends the try in hand that way.
  const end = (outcome: Outcome) => {
    if (outcome === 'no answer') return clock.advance(CONNECT_TIMEOUT_MS);
    localPort += 1;
    failWith(new Error(`connect ${outcome} ${latest().host}:3032 - Local (192.0.2.9:${localPort})`));
  };
  const retry = () => {
    const tries = net.connections.length;
    clock.advance(RETRY_MS);
    expect(net.connections).toHaveLength(tries + 1);
  };
  const answer = () => latest().emit('data', frame(encode('/eos/out/user', [{ int: 1 }])));
  return { row, end, failWith, retry, answer, close: () => latest().destroy(), pick: (name: string) => target!.pick!(name, null) };
}

const failed = (outcome: Outcome, mac = 'iMac', host = IMAC) =>
  outcome === 'no answer'
    ? `The lights could not reach Eos on ${mac} at ${host}:3032: no answer within 3 seconds. Check the address, that OSC RX and TX are on, and that the OSC TCP mode is OSC 1.0.`
    : `The lights could not connect to Eos on ${mac} at ${host}:3032: connect ${outcome} ${host}:3032.`;

// A host name with two addresses, and what Node gives when no address connects: one error that holds
// an error for each address, with an empty message of its own.
const NAMED = 'imac.local';
const refusedBy = (address: string, code: string, localPort = 50001) =>
  Object.assign(new Error(`connect ${code} ${address}:3032 - Local (192.0.2.9:${localPort})`), { code });
const everyAddress = (...causes: unknown[]) => new AggregateError(causes, '');
const atName = (reason: string) => `The lights could not connect to Eos on iMac at ${NAMED}:3032: ${reason}`;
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

  it('names why each address of a host name failed, so a new cause after a timeout is logged', async () => {
    const lights = await startLights(NAMED);
    const all = (code: string, localPort: number) => everyAddress(refusedBy('2001:db8::21', code, localPort), refusedBy(IMAC, code, localPort));

    lights.failWith(all('ENETUNREACH', 50001));
    lights.retry();
    lights.end('no answer');
    lights.retry();
    lights.failWith(all('ECONNREFUSED', 50002));
    lights.retry();
    lights.failWith(all('ENETUNREACH', 50003));

    const [unreachable, silent, refused] = [atName('ENETUNREACH.'), failed('no answer', 'iMac', NAMED), atName('ECONNREFUSED.')];
    expect(logged).toEqual([line(unreachable), line(silent), line(refused)]);
    expect(lights.row).toEqual([unreachable, silent, refused, unreachable]);
  });

  it('holds the causes of a host name once, in whichever order its addresses were tried', async () => {
    const lights = await startLights(NAMED);
    const unreachable = refusedBy('2001:db8::21', 'ENETUNREACH');
    const refused = refusedBy(IMAC, 'ECONNREFUSED');

    lights.failWith(everyAddress(unreachable, refused));
    lights.retry();
    lights.failWith(everyAddress(refused, unreachable));

    const both = atName('ECONNREFUSED, ENETUNREACH.');
    expect(logged).toEqual([line(both)]);
    expect(lights.row).toEqual([both, both]);
  });

  it('holds a cause with no code by its message, without the local port that changes on every try', async () => {
    const lights = await startLights(NAMED);
    const uncoded = (localPort: number) => everyAddress(new Error(`connect failed ${IMAC}:3032 - Local (192.0.2.9:${localPort})`), new Error(''));

    lights.failWith(uncoded(50001));
    lights.retry();
    lights.failWith(uncoded(50002));

    expect(logged).toEqual([line(atName(`connect failed ${IMAC}:3032.`))]);
  });

  it.each([
    ['its own message', new AggregateError([], `connect failed - Local (192.0.2.9:50001)`), 'connect failed.'],
    ['its own code', Object.assign(everyAddress(new Error('')), { code: 'ECONNREFUSED' }), 'ECONNREFUSED.'],
    ['that the connection failed', everyAddress(), 'the connection failed.'],
  ])('gives a failure whose addresses name no cause %s', async (_reason, error, reason) => {
    const lights = await startLights(NAMED);

    lights.failWith(error);

    expect(logged).toEqual([line(atName(reason))]);
    expect(lights.row).toEqual([atName(reason)]);
  });
});
