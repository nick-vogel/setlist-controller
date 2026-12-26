import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { SET_MANIFEST_FILE, type ManifestSong } from '../src/shared/set-manifest.ts';
import { loaded } from '../test/harness.ts';
import { startE2eRig, type E2eRig } from './rig.ts';

// Edit mode on the Timeline view (setlist-controller#61): with Live stopped, the leader turns Edit on, and each section
// is a Skip or Restore tap target that renames its locator in Live, never a seek. Protected sections take no tap.

const REPO_ROOT = resolve(import.meta.dirname, '..');

// Build My Life has a Count Off, two sections, one Planning Center skipped, a Pad and a Pad Out. Goodness of God has
// one musical section, which is its last active one.
const EDIT_SET: CuePoint[] = [
  { name: '1 - Count Off (Build My Life)', time: 0 },
  { name: '1 - Verse', time: 4 },
  { name: '1 - Chorus', time: 20 },
  { name: '1 - Tag +SKIP', time: 36 },
  { name: '1 - Pad', time: 44 },
  { name: '1 - Pad Out', time: 48 },
  { name: '1 - End', time: 52 },
  { name: '2 - Intro (Goodness of God)', time: 64 },
  { name: '2 - End', time: 80 },
];
const VERSE_CUE = 1;
const TAG_CUE = 3;

const MANIFEST: ManifestSong[] = [
  { title: 'Build My Life', stemsKey: 'G', meter: '4/4' },
  { title: 'Goodness of God', stemsKey: 'A', meter: '4/4' },
];

const JUMP = '/live/song/cue_point/jump';
const SET_NAME = '/live/song/cue_point/set/name';

let e2e: E2eRig | undefined;
let folder: string | undefined;

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = undefined;
});

async function openTimeline(page: Page, playing = false, cuePoints = EDIT_SET) {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-timeline-edit-'));
  const manifest = join(folder, SET_MANIFEST_FILE);
  await writeFile(manifest, JSON.stringify({ songs: MANIFEST }));
  e2e = await startE2eRig({ playing, position: 4 }, cuePoints, { setManifest: manifest });
  const watcher = await e2e.rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && snapshot.position === 4 && snapshot.playing === playing);

  await page.goto(e2e.leaderUrl);
  await page.getByRole('group', { name: 'Leader view' }).getByRole('button', { name: 'Timeline' }).click();
  await expect(page.locator('.timeline-view')).toBeVisible();
  const transport = page.getByRole('region', { name: 'Timeline transport' });
  return { rig: e2e.rig, watcher, transport, edit: transport.getByRole('button', { name: 'Edit' }) };
}

const block = (page: Page, song: number, section: number) => page.locator(`.timeline-section[data-song="${song}"][data-section="${section}"]`);

test('Edit is off while Live plays, and Play from Edit mode leaves it', async ({ page }) => {
  const { rig, watcher, transport, edit } = await openTimeline(page, true);
  await expect(edit).toBeDisabled();

  rig.live.setPlaying(false);
  await watcher.snapshot((snapshot) => !snapshot.playing);
  await expect(edit).toBeEnabled();
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Skip Verse, Build My Life' })).toBeVisible();

  await transport.getByRole('button', { name: 'Play', exact: true }).click();
  await watcher.snapshot((snapshot) => snapshot.playing);
  await expect(edit).toBeDisabled();
  await expect(edit).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.timeline-section-badge.edit-action')).toHaveCount(0);

  rig.live.setPlaying(false);
  await watcher.snapshot((snapshot) => !snapshot.playing);
  await expect(edit).toBeEnabled();
  await expect(edit).toHaveAttribute('aria-pressed', 'false');
  expect(rig.received(SET_NAME)).toEqual([]);
});

test('a Skip tap renames the locator in Live, and the leader and a view-only page show the section grey', async ({ page, context }) => {
  const { rig, edit } = await openTimeline(page);
  const viewer = await context.newPage();
  await viewer.goto(e2e!.viewerUrl);
  const viewerVerse = viewer.locator('section.song').first().locator('ol.sections > li').nth(1);
  await expect(viewerVerse).toHaveText('Verse');
  await expect(viewerVerse).not.toHaveClass(/skipped/);

  await edit.click();
  await page.getByRole('button', { name: 'Skip Verse, Build My Life' }).click();

  await expect.poll(() => rig.live.cuePoints()[VERSE_CUE]).toEqual({ name: '1 - Verse +SKIP', time: 4 });
  await expect(block(page, 1, 1)).toHaveClass(/skipped/);
  await expect(page.getByRole('button', { name: 'Restore Verse, Build My Life' })).toBeVisible();
  await expect(viewerVerse).toHaveClass(/skipped/);
  expect(rig.received(SET_NAME).map((message) => message.args)).toEqual([[VERSE_CUE, '1 - Verse +SKIP']]);
  expect(rig.received(JUMP)).toEqual([]);

  // Restore puts the name back.
  await page.getByRole('button', { name: 'Restore Verse, Build My Life' }).click();
  await expect.poll(() => rig.live.cuePoints()[VERSE_CUE]).toEqual({ name: '1 - Verse', time: 4 });
  await expect(block(page, 1, 1)).not.toHaveClass(/skipped/);
  await expect(viewerVerse).not.toHaveClass(/skipped/);
});

