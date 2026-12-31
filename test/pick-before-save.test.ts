import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOG_WAIT } from './harness.ts';
import { armedRig, checkedAgainstRead, closeAfterEach, newFolder, OCTOBER_11, OCTOBER_25, POLL_MS, pro, rig, setRig, SONGS, THERE_IS_FREEDOM, trigger } from './propresenter-harness.ts';

// A pick of a ProPresenter playlist while its save to disk stalls, through the real server: the playlist is read, and
// its slides go out, before the save ends. Each test holds the rename that ends a save, as a stalled disk does, until the
// test lets it go. An unhandled promise rejection fails the run (Vitest).

// The renames onto a picks file, in the order asked for, each held until the test settles it.
const saves = vi.hoisted(() => [] as { settle: (error?: Error) => void }[]);
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const rename = async (...args: Parameters<typeof fs.rename>) => {
    if (String(args[1]).endsWith('/propresenter-picks.json')) await new Promise<void>((resolve, reject) => saves.push({ settle: (error) => (error ? reject(error) : resolve()) }));
    return fs.rename(...args);
  };
  return { ...fs, rename };
});

let statePath: string;
beforeEach(async () => {
  saves.length = 0;
  statePath = join(await newFolder(), 'propresenter-picks.json');
});
closeAfterEach();
// Runs before the rig closes, so a test that failed leaves no save held.
afterEach(() => saves.forEach(({ settle }) => settle()));

// The pick of that playlist for SONGS, as the picks file holds it.
const songs = ['There Is Freedom', 'House of the Lord', 'Prayer', 'No Such Song'].map((title, index) => ({ number: index + 1, title }));
const entry = ({ id, label }: { id: string; label: string }) => ({ songs, playlist: { id, name: label } });
const stored = async () => JSON.parse(await readFile(statePath, 'utf8')) as unknown;
const storedSoon = (sets: unknown[]) => vi.waitFor(async () => expect(await stored()).toEqual({ sets }), { ...LOG_WAIT, interval: 5 });
const nothingStored = () => expect(stored()).rejects.toMatchObject({ code: 'ENOENT' });
const heldSaves = (count: number) => vi.waitFor(() => expect(saves).toHaveLength(count), { ...LOG_WAIT, interval: 5 });
const playlistReads = ({ id }: { id: string }) => pro!.requests.filter(({ path }) => path === `/v1/playlist/${id}`).length;

type Started = Awaited<ReturnType<typeof armedRig>>;
// The producer's pick, once the row shows it and its save is held, and the server has read all it asked for.
async function pickHeld({ producer, row }: Started, playlist: { id: string }) {
  producer.send({ kind: 'pick', target: 'propresenter', choice: playlist.id });
  await row((row) => row.pick?.picked?.id === playlist.id);
  await heldSaves(1);
  await pro!.idle();
}

// Runs the steps while the server stops, which the held save keeps open for a while with the producer still connected,
// then lets the save end and waits for the stop.
async function whileStopping(steps: () => Promise<void>) {
  const { server, live } = rig!;
  setRig(undefined);
  const stopped = server.close();
  try {
    await steps();
  } finally {
    saves[0]!.settle();
    await stopped;
    await live.close();
  }
}

