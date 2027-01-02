import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { encode } from '../src/shared/osc.ts';
import { REPO_ROOT } from './set-builder-harness.ts';

// The hand-run Eos recording scripts in scripts/eos/, run by the python3 an operator runs them with. -I keeps the
// user's site-packages and environment out, and -B keeps __pycache__ out of scripts/eos.
const SCRIPTS = join(REPO_ROOT, 'scripts/eos');
const RECORDER = join(SCRIPTS, 'record-eos-fixtures.py');

const scratch: string[] = [];
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

// An empty output folder under the git-ignored dist/. No test writes to test/fixtures/eos/.
async function emptyOutput(): Promise<string> {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  const out = await mkdtemp(join(REPO_ROOT, 'dist/eos-recording-'));
  scratch.push(out);
  return out;
}

function python(driver: string): { code: number | null; stdout: string; stderr: string } {
  const prelude = `import sys, json\nsys.path.insert(0, ${JSON.stringify(SCRIPTS)})\n`;
  const { status, stdout, stderr } = spawnSync('python3', ['-I', '-B', '-c', prelude + driver], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return { code: status, stdout, stderr };
}

function pythonJson(driver: string): unknown {
  const result = python(driver);
  expect(result.stderr).toBe('');
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout);
}

describe('eososc, the OSC client the recording scripts send with', () => {
  // OSC 1.0: an OSC-string is the characters, then "a null, followed by 0-3 additional null characters" to make the
  // total a multiple of 4. https://opensoundcontrol.stanford.edu/spec-1_0.html
  it('pads a string to the next multiple of 4 after its terminator, and no further', () => {
    const lengths = pythonJson(
      `import eososc\nprint(json.dumps([len(eososc.ostr(s)) for s in ["", "abc", "abcd", "abcdefg"]]))`,
    );

    expect(lengths).toEqual([4, 4, 8, 8]);
  });

  // The fire's address plus its terminator is 20 bytes, already a multiple of 4, the ping's is 10 and pads to 12, and the
  // type tag string "," pads to 4.
  it.for([
    ['/eos/cue/1/3.5/fire', 24],
    ['/eos/ping', 16],
  ] as const)('sends %s as %i bytes, as the lights adapter does', ([address, length]) => {
    const packet = pythonJson(`import eososc\nm = eososc.msg("${address}")\nprint(json.dumps({"length": len(m), "hex": m.hex()}))`);

    expect(packet).toEqual({ length, hex: encode(address).toString('hex') });
  });

  it('encodes a string and an int argument as the lights adapter does', () => {
    const hex = pythonJson(
      `import eososc\nprint(json.dumps(eososc.msg("/eos/newcmd", "Go_To_Cue 1 / 8 Time 0#", 7).hex()))`,
    );

    expect(hex).toBe(encode('/eos/newcmd', ['Go_To_Cue 1 / 8 Time 0#', { int: 7 }]).toString('hex'));
  });
});

type Wire = ['opened', number] | [number, 'closed'] | [number, string, unknown[]];

// Runs record-eos-fixtures.py's main with `argv`, with no Eos. Each TCP connection the script opens gets the next entry
// of `bursts`: the chunks it hands over on a recv, an entry of null as a timeout, and it times out once they run out.
// Each chunk is a list of OSC messages as [address, ...args], sent in one TCP read with their length prefixes. A
// connection answers each /eos/ping with /eos/out/ping and the same arguments, after the chunks before it. `wire` is
// every connection opened, every packet sent with the connection it went on, and every close, in order. `sentAt` is the
// clock's time at each packet sent, in seconds. A command line in `rejects` gets an /eos/out/cmd echo with an error, as
// Eos echoes a command it rejects, and a command line in `echoes` gets the messages given for it. Any other address in
// `replies` gets the next entry of its list, and the last entry again once the list runs out; an empty entry is no
// reply. The clock steps a quarter second each time it is read, so a 1 s wait still reads the socket.
function record(
  argv: string[],
  bursts: (unknown[][] | null)[][],
  rejects: string[] = [],
  echoes: Record<string, unknown[][]> = {},
  replies: Record<string, unknown[][][]> = {},
): { wire: Wire[]; sentAt: number[]; stdout: string; exit: unknown } {
  return pythonJson(`
import contextlib, importlib.util, io, socket, struct
from eososc import msg, parse
spec = importlib.util.spec_from_file_location("record_eos_fixtures", ${JSON.stringify(RECORDER)})
recorder = importlib.util.module_from_spec(spec); spec.loader.exec_module(recorder)
wire = []; sent_at = []; bursts = json.loads(${JSON.stringify(JSON.stringify(bursts))}); rejects = json.loads(${JSON.stringify(JSON.stringify(rejects))})
echoes = json.loads(${JSON.stringify(JSON.stringify(echoes))})
replies = json.loads(${JSON.stringify(JSON.stringify(replies))})

class FakeSocket:
    def __init__(self, index, chunks): self.index = index; self.chunks = list(chunks); self.closed = False
    def recv(self, n):
        assert not self.closed, "recv on a closed connection"
        chunk = self.chunks.pop(0) if self.chunks else None
        if chunk is None: raise socket.timeout()
        return b"".join(struct.pack(">i", len(m)) + m for m in (msg(*x) for x in chunk))
    def sendall(self, data):
        assert not self.closed, "send on a closed connection"
        assert struct.unpack(">i", data[:4])[0] == len(data) - 4, "a packet without its length prefix"
        address, args = parse(data[4:]); wire.append([self.index, address, args]); sent_at.append(clock.now)
        if address == "/eos/ping": self.chunks.append([["/eos/out/ping", *args]])
        if address == "/eos/newcmd" and args[0] in rejects: self.chunks.append([["/eos/out/cmd", "LIVE: Error: Syntax", 0]])
        if address == "/eos/newcmd" and args[0] in echoes: self.chunks.append(echoes[args[0]])
        if address in replies:
            reply = replies[address].pop(0) if len(replies[address]) > 1 else replies[address][0]
            if reply: self.chunks.append(reply)
    def close(self): self.closed = True; wire.append([self.index, "closed"])

def connect():
    index = len([x for x in wire if x[0] == "opened"]); wire.append(["opened", index])
    return FakeSocket(index, bursts[index] if index < len(bursts) else [])

class SteppingClock:
    def __init__(self): self.now = 0.0
    def __call__(self): self.now += 0.25; return self.now

clock = SteppingClock(); stdout = io.StringIO(); exit = None
with contextlib.redirect_stdout(stdout):
    try: recorder.main(json.loads(${JSON.stringify(JSON.stringify(argv))}), connect=connect, clock=clock)
    except SystemExit as e: exit = str(e.code)
print(json.dumps({"wire": wire, "sentAt": sent_at, "stdout": stdout.getvalue(), "exit": exit}))
`) as { wire: Wire[]; sentAt: number[]; stdout: string; exit: unknown };
}

