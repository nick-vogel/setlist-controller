import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { manualClock } from '../src/server/clock.ts';
import { eosKind } from '../src/server/eos.ts';
import { proPresenterKind } from '../src/server/propresenter.ts';
import { connectionsConfigs, startFakeEos, type FakeEos } from '../test/fake-eos.ts';
import { startFakeProPresenter, type FakeProPresenter } from '../test/fake-propresenter.ts';
import { SET, startE2eRig, type E2eRig } from './rig.ts';

// The lights' pick of a Mac on the producer page, with the release_lights_failover flag on: two fake
// Eos (test/fake-eos.ts) on ports the OS assigns, never Eos's default 3032, the iMac then the
// Production Mac. A pick of the other Mac asks the browser's question first. The connections config
// is written at test time, inside the worktree's dist.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const OCTOBER_25 = { id: '49F3C197-E743-45AB-8670-C53959B82BDC', name: 'Series One - October 25, 2026' };
const ON = { release_lights_failover: true };
const QUESTION = 'Move the lights to Production Mac? Move the Gadget II and open the show file there first.';

let e2e: E2eRig | undefined;
let first: FakeEos | undefined;
let second: FakeEos | undefined;
let pro: FakeProPresenter | undefined;
let folder: string | undefined;
const configs = connectionsConfigs();

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
  await first?.close();
  first = undefined;
  await second?.close();
  second = undefined;
  await pro?.close();
  pro = undefined;
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = undefined;
  await configs.remove();
});

// The eos section with a "hosts" list of the iMac, then the Production Mac, on these fakes.
const hostsOn = (iMac: FakeEos, production: FakeEos) => ({
  hosts: [
    { name: 'iMac', host: '127.0.0.1', port: iMac.port },
    { name: 'Production Mac', host: '127.0.0.1', port: production.port },
  ],
  cueList: 1,
});

// Starts the two fake Eos and the rig on the lights alone, with the flag on unless `flagOn` is false,
// when the config has no features block, and opens the producer page. Returns the Lights row and its
// Mac pick.
async function lightsOnTwoMacs(page: Page, flagOn = true) {
  const iMac = await startFakeEos();
  first = iMac;
  const production = await startFakeEos();
  second = production;
  const path = await configs.write({ eos: hostsOn(iMac, production) }, flagOn ? ON : undefined);
  e2e = await startE2eRig({}, SET, { connectionsConfig: path, targetKinds: { eos: eosKind({ clock: manualClock() }) } });
  await page.goto(e2e.producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'Lights' });
  await expect(row.locator('.connection-status')).toHaveText('Online');
  return { iMac, production, row, mac: row.getByRole('combobox', { name: 'Mac' }) };
}

test('the Lights row names the first Mac, and picking the second asks the question with its name', async ({ page }) => {
  const { row, mac } = await lightsOnTwoMacs(page);
  await expect(row.locator('.connection-picked')).toHaveText('Mac: iMac');
  await expect(mac).toHaveValue('iMac');
  const asked = new Promise<string>((done) => page.once('dialog', (dialog) => void dialog.dismiss().then(() => done(dialog.message()))));

  await mac.selectOption('Production Mac');

  expect(await asked).toBe(QUESTION);
});

test('cancelling the question leaves the lights on the first Mac and the pick unchanged', async ({ page }) => {
  const { iMac, production, row, mac } = await lightsOnTwoMacs(page);
  // Armed, so a move, which pauses the lights, would show.
  await row.getByRole('button', { name: 'Arm', exact: true }).click();
  await expect(row.locator('.connection-arm')).toHaveText('Armed');
  const asked = new Promise<string>((done) => page.once('dialog', (dialog) => void dialog.dismiss().then(() => done(dialog.message()))));

  await mac.selectOption('Production Mac');
  expect(await asked).toBe(QUESTION);
  // Give a pick the page might have sent time to reach the server and the fakes.
  await page.waitForTimeout(500);

  await expect(mac).toHaveValue('iMac');
  await expect(row.locator('.connection-picked')).toHaveText('Mac: iMac');
  await expect(row.locator('.connection-arm')).toHaveText('Armed');
  expect(iMac.open()).toBe(1);
  expect(production.accepted()).toBe(0);
});

test('confirming the question moves the lights to the second Mac, and the row names it and shows the pause', async ({ page }) => {
  const { iMac, production, row, mac } = await lightsOnTwoMacs(page);
  await row.getByRole('button', { name: 'Arm', exact: true }).click();
  await expect(row.locator('.connection-arm')).toHaveText('Armed');
  const asked = new Promise<string>((done) => page.once('dialog', (dialog) => void dialog.accept().then(() => done(dialog.message()))));

  await mac.selectOption('Production Mac');
  expect(await asked).toBe(QUESTION);

  await expect.poll(() => production.accepted()).toBeGreaterThanOrEqual(1);
  await expect.poll(() => iMac.open()).toBe(0);
  await expect(row.locator('.connection-status')).toHaveText('Online');
  await expect(row.locator('.connection-picked')).toHaveText('Mac: Production Mac');
  await expect(mac).toHaveValue('Production Mac');
  await expect(row.locator('.connection-arm')).toHaveText('Paused: moved to Production Mac. Arm to follow the set.');
});

test("the ProPresenter row's playlist pick still sends at once, with no question", async ({ page }) => {
  pro = await startFakeProPresenter();
  const iMac = await startFakeEos();
  first = iMac;
  const production = await startFakeEos();
  second = production;
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-lights-failover-'));
  const path = await configs.write({ propresenter: { host: '127.0.0.1', port: pro.port }, eos: hostsOn(iMac, production) }, ON);
  const kinds = { propresenter: proPresenterKind({ statePath: join(folder, 'propresenter-picks.json'), clock: manualClock() }), eos: eosKind({ clock: manualClock() }) };
  e2e = await startE2eRig({}, SET, { connectionsConfig: path, targetKinds: kinds });
  const asked: string[] = [];
  page.on('dialog', (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });

  await page.goto(e2e.producerUrl);
  const connections = page.getByRole('region', { name: 'Connections' });
  const row = connections.getByRole('listitem', { name: 'ProPresenter' });
  await expect(row.locator('.connection-status')).toHaveText('Online');
  // The Lights row on the same page offers its Macs, so the page has a pick that asks.
  await expect(connections.getByRole('listitem', { name: 'Lights' }).getByRole('combobox', { name: 'Mac' })).toHaveValue('iMac');
  const playlist = row.getByRole('combobox', { name: 'Playlist' });
  await expect(playlist).toBeEnabled();

  await playlist.selectOption({ label: OCTOBER_25.name });

  await expect(row).toContainText(`Playlist: ${OCTOBER_25.name}`);
  await expect(playlist).toHaveValue(OCTOBER_25.id);
  await expect.poll(() => pro?.requests.some(({ path }) => path === `/v1/playlist/${OCTOBER_25.id}`)).toBe(true);
  expect(asked).toEqual([]);
});

test('with the flag off, the Lights row shows no pick', async ({ page }) => {
  const { row, mac } = await lightsOnTwoMacs(page, false);

  await expect(mac).toHaveCount(0);
  await expect(row.locator('.connection-pick')).toHaveCount(0);
});
