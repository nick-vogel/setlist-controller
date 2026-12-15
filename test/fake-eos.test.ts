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

describe("the fake Eos's Copy To", () => {
  // The church show with the labels its cues had before the label set of 2026-11-12, and levels that make channel 16
  // read in 1/22 what cue-copy-to.json read there.
  const churchShow = () => CHURCH_SHOW.map((cue) => ({ ...cue, label: { '1': 'Ancient Gates', '11': 'Holy Forever', '22': 'Worthy Of It All' }[cue.number] ?? cue.label }));
  const LEVELS = { '1': { 16: { intensity: 72, colour: [50.48, 50.78, 100] as [number, number, number] } }, '22': { 16: { intensity: 62 } } };
  const hex = (address: string, args: Parameters<typeof encode>[1] = []) => encode(address, args).toString('hex');
  const readable = (packets: string[]) => packets.map((packet) => decode(Buffer.from(packet, 'hex'))!).map((message) => [message.address, ...message.args]);
  // The packets a recording sent to that address, and the ones Eos sent on the addresses that match, each in order.
  const sentIn = (name: string, address: string) => recording(name).filter((packet) => packet.dir === 'app->eos' && packet.address === address).map((packet) => packet.hex);
  const answeredIn = (name: string, addresses: RegExp) => recording(name).filter((packet) => packet.dir === 'eos->app' && addresses.test(packet.address)).map((packet) => packet.hex);
  const LINES_AND_NOTIFIES = /^\/eos\/out\/(user\/1\/cmd|cmd|notify\/.*)$/;
  type Connection = { packets: string[]; send(hex: string): void };

  // Sends those packets, in order, and gives every packet the fake sent for them: a ping is answered at once, so what
  // came before its reply is all of it.
  async function exchange(connection: Connection, packets: string[]): Promise<string[]> {
    const sent = connection.packets.length;
    for (const packet of packets) connection.send(packet);
    connection.send(hex('/eos/ping'));
    await expect.poll(() => connection.packets.slice(sent).map(addressOf)).toContain('/eos/out/ping');
    return connection.packets.slice(sent, -1);
  }

  // The fake on the church show, with a connection that subscribed and has had one notified edit, the label set of
  // cue-label-set.json, as the connection of each recording had before its copy.
  async function subscribedAfterOneEdit(): Promise<Connection> {
    eos = await startFakeEos();
    eos.setShow(churchShow());
    eos.setLevels(LEVELS);
    const connection = await connect(eos);
    await burst(connection);
    await exchange(connection, [...sentIn('cue-copy-to', '/eos/subscribe').slice(0, 1), ...sentIn('cue-label-set', '/eos/set/cue/1/1/label')]);
    return connection;
  }

  it('makes the new cue with the command line Eos sent, which names the new cue and asks for no confirmation, and the notify pair, byte for byte, and the copy then reads as its source (cue-copy-to.json)', async () => {
    const connection = await subscribedAfterOneEdit();
    const [copy, goTo] = sentIn('cue-copy-to', '/eos/newcmd');

    const answers = await exchange(connection, [copy!]);

    expect(readable(answers)).toEqual([
      ['/eos/out/user/1/cmd', 'LIVE: Cue  23 : Cue 1 / 22 Copy To Cue 1 / 23 #', 0],
      ['/eos/out/cmd', 'LIVE: Cue  23 : Cue 1 / 22 Copy To Cue 1 / 23 #', 0],
      ['/eos/out/notify/cue/1/list/0/2', 2, 23],
      ['/eos/out/notify/cuelist/list/0/2', 3, 1],
    ]);
    expect(answers).toEqual(answeredIn('cue-copy-to', LINES_AND_NOTIFIES).slice(0, 4));
    expect(eos!.cues().map(({ number, label }) => [number, label])).toEqual([
      ['0.5', 'Walk-in'],
      ['1', 'Test Song A'],
      ['11', 'Holy Forever'],
      ['22', 'Worthy Of It All'],
      ['23', 'Worthy Of It All'],
      ['35', 'Closing'],
      ['36', 'Meet and greet'],
      ['37', 'Speaker'],
      ['38', 'Walk-out'],
    ]);
    // After a Go To Cue 1/23, channel 16 reads 1/22's levels: intensity 62, red 50.48, green 50.78 and blue 100. The
    // fake sends the fire event before the command line, as channel-params.json has them, so the order is not compared.
    const read = await exchange(connection, [goTo!, ...sentIn('cue-copy-to', '/eos/get/params/16')]);
    const recorded = [...answeredIn('cue-copy-to', /^\/eos\/out\/(user\/1\/cmd|cmd)$/).slice(2), ...answeredIn('cue-copy-to', /^\/eos\/out\/(event\/cue\/1\/23\/fire|get\/params\/16)$/)];
    expect(readable(read.toSorted())).toEqual(readable(recorded.toSorted()));
    expect(read.toSorted()).toEqual(recorded.toSorted());
    expect(eos!.levels()['23']).toEqual(eos!.levels()['22']);
  });

  it('copies onto a decimal number the same way, names the cue in the notify as a string, and lists the copy between its neighbours with the label of its source (cue-copy-to-decimal.json)', async () => {
    const connection = await subscribedAfterOneEdit();

    const answers = await exchange(connection, sentIn('cue-copy-to-decimal', '/eos/newcmd'));

    expect(readable(answers)).toEqual([
      ['/eos/out/user/1/cmd', 'LIVE: Cue  22.5 : Cue 1 / 22 Copy To Cue 1 / 22.5 #', 0],
      ['/eos/out/cmd', 'LIVE: Cue  22.5 : Cue 1 / 22 Copy To Cue 1 / 22.5 #', 0],
      ['/eos/out/notify/cue/1/list/0/2', 2, '22.5'],
      ['/eos/out/notify/cuelist/list/0/2', 3, 1],
    ]);
    expect(answers).toEqual(answeredIn('cue-copy-to-decimal', LINES_AND_NOTIFIES));
    // The count is 9, and by index the list holds 1/22.5 at 4, between 1/22 at 3 and 1/35 at 5: each cue's reply
    // address, its index and its label, as recorded. The recording's first list reply is of a read by number, index -1.
    const listed = (packets: string[]) =>
      readable(packets)
        .filter(([address, index]) => /^\/eos\/out\/get\/cue\/1\/[^/]+\/0\/list\/0\/31$/.test(String(address)) && index !== -1)
        .map(([address, index, , label]) => [address, index, label]);
    const reads = await exchange(connection, [...sentIn('cue-copy-to-decimal', '/eos/get/cue/1/count'), ...sentIn('cue-copy-to-decimal', '/eos/get/cue/1/index')]);
    expect(reads[0]).toBe(answeredIn('cue-copy-to-decimal', /^\/eos\/out\/get\/cue\/1\/count$/)[0]);
    expect(readable(reads.slice(0, 1))).toEqual([['/eos/out/get/cue/1/count', 9]]);
    expect(listed(reads)).toEqual(listed(answeredIn('cue-copy-to-decimal', /^\/eos\/out\/get\/cue\//)));
    expect(listed(reads).slice(3, 6)).toEqual([
      ['/eos/out/get/cue/1/22/0/list/0/31', 3, 'Worthy Of It All'],
      ['/eos/out/get/cue/1/22.5/0/list/0/31', 4, 'Worthy Of It All'],
      ['/eos/out/get/cue/1/35/0/list/0/31', 5, 'Closing'],
    ]);
  });
});

describe("the fake Eos's levels, for the colours of the lights step", () => {
  // The church show with the labels its cues had on 2026-11-12, as the recordings' fire events name them.
  const RECORDED_LABELS: Record<string, string> = { '1': 'Ancient Gates', '11': 'Holy Forever', '22': 'Worthy Of It All' };
  const churchShow = (labels = RECORDED_LABELS) => CHURCH_SHOW.map((cue) => ({ ...cue, label: labels[cue.number] ?? cue.label }));
  const SIX = [1, 2, 3, 16, 17, 18];
  const ping = encode('/eos/ping', []).toString('hex');
  // The addresses the fake answers a command line command and a parameter read on. Eos sends more after each, the
  // wheels and the softkeys among them, which the lights step does not read and the fake does not send.
  const ANSWERS = /^\/eos\/out\/(cmd|user\/1\/cmd|event\/cue\/1\/[^/]+\/fire|get\/params\/\d+|notify\/.*)$/;
  const fromApp = (name: string) => recording(name).filter((packet) => packet.dir === 'app->eos').map((packet) => packet.hex);
  const fromEos = (name: string) => recording(name).filter((packet) => packet.dir === 'eos->app' && ANSWERS.test(packet.address)).map((packet) => packet.hex);
  const readable = (packets: string[]) => packets.map((hex) => decode(Buffer.from(hex, 'hex'))!).map((message) => [message.address, ...message.args]);

  // Sends those packets, in order, and gives every packet the fake sent for them.
  async function exchange(connection: { packets: string[]; send(hex: string): void }, packets: string[]): Promise<string[]> {
    const sent = connection.packets.length;
    for (const hex of packets) connection.send(hex);
    connection.send(ping);
    await expect.poll(() => connection.packets.slice(sent).map(addressOf)).toContain('/eos/out/ping');
    return connection.packets.slice(sent, -1);
  }

  // What a recording read of the six colour lights, by the cue it went to before each read.
  function readsOf(name: string): Record<string, Record<number, { intensity: number; colour: [number, number, number] }>> {
    const reads: Record<string, Record<number, { intensity: number; colour: [number, number, number] }>> = {};
    let cue = '';
    for (const packet of recording(name)) {
      const { address, args } = decode(Buffer.from(packet.hex, 'hex'))!;
      if (address === '/eos/newcmd') cue = /^Go_To_Cue 1 \/ (\S+) Time 0#$/.exec(args[0] as string)?.[1] ?? cue;
      const channel = /^\/eos\/out\/get\/params\/(\d+)$/.exec(address)?.[1];
      if (channel !== undefined) (reads[cue] ??= {})[Number(channel)] = { intensity: args[3] as number, colour: [args[7] as number, args[11] as number, args[15] as number] };
    }
    return reads;
  }

  // The church show's levels as colours-before-record.json read them, as each cue's own values: the intensities of the
  // six lights in 1/11, 1/22, 1/35 and 1/36, their colours as cue 1/1's own, tracking from there, and the colour of its
  // own that channel 16 held in 1/36. Channel 16's intensity in 1/1 is the 72 record-only-confirm-on.json read there.
  function recordedLevels() {
    const before = readsOf('colours-before-record');
    const levels: Record<string, Record<number, { intensity?: number; colour?: [number, number, number] }>> = { '1': {} };
    for (const [cue, channels] of Object.entries(before)) levels[cue] = Object.fromEntries(Object.entries(channels).map(([channel, { intensity }]) => [channel, { intensity }]));
    for (const channel of SIX) levels['1']![channel] = { intensity: channel === 16 ? 72 : 0, colour: before['11']![channel]!.colour };
    levels['36']![16] = { ...levels['36']![16], colour: before['36']![16]!.colour };
    return levels;
  }

  it('goes to a cue in no time with the fire event and the command line Eos sent, and answers the read of an RGB channel and of a dimmer, byte for byte (channel-params.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(churchShow());
    eos.setLevels({ '1': { 24: { intensity: 75 } } });
    const connection = await connect(eos);
    await burst(connection);

    const answers = await exchange(connection, fromApp('channel-params'));

    expect(readable(answers)).toEqual(readable(fromEos('channel-params')));
    expect(answers).toEqual(fromEos('channel-params'));
    expect(readable(answers).map(([address]) => address)).toEqual(['/eos/out/event/cue/1/1/fire', '/eos/out/user/1/cmd', '/eos/out/cmd', '/eos/out/get/params/1', '/eos/out/get/params/24']);
  });

  it('takes a colour set through the parameter address with no answer, and reads back the floats sent with the intensity as it was (colour-set.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(churchShow());
    const connection = await connect(eos);
    await burst(connection);

    const answers = await exchange(connection, fromApp('colour-set'));

    expect(answers).toEqual(fromEos('colour-set'));
    expect(readable(answers).filter(([address]) => address === '/eos/out/get/params/1').map((reply) => [reply[4], reply[8], reply[12], reply[16]])).toEqual([
      [0, 100, 100, 100],
      [0, 20, 90, 100],
    ]);
  });

  it('asks Please Confirm for a Record Only, records on Enter, and holds the colour in the cue as its own with no intensity changed (record-only-confirm-on.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(churchShow());
    eos.setLevels(recordedLevels());
    const before = eos.levels();
    const connection = await connect(eos);
    await burst(connection);
    await exchange(connection, fromApp('colour-set'));

    const answers = await exchange(connection, fromApp('record-only-confirm-on'));

    expect(readable(answers)).toEqual(readable(fromEos('record-only-confirm-on')));
    expect(answers).toEqual(fromEos('record-only-confirm-on'));
    const after = eos.levels();
    for (const channel of SIX) expect(after['1']![channel]).toEqual({ intensity: before['1']![channel]!.intensity, colour: [20, 90, 100] });
    expect(after['0.5']).toEqual(before['0.5']);
  });

  it('records at once with Record Confirm off, with the one command line Eos sent (record-only-confirm-off.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(churchShow({ ...RECORDED_LABELS, '1': 'Test Song A' }));
    eos.setLevels(recordedLevels());
    eos.setRecordConfirm(false);
    const connection = await connect(eos);
    await burst(connection);

    const answers = await exchange(connection, fromApp('record-only-confirm-off'));

    expect(readable(answers)).toEqual(readable(fromEos('record-only-confirm-off')));
    expect(answers).toEqual(fromEos('record-only-confirm-off'));
    for (const channel of SIX) expect(eos.levels()['1']![channel]!.colour).toEqual([100, 70, 20]);
  });

  it('tracks a colour recorded into a cue into every later cue, channel by channel, up to a cue with a colour of its own, and stops the tracking where the old colour is recorded back (colours-after-record.json, colour-recorded-back.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(churchShow());
    eos.setLevels(recordedLevels());
    const connection = await connect(eos);
    await burst(connection);
    const params = (packets: string[]) => packets.filter((hex) => addressOf(hex).startsWith('/eos/out/get/params/'));
    // The fake reads the six lights as Eos did before anything was recorded.
    expect(params(await exchange(connection, fromApp('colours-before-record')))).toEqual(params(fromEos('colours-before-record')));
    await exchange(connection, [...fromApp('colour-set'), ...fromApp('record-only-confirm-on')]);

    const after = params(await exchange(connection, fromApp('colours-after-record')));

    expect(readable(after)).toEqual(readable(params(fromEos('colours-after-record'))));
    expect(after).toEqual(params(fromEos('colours-after-record')));
    // 20, 90 and 100 in every one of the six in 1/11, 1/22, 1/35 and 1/36, but channel 16 in 1/36, which kept its own.
    const levels = eos.levels();
    for (const cue of ['11', '22', '35', '36']) for (const channel of SIX) expect(levels[cue]![channel]!.colour, `${cue} ${channel}`).toEqual(cue === '36' && channel === 16 ? readsOf('colours-before-record')['36']![16]!.colour : [20, 90, 100]);

    const back = params(await exchange(connection, fromApp('colour-recorded-back')));

    expect(back).toEqual(params(fromEos('colour-recorded-back')));
    expect(back).toEqual(params(fromEos('colours-before-record')).slice(6));
    for (const channel of SIX) expect(eos.levels()['1']![channel]!.colour).toEqual([20, 90, 100]);
  });

  it('answers a command line it does not know as Eos answered the one it rejected, byte for byte, and records nothing (command-rejected.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(churchShow());
    eos.setLevels(recordedLevels());
    const before = eos.levels();
    const connection = await connect(eos);
    await burst(connection);
    await exchange(connection, fromApp('colour-set'));

    const answers = await exchange(connection, fromApp('command-rejected'));

    expect(answers).toEqual(fromEos('command-rejected'));
    expect(readable(answers).at(-1)).toEqual(['/eos/out/cmd', 'LIVE: Cue  1 : Chan 1 Thru 3 + 16 Thru 18 Record Only Cue 1 / 1 Q Only - Error: Syntax Error', 1]);
    expect(eos.levels()).toEqual(before);
  });

  it('notifies a subscribed connection of a Record Only that changed a colour, as Eos did, byte for byte, and of one that changed none not at all (record-only-subscribed.json, record-only-same-colour.json)', async () => {
    eos = await startFakeEos();
    eos.setShow(churchShow());
    eos.setLevels(recordedLevels());
    eos.setRecordConfirm(false);
    const connection = await connect(eos);
    await burst(connection);
    const notifies = (packets: string[]) => packets.filter((hex) => addressOf(hex).startsWith('/eos/out/notify/'));
    const lightsStep = (name: string) => fromApp(name).filter((hex) => !addressOf(hex).startsWith('/eos/get/'));

    const changed = notifies(await exchange(connection, lightsStep('record-only-subscribed')));

    expect(readable(changed)).toEqual([
      ['/eos/out/notify/cue/1/list/0/2', 0, 22],
      ['/eos/out/notify/cuelist/list/0/2', 1, 1],
    ]);
    expect(changed).toEqual(notifies(fromEos('record-only-subscribed')));
    // The same colours recorded again into the cue that holds them.
    expect(notifies(await exchange(connection, lightsStep('record-only-subscribed')))).toEqual([]);
    expect(notifies(fromEos('record-only-same-colour'))).toEqual([]);
  });
});