test("every Skip shows disabled while a skip waits for Live's read, and takes a tap again after it", async ({ page }) => {
  // A Bridge too, so the song keeps an active section with both the Verse and the Bridge skipped.
  const { rig, edit } = await openTimeline(page, false, [...EDIT_SET.slice(0, 3), { name: '1 - Bridge', time: 28 }, ...EDIT_SET.slice(3)]);
  await edit.click();
  const skip = (name: string) => page.getByRole('button', { name: `Skip ${name}, Build My Life` });
  await expect(skip('Bridge')).toBeEnabled();
  await expect(skip('Bridge')).toHaveCSS('opacity', '1');

  rig.live.holdReplies();
  await skip('Verse').click();
  await expect(skip('Bridge')).toBeDisabled();
  await expect(skip('Bridge')).toHaveCSS('opacity', '0.45');

  rig.live.releaseReplies();
  await expect(block(page, 1, 1)).toHaveClass(/skipped/);
  await expect(skip('Bridge')).toBeEnabled();
  await expect(skip('Bridge')).toHaveCSS('opacity', '1');
  await skip('Bridge').click();
  await expect(block(page, 1, 3)).toHaveClass(/skipped/);
});

test('a Restore tap strips the +SKIP Planning Center wrote', async ({ page }) => {
  const { rig, edit } = await openTimeline(page);
  await expect(block(page, 1, 3)).toHaveClass(/skipped/);

  await edit.click();
  await page.getByRole('button', { name: 'Restore Tag, Build My Life' }).click();

  await expect.poll(() => rig.live.cuePoints()[TAG_CUE]).toEqual({ name: '1 - Tag', time: 36 });
  await expect(block(page, 1, 3)).not.toHaveClass(/skipped/);
  await expect(page.getByRole('button', { name: 'Skip Tag, Build My Life' })).toBeVisible();
  expect(rig.received(JUMP)).toEqual([]);
});

test("the Count Off, the Pad, the Pad Out and a song's last active section take no tap in Edit mode", async ({ page }) => {
  const { rig, edit } = await openTimeline(page);
  await edit.click();
  await expect(page.locator('.timeline-section-badge.edit-action')).toHaveCount(3);

  for (const [song, section] of [
    [1, 0],
    [1, 4],
    [1, 5],
    [2, 0],
  ]) {
    const protectedBlock = block(page, song!, section!);
    await expect(protectedBlock).toHaveClass(/edit-protected/);
    await expect(protectedBlock).toHaveAttribute('aria-disabled', 'true');
    await expect(protectedBlock.locator('.edit-action')).toHaveCount(0);
    await protectedBlock.click({ force: true });
  }

  // A Skip sent after the taps reaches Live after anything they sent.
  await page.getByRole('button', { name: 'Skip Chorus, Build My Life' }).click();
  await expect.poll(() => rig.received(SET_NAME).length).toBe(1);
  expect(rig.received(SET_NAME).map((message) => message.args)).toEqual([[2, '1 - Chorus +SKIP']]);
  expect(rig.received(JUMP)).toEqual([]);
});

test('in Edit mode a drag scrolls the strip and a song tab brings its song into view, and neither seeks', async ({ page }) => {
  const { rig, edit } = await openTimeline(page);
  await edit.click();
  const box = (await page.locator('.timeline-scroll').boundingBox())!;
  const y = box.y + box.height / 2;
  const startX = box.x + box.width * 0.8;
  const scrollLeft = () => page.locator('.timeline-scroll').evaluate((el) => el.scrollLeft);
  const before = await scrollLeft();

  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(startX - 150, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(scrollLeft).toBeGreaterThan(before + 100);

  await page.getByRole('navigation', { name: 'Songs' }).getByRole('button', { name: /Goodness of God/ }).click();
  await page.waitForTimeout(500);

  expect(rig.received(JUMP)).toEqual([]);
  expect(rig.received(SET_NAME)).toEqual([]);
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
});

test('a song tab in Edit mode leaves the strip on its song through a Skip, and Edit off puts the strip back under the playhead', async ({ page }) => {
  const { rig, edit } = await openTimeline(page);
  const scrollLeft = () => page.locator('.timeline-scroll').evaluate((el) => el.scrollLeft);
  const songTab = page.getByRole('navigation', { name: 'Songs' }).getByRole('button', { name: /Goodness of God/ });
  const underPlayhead = await scrollLeft();

  await edit.click();
  await songTab.click();
  await expect.poll(scrollLeft).toBeGreaterThan(underPlayhead + 100);
  await edit.click();
  await expect.poll(scrollLeft).toBe(underPlayhead);

  await edit.click();
  await songTab.click();
  await expect.poll(scrollLeft).toBeGreaterThan(underPlayhead + 100);
  const onSong = await scrollLeft();
  // A click event, not a pointer tap, so the browser does not scroll the Chorus into view first.
  await page.getByRole('button', { name: 'Skip Chorus, Build My Life' }).dispatchEvent('click');
  await expect(page.getByRole('button', { name: 'Restore Chorus, Build My Life' })).toBeAttached();
  expect(await scrollLeft()).toBe(onSong);
  expect(rig.received(JUMP)).toEqual([]);
});
