import { readFileSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { decode, encode } from '../src/shared/osc.ts';
import { CHURCH_SHOW, RECORDED_SHOW, startFakeEos, type FakeEos } from './fake-eos.ts';

// Wire-conformance checks for the fake Eos against the real Eos 3.3.10 recordings in test/fixtures/eos/.

let eos: FakeEos | undefined;
let socket: Socket | undefined;

afterEach(async () => {
  socket?.destroy();
  socket = undefined;
  await eos?.close();
  eos = undefined;
});

type Recorded = { dir: 'app->eos' | 'eos->app'; address: string; hex: string };
const recording = (name: string): Recorded[] =>
  (JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/eos', `${name}.json`), 'utf8')) as { packets: Recorded[] }).packets;

async function connect(fake: FakeEos): Promise<{ packets: string[]; send(hex: string): void }> {
  const packets: string[] = [];
  let pending = Buffer.alloc(0);
  const connection = createConnection({ host: '127.0.0.1', port: fake.port });
  socket = connection;
  connection.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4 && pending.length >= 4 + pending.readInt32BE(0)) {
      packets.push(pending.subarray(4, 4 + pending.readInt32BE(0)).toString('hex'));
      pending = pending.subarray(4 + pending.readInt32BE(0));
    }
  });
  await new Promise<void>((done) => connection.once('connect', () => done()));
  return {
    packets,
    send(hex) {
      const packet = Buffer.from(hex, 'hex');
      const length = Buffer.alloc(4);
      length.writeInt32BE(packet.length);
      connection.write(Buffer.concat([length, packet]));
    },
  };
}

async function received(connection: { packets: string[] }, count: number): Promise<string[]> {
  await expect.poll(() => connection.packets.length).toBeGreaterThanOrEqual(count);
  return connection.packets;
}

const addressOf = (hex: string) => decode(Buffer.from(hex, 'hex'))!.address;

async function burst(connection: { packets: string[] }): Promise<string[]> {
  await expect.poll(() => connection.packets.map(addressOf).includes('/eos/out/cmd')).toBe(true);
  return connection.packets;
}