describe('record-eos-fixtures.py --edge-cases, the scenarios setlist-controller#259 records', () => {
  const noActiveCue = [
    ['/eos/out/active/cue/text', ''],
    ['/eos/out/pending/cue/1/1'],
  ];

  it('pings as the lights do, parks each scenario, and connects again once cue list 1 has no active cue', async () => {
    const out = await emptyOutput();

    const { wire } = record(['--edge-cases', out], [[], [noActiveCue]]);

    expect(wire).toEqual([
      ['opened', 0],
      [0, '/eos/ping', []],
      [0, '/eos/ping', []],
      [0, '/eos/newcmd', ['Go_To_Cue 1 / 0 Time 0#']],
      [0, 'closed'],
      ['opened', 1],
      [1, '/eos/newcmd', ['Go_To_Cue 1 / 8 Time 0#']],
      [1, '/eos/cues/1/fire', []],
      [1, '/eos/newcmd', ['Go_To_Cue 1 / 1 Time 0#']],
      [1, '/eos/cues/1/stop', []],
      [1, '/eos/newcmd', ['Go_To_Cue 1 / 6 Time 0#']],
      [1, '/eos/cue/1/7/fire', []],
      [1, '/eos/cues/1/stop', []],
      [1, '/eos/cues/1/fire', []],
      [1, 'closed'],
    ]);
  });

  it('stops, and sends nothing after it, when Eos rejects the command line that parks a scenario', async () => {
    const out = await emptyOutput();

    const result = record(['--edge-cases', out], [[], [noActiveCue]], ['Go_To_Cue 1 / 0 Time 0#']);

    expect(result.exit).toBe("Eos rejected 'Go_To_Cue 1 / 0 Time 0#': LIVE: Error: Syntax");
    expect(result.wire.filter((x) => x[0] === 'opened')).toEqual([['opened', 0]]);
    expect(result.wire.slice(-2)).toEqual([newcmd('Go_To_Cue 1 / 0 Time 0#'), [0, 'closed']]);
  });
});

// setlist-controller#286. Eos names the OSC user's command line in its connect burst, and Patch and Live share it.
const LIVE = [['/eos/out/cmd', 'LIVE: Cue  8 : ', 0]];
const PATCH = [['/eos/out/cmd', 'PATCH: ', 0]];

const newcmd = (text: string): Wire => [0, '/eos/newcmd', [text]];