describe('a pick whose save is held up', () => {
  it("sends the picked playlist's slide for a cue, and the row shows its check, before the save ends", async () => {
    const started = await armedRig({ position: 8, statePath });

    await pickHeld(started, OCTOBER_25);
    await started.play(8, 16);

    expect(await started.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    const shown = await started.latest();
    expect(shown.pick?.picked).toEqual(OCTOBER_25);
    expect(checkedAgainstRead(shown)).toBe(true);
    await nothingStored();

    saves[0]!.settle();
    await storedSoon([entry(OCTOBER_25)]);
  });

  it('reads and uses the second of two picks, and the file ends with the second', async () => {
    const started = await armedRig({ position: 8, statePath });

    // There Is Freedom is in the second playlist alone. The first one's read is tried again after each 500, so it is
    // still out at the second pick, and its last try brings the first playlist after the second is read.
    pro!.answerPath(`/v1/playlist/${OCTOBER_11.id}`, 500, 500);
    started.producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_11.id });
    await vi.waitFor(() => expect(playlistReads(OCTOBER_11)).toBeGreaterThan(0), { interval: 5 });
    await pickHeld(started, OCTOBER_25);
    await vi.waitFor(() => expect(playlistReads(OCTOBER_11)).toBe(3), { ...LOG_WAIT, interval: 5 });
    await pro!.idle();
    await started.play(8, 16);

    expect(await started.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    expect((await started.latest()).pick?.picked).toEqual(OCTOBER_25);
    // The second save waits for the first, so the file never goes back to the first pick.
    expect(saves).toHaveLength(1);
    saves[0]!.settle();
    await heldSaves(2);
    expect(await stored()).toEqual({ sets: [entry(OCTOBER_11)] });
    saves[1]!.settle();
    await storedSoon([entry(OCTOBER_25)]);
  });

  it('keeps the pick in use when the save fails, and logs the failure once', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failures = () => logged.mock.calls.filter(([line]) => String(line).includes('could not keep the ProPresenter playlist picks'));
    const started = await armedRig({ position: 8, statePath });

    await pickHeld(started, OCTOBER_25);
    await started.play(8, 16);
    expect(await started.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    expect(failures()).toEqual([]);

    const full = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    saves[0]!.settle(full);
    await vi.waitFor(() => expect(failures()).toEqual([[expect.stringContaining(statePath), full]]), { ...LOG_WAIT, interval: 5 });
    await started.play(16, 32);

    expect(await started.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5), trigger(THERE_IS_FREEDOM, 6)]);
    expect((await started.latest()).pick?.picked).toEqual(OCTOBER_25);
    expect(failures()).toHaveLength(1);
  });

  it('keeps a pick whose save ends while the server stops', async () => {
    const { producer } = await armedRig({ position: 8, statePath });

    producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_25.id });
    await heldSaves(1);
    setTimeout(() => saves[0]!.settle(), 200);
    await rig!.close();
    setRig(undefined);

    expect(await stored()).toEqual({ sets: [entry(OCTOBER_25)] });
  });

  it('stops while the save is still held and the playlist still being read, and asks ProPresenter for nothing more', async () => {
    const { producer } = await armedRig({ position: 8, statePath });

    pro!.hang();
    producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_25.id });
    await heldSaves(1);
    await vi.waitFor(() => expect(playlistReads(OCTOBER_25)).toBe(1), { interval: 5 });
    await rig!.close();
    setRig(undefined);
    await nothingStored();
    pro!.answer();
    const asked = pro!.requests.length;
    saves[0]!.settle();

    await storedSoon([entry(OCTOBER_25)]);
    await pro!.idle();
    expect(pro!.requests).toHaveLength(asked);
  });

  it('ignores another pick while the server stops, so the row and the file keep the first', async () => {
    const started = await armedRig({ position: 8, statePath });
    await pickHeld(started, OCTOBER_25);
    const before = await started.latest();
    expect(checkedAgainstRead(before)).toBe(true);

    await whileStopping(async () => {
      started.producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_11.id });
      expect(await started.latest()).toEqual(before);
    });

    expect(await stored()).toEqual({ sets: [entry(OCTOBER_25)] });
  });

  it('never says the playlist could not be read because the server stops during its read', async () => {
    const { producer, latest } = await armedRig({ position: 8, statePath });
    pro!.hang();
    producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_25.id });
    await heldSaves(1);
    await vi.waitFor(() => expect(playlistReads(OCTOBER_25)).toBe(1), { interval: 5 });
    const before = await latest();

    await whileStopping(async () => {
      // A Refresh, and a pick that is ignored, each ask for a check too.
      producer.send({ kind: 'refresh' });
      producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_11.id });
      await latest();
      expect(await latest()).toEqual(before);
    });
  });

  it('sends nothing for a set that changes, and follows the pick again once its own set is back', async () => {
    const started = await armedRig({ position: 8, statePath });
    const { producer, next } = started;
    const playing = async (on: boolean) => {
      const seen = next((snapshot) => snapshot.playing === on);
      rig!.live.setPlaying(on);
      await seen;
    };
    // The set edited in Live, which the server reads only while Live is stopped, once the row shows its pick, or none.
    const edited = async (cuePoints: typeof SONGS, picked: string | undefined) => {
      await playing(false);
      const title = cuePoints === SONGS ? 'No Such Song' : 'Another Song';
      const seen = next(({ set, connections }) => set?.songs.at(-1)?.title === title && connections.some(({ name, pick }) => name === 'propresenter' && pick?.picked?.id === picked));
      rig!.live.setCuePoints(cuePoints);
      producer.send({ kind: 'refresh' });
      await seen;
      await pro!.idle();
      await playing(true);
    };

    await pickHeld(started, OCTOBER_25);
    await started.play(8, 16);
    expect(await started.sent()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);

    await edited(SONGS.map((point) => (point.name === '4 - Verse 1 (No Such Song)' ? { ...point, name: '4 - Verse 1 (Another Song)' } : point)), undefined);
    await started.play(8, 24);
    expect(await started.sent()).toHaveLength(1);

    await edited(SONGS, OCTOBER_25.id);
    await started.play(8, 32);
    expect((await started.sent()).at(-1)).toBe(trigger(THERE_IS_FREEDOM, 6));

    saves[0]!.settle();
    await storedSoon([entry(OCTOBER_25)]);
  });

  it('reads the playlist again when ProPresenter drops during the read and comes back, before the save ends', async () => {
    const started = await armedRig({ position: 8, statePath });
    const { producer, row, next, clock } = started;

    pro!.hang();
    producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_25.id });
    await heldSaves(1);
    await vi.waitFor(() => expect(playlistReads(OCTOBER_25)).toBe(1), { interval: 5 });
    const offline = next(({ connections }) => connections.some(({ name, connection }) => name === 'propresenter' && connection === 'offline'));
    await pro!.stop();
    await offline;
    pro!.answer();
    await pro!.start();
    clock.advance(POLL_MS);
    await row((shown) => shown.connection === 'online' && shown.pick?.picked?.id === OCTOBER_25.id && checkedAgainstRead(shown));
    await pro!.idle();
    await started.play(8, 16);

    expect(await started.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    await nothingStored();
    saves[0]!.settle();
    await storedSoon([entry(OCTOBER_25)]);
  });
});
