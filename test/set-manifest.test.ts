import type { WatchListener } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { manualClock } from '../src/server/clock.ts';
import { SET_MANIFEST_CHECK_MS, startSetManifest } from '../src/server/set-manifest.ts';
import { CHARTS_API, SETUP_PEDAL_API } from '../src/shared/routes.ts';
import { chartForSong, meterForSong, parseBeatsPerBar, parseSetManifest, SET_MANIFEST_FILE, type ManifestSong, type SetCharts } from '../src/shared/set-manifest.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded, readSetup, startRig, type Rig } from './harness.ts';

// The address the server sees a connection come from, when a test sets one. Only Linux routes all of
// 127.0.0.0/8 to the loopback, so on a Mac a test cannot send from an address other than the server's;
// this gives each socket the server accepts the given remote address instead, as a band phone's is.
const peer = vi.hoisted(() => ({ address: undefined as string | undefined }));
vi.mock('node:http', async (importOriginal) => {
  const http = await importOriginal<typeof import('node:http')>();
  const createServer = ((...args: Parameters<typeof http.createServer>) => {
    const server = http.createServer(...args);
    server.on('connection', (socket) => {
      if (peer.address) Object.defineProperty(socket, 'remoteAddress', { value: peer.address });
    });
    return server;
  }) as typeof http.createServer;
  return { ...http, createServer };
});

// The watch on a folder, whose events a test delivers by hand with reportChange. macOS reports a change
// late on a busy machine, and never reports one made just after the watch starts. A folder that is not
// there still fails as the real watch does.
const watches = vi.hoisted(() => new Set<{ path: string; listener: WatchListener<string> }>());
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const watch = (path: string, listener: WatchListener<string>) => {
    const watcher = fs.watch(path, () => {});
    const watched = { path, listener };
    watches.add(watched);
    watcher.on('close', () => watches.delete(watched));
    return watcher;
  };
  return { ...fs, watch };
});

// Tells each watch on the file's folder, and no other watch, that the file changed.
function reportChange(path: string): void {
  for (const watched of watches) if (watched.path === dirname(path)) watched.listener('rename', SET_MANIFEST_FILE);
}

// The server's reads of a set manifest: how many have started, and what the next one does first, when a
// test holds it up or fails it.
const reads = vi.hoisted(() => ({ started: 0, before: undefined as (() => Promise<void>) | undefined }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const readFile = (async (...args: Parameters<typeof fs.readFile>) => {
    if (String(args[0]).endsWith('/set-manifest.json')) {
      reads.started += 1;
      const before = reads.before;
      reads.before = undefined;
      await before?.();
    }
    return fs.readFile(...args);
  }) as typeof fs.readFile;
  return { ...fs, readFile };
});

// The set manifest: one JSON file holding each song's title, stems key, meter, chart key and chart text, in
// set order. Every chart text here is made up.

const NOT_READABLE = 'The set manifest needs a "songs" list, each song with a "title", a "stemsKey" (a key or null), a "meter" when it has one and, for a song with a chart, a "chartKey" and a "chartText".';