describe('record-eos-fixtures.py --before-wrap, the setlist-controller#286 scenarios with Wrap off', () => {
  it('reads cue list 1, edits a cue, links to list 99, races a follow and cleans up, in order', async () => {
    const out = await emptyOutput();

    const { wire } = record(['--before-wrap', out], [[LIVE]]);

    expect(wire).toEqual([
      ['opened', 0],
      [0, '/eos/get/cuelist/1', []],
      newcmd('Go_To_Cue 1 / 8 Time 0#'),
      newcmd('Record Cue 1 / 9#'),
      newcmd('Cue 1 / 9 Move_To Cue 1 / 10#'),
      newcmd('Delete Cue 1 / 10 Enter Enter'),
      [0, '/eos/get/cue/1/count', []],
      newcmd('Go_To_Cue 1 / 8 Time 0#'),
      [0, '/eos/subscribe', [1]],
      newcmd('Record Cue 1 / 11#'),
      newcmd('Cue 1 / 11 Move_To Cue 1 / 12#'),
      newcmd('Delete Cue 1 / 12 Enter Enter'),
      [0, '/eos/get/cue/1/count', []],
      [0, '/eos/subscribe', [0]],
      newcmd('Go_To_Cue 1 / 8 Time 0#'),
      newcmd('Record Cue 99 / 1 Time 1#'),
      newcmd('Cue 1 / 4 Link 99 / 1#'),
      [0, '/eos/get/cue/1/4', []],
      [0, '/eos/get/cuelist/99', []],
      newcmd('Cue 1 / 4 Link#'),
      newcmd('Delete Cue 99 / Enter Enter'),
      newcmd('Go_To_Cue 1 / 8 Time 0#'),
      newcmd('Record Cue 99 / 1 Time 1#'),
      newcmd('Record Cue 99 / 2 Time 1#'),
      newcmd('Record Cue 99 / 3 Time 1#'),
      newcmd('Cue 99 / 1 Follow 1#'),
      [0, '/eos/cue/99/1/fire', []],
      [0, '/eos/cue/99/2/fire', []],
      newcmd('Delete Cue 99 / Enter Enter'),
      [0, 'closed'],
    ]);
  });

  // 99/1's follow of 1 s is due 1 s after its fire. The stepping clock adds a quarter second for each read around the
  // wait, so a 1 s wait reads as 1.5 s here, and a 0.5 s or 2 s wait falls outside.
  it('fires the follow target by number 1 s after the cue with the follow, when the follow is due', async () => {
    const { wire, sentAt } = record(['--before-wrap', await emptyOutput()], [[LIVE]]);

    const sent = wire.filter((x) => x[0] !== 'opened' && x[1] !== 'closed');
    const firedAt = (address: string) => sentAt[sent.findIndex((x) => x[1] === address)]!;
    const wait = firedAt('/eos/cue/99/2/fire') - firedAt('/eos/cue/99/1/fire');
    expect(wait).toBeGreaterThan(1);
    expect(wait).toBeLessThanOrEqual(1.5);
  });

  it.for([
    { pass: 'first', edit: 'Cue 1 / 9 Move_To Cue 1 / 10#' },
    { pass: 'subscribed', edit: 'Cue 1 / 11 Move_To Cue 1 / 12#' },
  ])('stops, and sends nothing after it, when Eos rejects an edit of the $pass pass', async ({ edit }) => {
    const out = await emptyOutput();

    const result = record(['--before-wrap', out], [[LIVE]], [edit]);

    expect(result.exit).toBe(`Eos rejected '${edit}': LIVE: Error: Syntax`);
    expect(result.wire.slice(-2)).toEqual([newcmd(edit), [0, 'closed']]);
  });

  it('stops before it reads or sends anything when the command line does not read LIVE', async () => {
    const out = await emptyOutput();

    const result = record(['--before-wrap', out], [[PATCH]]);

    expect(result.exit).toBe("The command line does not read LIVE: 'PATCH: '");
    expect(result.wire).toEqual([
      ['opened', 0],
      [0, 'closed'],
    ]);
  });

  it('stops before the next command when the command line leaves Live during the run', async () => {
    const out = await emptyOutput();

    const result = record(['--before-wrap', out], [[LIVE]], [], { 'Go_To_Cue 1 / 8 Time 0#': PATCH });

    expect(result.exit).toBe("The command line does not read LIVE: 'PATCH: '");
    expect(result.wire.slice(-2)).toEqual([newcmd('Go_To_Cue 1 / 8 Time 0#'), [0, 'closed']]);
  });
});

describe('record-eos-fixtures.py --wrap, the setlist-controller#286 scenarios with Wrap set by hand', () => {
  it('reads cue list 1, then parks on the last cue for a Go and on the first for a Back', async () => {
    const out = await emptyOutput();

    const { wire } = record(['--wrap', out], [[LIVE]]);

    expect(wire).toEqual([
      ['opened', 0],
      [0, '/eos/get/cuelist/1', []],
      newcmd('Go_To_Cue 1 / 8 Time 0#'),
      [0, '/eos/cues/1/fire', []],
      newcmd('Go_To_Cue 1 / 1 Time 0#'),
      [0, '/eos/cues/1/stop', []],
      [0, 'closed'],
    ]);
  });

  it('stops, and sends nothing after it, when Eos rejects the command line that parks a scenario', async () => {
    const out = await emptyOutput();

    const result = record(['--wrap', out], [[LIVE]], ['Go_To_Cue 1 / 1 Time 0#']);

    expect(result.exit).toBe("Eos rejected 'Go_To_Cue 1 / 1 Time 0#': LIVE: Error: Syntax");
    expect(result.wire.slice(-2)).toEqual([newcmd('Go_To_Cue 1 / 1 Time 0#'), [0, 'closed']]);
  });

  it('stops before it reads or sends anything when the command line does not read LIVE', async () => {
    const out = await emptyOutput();

    const result = record(['--wrap', out], [[PATCH]]);

    expect(result.exit).toBe("The command line does not read LIVE: 'PATCH: '");
    expect(result.wire).toEqual([
      ['opened', 0],
      [0, 'closed'],
    ]);
  });
});

// setlist-controller#498: what the lights step of the set build sends, recorded on a test copy of the church show.
// Its cue list 1 holds 0.5, 1, 11, 22, 35, 36, 37 and 38, and channels 1 to 3 and 16 to 18 are the colour lights.
const ETC = '/Users/operator/Documents/ETC';
const TEST_COPY = `${ETC}/Colour test recording 2026-11-12 15-40-53.esf3d`;
// Eos names the show in its saved event, with no timestamp: a path that is no file on disk.
const SAVED = [
  ['/eos/out/show/name', 'Colour test recording'],
  ['/eos/out/event/show/saved', `${ETC}/Colour test recording.esf3d`],
];
const SUNDAY = `${ETC}/Church Sunday 2026-11-08 2026-11-12 14-10-52.esf3d`;
const COLOUR_CHANNELS = [1, 2, 3, 16, 17, 18];
const showPath = (path: string): unknown[][] => [['/eos/out/get/show/path', path]];
// A channel parameter read as Eos 3.3.10 answers it: the fixture's maker and model, then name, level, min and max for
// each parameter. Each channel has a colour of its own, so a colour recorded back shows which read it came from.
const rgb = (chan: number): number[] => [chan + 10.5, chan + 20.5, chan + 30.5];
const params = (chan: number): unknown[][] => {
  const [red, green, blue] = rgb(chan);
  return [
    [
      `/eos/out/get/params/${chan}`,
      'ETC Fixtures',
      'D22 Studio RGB Str',
      ...['Intens', 0.5, 0, 100, 'Red', red, 0, 100, 'Green', green, 0, 100, 'Blue', blue, 0, 100],
      ...['Hue', 0, 0, 360, 'Saturation', 0, 0, 100, 'Shutter Strobe', 0, 0, 0],
    ],
  ];
};
const lightsReplies = (paths: string[] = [TEST_COPY]): Record<string, unknown[][][]> => ({
  '/eos/get/show/path': paths.map(showPath),
  ...Object.fromEntries(COLOUR_CHANNELS.map((chan) => [`/eos/get/params/${chan}`, [params(chan)]])),
  '/eos/get/params/24': [[['/eos/out/get/params/24', 'Generic', 'Dimmer', 'Intens', 55.5, 0, 100]]],
  // Eos saves as the Update key goes down, and sends nothing as it comes up.
  '/eos/key/update': [SAVED, []],
});
const recordOnly = (cue: number): string => `Chan 1 Thru 3 + 16 Thru 18 Record_Only Cue 1 / ${cue}#`;
const asking = (cue: number): string =>
  `LIVE: Cue  ${cue} : Chan 1 Thru 3 + 16 Thru 18 Record Only Cue 1 / ${cue}  Please Confirm`;
