import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect } from 'vitest';
import { CHURCH_SHOW, startFakeEos, type FakeEos, type FakeEosCue, type FakeEosLevels } from './fake-eos.ts';
import { startFakeProPresenter, type FakeProPresenter } from './fake-propresenter.ts';
import {
  addWeeklyShow,
  copySongAs,
  createWorkspace,
  DATE,
  GOODNESS,
  GREAT_ARE,
  lightsPaths,
  locatorList,
  readSet,
  REPO_ROOT,
  removeWorkspaces,
  setPath,
  TRUST,
  writeConnectionsConfig,
  type Workspace,
} from './set-builder-harness.ts';

// The lights mode of the set builder, `pnpm build-set --lights` (setlist-controller#500, setlist-controller#501): for the
// set built for a date, it labels each song cue of the weekly show file open in Eos with its song's title, gives the
// colour lights in it the colour of the song's ProPresenter background, saves the show and prints a summary. Every test
// runs the command as the operator runs it, against the fake Eos and the fake ProPresenter, each on a port the OS
// assigns, and reads what it prints, its exit code, what the show folder then holds and what the fake Eos holds and
// received. Every run of the mode passes --output-root and --show-folder with paths in its workspace, and
// --connections-config with one unless HOME is a folder of the test's own: the command's defaults are the Production
// connections config in the home folder's settings folder, which points at the stage's Eos and ProPresenter, and Nick's
// own show folder. No test reaches a real Eos or a real ProPresenter, and no real show file is a fixture.

// One workspace for each test file that calls useLightsWorkspace, made once: the mode only reads a built set, so the
// tests share the sets built in it, and each takes a show folder of its own (stage).
export let shared: Workspace;
export let stages = 0;
const fakes: { close(): Promise<void> }[] = [];

// The Sunday of the set of two songs, a week after DATE, the Sunday of the set of three.
export const TWO_SONGS = '2026-10-25';
// The Sunday of the recorded playlist "November 15, 2026", whose three songs each have a picture.
export const THREE_PICTURES = '2026-11-15';

// The Sunday of the recorded playlist "November 8, 2026", for a set of one song, Ancient Gates.
export const ONE_PICTURE = '2026-11-08';
// The shared workspace with the output root a set of two songs with pictures is built under, for THREE_PICTURES too.
export const twoPictures = (workspace: Workspace): Workspace => ({ ...workspace, outputRoot: join(shared.dir, 'Sets of two') });
// The shared workspace with the output root of one of the other sets built for THREE_PICTURES (setlist-controller#503).
// The recorded playlist "November 15, 2026" links three songs, so a larger set takes its other songs from the fixture
// library, songs that playlist does not link, which keep the template's colour. Four songs: Trust In God, This Is
// Amazing Grace, Yes and Amen and I Speak Jesus, the fourth with a picture. Five: Trust In God, Goodness of God, This Is
// Amazing Grace, Yes and Amen and I Speak Jesus, the fourth and the fifth with a picture. Four with the last unlinked:
// This Is Amazing Grace, Yes and Amen, I Speak Jesus and Trust In God. One title twice: This Is Amazing Grace, twice.
export const fourSongs = (workspace: Workspace): Workspace => ({ ...workspace, outputRoot: join(shared.dir, 'Sets of four') });
export const fiveSongs = (workspace: Workspace): Workspace => ({ ...workspace, outputRoot: join(shared.dir, 'Sets of five') });
export const fourLastUnlinked = (workspace: Workspace): Workspace => ({ ...workspace, outputRoot: join(shared.dir, 'Sets of four, the last unlinked') });
export const oneTitleTwice = (workspace: Workspace): Workspace => ({ ...workspace, outputRoot: join(shared.dir, 'Sets of one title twice') });