describe('reading the set manifest', () => {
  it.each([
    {
      what: 'a song with a chart and a song with none',
      text: JSON.stringify({
        songs: [
          { title: 'Made Up Song', stemsKey: 'G', chartKey: 'G', chartText: 'VERSE\n[G]Made up words' },
          { title: 'Another Song', stemsKey: null },
        ],
      }),
      songs: [
        { title: 'Made Up Song', stemsKey: 'G', chartKey: 'G', chartText: 'VERSE\n[G]Made up words' },
        { title: 'Another Song', stemsKey: null },
      ],
    },
    { what: 'a set with no songs', text: '{ "songs": [] }', songs: [] },
    {
      what: "each song's starting meter",
      text: JSON.stringify({ songs: [{ title: 'Made Up Song', stemsKey: 'G', meter: '6/8' }] }),
      songs: [{ title: 'Made Up Song', stemsKey: 'G', meter: '6/8' }],
    },
    {
      what: "each song's durations, with the gap after it, the last song's gap null",
      text: JSON.stringify({
        songs: [
          { title: 'Another Song', stemsKey: 'D', durations: { sections: [{ beats: 16, seconds: 8 }], gap: { beats: 8, seconds: 4.25, handoff: 2 } } },
          { title: 'Older Song', stemsKey: 'D', durations: { sections: [], gap: { beats: 8, seconds: 4.25 } } },
          { title: 'Broken Song', stemsKey: 'D', durations: { sections: [], gap: { beats: 8, seconds: 4.25, handoff: 'late' } } },
          { title: 'Made Up Song', stemsKey: 'G', durations: { sections: [{ beats: 8, seconds: 4 }], gap: null }, extra: 1 },
        ],
      }),
      songs: [
        { title: 'Another Song', stemsKey: 'D', durations: { sections: [{ beats: 16, seconds: 8 }], gap: { beats: 8, seconds: 4.25, handoff: 2 } } },
        { title: 'Older Song', stemsKey: 'D', durations: { sections: [], gap: { beats: 8, seconds: 4.25 } } },
        { title: 'Broken Song', stemsKey: 'D', durations: { sections: [], gap: { beats: 8, seconds: 4.25 } } },
        { title: 'Made Up Song', stemsKey: 'G', durations: { sections: [{ beats: 8, seconds: 4 }], gap: null } },
      ],
    },
  ])('reads $what', ({ text, songs }) => {
    expect(parseSetManifest(text)).toEqual({ manifest: { songs } });
  });

  // The song's chart and meter still serve, and the server times it by Live's tempo.
  it.each([
    { what: 'durations that are not an object', durations: 3 },
    { what: 'no sections list', durations: { gap: null } },
    { what: 'a section with no seconds', durations: { sections: [{ beats: 8 }], gap: null } },
    { what: 'a negative length', durations: { sections: [{ beats: 8, seconds: -1 }], gap: null } },
    { what: 'a gap that is left out', durations: { sections: [{ beats: 8, seconds: 4 }] } },
    { what: 'a gap that is not a span', durations: { sections: [], gap: 12 } },
  ])('drops only the durations with $what, and keeps the next song\'s', ({ durations }) => {
    const timed = { title: 'Another Song', stemsKey: 'D', durations: { sections: [{ beats: 16, seconds: 8 }], gap: null } };
    const text = JSON.stringify({ songs: [{ title: 'Made Up Song', stemsKey: 'G', meter: '6/8', durations }, timed] });
    expect(parseSetManifest(text)).toEqual({ manifest: { songs: [{ title: 'Made Up Song', stemsKey: 'G', meter: '6/8' }, timed] } });
  });

  it.each([
    { what: 'no songs list', text: '{ "tracks": [] }' },
    { what: 'a list at the top', text: '[]' },
    { what: 'a song that is not an object', text: '{ "songs": ["Made Up Song"] }' },
    { what: 'a song with no title', text: '{ "songs": [{ "stemsKey": "G" }] }' },
    { what: 'a stems key that is a number', text: '{ "songs": [{ "title": "Made Up Song", "stemsKey": 7 }] }' },
    { what: 'a song with no stems key', text: '{ "songs": [{ "title": "Made Up Song" }] }' },
    { what: 'a chart text that is not text', text: '{ "songs": [{ "title": "Made Up Song", "stemsKey": "G", "chartKey": "G", "chartText": 3 }] }' },
    { what: 'a meter that is not text', text: '{ "songs": [{ "title": "Made Up Song", "stemsKey": "G", "meter": 6 }] }' },
    { what: 'a chart key that is not text', text: '{ "songs": [{ "title": "Made Up Song", "stemsKey": "G", "chartKey": false, "chartText": "VERSE" }] }' },
  ])('gives one problem for the whole file with $what', ({ text }) => {
    expect(parseSetManifest(text)).toEqual({ problem: NOT_READABLE });
  });

  it('gives one problem naming JSON for text that is not JSON', () => {
    expect(parseSetManifest('{ "songs": [')).toEqual({ problem: expect.stringMatching(/^The set manifest is not valid JSON: /) });
  });
});