const asks = (cue: number): unknown[][] => [['/eos/out/cmd', asking(cue), 1]];
const ASKS = { [recordOnly(1)]: asks(1), [recordOnly(11)]: asks(11) };
// With Record Confirm off, Eos ends the command line at once.
const records = (cue: number): unknown[][] => [
  ['/eos/out/cmd', `LIVE: Cue  ${cue} : Chan 1 Thru 3 + 16 Thru 18 Record Only Cue 1 / ${cue} #`, 0],
];
const RECORDS = { [recordOnly(1)]: records(1) };
const NOT_LIVE = "The command line does not read LIVE: 'PATCH: '";
const TEAL = [20, 90, 100];
// The hex of the first packet a scenario's file holds for an address, as the recorder sent it.
async function sentHex(out: string, name: string, address: string): Promise<string> {
  const written = JSON.parse(await readFile(join(out, `${name}.json`), 'utf8')) as { packets: { address: string; hex: string }[] };
  return written.packets.find((packet) => packet.address === address)?.hex ?? '';
}
const REJECTED = 'Chan 1 Thru 3 + 16 Thru 18 Record_Only Cue 1 / 1 Q_Only#';
const without = (address: string): Record<string, unknown[][][]> =>
  Object.fromEntries(Object.entries(lightsReplies()).filter(([key]) => key !== address));
const NOT_THE_TEST_COPY = `The open show is not the test copy, so nothing was sent: '${SUNDAY}'`;

const PATH: Wire = [0, '/eos/get/show/path', []];
const ENTER: Wire = [0, '/eos/cmd', ['Enter']];
const go = (cue: number): Wire => newcmd(`Go_To_Cue 1 / ${cue} Time 0#`);
const get = (chan: number): Wire => [0, `/eos/get/params/${chan}`, []];
const paint = (chan: number, colour: number[]): Wire => [0, `/eos/chan/${chan}/param/red/green/blue`, colour];
const goAndRead = (cues: number[]): Wire[] => cues.flatMap((cue) => [go(cue), ...COLOUR_CHANNELS.map(get)]);

