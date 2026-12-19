import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { atemKind } from '../src/server/atem.ts';
import { PRO_ISO_RECORDING, fakeSwitcher } from '../test/fake-switcher.ts';
import { SET, startE2eRig, type E2eRig } from './rig.ts';

// The ATEM's row on the producer page, from its config section (Pro on input 1, Camera on input 2),
// with a fake switcher client in place of the one built on the ATEM library.

const ATEM = resolve(import.meta.dirname, '../test/fixtures/connections/atem.json');

let e2e: E2eRig | undefined;

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
});

test("the ATEM's Pro and Camera buttons show on its row, and pressing one reaches the switcher and shows on the row", async ({ page }) => {
  const switcher = fakeSwitcher();
  e2e = await startE2eRig({}, SET, { connectionsConfig: ATEM, targetKinds: { atem: atemKind({ client: () => switcher }) } });

  await page.goto(e2e.producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ATEM' });
  await expect(row).toContainText('Online');
  const pro = row.getByRole('button', { name: 'Pro', exact: true });
  const camera = row.getByRole('button', { name: 'Camera', exact: true });
  await expect(pro).toBeEnabled();
  await expect(camera).toBeEnabled();
  await expect(row).toContainText('Program: Pro');

  await camera.click();
  await expect.poll(() => switcher.programs).toEqual([2]);
  await expect(row).toContainText('Program: Camera');

  await pro.click();
  await expect.poll(() => switcher.programs).toEqual([2, 1]);
  await expect(row).toContainText('Program: Pro');
  // Disarmed before the presses, and disarmed after them.
  await expect(row.locator('.connection-arm')).toHaveText('Disarmed');
});

test("the ATEM's Start recording starts on a tap, and its Stop recording is greyed with nothing to stop, sends nothing on a tap and stops on a full hold", async ({ page }) => {
  const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
  e2e = await startE2eRig({}, SET, { connectionsConfig: ATEM, targetKinds: { atem: atemKind({ client: () => switcher }) } });

  await page.goto(e2e.producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ATEM' });
  await expect(row).toContainText('Not recording, 3 h 0 min left on the disk');
  // Nothing to stop yet.
  const stop = row.getByRole('button', { name: 'Stop recording Hold to stop', exact: true });
  await expect(stop).toBeDisabled();

  await row.getByRole('button', { name: 'Start recording', exact: true }).click();
  await expect.poll(() => switcher.recordingCommands).toEqual(['start']);
  await expect(row).toContainText('Recording, 3 h 0 min left on the disk');
  await expect(row.getByText(/^Recording \d:\d\d$/)).toBeVisible();
  await expect(stop).toBeEnabled();

  await stop.hover();
  // A tap: well short of the second's hold.
  await page.mouse.down();
  await page.waitForTimeout(300);
  await page.mouse.up();
  // Past the full second from the press, so a stop the release failed to cancel would have gone.
  await page.waitForTimeout(1200);
  expect(switcher.recordingCommands).toEqual(['start']);
  await expect(row).toContainText('Recording, 3 h 0 min left on the disk');

  // A full hold.
  await page.mouse.down();
  await expect(stop).toHaveClass(/holding/);
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await expect.poll(() => switcher.recordingCommands).toEqual(['start', 'stop']);
  await expect(row).toContainText('Not recording, 3 h 0 min left on the disk');
  await expect(stop).toBeDisabled();
});

test('the ATEM row turns red while online when a Start cannot be sent', async ({ page }) => {
  const switcher = fakeSwitcher({ recording: PRO_ISO_RECORDING });
  switcher.failRecordingCommands('Socket process is not open');
  e2e = await startE2eRig({}, SET, { connectionsConfig: ATEM, targetKinds: { atem: atemKind({ client: () => switcher }) } });

  await page.goto(e2e.producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ATEM' });
  await expect(row).toContainText('Not recording, 3 h 0 min left on the disk');
  const border = () => row.evaluate((element) => getComputedStyle(element).borderTopColor);
  const neutral = await border();

  await row.getByRole('button', { name: 'Start recording', exact: true }).click();
  await expect(row).toContainText('The ATEM could not start recording: Socket process is not open.');
  await expect.poll(border).toBe('rgb(229, 72, 77)');
  expect(neutral).not.toBe('rgb(229, 72, 77)');
  await expect(row.locator('.connection-status')).toHaveText('Online');
});