describe('fake Eos wire conformance against Eos 3.3.10 recordings', () => {
  it('answers /eos/ping byte for byte (ping.json)', async () => {
    eos = await startFakeEos();
    const ping = recording('ping');
    const connectCount = recording('connect').filter((packet) => packet.dir === 'eos->app').length;
    const connection = await connect(eos);
    await received(connection, connectCount);

    for (const packet of ping.filter((packet) => packet.dir === 'app->eos')) connection.send(packet.hex);

    const replies = ping.filter((packet) => packet.dir === 'eos->app').map((packet) => packet.hex);
    expect((await received(connection, connectCount + replies.length)).slice(connectCount)).toEqual(replies);
  });

  it('sends the recorded connect burst with no active cue (connect-no-active-cue.json)', async () => {
    const noActive = recording('connect-no-active-cue').filter((packet) => packet.dir === 'eos->app');
    eos = await startFakeEos();
    eos.setShow(RECORDED_SHOW);

    const connection = await connect(eos);

    expect(await burst(connection)).toEqual(noActive.map((packet) => packet.hex));
  });

  it('matches the Back on cue 1 fire sequence byte for byte (back-first-cue.json)', async () => {
    const backFirst = recording('back-first-cue');
    eos = await startFakeEos();
    const connection = await connect(eos);
    const sent = (await burst(connection)).length;
    eos.follow('1');
    await received(connection, sent + 1);

    for (const packet of backFirst.filter((packet) => packet.dir === 'app->eos')) connection.send(packet.hex);

    const fireOfCue0 = backFirst.findIndex((packet) => packet.address === '/eos/out/event/cue/1/0/fire');
    const replies = backFirst.slice(0, fireOfCue0 + 1).filter((packet) => packet.dir === 'eos->app').map((packet) => packet.hex);
    expect((await received(connection, sent + 1 + replies.length)).slice(sent + 1)).toEqual(replies);
  });

  it('sends subscribed cue-edit notifies byte for byte (cue-edit-at-keypad-subscribed.json)', async () => {
    const keypad = recording('cue-edit-at-keypad-subscribed');
    const subscribe = keypad.find((packet) => packet.dir === 'app->eos' && packet.address === '/eos/subscribe')!;
    const notifies = keypad.filter((packet) => packet.address.startsWith('/eos/out/notify/')).map((packet) => packet.hex);
    eos = await startFakeEos();
    const connection = await connect(eos);
    const sent = (await burst(connection)).length;
    connection.send(subscribe.hex);
    await expect.poll(() => eos!.received.map((message) => message.address)).toContain('/eos/subscribe');

    eos.editShow([...RECORDED_SHOW, { number: '900', label: '' }], { notify: 900 });
    eos.editShow(RECORDED_SHOW, { notify: 900 });

    const packets = (await received(connection, sent + notifies.length + 4)).slice(sent);
    expect(packets.filter((hex) => addressOf(hex).startsWith('/eos/out/notify/'))).toEqual(notifies);
  });

  it('encodes a link to another cue list as an OSC string in argument 19 (link-to-another-list.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(RECORDED_SHOW.map((cue) => (cue.number === '4' ? { ...cue, link: '99/1' } : cue)));
    const connection = await connect(eos);
    const sent = (await burst(connection)).length;

    connection.send(encode('/eos/get/cue/1/count', []).toString('hex'));
    connection.send(encode('/eos/get/cue/1/index', [{ int: 4 }]).toString('hex'));

    await expect.poll(() => connection.packets.slice(sent).map(addressOf)).toContain('/eos/out/get/cue/1/4/0/list/0/31');
    const reply = decode(Buffer.from(connection.packets.slice(sent).find((hex) => addressOf(hex) === '/eos/out/get/cue/1/4/0/list/0/31')!, 'hex'))!;
    expect(reply.args[19]).toBe('99/1');
    expect(reply.types[19]).toBe('s');
  });

  it('answers /eos/get/show/path byte for byte (show-path.json)', async () => {
    const showPath = recording('show-path');
    const recordedPath = '/Users/nick/Documents/ETC/Colour test recording 2026-11-12 15-40-53.esf3d';
    eos = await startFakeEos();
    eos.setShowPath(recordedPath);
    const connection = await connect(eos);
    const sent = (await burst(connection)).length;

    connection.send(showPath.find((packet) => packet.dir === 'app->eos' && packet.address === '/eos/get/show/path')!.hex);

    const reply = showPath.find((packet) => packet.address === '/eos/out/get/show/path')!;
    expect((await received(connection, sent + 1)).slice(sent)).toEqual([reply.hex]);
  });

  it('sends the recorded notifies for a cue label set (cue-label-set.json)', async () => {
    const labelSet = recording('cue-label-set');
    const subscribe = labelSet.find((packet) => packet.dir === 'app->eos' && packet.address === '/eos/subscribe')!;
    const set = labelSet.find((packet) => packet.dir === 'app->eos' && packet.address === '/eos/set/cue/1/1/label')!;
    const notifies = labelSet.filter((packet) => packet.address.startsWith('/eos/out/notify/')).map((packet) => packet.hex);
    eos = await startFakeEos();
    eos.setShow(CHURCH_SHOW);
    const connection = await connect(eos);
    const sent = (await burst(connection)).length;
    connection.send(subscribe.hex);

    connection.send(set.hex);
    connection.send(encode('/eos/ping', []).toString('hex'));

    await expect.poll(() => connection.packets.slice(sent).map(addressOf)).toContain('/eos/out/ping');
    expect(connection.packets.slice(sent)).toEqual([...notifies, encode('/eos/out/ping', []).toString('hex')]);
  });

  it('saves on Shift+Update with the recorded show-name and saved packets (show-save.json)', async () => {
    const save = recording('show-save');
    const keys = save.filter((packet) => packet.dir === 'app->eos' && packet.address.startsWith('/eos/key/'));
    const recordedPath = '/Users/nick/Documents/ETC/Colour test recording 2026-11-12 15-40-53.esf3d';
    eos = await startFakeEos();
    eos.setShowPath(recordedPath);
    const connection = await connect(eos);
    const sent = (await burst(connection)).length;

    for (const packet of keys) connection.send(packet.hex);
    connection.send(encode('/eos/ping', []).toString('hex'));

    await expect.poll(() => connection.packets.slice(sent).map(addressOf)).toContain('/eos/out/ping');
    const answers = save.filter((packet) => packet.dir === 'eos->app' && (packet.address === '/eos/out/show/name' || packet.address === '/eos/out/event/show/saved'));
    expect(connection.packets.slice(sent)).toEqual([...answers.map((packet) => packet.hex), encode('/eos/out/ping', []).toString('hex')]);
    expect(eos.saves()).toBe(1);
    expect(eos.showPath()).toMatch(/^\/Users\/nick\/Documents\/ETC\/Colour test recording \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}\.esf3d$/);
  });
});