describe('record-eos-fixtures.py --lights, the setlist-controller#498 scenarios on a test copy of the church show', () => {
  const lights = async (
    rejects = [REJECTED],
    echoes: Record<string, unknown[][]> = ASKS,
    replies = lightsReplies(),
    bursts: (unknown[][] | null)[][] = [[LIVE], []],
  ) => {
    const out = await emptyOutput();
    return { out, ...record(['--lights', out], bursts, rejects, echoes, replies) };
  };

  it('reads the show path before each scenario, and sends what the lights step sends, in order', async () => {
    const { wire } = await lights();

    expect(wire).toEqual([
      ['opened', 0],
      PATH,
      ...[PATH, go(1), get(1), get(24)],
      ...[PATH, newcmd(REJECTED)],
      ...[PATH, ...goAndRead([11, 22, 35, 36])],
      ...[PATH, go(1), get(1), paint(1, TEAL), get(1)],
      ...[PATH, ...[2, 3, 16, 17, 18].map((chan) => paint(chan, TEAL)), newcmd(recordOnly(1)), ENTER, get(1), get(16)],
      ...[PATH, ...goAndRead([11, 22, 35, 36])],
      ...[PATH, go(11), ...COLOUR_CHANNELS.map((chan) => paint(chan, rgb(chan))), newcmd(recordOnly(11)), ENTER],
      ...goAndRead([22, 35, 36]),
      ...[PATH, [0, '/eos/subscribe', [1]], [0, '/eos/set/cue/1/1/label', ['Test Song A']], [0, '/eos/get/cue/1/1', []]],
      [0, '/eos/subscribe', [0]],
      ...[PATH, [0, '/eos/subscribe', [1]], newcmd('Cue 1 / 22 Copy_To Cue 1 / 23#'), [0, '/eos/get/cue/1/23', []]],
      ...[[0, '/eos/get/cue/1/count', []], go(23), get(16), [0, '/eos/subscribe', [0]]],
      ...[PATH, newcmd('Delete Cue 1 / 23 Enter Enter')],
      ...[PATH, [0, '/eos/key/shift', [1]], [0, '/eos/key/update', [1]], [0, '/eos/key/update', [0]]],
      ...[[0, '/eos/key/shift', [0]], PATH],
      [0, 'closed'],
      ['opened', 1],
      [1, '/eos/get/show/path', []],
      [1, 'closed'],
    ]);
  });

  it('sends nothing but the read of the show path when the open show is not the test copy', async () => {
    const { wire, exit } = await lights([REJECTED], ASKS, lightsReplies([SUNDAY]));

    expect(exit).toBe(NOT_THE_TEST_COPY);
    expect(wire).toEqual([['opened', 0], PATH, [0, 'closed']]);
  });

  it('does not take a folder named for the test copy as the test copy', async () => {
    const inFolder = `${ETC}/Colour test/Church Sunday 2026-11-08 2026-11-12 14-10-52.esf3d`;

    const { wire, exit } = await lights([REJECTED], ASKS, lightsReplies([inFolder]));

    expect(exit).toBe(`The open show is not the test copy, so nothing was sent: '${inFolder}'`);
    expect(wire).toEqual([['opened', 0], PATH, [0, 'closed']]);
  });

  it('sends nothing when Eos does not answer the read of the show path', async () => {
    const { wire, exit } = await lights([REJECTED], ASKS, without('/eos/get/show/path'));

    expect(exit).toBe('Eos did not answer /eos/get/show/path');
    expect(wire).toEqual([['opened', 0], PATH, [0, 'closed']]);
  });

  it('stops before it reads or sends anything when the command line does not read LIVE', async () => {
    const { wire, exit } = await lights([REJECTED], ASKS, lightsReplies(), [[PATCH], []]);

    expect(exit).toBe("The command line does not read LIVE: 'PATCH: '");
    expect(wire).toEqual([
      ['opened', 0],
      [0, 'closed'],
    ]);
  });

  it('stops before the next scenario when another show is opened during the run', async () => {
    const { wire, exit } = await lights([REJECTED], ASKS, lightsReplies([TEST_COPY, TEST_COPY, SUNDAY]));

    expect(exit).toBe(NOT_THE_TEST_COPY);
    expect(wire.slice(-3)).toEqual([get(24), PATH, [0, 'closed']]);
  });

  it('stops before the next scenario when the command line leaves Live during the run', async () => {
    const { wire, exit } = await lights([REJECTED], { ...ASKS, 'Go_To_Cue 1 / 36 Time 0#': PATCH }, lightsReplies());

    expect(exit).toBe(NOT_LIVE);
    expect(wire.slice(-2)).toEqual([get(18), [0, 'closed']]);
    expect(wire.filter(([, address]) => String(address).includes('/param/'))).toEqual([]);
  });

  // The sixth read of channel 1 is the one colour-set makes before it sets the colour.
  it('sets no colour when the command line leaves Live inside a scenario', async () => {
    const reads = [...Array.from({ length: 5 }, () => params(1)), [...PATCH, ...params(1)]];

    const { wire, exit } = await lights([REJECTED], ASKS, { ...lightsReplies(), '/eos/get/params/1': reads });

    expect(exit).toBe(NOT_LIVE);
    expect(wire.slice(-2)).toEqual([get(1), [0, 'closed']]);
    expect(wire.filter(([, address]) => String(address).includes('/param/'))).toEqual([]);
  });

  it('sends no Record Only when the command line leaves Live after the colours are set', async () => {
    const replies = { ...lightsReplies(), '/eos/chan/18/param/red/green/blue': [PATCH] };

    const { wire, exit } = await lights([REJECTED], ASKS, replies);

    expect(exit).toBe(NOT_LIVE);
    expect(wire.slice(-2)).toEqual([paint(18, TEAL), [0, 'closed']]);
  });

  it('sets no label when the command line leaves Live after the subscribe', async () => {
    const { wire, exit } = await lights([REJECTED], ASKS, { ...lightsReplies(), '/eos/subscribe': [PATCH] });

    expect(exit).toBe(NOT_LIVE);
    expect(wire.slice(-2)).toEqual([[0, '/eos/subscribe', [1]], [0, 'closed']]);
  });

  it('stops when Eos takes the command line it has to reject, before anything is written to the show', async () => {
    const { wire, exit } = await lights([]);

    expect(exit).toBe(`Eos did not reject '${REJECTED}'`);
    expect(wire.slice(-2)).toEqual([newcmd(REJECTED), [0, 'closed']]);
  });

  it('stops when Eos records at once and does not ask to confirm, since Record Confirm is then off', async () => {
    const { wire, exit } = await lights([REJECTED], RECORDS);

    expect(exit).toBe(
      `Eos recorded '${recordOnly(1)}' and did not ask to confirm: Record Confirm is off. Use --lights-confirm-off`,
    );
    expect(wire.slice(-2)).toEqual([newcmd(recordOnly(1)), [0, 'closed']]);
  });

  it('stops, and sends no Enter, when Eos does not answer the Record Only', async () => {
    const { wire, exit } = await lights([REJECTED], {});

    expect(exit).toBe(`Eos did not answer '${recordOnly(1)}'`);
    expect(wire.slice(-2)).toEqual([newcmd(recordOnly(1)), [0, 'closed']]);
  });

  it('stops when Eos rejects the Record Only', async () => {
    const { wire, exit } = await lights([REJECTED, recordOnly(1)]);

    expect(exit).toBe(`Eos rejected '${recordOnly(1)}': LIVE: Error: Syntax`);
    expect(wire.slice(-2)).toEqual([newcmd(recordOnly(1)), [0, 'closed']]);
  });

  it('stops when a colour light does not answer with a red, a green and a blue', async () => {
    const replies = { ...lightsReplies(), '/eos/get/params/16': [[['/eos/out/get/params/16', 'Generic', 'Dimmer', 'Intens', 55.5, 0, 100]]] };

    const { wire, exit } = await lights([REJECTED], ASKS, replies);

    expect(exit).toBe("Channel 16 has no Red, Green and Blue: ['Generic', 'Dimmer', 'Intens', 55.5, 0, 100]");
    expect(wire.slice(-2)).toEqual([get(16), [0, 'closed']]);
  });

  it('releases Shift, and stops, when Eos sends no saved event', async () => {
    const { wire, exit } = await lights([REJECTED], ASKS, without('/eos/key/update'));

    expect(exit).toBe('Eos sent no /eos/out/event/show/saved in 10 s');
    expect(wire.slice(-2)).toEqual([[0, '/eos/key/shift', [0]], [0, 'closed']]);
  });

  it('waits for the saved event when it comes after the keys', async () => {
    const replies = { ...without('/eos/key/update'), '/eos/key/shift': [[], SAVED] };

    const { wire, exit } = await lights([REJECTED], ASKS, replies);

    expect(exit).toBeNull();
    expect(wire.slice(-6)).toEqual([[0, '/eos/key/shift', [0]], PATH, [0, 'closed'], ['opened', 1], [1, '/eos/get/show/path', []], [1, 'closed']]);
  });

  // Eos takes a key as a float, 1.0 for down and 0.0 for up, and a colour parameter as three floats. A number goes
  // out from encode as a float32.
  it('sends a key and a colour as floats', async () => {
    const { out } = await lights();

    expect(await sentHex(out, 'show-save', '/eos/key/shift')).toBe(encode('/eos/key/shift', [1]).toString('hex'));
    expect(await sentHex(out, 'colour-set', '/eos/chan/1/param/red/green/blue')).toBe(
      encode('/eos/chan/1/param/red/green/blue', TEAL).toString('hex'),
    );
  });
});

