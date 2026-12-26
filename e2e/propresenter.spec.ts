import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { manualClock } from '../src/server/clock.ts';
import { proPresenterKind } from '../src/server/propresenter.ts';
import { startFakeProPresenter, writeProPresenterConfig, type FakeProPresenter } from '../test/fake-propresenter.ts';
import { SET, startE2eRig, type E2eRig } from './rig.ts';

// ProPresenter's row on the producer page, from a written connections config naming the fake
// ProPresenter (test/fake-propresenter.ts), which answers from the Phase 0 recordings. The config and
// the picks file go in a folder inside the worktree's dist, removed after the test.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const OCTOBER_25 = { id: '49F3C197-E743-45AB-8670-C53959B82BDC', name: 'Series One - October 25, 2026' };
const LAST_LISTED = 'Series One - August 23, 2026';

let e2e: E2eRig | undefined;
let pro: FakeProPresenter | undefined;
let folder: string | undefined;

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
  await pro?.close();
  pro = undefined;
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = undefined;
});

test("the producer page lists ProPresenter's playlists on its row, and picking one shows it and reads it", async ({ page }) => {
  pro = await startFakeProPresenter();
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-propresenter-'));
  const config = await writeProPresenterConfig(folder, pro.port);
  const kind = proPresenterKind({ statePath: join(folder, 'propresenter-picks.json'), clock: manualClock() });
  e2e = await startE2eRig({}, SET, { connectionsConfig: config, targetKinds: { propresenter: kind } });

  await page.goto(e2e.producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ProPresenter' });
  await expect(row).toContainText('Online');
  const playlist = row.getByRole('combobox', { name: 'Playlist' });
  // The 14 recorded playlists, after the prompt.
  await expect(playlist.locator('option')).toHaveCount(15);
  await expect(playlist).toBeEnabled();
  await expect(row).toContainText('No playlist picked');

  await playlist.selectOption({ label: OCTOBER_25.name });

  await expect(row).toContainText(`Playlist: ${OCTOBER_25.name}`);
  await expect(playlist).toHaveValue(OCTOBER_25.id);
  await expect.poll(() => pro?.requests.some(({ path }) => path === `/v1/playlist/${OCTOBER_25.id}`)).toBe(true);
});

// ProPresenter's row on the producer page with its Playlist menu in use, and the same row on a second page.
async function playlistOnTwoPages(page: Page) {
  pro = await startFakeProPresenter();
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-propresenter-'));
  const config = await writeProPresenterConfig(folder, pro.port);
  const kind = proPresenterKind({ statePath: join(folder, 'propresenter-picks.json'), clock: manualClock() });
  const rig = await startE2eRig({}, SET, { connectionsConfig: config, targetKinds: { propresenter: kind } });
  e2e = rig;
  const open = async (on: Page) => {
    await on.goto(rig.producerUrl);
    const row = on.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ProPresenter' });
    const playlist = row.getByRole('combobox', { name: 'Playlist' });
    await expect(playlist).toBeEnabled();
    return { row, playlist, followed: row.locator('.connection-picked') };
  };
  const other = await open(await page.context().newPage());
  await page.bringToFront();
  return { ...(await open(page)), other };
}

// The picks here are made with keys on the menu as it stands: selectOption sets the value and sends the change
// itself, so it can't show a choice Safari says nothing of. An "s" picks the next playlist whose name starts with
// one, so from the last of the list it picks October 25, the first.
test('picking the first playlist again sends it each time another producer page has changed it, with the menu still in focus', async ({ page }) => {
  const { playlist, followed, other } = await playlistOnTwoPages(page);
  await playlist.focus();

  for (let time = 0; time < 3; time += 1) {
    await page.keyboard.press('s');
    await expect(followed).toHaveText(`Playlist: ${OCTOBER_25.name}`);
    await expect(other.followed).toHaveText(`Playlist: ${OCTOBER_25.name}`);
    await other.playlist.selectOption({ label: LAST_LISTED });
    await expect(followed).toHaveText(`Playlist: ${LAST_LISTED}`);
    await expect(playlist.locator('option:checked')).toHaveText(LAST_LISTED);
    // Past the second in which the browser joins the letters typed into one name.
    await page.waitForTimeout(1200);
    await expect(playlist).toBeFocused();
  }
});

test('a playlist is still picked by its name, letter by letter, when another producer page changes the playlist on the way', async ({ page }) => {
  const { playlist, followed, other } = await playlistOnTwoPages(page);
  await playlist.focus();

  await page.keyboard.type('Se');
  await expect(followed).toHaveText(`Playlist: ${OCTOBER_25.name}`);
  await other.playlist.selectOption({ label: LAST_LISTED });
  await expect(followed).toHaveText(`Playlist: ${LAST_LISTED}`);
  await page.keyboard.type('ptember');

  await expect(followed).toHaveText('Playlist: September 16, 2026');
  await expect(playlist.locator('option:checked')).toHaveText('September 16, 2026');
  await expect(playlist).toBeFocused();
});

// "Ser" picks August 30, the next one after September 16. Once the other page is back on September 16, "Seri" is
// August 30 again, the choice Safari already holds.
test('a name that comes back to the same playlist sends it again when another producer page changed it on the way', async ({ page }) => {
  const { playlist, followed, other } = await playlistOnTwoPages(page);
  const september16 = async () => {
    await other.playlist.selectOption((await other.playlist.locator('option', { hasText: 'September 16, 2026' }).last().getAttribute('value'))!);
    await expect(followed).toHaveText('Playlist: September 16, 2026');
  };
  await september16();
  await playlist.focus();

  await page.keyboard.type('Ser');
  await expect(followed).toHaveText('Playlist: Series One - August 30, 2026');
  await september16();
  await page.keyboard.type('ies');

  await expect(followed).toHaveText('Playlist: Series One - August 30, 2026');
  await expect(playlist.locator('option:checked')).toHaveText('Series One - August 30, 2026');
});

test("the producer page shows ProPresenter's current and next slide text on its row", async ({ page }) => {
  pro = await startFakeProPresenter();
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-propresenter-'));
  const config = await writeProPresenterConfig(folder, pro.port);
  const kind = proPresenterKind({ statePath: join(folder, 'propresenter-picks.json'), clock: manualClock() });
  e2e = await startE2eRig({}, SET, { connectionsConfig: config, targetKinds: { propresenter: kind } });

  await page.goto(e2e.producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ProPresenter' });
  await expect(row).toContainText('Online');
  await pro.streaming();
  // The Chorus of There Is Freedom, as the recorded stream has it.
  await pro.send(251835);

  await expect(row).toContainText('Current slide: There Is Freedom / Chorus / slide 1 line 1 / There Is Freedom / Chorus / slide 1 line 2');
  await expect(row).toContainText(
    'Next slide: There Is Freedom / Chorus / slide 2 line 1 / There Is Freedom / Chorus / slide 2 line 2 / There Is Freedom / Chorus / slide 2 line 3',
  );
});

test("the producer page shows ProPresenter's slide buttons on its row, and a press reaches ProPresenter", async ({ page }) => {
  pro = await startFakeProPresenter();
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-propresenter-'));
  const config = await writeProPresenterConfig(folder, pro.port);
  const kind = proPresenterKind({ statePath: join(folder, 'propresenter-picks.json'), clock: manualClock() });
  e2e = await startE2eRig({}, SET, { connectionsConfig: config, targetKinds: { propresenter: kind } });
  const sent = (path: string) => pro?.requests.filter((request) => request.path === path).length;

  await page.goto(e2e.producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ProPresenter' });
  await expect(row).toContainText('Online');
  const next = row.getByRole('button', { name: 'Next slide', exact: true });
  const previous = row.getByRole('button', { name: 'Previous slide', exact: true });
  const clear = row.getByRole('button', { name: 'Clear slide', exact: true });
  for (const button of [next, previous, clear]) await expect(button).toBeEnabled();

  await clear.click();
  await expect.poll(() => sent('/v1/clear/layer/slide')).toBe(1);

  // No presentation is active, so next has nothing to move, and the row says so.
  await next.click();
  await expect.poll(() => sent('/v1/presentation/active/next/trigger')).toBe(1);
  await expect(row).toContainText('Pressed Next slide: nothing to move.');
  await expect(row).toContainText('Online');
});