describe("the beats a bar of a manifest song's meter holds", () => {
  it.each([
    { meter: '6/8', beats: 3 },
    { meter: '3/4', beats: 3 },
    { meter: '4/4', beats: 4 },
    { meter: '12/8', beats: 6 },
    { meter: undefined, beats: null },
    { meter: 'x', beats: null },
    { meter: '0/4', beats: null },
    { meter: '4/0', beats: null },
  ])('gives $beats for $meter', ({ meter, beats }) => {
    expect(parseBeatsPerBar(meter)).toBe(beats);
  });

  it('returns null from parseBeatsPerBar when a meter is missing or unreadable', () => {
    expect(parseBeatsPerBar('6/8')).toBe(3);
    expect(parseBeatsPerBar(undefined)).toBeNull();
    expect(parseBeatsPerBar('invalid')).toBeNull();
    expect(parseBeatsPerBar('0/4')).toBeNull();
  });

  it('matches songs by title in meterForSong and returns null when missing', () => {
    const songs: ManifestSong[] = [
      { title: 'Build My Life', stemsKey: 'G', meter: '6/8' },
      { title: 'No Meter', stemsKey: 'D' },
    ];
    expect(meterForSong(songs, '  build my LIFE ')).toBe(3);
    expect(meterForSong(songs, 'No Meter')).toBeNull();
    expect(meterForSong(songs, 'Unknown')).toBeNull();
    expect(meterForSong(songs, null)).toBeNull();
  });
});

describe("a song's chart in the manifest", () => {
  const SONGS: ManifestSong[] = [
    { title: 'Song', stemsKey: 'D', chartKey: 'D', chartText: 'VERSE\n[D]First' },
    { title: 'Song 2', stemsKey: 'E', chartKey: 'E', chartText: 'VERSE\n[E]Second' },
    { title: 'No Chart Song', stemsKey: 'A' },
  ];

  it.each([
    { what: 'its title exactly', title: 'Song', found: 'Song' },
    { what: 'its title in another letter case and spacing', title: '  song ', found: 'Song' },
    { what: 'a longer title holding it, which is another song', title: 'Song 2', found: 'Song 2' },
    { what: 'a title in no song', title: 'Song 3', found: undefined },
    { what: 'no title', title: null, found: undefined },
    { what: 'a song with a title and no chart', title: 'No Chart Song', found: undefined },
  ])('matches by the name rule: $what', ({ title, found }) => {
    expect(chartForSong(SONGS, title)?.title).toBe(found);
  });

  it('takes the first of two songs whose titles match', () => {
    const twice: ManifestSong[] = [
      { title: 'Song', stemsKey: 'D', chartKey: 'D', chartText: 'VERSE\nfirst' },
      { title: 'SONG', stemsKey: 'D', chartKey: 'D', chartText: 'VERSE\nsecond' },
    ];
    expect(chartForSong(twice, 'song')?.chartText).toBe('VERSE\nfirst');
  });
});

const REPO_ROOT = resolve(import.meta.dirname, '..');
// Made Up Song, with a chart, and Short Song, with none.
const FIXTURE = resolve(import.meta.dirname, 'fixtures/set-manifest/set-manifest.json');
const SET = [
  { name: '1 - Count Off (Made Up Song)', time: 0 },
  { name: '1 - Verse', time: 8 },
  { name: '1 - End', time: 24 },
];

let rig: Rig | undefined;
// The folder a test's manifest goes in, inside the worktree's dist, never the home folder.
let folder: string | undefined;

afterEach(async () => {
  await rig?.close();
  rig = undefined;
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = undefined;
  peer.address = undefined;
  reads.before = undefined;
  vi.restoreAllMocks();
});

// A folder in dist for the test's manifest, and the manifest's path in it.
async function manifestFolder(): Promise<string> {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/set-manifest-'));
  return join(folder, SET_MANIFEST_FILE);
}

// A rig whose server reads the fixture, copied into the test's folder.
async function rigWithFixture(): Promise<{ rig: Rig; path: string }> {
  const path = await manifestFolder();
  await copyFile(FIXTURE, path);
  rig = await startRig(SET, {}, { setManifest: path });
  return { rig, path };
}

const charts = (rig: Rig) => readSetup<SetCharts>(rig.server.httpPort, CHARTS_API, 'the charts');
const fixtureSongs = async () => (JSON.parse(await readFile(FIXTURE, 'utf8')) as { songs: ManifestSong[] }).songs;
const revision = (wanted: number) => Object.defineProperty((snapshot: Snapshot) => snapshot.chartRevision === wanted, 'name', { value: `chart revision ${wanted}` });
const ONE_SONG: ManifestSong[] = [{ title: 'Made Up Song', stemsKey: 'G', chartKey: 'G', chartText: 'CHORUS\n[C]A changed made up line' }];
const manifestOf = (songs: ManifestSong[]) => JSON.stringify({ songs });