describe('record-eos-fixtures.py --lights-confirm-off, the Record Only with Record Confirm turned off by hand', () => {
  const confirmOff = async (echoes: Record<string, unknown[][]> = RECORDS, replies = lightsReplies(), burst = LIVE) => {
    const out = await emptyOutput();
    return record(['--lights-confirm-off', out], [[burst]], [], echoes, replies);
  };

  it('sets a colour on the six colour lights and records it into the first song cue with no Enter', async () => {
    const { wire } = await confirmOff();

    const sent = [go(1), ...COLOUR_CHANNELS.map((chan) => paint(chan, [100, 70, 20])), newcmd(recordOnly(1)), get(1), get(16)];
    expect(wire).toEqual([['opened', 0], PATH, ...sent, [0, 'closed']]);
  });

  it.for<{ case: string; echoes: Record<string, unknown[][]>; says: string }>([
    {
      case: 'asks to confirm, since Record Confirm is then on',
      echoes: ASKS,
      says: `Eos asked to confirm '${recordOnly(1)}': Record Confirm is on. Clear the command line, then use --lights`,
    },
    { case: 'does not answer the Record Only', echoes: {}, says: `Eos did not answer '${recordOnly(1)}'` },
  ])('stops, and sends no Enter, when Eos $case', async ({ echoes, says }) => {
    const { wire, exit } = await confirmOff(echoes);

    expect(exit).toBe(says);
    expect(wire.slice(-2)).toEqual([newcmd(recordOnly(1)), [0, 'closed']]);
  });

  it('stops before it reads or sends anything when the command line does not read LIVE', async () => {
    const { wire, exit } = await confirmOff(RECORDS, lightsReplies(), PATCH);

    expect(exit).toBe(NOT_LIVE);
    expect(wire).toEqual([
      ['opened', 0],
      [0, 'closed'],
    ]);
  });

  it('sends nothing but the read of the show path when the open show is not the test copy', async () => {
    const { wire, exit } = await confirmOff(RECORDS, lightsReplies([SUNDAY]));

    expect(exit).toBe(NOT_THE_TEST_COPY);
    expect(wire).toEqual([['opened', 0], PATH, [0, 'closed']]);
  });
});