// Makes the shared workspace once for the test file that calls it, builds its sets, and closes each test's fakes after it.
export function useLightsWorkspace(): void {
  // The sets are built by the command, with a show folder that is not there, so no build makes a weekly show file. The
  // first two are for the tests that stop before ProPresenter is read. The next three hold the songs of the playlists
  // recorded on 2026-11-12, which each have a picture: the fixture library holds one of them, so the others are copies of
  // fixture songs under the recorded titles, and the mode reads a title from the built set alone. The last four are the
  // sets with more songs than the template has song cues, and the set with one title twice.
  beforeAll(async () => {
    shared = await createWorkspace();
    await copySongAs(shared, GREAT_ARE, 'Yes and Amen-Housefires-D-72.00bpm');
    await copySongAs(shared, GOODNESS, 'I Speak Jesus-Here Be Lions-A-63.00bpm');
    await copySongAs(shared, TRUST, 'Ancient Gates-Brooke Ligertwood-A-74.00bpm');
    for (const [args, workspace] of [
      [['grace', 'great are', 'goodness', '--date', DATE], shared],
      [['trust', 'grace', '--date', TWO_SONGS], shared],
      [['grace', 'yes and', 'i speak', '--date', THREE_PICTURES], shared],
      [['grace', 'yes and', '--date', THREE_PICTURES], twoPictures(shared)],
      [['ancient', '--date', ONE_PICTURE], shared],
      [['trust', 'grace', 'yes and', 'i speak', '--date', THREE_PICTURES], fourSongs(shared)],
      [['trust', 'goodness', 'grace', 'yes and', 'i speak', '--date', THREE_PICTURES], fiveSongs(shared)],
      [['grace', 'yes and', 'i speak', 'trust', '--date', THREE_PICTURES], fourLastUnlinked(shared)],
      [['grace', 'grace', '--date', THREE_PICTURES], oneTitleTwice(shared)],
    ] as const) {
      const built = await run([...args, ...buildPaths(workspace)]);
      expect(built.stderr).toBe('');
      expect(built.code).toBe(0);
    }
    expect(existsSync(shared.showFolder)).toBe(false);
  }, 432_000);

  afterEach(async () => {
    await Promise.all(fakes.splice(0).map((fake) => fake.close()));
  });

  afterAll(async () => {
    await removeWorkspaces();
  });
}

// The shared workspace with a show folder no other test uses, not made yet.
export function stage(): Workspace {
  stages += 1;
  return { ...shared, showFolder: join(shared.dir, `ETC ${stages}`) };
}

// A fake Eos and a fake ProPresenter that serves the 2026-11-12 session, both closed after the test, and a connections
// config in the workspace that points at the two.
export async function fakeEos(workspace: Workspace, options: { refusing?: boolean } = {}): Promise<{ eos: FakeEos; pro: FakeProPresenter; config: string }> {
  const eos = await startFakeEos(options);
  fakes.push(eos);
  const pro = await startFakeProPresenter();
  fakes.push(pro);
  pro.serveNovember12();
  return { eos, pro, config: await writeConnectionsConfig(workspace, eos.port, pro.port) };
}

// Bytes no text is, so a copy that read the template as text would not equal it.
export const showBytes = (label: string) => Buffer.concat([Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a]), Buffer.from(label), Buffer.from([0xc3, 0x28, 0x00])]);

// Every message the fake Eos received that is not a read, /eos/get/..., each as its address and arguments. With `from`,
// only those after that many messages, such as the ones of a second run.
export const writes = (eos: FakeEos, from = 0) =>
  eos.received
    .slice(from)
    .filter((message) => !message.address.startsWith('/eos/get/'))
    .map((message) => [message.address, ...message.args]);
// The text of every Copy To the fake Eos received on the command line, in order.
export const copyCommands = (eos: FakeEos, from = 0) => writes(eos, from).flatMap(([address, text]) => (address === '/eos/newcmd' && String(text).includes('Copy_To') ? [String(text)] : []));

// A stage with the weekly show file for `date` in its show folder, a fake Eos that has that file open, on `show`, and a
// fake ProPresenter. `sets` gives the stage another output root.
export async function withShowOpen(
  date: string,
  show: FakeEosCue[],
  sets: (workspace: Workspace) => Workspace = (workspace) => workspace,
): Promise<{ workspace: Workspace; eos: FakeEos; pro: FakeProPresenter; config: string; weekly: string }> {
  const workspace = sets(stage());
  const weekly = await addWeeklyShow(workspace, date, '2026-10-15 20-00-00', showBytes('the weekly show file'));
  const { eos, pro, config } = await fakeEos(workspace);
  eos.setShow(show);
  eos.setShowPath(weekly);
  return { workspace, eos, pro, config, weekly };
}

// The six colour lights of config/lights.json.
export const SIX = [1, 2, 3, 16, 17, 18];
// The levels of a template on the church show, each cue's own, every value one a float32 holds exactly. The six colour
// lights hold one colour on channels 1 to 3 and another on 16 to 18, from the first cue on, with an intensity above 0 in
// each song cue (1, 11 and 22). Cue 35, the first after the last song cue, holds no colour of its own, so it tracks.
// Cue 36 holds one of its own on channel 16. Channels 4 and 5 are colour lights the lights step leaves alone, and
// channel 24 is a dimmer.
export const FRONT: [number, number, number] = [2.5, 0, 100];
export const BACK: [number, number, number] = [50.5, 50.75, 100];
export const each = (channels: number[], levels: FakeEosLevels) => Object.fromEntries(channels.map((channel) => [channel, levels]));
export const TEMPLATE_LEVELS: Record<string, Record<number, FakeEosLevels>> = {
  '0.5': { ...each([1, 2, 3], { intensity: 0, colour: FRONT }), ...each([16, 17, 18], { intensity: 30, colour: BACK }), 4: { intensity: 40, colour: [10, 20, 30] }, 5: { intensity: 45, colour: [15, 25, 35] }, 24: { intensity: 75 } },
  '1': { ...each([1, 2, 3], { intensity: 62 }), ...each([16, 17, 18], { intensity: 63 }) },
  '11': { ...each([1, 2, 3], { intensity: 70 }), ...each([16, 17, 18], { intensity: 71 }), 4: { colour: [40, 50, 60] } },
  '22': { ...each([1, 2, 3], { intensity: 80 }), ...each([16, 17, 18], { intensity: 81 }), 24: { intensity: 20 } },
  '35': { 1: { intensity: 0 }, 16: { intensity: 0 }, 17: { intensity: 59 }, 18: { intensity: 71 }, 24: { intensity: 100 } },
  '36': { 2: { intensity: 46 }, 3: { intensity: 46 }, 16: { intensity: 50, colour: FRONT } },
};