// A request for the charts with another method, answered with its status.
function statusOf(port: number, method: string): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, path: CHARTS_API, method, agent: false }, (response) => {
      response.resume();
      response.once('end', () => resolve(response.statusCode));
    });
    outgoing.once('error', reject);
    outgoing.end();
  });
}

describe('the server and the set manifest', () => {
  it('serves the charts to a band phone, which the laptop-only routes refuse', async () => {
    const { rig } = await rigWithFixture();
    peer.address = '192.0.2.10';

    await expect(readSetup(rig.server.httpPort, SETUP_PEDAL_API, 'the foot pedal status')).rejects.toThrow('answered 403');
    expect(await charts(rig)).toEqual({ revision: 1, songs: await fixtureSongs() });
  });

  it('raises the revision when the file is rewritten and the watch misses it, and serves the new songs', async () => {
    const { rig, path } = await rigWithFixture();
    const viewer = await rig.connectViewer();
    await viewer.snapshot(loaded);

    await writeFile(path, manifestOf(ONE_SONG));
    await rig.advanceConnected(SET_MANIFEST_CHECK_MS);

    await viewer.snapshot(revision(2));
    expect(await charts(rig)).toEqual({ revision: 2, songs: ONE_SONG });
  });

  // The clock stands still, so only the watch can bring the change.
  it('raises the revision each time the watch reports the file replaced by a rename, as an atomic write does', async () => {
    const { rig, path } = await rigWithFixture();
    const viewer = await rig.connectViewer();
    await viewer.snapshot(loaded);

    await writeFile(`${path}.new`, manifestOf(ONE_SONG));
    await rename(`${path}.new`, path);
    reportChange(path);

    await viewer.snapshot(revision(2));
    expect(await charts(rig)).toEqual({ revision: 2, songs: ONE_SONG });

    // The next rebuild replaces the file the last one put there, which a watch on the file would miss.
    const next: ManifestSong[] = [{ title: 'Made Up Song', stemsKey: 'G', chartKey: 'G', chartText: 'CHORUS\n[D]A made up line for the next build' }];
    await writeFile(`${path}.new`, manifestOf(next));
    await rename(`${path}.new`, path);
    reportChange(path);

    await viewer.snapshot(revision(3));
    expect(await charts(rig)).toEqual({ revision: 3, songs: next });

    // A key edit changes the stems key alone.
    const inA = [{ ...next[0]!, stemsKey: 'A' }];
    await writeFile(`${path}.new`, manifestOf(inA));
    await rename(`${path}.new`, path);
    reportChange(path);

    await viewer.snapshot(revision(4));
    expect(await charts(rig)).toEqual({ revision: 4, songs: inA });
  });

  it('serves no songs once the file is deleted', async () => {
    const { rig, path } = await rigWithFixture();
    const viewer = await rig.connectViewer();
    await viewer.snapshot(loaded);

    await rm(path);
    await rig.advanceConnected(SET_MANIFEST_CHECK_MS);

    await viewer.snapshot(revision(2));
    expect(await charts(rig)).toEqual({ revision: 2, songs: [] });
  });

  it('serves no songs from a file that is not a manifest, and logs its problem', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rig, path } = await rigWithFixture();
    const viewer = await rig.connectViewer();
    await viewer.snapshot(loaded);

    await writeFile(path, '{ "songs": [');
    await rig.advanceConnected(SET_MANIFEST_CHECK_MS);

    await viewer.snapshot(revision(2));
    expect(await charts(rig)).toEqual({ revision: 2, songs: [] });
    expect(error.mock.calls.map(([line]) => String(line))).toEqual([expect.stringMatching(/^Setlist server: The set manifest is not valid JSON: .* No song shows chart text\. \(.*set-manifest\.json\)$/)]);
  });

  it("reads it again on the leader's Refresh, for a folder that was not there to watch at start", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
    folder = await mkdtemp(join(REPO_ROOT, 'dist/set-manifest-'));
    const path = join(folder, 'not-yet', SET_MANIFEST_FILE);
    rig = await startRig(SET, {}, { setManifest: path });
    const leader = await rig.connectLeader();
    await leader.snapshot(loaded);
    expect(error.mock.calls.map(([line]) => String(line))).toEqual([expect.stringContaining('cannot watch the set manifest')]);

    await mkdir(join(folder, 'not-yet'));
    await copyFile(FIXTURE, path);
    expect((await charts(rig)).revision).toBe(1);

    leader.send({ kind: 'refresh' });

    await leader.snapshot(revision(2));
    expect(await charts(rig)).toEqual({ revision: 2, songs: await fixtureSongs() });
  });

  it('answers only GET and HEAD on the charts route', async () => {
    const { rig } = await rigWithFixture();

    expect(await statusOf(rig.server.httpPort, 'POST')).toBe(405);
    expect(await statusOf(rig.server.httpPort, 'PUT')).toBe(405);
    expect(await statusOf(rig.server.httpPort, 'HEAD')).toBe(200);
  });

  it('serves no songs at revision 1 with no manifest given', async () => {
    rig = await startRig(SET);
    const viewer = await rig.connectViewer();

    expect((await viewer.snapshot(loaded)).chartRevision).toBe(1);
    expect(await charts(rig)).toEqual({ revision: 1, songs: [] });
  });
});