describe('record-eos-fixtures.py --lights-again, a second run of the lights step and a copy onto a decimal cue', () => {
  const DELETE = 'Delete Cue 1 / 22.5#';
  const deletes = (end: string): unknown[][] => [['/eos/out/cmd', `LIVE: Cue  22 : Delete Cue 1 / 22.5 ${end}`, 0]];
  const OFF = { [recordOnly(11)]: records(11), [recordOnly(22)]: records(22), [DELETE]: deletes('#') };
  const ON = { [recordOnly(11)]: asks(11), [recordOnly(22)]: asks(22), [DELETE]: deletes(' Please Confirm') };
  const again = async (echoes: Record<string, unknown[][]> = OFF, replies = lightsReplies(), burst = LIVE) => {
    const out = await emptyOutput();
    return record(['--lights-again', out], [[burst]], [], echoes, replies);
  };
  const subscribe = (on: number): Wire => [0, '/eos/subscribe', [on]];
  const cue = (number: number): Wire => [0, `/eos/get/cue/1/${number}`, []];
  const AMBER = [100, 70, 20];
  const COUNT: Wire = [0, '/eos/get/cue/1/count', []];
  // What the run sends, with `enter` after each command line Eos asks to confirm.
  const sent = (enter: Wire[]): Wire[] => [
    ['opened', 0],
    ...[PATH, subscribe(1), cue(11), go(11), ...COLOUR_CHANNELS.map(get)],
    ...[...COLOUR_CHANNELS.map((chan) => paint(chan, rgb(chan))), newcmd(recordOnly(11)), ...enter],
    ...[cue(11), get(1), get(16), subscribe(0)],
    ...[PATH, subscribe(1), cue(22), go(22), ...COLOUR_CHANNELS.map((chan) => paint(chan, AMBER))],
    ...[newcmd(recordOnly(22)), ...enter, cue(22), get(1), get(16), subscribe(0)],
    ...[PATH, subscribe(1), newcmd('Cue 1 / 22 Copy_To Cue 1 / 22.5#'), cue(22.5), COUNT],
    ...Array.from({ length: 9 }, (_, index): Wire => [0, '/eos/get/cue/1/index', [index]]),
    subscribe(0),
    ...[PATH, newcmd(DELETE), ...enter],
    [0, 'closed'],
  ];

  it('records each light back as it read it, then a new colour, then copies onto 1/22.5 and deletes it', async () => {
    const { wire } = await again();

    expect(wire).toEqual(sent([]));
  });

  it('sends an Enter after each command line Eos asks to confirm, when Record Confirm is on', async () => {
    const { wire, exit } = await again(ON);

    expect(exit).toBeNull();
    expect(wire).toEqual(sent([ENTER]));
  });

  it('stops when Eos rejects the copy, and leaves no delete to send', async () => {
    const out = await emptyOutput();

    const result = record(['--lights-again', out], [[LIVE]], ['Cue 1 / 22 Copy_To Cue 1 / 22.5#'], OFF, lightsReplies());

    expect(result.exit).toBe("Eos rejected 'Cue 1 / 22 Copy_To Cue 1 / 22.5#': LIVE: Error: Syntax");
    expect(result.wire.slice(-2)).toEqual([newcmd('Cue 1 / 22 Copy_To Cue 1 / 22.5#'), [0, 'closed']]);
  });

  it('stops before it reads or sends anything when the command line does not read LIVE', async () => {
    const { wire, exit } = await again(OFF, lightsReplies(), PATCH);

    expect(exit).toBe(NOT_LIVE);
    expect(wire).toEqual([
      ['opened', 0],
      [0, 'closed'],
    ]);
  });

  it('sends nothing but the read of the show path when the open show is not the test copy', async () => {
    const { wire, exit } = await again(OFF, lightsReplies([SUNDAY]));

    expect(exit).toBe(NOT_THE_TEST_COPY);
    expect(wire).toEqual([['opened', 0], PATH, [0, 'closed']]);
  });

  it('sends no delete when another show is opened after the copy', async () => {
    const { wire, exit } = await again(OFF, lightsReplies([TEST_COPY, TEST_COPY, TEST_COPY, SUNDAY]));

    expect(exit).toBe(NOT_THE_TEST_COPY);
    expect(wire.slice(-3)).toEqual([subscribe(0), PATH, [0, 'closed']]);
  });
});