// A song's line of the summary, read: its number, title and cue, its colour as hue and as red, green and blue, and the
// background file.
type SongLine = { position: number; title: string; cue: string; hue: number; rgb: number[]; file: string };
export function songLines(stdout: string): SongLine[] {
  return stdout.split('\n').flatMap((line) => {
    const read = /^(\d+)\. (.+) {2}cue (\S+) {2}hue (\d+), red (\d+) green (\d+) blue (\d+) {2}(.+)$/.exec(line);
    return read ? [{ position: Number(read[1]), title: read[2]!, cue: read[3]!, hue: Number(read[4]), rgb: [Number(read[5]), Number(read[6]), Number(read[7])], file: read[8]! }] : [];
  });
}

// The line of a song that keeps the template's colour, read: its number, title and cue, and why it has no colour of its
// own, with its background file when it has one.
type TemplateLine = { position: number; title: string; cue: string; why: string };
export function templateLines(stdout: string): TemplateLine[] {
  return stdout.split('\n').flatMap((line) => {
    const read = /^(\d+)\. (.+) {2}cue (\S+) {2}template colour {2}(.+)$/.exec(line);
    return read ? [{ position: Number(read[1]), title: read[2]!, cue: read[3]!, why: read[4]! }] : [];
  });
}

// A hue at that saturation and full value as red, green and blue percentages, by the test's own arithmetic.
export function colourOf(hue: number, saturation = 80): number[] {
  const sector = hue / 60;
  const rising = 1 - Math.abs((sector % 2) - 1);
  const pure = [[1, rising, 0], [rising, 1, 0], [0, 1, rising], [0, rising, 1], [rising, 0, 1], [1, 0, rising]][Math.floor(sector) % 6]!;
  return pure.map((part) => 100 - saturation + saturation * part);
}

// A colour the fake Eos holds is the one sent as a float32, so it is compared to a thousandth.
export function expectColour(held: FakeEosLevels | undefined, colour: number[], where: string): void {
  expect(held?.colour, where).toBeDefined();
  for (const [at, part] of colour.entries()) expect(held!.colour![at], where).toBeCloseTo(part, 3);
}

// The one line a run with a problem prints on stderr, with no stack.
export function problemLine(result: Result): string {
  expect(result.stderr).not.toMatch(/^\s+at /m);
  const lines = result.stderr.trimEnd().split('\n');
  expect(lines, result.stderr).toHaveLength(1);
  return lines[0] ?? '';
}

export type Result = { code: number | null; stdout: string; stderr: string };

// The command the package.json script runs, started with node itself, since pnpm adds a few tenths of a second to each
// start (setlist-controller#227). `env` is added to its environment. HOME is the workspace, so a default the command
// took from the home folder would be a path in the workspace too.
// EOS_SETTLE_MS is 0: the mode waits a second after each Go To Cue for the real Eos, and the fake answers at once.
// EOS_KEY_GAP_MS is 0: a save waits half a second between its key messages for the real Eos, and the fake takes them at
// once.
// PROPRESENTER_AGAIN_MS is 0: the mode waits a second before it asks ProPresenter for a picture again, and the fake
// gives the next answer at once.
export function run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<Result> {
  return output(spawn(process.execPath, [join(REPO_ROOT, 'src/set-builder/main.ts'), ...args], { cwd: REPO_ROOT, env: { ...process.env, HOME: shared.dir, EOS_SETTLE_MS: '0', EOS_KEY_GAP_MS: '0', PROPRESENTER_AGAIN_MS: '0', ...env } }));
}

export function output(child: ChildProcessWithoutNullStreams): Promise<Result> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

// A build's paths, each inside the workspace, the show folder among them.
export const buildPaths = (workspace: Workspace) => [
  '--library',
  workspace.library,
  '--template',
  workspace.template,
  '--output-root',
  workspace.outputRoot,
  '--set-manifest',
  workspace.setManifest,
  '--show-folder',
  workspace.showFolder,
];