describe('the timed check of the set manifest', () => {
  // The manifest as the server holds it, read from a copy of the fixture, on a clock the test moves. No
  // watch event comes, so only the check and a reload read the file again.
  async function checked() {
    const path = await manifestFolder();
    await copyFile(FIXTURE, path);
    const clock = manualClock();
    const onChange = vi.fn();
    reads.started = 0;
    const manifest = await startSetManifest({ path, clock, onChange });
    return { path, clock, onChange, manifest };
  }

  it('raises nothing, reports nothing and logs nothing for a file whose text is the same', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { path, clock, onChange, manifest } = await checked();
    await writeFile(path, '{ "songs": [');
    await manifest.reload();
    expect([manifest.revision(), onChange.mock.calls.length, error.mock.calls.length]).toEqual([2, 1, 1]);

    reads.started = 0;
    await writeFile(path, '{ "songs": [');
    clock.advance(SET_MANIFEST_CHECK_MS);
    // Reads run one after another, so the check is done once this one is.
    await manifest.reload();

    expect(reads.started).toBe(2);
    expect([manifest.revision(), onChange.mock.calls.length, error.mock.calls.length]).toEqual([2, 1, 1]);
    manifest.close();
  });

  it('keeps the songs when it cannot read the file, which the next Refresh reports', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { clock, onChange, manifest } = await checked();
    const refused = async () => {
      throw Object.assign(new Error('too many open files'), { code: 'EMFILE' });
    };

    reads.before = refused;
    clock.advance(SET_MANIFEST_CHECK_MS);
    await manifest.reload();

    expect(reads.started).toBe(3);
    expect(onChange).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(manifest.charts()).toEqual({ revision: 1, songs: await fixtureSongs() });

    reads.before = refused;
    await manifest.reload();
    expect(manifest.problem()).toContain('too many open files');
    manifest.close();
  });

  it('leaves one check waiting behind a slow read, however many fall due', async () => {
    const { clock, manifest } = await checked();
    let finish = () => {};
    const begun = new Promise<void>((begin) => {
      reads.before = () => {
        begin();
        return new Promise((done) => (finish = done));
      };
    });

    clock.advance(SET_MANIFEST_CHECK_MS);
    await begun;
    clock.advance(5 * SET_MANIFEST_CHECK_MS);
    finish();
    await manifest.reload();

    // The read at start, the slow check, the one that waited, and the reload.
    expect(reads.started).toBe(4);
    manifest.close();
  });

  it('stops when the manifest closes, and a check under way then reports nothing', async () => {
    const { path, clock, onChange, manifest } = await checked();
    let finish = () => {};
    const begun = new Promise<void>((begin) => {
      reads.before = () => {
        begin();
        return new Promise((done) => (finish = done));
      };
    });
    await writeFile(path, manifestOf(ONE_SONG));
    clock.advance(SET_MANIFEST_CHECK_MS);
    await begun;

    manifest.close();
    clock.advance(5 * SET_MANIFEST_CHECK_MS);
    finish();
    await manifest.reload();

    // The read at start, the check under way, and the reload.
    expect(reads.started).toBe(3);
    expect(onChange).not.toHaveBeenCalled();
  });
});
