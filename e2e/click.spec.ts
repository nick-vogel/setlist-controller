import { expect, test } from '@playwright/test';
import { startE2eRig, type E2eRig } from './rig.ts';

let e2e: E2eRig | undefined;

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
});

test("the leader's Click turns Live's metronome off and on from both views, and Live plays on", async ({ page }) => {
  e2e = await startE2eRig({ playing: true, position: 0, metronome: true });
  await page.goto(e2e.leaderUrl);

  const click = page.getByRole('button', { name: /^Click:/ });
  await expect(click).toHaveText('Click: On');
  await expect(click).toHaveAttribute('aria-pressed', 'true');

  await click.click();
  await expect(click).toHaveText('Click: Off');
  expect(e2e.rig.live.metronome()).toBe(false);
  expect(e2e.rig.received('/live/song/stop_playing')).toHaveLength(0);

  await page.getByRole('group', { name: 'Leader view' }).getByRole('button', { name: 'Timeline' }).click();
  await expect(page.locator('.timeline-view')).toBeVisible();
  await expect(click).toHaveText('Click: Off');

  await click.click();
  await expect(click).toHaveText('Click: On');
  expect(e2e.rig.live.metronome()).toBe(true);
});