// The command reads config/lights.json beside its own source, so each case runs a copy of src/ in the workspace with its
// own config/ beside it: the repo's stem map, and the lights config of the case, as the lights config cases of
// set-builder-weekly-show.test.ts do.

// A copy of src/ in the workspace with a config/ of its own beside it, the repo's stem map and that lights config, since
// the command reads config/lights.json beside its own source. Returns the copy's main.ts, to run with node.
export async function appWith(workspace: Workspace, lights: unknown): Promise<string> {
  stages += 1;
  const app = join(workspace.dir, `app ${stages}`);
  await cp(join(REPO_ROOT, 'src'), join(app, 'src'), { recursive: true });
  await mkdir(join(app, 'config'));
  await cp(join(REPO_ROOT, 'config/stem-map.json'), join(app, 'config/stem-map.json'));
  await writeFile(join(app, 'config/lights.json'), `${JSON.stringify(lights, null, 2)}\n`);
  return join(app, 'src/set-builder/main.ts');
}

// The title each song's Count Off locator carries in the set built for `date`, in set order, read from the Live set with
// the harness, not through src/.
export async function titlesInSet(date: string, workspace = shared): Promise<string[]> {
  const locators = locatorList(await readSet(setPath(workspace, date)));
  return locators.flatMap(({ name }) => /^\d+ - Count Off \((.*)\)$/.exec(name)?.[1] ?? []);
}

// What a run of the mode leaves that a test compares with another run's: the levels of every cue, and the songs' lines.
type End = { levels: ReturnType<FakeEos['levels']>; songs: SongLine[]; result: Result; eos: FakeEos; workspace: Workspace; weekly: string; before: ReturnType<FakeEos['levels']> };

// The set of three songs with pictures, run on the church show with the template's levels, or with the levels given.
export async function threePictures(prepare: (fakes: { eos: FakeEos; pro: FakeProPresenter }) => void = () => {}, template = TEMPLATE_LEVELS): Promise<End> {
  const { workspace, eos, pro, config, weekly } = await withShowOpen(THREE_PICTURES, CHURCH_SHOW);
  eos.setLevels(template);
  const before = eos.levels();
  prepare({ eos, pro });
  const result = await run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)]);
  return { levels: eos.levels(), songs: songLines(result.stdout), result, eos, workspace, weekly, before };
}

// An ordinary run of the set of three, each song with its recorded picture, run once for the tests that compare a run
// with it.
let ordinaryRun: Promise<End> | undefined;
export const ordinary = () => (ordinaryRun ??= threePictures());

// A stage with the weekly show file for THREE_PICTURES open in a fake Eos on `show` with `levels`, for the set built
// under the output root `sets` gives. `lights` runs the mode on it, each time with the same paths.
export async function onShow(sets: (workspace: Workspace) => Workspace, show: FakeEosCue[] = CHURCH_SHOW, levels = TEMPLATE_LEVELS) {
  const { workspace, eos, pro, config, weekly } = await withShowOpen(THREE_PICTURES, show, sets);
  eos.setLevels(levels);
  const before = eos.levels();
  const lights = (env: NodeJS.ProcessEnv = {}) => run(['--lights', '--date', THREE_PICTURES, ...lightsPaths(workspace, config)], env);
  return { workspace, eos, pro, weekly, before, lights };
}

// The church show with those labels in place of its own, and those cues added, in number order.
export const churchShowWith = (labels: Record<string, string>, added: FakeEosCue[] = []) =>
  [...CHURCH_SHOW.map((cue) => ({ ...cue, label: labels[cue.number] ?? cue.label })), ...added].toSorted((a, b) => Number(a.number) - Number(b.number));

// The cue of every Record Only the fake Eos received on the command line, in order.
export const recordOnlyCues = (eos: FakeEos, from = 0) => writes(eos, from).flatMap(([address, text]) => (address === '/eos/newcmd' ? (/Record_Only Cue 1 \/ (\S+)#$/.exec(String(text))?.[1] ?? []) : []));

// What a run left: the show's cues, every cue's levels, and how many messages the fake Eos has received.
export const stateOf = (eos: FakeEos) => ({ cues: eos.cues(), levels: eos.levels(), received: eos.received.length });

// A second run of the mode on the show the first run wrote and saved. The fake Eos saves no file, it only changes its
// show path, so the test writes the file Eos's own save would have made, which the second run then finds as the newest
// weekly show file, the one open in Eos.
export async function secondRun(eos: FakeEos, lights: () => Promise<Result>): Promise<Result> {
  await writeFile(eos.showPath()!, showBytes('the weekly show file as Eos saved it'));
  return lights();
}
