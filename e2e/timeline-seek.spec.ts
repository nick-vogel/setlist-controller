import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { LOOP_REPORT_MS } from '../src/server/playback-controller.ts';
import { COUNT_IN_LANDING_MS } from '../src/shared/abletonosc.ts';
import { SET_MANIFEST_FILE, type ManifestSong } from '../src/shared/set-manifest.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { loaded } from '../test/harness.ts';
import { startE2eRig, type E2eRig } from './rig.ts';

// The Timeline view's bar seek while Live is stopped (setlist-controller#60): a drag, a tap on a bar
// or a song tab parks Live's playhead on a bar, and Play starts Live from it.

const REPO_ROOT = resolve(import.meta.dirname, '..');

// Build My Life in 4/4, 72 pixels a bar, so 18 pixels a beat; Goodness of God in 6/8.
const MIXED_SET: CuePoint[] = [
  { name: '1 - Count Off (Build My Life)', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Pad', time: 40 },
  { name: '1 - End', time: 46 },
  { name: '2 - Intro (Goodness of God)', time: 58 },
  { name: '2 - Chorus', time: 70 },
  { name: '2 - Pad Out', time: 82 },
  { name: '2 - End', time: 88 },
];
const SONG_1_INTRO_CUE = 1;
const SONG_1_VERSE_CUE = 2;
const SONG_1_PAD_CUE = 3;
const SONG_2_INTRO_CUE = 5;
const BAR_PX = 72;

const MIXED_MANIFEST: ManifestSong[] = [
  { title: 'Build My Life', stemsKey: 'G', meter: '4/4' },
  { title: 'Goodness of God', stemsKey: 'A', meter: '6/8' },
];

const JUMP = '/live/song/cue_point/jump';
const START = '/live/song/start_playing';
const CONTINUE = '/live/song/continue_playing';
const SET_SONG_TIME = '/live/song/set/current_song_time';

let e2e: E2eRig | undefined;
let folder: string | undefined;

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = undefined;
});

async function stoppedAt(page: Page, position: number) {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-timeline-seek-'));
  const manifest = join(folder, SET_MANIFEST_FILE);
  await writeFile(manifest, JSON.stringify({ songs: MIXED_MANIFEST }));
  e2e = await startE2eRig({ playing: false, position }, MIXED_SET, { setManifest: manifest });
  const watcher = await e2e.rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && snapshot.position === position && snapshot.songMeters[2] === 3);

  await page.goto(e2e.leaderUrl);
  await page.getByRole('group', { name: 'Leader view' }).getByRole('button', { name: 'Timeline' }).click();
  await expect(page.locator('.timeline-view')).toBeVisible();
  // The strip sits on the playhead: beat `position` in 4/4 is position / 4 bars along.
  await expect.poll(() => scrollLeft(page)).toBeCloseTo((position / 4) * BAR_PX, 0);
  return { rig: e2e.rig, watcher };
}

async function scrollLeft(page: Page): Promise<number> {
  return page.locator('.timeline-scroll').evaluate((el) => el.scrollLeft);
}

test('a stopped drag previews the bar in the readout, and sends Live one jump on release and none during the drag', async ({ page }) => {
  const { rig, watcher } = await stoppedAt(page, 8);
  const box = (await page.locator('.timeline-scroll').boundingBox())!;
  const y = box.y + box.height / 2;
  const startX = box.x + box.width * 0.8;

  // Three bars to the left slides beat 20, the Intro's bar 4, under the playhead.
  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(startX - 3 * BAR_PX - 10, y, { steps: 8 });
  await page.mouse.move(startX - 3 * BAR_PX, y, { steps: 2 });
  await expect(page.locator('.timeline-readout-section')).toHaveText('Intro');
  await expect(page.locator('.timeline-readout-bar')).toHaveText('bar 4 of 4');
  await page.waitForTimeout(300);
  expect(rig.received(JUMP)).toEqual([]);
  await expect(page.getByRole('button', { name: 'Follow' })).toHaveCount(0);

  await page.mouse.up();

  await expect.poll(() => rig.received(JUMP).map((message) => message.args)).toEqual([[SONG_1_INTRO_CUE]]);
  await watcher.snapshot((snapshot) => snapshot.position === 20 && !snapshot.playing);
  await expect(page.locator('.timeline-readout-bar')).toHaveText('bar 4 of 4');
  await expect.poll(() => scrollLeft(page)).toBeCloseTo(5 * BAR_PX, 0);
  await page.waitForTimeout(500);
  expect(rig.received(JUMP)).toHaveLength(1);
  expect(rig.received(SET_SONG_TIME)).toEqual([]);
  await expect(page.getByRole('button', { name: 'Follow' })).toHaveCount(0);
});