// A song cue that runs on by a follow or a hang, against the recordings of 2026-11-13 (test/fixtures/eos/README.md, "A
// song cue with a follow or a hang"): what the lights step sends to such a cue, and the two commands that take a follow

describe("the fake Eos's song cue with a follow or a hang", () => {
  // The church show with the labels its cues had on 2026-11-13, as the recordings name them, and cue 22 as given.
  const churchShow = (cue22: { link?: number; follow?: number; hang?: number } = {}) =>
    CHURCH_SHOW.map((cue) => ({ ...cue, label: { '1': 'Ancient Gates', '11': 'Holy Forever', '22': 'Worthy Of It All' }[cue.number] ?? cue.label, ...(cue.number === '22' ? cue22 : {}) }));
  const hex = (address: string, args: Parameters<typeof encode>[1] = []) => encode(address, args).toString('hex');
  const readable = (packets: string[]) => packets.map((packet) => decode(Buffer.from(packet, 'hex'))!).map((message) => [message.address, ...message.args]);
  // The command line commands a recording sent, and the packets Eos sent on the addresses the fake answers one on, each
  // in order. Eos sends more after a command, the previous, active and pending cue among them, which the lights step
  // does not read and the fake does not send.
  const commandsIn = (name: string) => recording(name).filter((packet) => packet.dir === 'app->eos' && packet.address === '/eos/newcmd').map((packet) => packet.hex);
  const ANSWERS = /^\/eos\/out\/(user\/1\/cmd|cmd|event\/cue\/1\/[^/]+\/fire|notify\/.*)$/;
  const answeredIn = (name: string) => recording(name).filter((packet) => packet.dir === 'eos->app' && ANSWERS.test(packet.address)).map((packet) => packet.hex);
  // The link, the follow and the hang a recording read of a cue by its number, arguments 19 to 21 of each list reply to
  // that read, in order.
  const chainsReadIn = (name: string, cue: string) =>
    recording(name).flatMap((packet) => (packet.address === `/eos/out/get/cue/1/${cue}/0/list/0/31` ? [decode(Buffer.from(packet.hex, 'hex'))!.args.slice(19, 22)] : []));
  type Connection = { packets: string[]; send(hex: string): void };

  // Sends those packets, in order, and gives every packet the fake sent for them.
  async function exchange(connection: Connection, packets: string[]): Promise<string[]> {
    const sent = connection.packets.length;
    for (const packet of packets) connection.send(packet);
    connection.send(hex('/eos/ping'));
    await expect.poll(() => connection.packets.slice(sent).map(addressOf)).toContain('/eos/out/ping');
    return connection.packets.slice(sent, -1);
  }

  // The link, the follow and the hang of a cue as the fake's cue list read gives them, arguments 19 to 21 of the cue's
  // list reply, read by index as the lights step reads the list.
  async function chainRead(connection: Connection, cue: string): Promise<unknown[]> {
    const index = eos!.cues().findIndex(({ number }) => number === cue);
    const replies = await exchange(connection, [hex('/eos/get/cue/1/index', [{ int: index }])]);
    return readable(replies.filter((packet) => addressOf(packet) === `/eos/out/get/cue/1/${cue}/0/list/0/31`))[0]!.slice(20, 23);
  }

  // The fake on the church show with cue 22 as given, and a connection past its connect burst. With `subscribed`, the
  // connection subscribed and has had one notified edit, a label set, as the connection of the recordings had the
  // follow set on 1/22 before its copy: Eos counts the sequence on from it.
  async function onChurchShow(cue22: { link?: number; follow?: number; hang?: number }, { subscribed = false } = {}): Promise<Connection> {
    eos = await startFakeEos();
    eos.setShow(churchShow(cue22));
    const connection = await connect(eos);
    await burst(connection);
    if (subscribed) await exchange(connection, [hex('/eos/subscribe', [{ int: 1 }]), hex('/eos/set/cue/1/36/label', ['Meet and greet'])]);
    return connection;
  }

  it.each([
    { name: 'a follow', cue22: { follow: 3000 }, file: 'chain-go-to-cue-follow', command: 0 },
    { name: 'a hang', cue22: { hang: 2000 }, file: 'chain-go-to-cue-hang', command: 1 },
  ])('goes to a cue with $name in no time with the fire event of that cue and the command line Eos sent, byte for byte, and fires no other cue ($file.json)', async ({ cue22, file, command }) => {
    const connection = await onChurchShow(cue22);

    const answers = await exchange(connection, [commandsIn(file)[command]!]);

    expect(readable(answers)).toEqual([
      ['/eos/out/event/cue/1/22/fire', 'Worthy Of It All'],
      ['/eos/out/user/1/cmd', 'LIVE: Cue  22 : Go To Cue 1 / 22 Time 0:00 #', 0],
      ['/eos/out/cmd', 'LIVE: Cue  22 : Go To Cue 1 / 22 Time 0:00 #', 0],
    ]);
    expect(answers).toEqual(answeredIn(file).slice(-3));
    // The recording holds the 9 s after the Go To Cue, and one fire event: the cue's own.
    expect(answeredIn(file).map(addressOf).filter((address) => address.endsWith('/fire'))).toEqual(['/eos/out/event/cue/1/22/fire']);
  });

  it('gives a copy the follow of its source in argument 20 of its list reply, and takes it off the copy on Cue 1 / 23 Follow# with the command line and the notify pair Eos sent, byte for byte (chain-copy-to-follow.json)', async () => {
    const connection = await onChurchShow({ follow: 3000 }, { subscribed: true });
    const [copy, followOff] = commandsIn('chain-copy-to-follow');
    const [copied, cleared] = chainsReadIn('chain-copy-to-follow', '23');

    const made = await exchange(connection, [copy!]);

    expect(made).toEqual(answeredIn('chain-copy-to-follow').slice(0, 4));
    expect(copied).toEqual([0, 3000, -1]);
    expect(await chainRead(connection, '23')).toEqual(copied);

    const taken = await exchange(connection, [followOff!]);

    expect(readable(taken)).toEqual([
      ['/eos/out/user/1/cmd', 'LIVE: Cue  23 : Cue 1 / 23 Follow #', 0],
      ['/eos/out/cmd', 'LIVE: Cue  23 : Cue 1 / 23 Follow #', 0],
      ['/eos/out/notify/cue/1/list/0/2', 4, 23],
      ['/eos/out/notify/cuelist/list/0/2', 5, 1],
    ]);
    expect(taken).toEqual(answeredIn('chain-copy-to-follow').slice(4));
    expect(cleared).toEqual([0, -1, -1]);
    expect(await chainRead(connection, '23')).toEqual(cleared);
    // The source keeps its follow.
    expect(await chainRead(connection, '22')).toEqual([0, 3000, -1]);
    expect(eos!.cues().find(({ number }) => number === '23')).toEqual({ number: '23', label: 'Worthy Of It All' });
  });

  it.each([
    { name: 'a follow', word: 'Follow', cue22: { follow: 3000, hang: 1500 }, left: [0, -1, 1500], file: 'chain-follow-cleared' },
    { name: 'a hang', word: 'Hang', cue22: { follow: 3000, hang: 2000 }, left: [0, 3000, -1], file: 'chain-hang-cleared' },
  ])('takes $name off a cue on Cue 1 / 22 $word# with the command line Eos sent, byte for byte, sends a connection that did not subscribe no notify, and leaves the other of the two ($file.json)', async ({ cue22, left, file }) => {
    const connection = await onChurchShow(cue22);

    const answers = await exchange(connection, commandsIn(file));

    expect(answers).toEqual(answeredIn(file));
    expect(answers).toHaveLength(2);
    expect(chainsReadIn(file, '22')).toEqual([[0, -1, -1]]);
    expect(await chainRead(connection, '22')).toEqual(left);
  });

  // A model: the notify pair is recorded for a follow taken off (chain-copy-to-follow.json), and no recording was
});