// setlist-controller#508: a song cue that runs on into the next cue by a follow or a hang, on the same test copy.
describe('record-eos-fixtures.py --lights-chain, a song cue with a follow or a hang', () => {
  const COPY = 'Cue 1 / 22 Copy_To Cue 1 / 23#';
  const DELETE = 'Delete Cue 1 / 23#';
  const deletes = (end: string): unknown[][] => [['/eos/out/cmd', `LIVE: Cue  22 : Delete Cue 1 / 23 ${end}`, 0]];
  const OFF = { [recordOnly(22)]: records(22), [DELETE]: deletes('#') };
  const ON = { [recordOnly(22)]: asks(22), [DELETE]: deletes(' Please Confirm') };
  // A cue read as Eos answers it: arguments 19 to 21 of the list/0/31 reply are the link, the follow and the hang.
  const read = (number: number, follow = -1, hang = -1): unknown[][] => [
    [
      `/eos/out/get/cue/1/${number}/0/list/0/31`,
      ...[3, 'UID', 'Worthy Of It All', 2000, 0, -1, -1, -1, -1, 2000, 0, -1, -1, false, '0', 100, '', '', ''],
      ...[0, follow, hang, false, -1, false, '', 0, '', '', false, -1],
    ],
  ];
  const MISSING = [['/eos/out/get/cue/1/23']];
  // The answers of a show the run may change, in the order the run reads the two cues: the last song cue plain, with
  // the follow, plain again, with the hang, then plain; the copy not there, there with the follow, without it, gone.
  const chainReplies = (paths: string[] = [TEST_COPY]): Record<string, unknown[][][]> => ({
    ...lightsReplies(paths),
    '/eos/get/cue/1/22': [read(22), read(22, 3000), read(22), read(22, -1, 2000), read(22)],
    '/eos/get/cue/1/23': [MISSING, read(23, 3000), read(23), MISSING],
  });
  const chain = async (
    echoes: Record<string, unknown[][]> = OFF,
    replies = chainReplies(),
    rejects: string[] = [],
    burst = LIVE,
  ) => {
    const out = await emptyOutput();
    return record(['--lights-chain', out], [[burst]], rejects, echoes, replies);
  };
  const subscribe = (on: number): Wire => [0, '/eos/subscribe', [on]];
  const cue = (number: number): Wire => [0, `/eos/get/cue/1/${number}`, []];
  const FIRE: Wire = [0, '/eos/cue/1/22/fire', []];
  const LIST: Wire[] = [
    [0, '/eos/get/cue/1/count', []],
    ...Array.from({ length: 10 }, (_, index): Wire => [0, '/eos/get/cue/1/index', [index]]),
  ];
  const CHECK: Wire[] = [PATH, cue(22), cue(23)];
  const CLEANUP = (enter: Wire[]): Wire[] => [
    ...[PATH, newcmd('Cue 1 / 22 Follow#'), PATH, newcmd('Cue 1 / 22 Hang#'), PATH, newcmd(DELETE), ...enter],
  ];
  // What the run sends, with `enter` after each command line Eos asks to confirm.
  const sent = (enter: Wire[]): Wire[] => [
    ['opened', 0],
    ...[PATH, ...LIST, ...CHECK],
    ...[PATH, subscribe(1), newcmd('Cue 1 / 22 Follow 3#'), cue(22), subscribe(0)],
    ...[PATH, go(22), get(16), get(16)],
    ...[PATH, go(22), ...COLOUR_CHANNELS.map(get), ...COLOUR_CHANNELS.map((chan) => paint(chan, rgb(chan)))],
    ...[newcmd(recordOnly(22)), ...enter, get(16)],
    ...[PATH, FIRE],
    ...[PATH, subscribe(1), newcmd(COPY), cue(23), newcmd('Cue 1 / 23 Follow#'), cue(23), subscribe(0)],
    ...[PATH, FIRE],
    ...[PATH, newcmd('Cue 1 / 22 Follow#'), cue(22)],
    ...[PATH, newcmd('Cue 1 / 22 Hang 2#'), cue(22), go(22), get(16), get(16)],
    ...[PATH, newcmd('Cue 1 / 22 Hang#'), cue(22)],
    ...CLEANUP(enter),
    ...[PATH, ...LIST, cue(22), cue(23)],
    [0, 'closed'],
  ];

  it('sets the follow, goes to the cue, records, fires, copies, sets the hang, and takes each away, in order', async () => {
    const { wire, exit } = await chain();

    expect(exit).toBeNull();
    expect(wire).toEqual(sent([]));
  });

  it('sends an Enter after each command line Eos asks to confirm, when Record Confirm is on', async () => {
    const { wire, exit } = await chain(ON);

    expect(exit).toBeNull();
    expect(wire).toEqual(sent([ENTER]));
  });

  it('writes nothing to the show when the last song cue already has a follow', async () => {
    const replies = { ...chainReplies(), '/eos/get/cue/1/22': [read(22, 5000)] };
    const { wire, exit } = await chain(OFF, replies);

    expect(exit).toBe('Cue 1/22 has to be there with no link, follow or hang, so nothing was sent: (0, 5000, -1)');
    expect(wire).toEqual([['opened', 0], PATH, ...LIST, PATH, cue(22), [0, 'closed']]);
  });

  it('writes nothing to the show when a cue already has the number of the copy', async () => {
    const replies = { ...chainReplies(), '/eos/get/cue/1/23': [read(23)] };
    const { wire, exit } = await chain(OFF, replies);

    expect(exit).toBe('Cue 1/23 is there already, so nothing was sent');
    expect(wire).toEqual([['opened', 0], PATH, ...LIST, ...CHECK, [0, 'closed']]);
  });

  it('takes the follow, the hang and the copy away again when Eos rejects a command line in the middle', async () => {
    const { wire, exit } = await chain(OFF, chainReplies(), [COPY]);

    expect(exit).toBe(`Eos rejected '${COPY}': LIVE: Error: Syntax`);
    expect(wire.slice(-8)).toEqual([newcmd(COPY), ...CLEANUP([]), [0, 'closed']]);
  });

  it('sends no cleanup command when another show is open by then', async () => {
    const paths = [...Array.from({ length: 7 }, () => TEST_COPY), SUNDAY];
    const { wire, stdout, exit } = await chain(OFF, chainReplies(paths), [COPY]);

    expect(exit).toBe(`Eos rejected '${COPY}': LIVE: Error: Syntax`);
    expect(wire.slice(-5)).toEqual([newcmd(COPY), PATH, PATH, PATH, [0, 'closed']]);
    expect(stdout.split('\n').filter((line) => line.startsWith('CLEANUP STOPPED: '))).toHaveLength(3);
  });

  it('says so when the show is not as it was at the end', async () => {
    const replies = { ...chainReplies(), '/eos/get/cue/1/22': [read(22), read(22, 3000)] };
    const { exit } = await chain(OFF, replies);

    expect(exit).toBe('THE SHOW IS NOT AS IT WAS: cue 1/22 reads (0, 3000, -1), and cue 1/23 may still be there');
  });

  it('stops before it reads or sends anything when the command line does not read LIVE', async () => {
    const { wire, exit } = await chain(OFF, chainReplies(), [], PATCH);

    expect(exit).toBe(NOT_LIVE);
    expect(wire).toEqual([
      ['opened', 0],
      [0, 'closed'],
    ]);
  });

  it('sends nothing but the read of the show path when the open show is not the test copy', async () => {
    const { wire, exit } = await chain(OFF, chainReplies([SUNDAY]));

    expect(exit).toBe(NOT_THE_TEST_COPY);
    expect(wire).toEqual([['opened', 0], PATH, [0, 'closed']]);
  });
});

describe('record-eos-fixtures.py with no flag', () => {
  it('parks on the last cue first, and sends nothing while it waits for a cue fired by hand', async () => {
    const { wire, exit } = record([await emptyOutput()], [[]]);

    expect(exit).toBe('NO FIRE SEEN: fire-by-hand.json left as it was');
    expect(wire.slice(0, 2)).toEqual([['opened', 0], newcmd('Go_To_Cue 1 / 8 Time 0#')]);
    // The two Backs of the last scenario before the wait.
    expect(wire.slice(-3)).toEqual([[0, '/eos/cues/1/stop', []], [0, '/eos/cues/1/stop', []], [0, 'closed']]);
  });
});