// A touch scroll moves the strip natively, with momentum after the finger lifts: a scroll the page did
// not make, with no mouse drag behind it. Playwright cannot swipe, so the test scrolls the strip
// smoothly by script, as momentum does.
test('a stopped native scroll, as a touch scroll is, previews the bar and seeks once when it settles', async ({ page }) => {
  const { rig, watcher } = await stoppedAt(page, 8);
  const strip = page.locator('.timeline-scroll');

  // Three bars on, as a smooth scroll: scroll events across frames, then one scrollend where the
  // browser has it, as a fling's momentum gives. Beat 20 is the Intro's bar 4.
  await strip.evaluate((el, left) => el.scrollTo({ left, behavior: 'smooth' }), 5 * BAR_PX);
  await expect(page.locator('.timeline-readout-bar')).toHaveText('bar 4 of 4');

  await expect.poll(() => rig.received(JUMP).map((message) => message.args)).toEqual([[SONG_1_INTRO_CUE]]);
  await watcher.snapshot((snapshot) => snapshot.position === 20 && !snapshot.playing);
  await page.waitForTimeout(500);
  expect(rig.received(JUMP)).toHaveLength(1);
});

test('a stopped tap on bar 3 of the Verse parks Live there, and Play starts Live from that bar and turns into Pause', async ({ page }) => {
  const { rig, watcher } = await stoppedAt(page, 24);
  const verse = (await page.locator('.timeline-section[data-song="1"][data-section="2"]').boundingBox())!;

  // Halfway into the Verse's bar 3, beats 32 to 36.
  await page.mouse.click(verse.x + 2.5 * BAR_PX, verse.y + verse.height / 2);

  await expect.poll(() => rig.received(JUMP).map((message) => message.args)).toEqual([[SONG_1_VERSE_CUE]]);
  await watcher.snapshot((snapshot) => snapshot.position === 32 && !snapshot.playing);
  await expect(page.locator('.timeline-readout-section')).toHaveText('Verse');
  await expect(page.locator('.timeline-readout-bar')).toHaveText('bar 3 of 4');
  await expect.poll(() => scrollLeft(page)).toBeCloseTo(8 * BAR_PX, 0);

  // Live already sat on the Verse's locator, so it reports no landing, and a Play in the first moment after
  // the tap would wait this long for one (setlist-controller#77).
  rig.clock.advance(COUNT_IN_LANDING_MS);
  const transport = page.getByRole('region', { name: 'Timeline transport' });
  await transport.getByRole('button', { name: 'Play', exact: true }).click();

  await expect.poll(() => rig.live.received.filter((message) => [START, SET_SONG_TIME, CONTINUE].includes(message.address)).map(({ address, args }) => [address, ...args])).toEqual([
    [START],
    [SET_SONG_TIME, 32],
  ]);
  await watcher.snapshot((snapshot) => snapshot.playing && snapshot.position === 32);
  await expect(transport.getByRole('button', { name: 'Pause Hold to pause' })).toBeVisible();
  await expect(transport.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
});

// The server ignores a seek while a start it sent waits for Live's report, and while a count-in is held
// before Live starts, so the page must not preview a bar that Live never goes to.
for (const [name, command, waits, after] of [
  ['a start waits for Live to report it', { kind: 'play' }, (snapshot: Snapshot) => snapshot.starting, 8],
  ['a count-in is held before Live starts', { kind: 'count-in', song: 1, section: 2 }, (snapshot: Snapshot) => snapshot.countIn, 20],
] as const) {
  test(`a drag of the stopped strip, or a tap on a section, leaves the readout on Live's playhead while ${name}`, async ({ page }) => {
    const { rig, watcher } = await stoppedAt(page, 8);
    // Lost, as a UDP datagram may be, so the wait outlasts the drag.
    rig.live.loseNext(CONTINUE);
    const leader = await rig.connectLeader();
    leader.send(command);
    await watcher.snapshot((snapshot) => waits(snapshot) && !snapshot.playing);
    await expect(page.getByRole('region', { name: 'Timeline transport' }).getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
    const jumps = rig.received(JUMP).length;
    const readout = page.locator('.timeline-readout-primary');
    const live = await readout.textContent();

    const box = (await page.locator('.timeline-scroll').boundingBox())!;
    const y = box.y + box.height / 2;
    const startX = box.x + box.width * 0.8;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(startX - 3 * BAR_PX, y, { steps: 8 });
    await expect.poll(() => scrollLeft(page)).toBeCloseTo(5 * BAR_PX, 0);
    // The strip's scroll event comes after the scroll, and the readout follows it.
    await page.waitForTimeout(100);
    const dragged = await readout.textContent();
    await page.mouse.up();
    // Longer than a stopped scroll takes to settle, and shorter than the readout holds a seek's bar.
    await page.waitForTimeout(300);
    const released = await readout.textContent();

    expect(watcher.received.at(-1)).toMatchObject({ playing: false, position: 8 });
    expect(rig.received(JUMP)).toHaveLength(jumps);
    expect({ dragged, released }).toEqual({ dragged: live, released: live });

    // A tap on the Verse asks Live for nothing either, and shows nothing waiting.
    const verse = page.locator('.timeline-section[data-song="1"][data-section="2"]');
    const waiting = await verse.getAttribute('aria-pressed');
    await verse.click();
    await page.waitForTimeout(100);
    expect(rig.received(JUMP)).toHaveLength(jumps);
    expect(await readout.textContent()).toBe(live);
    expect(await verse.getAttribute('aria-pressed')).toBe(waiting);

    // A swipe, a scroll with no drag behind it, never lets the strip go either: it settles back on Live's
    // playhead, beat 8, with no Follow button, so nothing leaves it behind once Live plays.
    const farthest = await page.locator('.timeline-scroll').evaluate(
      (el, left) =>
        new Promise<number>((resolve) => {
          let far = 0;
          el.addEventListener('scroll', () => {
            if (el.scrollLeft < far) resolve(far);
            far = Math.max(far, el.scrollLeft);
          });
          el.scrollTo({ left, behavior: 'smooth' });
        }),
      5 * BAR_PX,
    );
    expect(farthest).toBeCloseTo(5 * BAR_PX, 0);
    await expect.poll(() => scrollLeft(page)).toBeCloseTo(2 * BAR_PX, 0);
    await expect(page.getByRole('button', { name: 'Follow' })).toHaveCount(0);
    expect(await readout.textContent()).toBe(live);

    // Once the wait is over, the strip sits where Live stayed after a lost start, and on the count's first
    // bar once the count-in plays.
    await rig.advanceConnected(LOOP_REPORT_MS);
    await expect.poll(() => scrollLeft(page)).toBeCloseTo((after / 4) * BAR_PX, 0);
  });
}

test("a stopped song tab parks Live on the song's first locator and centres the strip there", async ({ page }) => {
  const { rig, watcher } = await stoppedAt(page, 8);

  await page.getByRole('navigation', { name: 'Songs' }).getByRole('button', { name: /Goodness of God/ }).click();

  await expect.poll(() => rig.received(JUMP).map((message) => message.args)).toEqual([[SONG_2_INTRO_CUE]]);
  await watcher.snapshot((snapshot) => snapshot.position === 58 && !snapshot.playing);
  // Build My Life's 40 beats in 4/4, its Pad's 6 beats and the gap's 12 in 6/8: 10 + 2 + 4 bars.
  await expect.poll(() => scrollLeft(page)).toBeCloseTo(16 * BAR_PX, 0);
  await expect(page.locator('.timeline-readout-song')).toHaveText('Goodness of God');
  await expect(page.getByRole('button', { name: 'Follow' })).toHaveCount(0);
});

test('while Live plays, a section tap still sends a jump that waits for the bar line', async ({ page }) => {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-timeline-seek-'));
  const manifest = join(folder, SET_MANIFEST_FILE);
  await writeFile(manifest, JSON.stringify({ songs: MIXED_MANIFEST }));
  e2e = await startE2eRig({ playing: true, position: 25 }, MIXED_SET, { setManifest: manifest });
  const { rig } = e2e;
  const watcher = await rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && snapshot.playing && snapshot.position === 25);
  await page.goto(e2e.leaderUrl);
  await page.getByRole('group', { name: 'Leader view' }).getByRole('button', { name: 'Timeline' }).click();
  await expect(page.locator('.timeline-view')).toBeVisible();
  const pad = (await page.locator('.timeline-section[data-song="1"][data-section="3"]').boundingBox())!;

  await page.mouse.click(pad.x + 10, pad.y + pad.height / 2);

  await expect.poll(() => rig.received(JUMP).map((message) => message.args)).toEqual([[SONG_1_PAD_CUE]]);
  await watcher.snapshot((snapshot) => snapshot.jump?.song === 1 && snapshot.jump.section === 3);
  expect(rig.received(SET_SONG_TIME)).toEqual([]);
});
