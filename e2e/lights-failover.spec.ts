import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { manualClock } from '../src/server/clock.ts';
import { eosKind } from '../src/server/eos.ts';
import { proPresenterKind } from '../src/server/propresenter.ts';
import { SILENCE_MS } from '../src/shared/heartbeat.ts';
import { connectionsConfigs, startFakeEos, type FakeEos } from '../test/fake-eos.ts';
import { startFakeProPresenter, type FakeProPresenter } from '../test/fake-propresenter.ts';
import { SET, startE2eRig, startProxiedE2eRig, type E2eRig, type ProxiedE2eRig } from './rig.ts';

// The lights' pick of a Mac on the producer page: two fake Eos (test/fake-eos.ts) on ports the OS
// assigns, never Eos's default 3032, the iMac then the Production Mac. A pick of the other Mac asks
// its question on the row first, and the page goes on while it is open. The connections config is written at test time, inside the
// worktree's dist.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const OCTOBER_25 = { id: '49F3C197-E743-45AB-8670-C53959B82BDC', name: 'Series One - October 25, 2026' };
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

// Starts the two fake Eos and the rig on the lights alone, through a proxy, and opens the producer page.
// Returns the Lights row, its Mac pick and its question.
async function lightsOnTwoMacs(page: Page) {
  const iMac = await startFakeEos();
  first = iMac;
  const production = await startFakeEos();
  second = production;
  const path = await configs.write({ eos: hostsOn(iMac, production) });
  const proxied = await startProxiedE2eRig({}, SET, { connectionsConfig: path, targetKinds: { eos: eosKind({ clock: manualClock() }) } });
  e2e = proxied;
  return { iMac, production, proxied, ...(await openLights(page, proxied)) };
}

async function openLights(page: Page, { producerUrl }: ProxiedE2eRig) {
  await page.goto(producerUrl);
  const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'Lights' });
  await expect(row.locator('.connection-status')).toHaveText('Online');
  return { row, mac: row.getByRole('combobox', { name: 'Mac' }), question: row.getByRole('dialog', { name: QUESTION }) };
}

const cancelIn = (question: Locator) => question.getByRole('button', { name: 'Cancel', exact: true });
const moveIn = (question: Locator) => question.getByRole('button', { name: 'Move the lights', exact: true });

test('the Lights row names the first Mac, and picking the second asks the question with its name, with the focus on Cancel', async ({ page }) => {
  const { row, mac, question } = await lightsOnTwoMacs(page);
  await expect(row.locator('.connection-picked')).toHaveText('Mac: iMac');
  await expect(mac).toHaveValue('iMac');

  await mac.selectOption('Production Mac');

  await expect(question).toBeVisible();
  await expect(cancelIn(question)).toBeFocused();
  await expect(mac).toHaveValue('iMac');
});

const CANCELS: { how: string; cancel(page: Page, question: Locator): Promise<void> }[] = [
  { how: 'a tap on Cancel', cancel: (_, question) => cancelIn(question).tap() },
  { how: 'Enter on Cancel', cancel: (page) => page.keyboard.press('Enter') },
  { how: 'Escape', cancel: (page) => page.keyboard.press('Escape') },
  {
    how: 'Escape with the focus on no button, as a tap in Safari leaves it',
    cancel: async (page, question) => {
      await cancelIn(question).evaluate((button) => (button as HTMLElement).blur());
      await page.keyboard.press('Escape');
    },
  },
];
for (const { how, cancel } of CANCELS) {
  test(`${how} closes the question, sends nothing, and gives the focus back to the unchanged pick`, async ({ page }) => {
    const { iMac, production, row, mac, question } = await lightsOnTwoMacs(page);
    // Armed, so a move, which pauses the lights, would show.
    await row.getByRole('button', { name: 'Arm', exact: true }).click();
    await expect(row.locator('.connection-arm')).toHaveText('Armed');

    await mac.selectOption('Production Mac');
    await expect(cancelIn(question)).toBeFocused();
    await cancel(page, question);

    await expect(question).toHaveCount(0);
    await expect(mac).toBeFocused();
    // Give a pick the page might have sent time to reach the server and the fakes.
    await page.waitForTimeout(500);
    await expect(mac).toHaveValue('iMac');
    await expect(row.locator('.connection-picked')).toHaveText('Mac: iMac');
    await expect(row.locator('.connection-arm')).toHaveText('Armed');
    expect(iMac.open()).toBe(1);
    expect(production.accepted()).toBe(0);
  });
}

const CONFIRMS: { how: string; confirm(page: Page, question: Locator, browserName: string): Promise<void> }[] = [
  { how: 'a tap on Move the lights', confirm: (_, question) => moveIn(question).tap() },
  {
    how: 'Move the lights by keyboard',
    confirm: async (page, question, browserName) => {
      // Safari's Tab skips buttons unless Option is held.
      await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
      await expect(moveIn(question)).toBeFocused();
      await page.keyboard.press('Enter');
    },
  },
];
for (const { how, confirm } of CONFIRMS) {
  test(`${how} moves the lights to the second Mac, and the row names it and shows the pause`, async ({ page, browserName }) => {
    const { iMac, production, row, mac, question } = await lightsOnTwoMacs(page);
    await row.getByRole('button', { name: 'Arm', exact: true }).click();
    await expect(row.locator('.connection-arm')).toHaveText('Armed');

    await mac.selectOption('Production Mac');
    await expect(cancelIn(question)).toBeFocused();
    // Nothing has gone while the question is open.
    await expect(row.locator('.connection-arm')).toHaveText('Armed');
    expect(production.accepted()).toBe(0);
    await confirm(page, question, browserName);

    await expect(question).toHaveCount(0);
    await expect(mac).toBeFocused();
    await expect.poll(() => production.accepted()).toBeGreaterThanOrEqual(1);
    await expect.poll(() => iMac.open()).toBe(0);
    await expect(row.locator('.connection-status')).toHaveText('Online');
    await expect(row.locator('.connection-picked')).toHaveText('Mac: Production Mac');
    await expect(mac).toHaveValue('Production Mac');
    await expect(row.locator('.connection-arm')).toHaveText('Paused: moved to Production Mac. Arm to follow the set.');
  });
}

// Safari on an iPad or iPhone opens the menu of a select focused during a tap, over the row just answered.
// Playwright's WebKit shows no such menu, so this holds the order that keeps it closed.
for (const button of ['Cancel', 'Move the lights']) {
  test(`${button} gives the focus back to the pick only once the tap is over`, async ({ page }) => {
    const { mac, question } = await lightsOnTwoMacs(page);
    await mac.selectOption('Production Mac');
    await expect(cancelIn(question)).toBeFocused();
    const order = await mac.evaluateHandle((select) => {
      const seen: string[] = [];
      window.addEventListener('click', () => seen.push('tap over'));
      // Its first focus only: it gets another when the lights' move is read, well after the tap.
      select.addEventListener('focus', () => seen.push('focus'), { once: true });
      return seen;
    });

    await question.getByRole('button', { name: button, exact: true }).tap();

    await expect(mac).toBeFocused();
    expect(await order.jsonValue()).toEqual(['tap over', 'focus']);
  });
}

// Live plays on while the producer moves the Gadget II, so the hub keeps sending. The wait is past the time
// after which a page that hears nothing opens a fresh socket.
test('the page goes on hearing the server while the question is open past the silence limit, on the one socket it had', async ({ page }) => {
  const sockets: string[] = [];
  page.on('websocket', (socket) => sockets.push(socket.url()));
  const { proxied, mac, question } = await lightsOnTwoMacs(page);
  const { live } = proxied.rig;
  live.setPlaying(true);

  await mac.selectOption('Production Mac');
  await expect(question).toBeVisible();
  const playing = setInterval(() => live.advance(200), 100);
  await page.waitForTimeout(SILENCE_MS + 500);
  clearInterval(playing);

  // The playhead has passed the Intro, 16 beats long, and the page shows it with the question still open.
  await expect(page.locator('.sections li.current')).toHaveText('Verse');
  await expect(question).toBeVisible();
  await cancelIn(question).tap();
  await expect(question).toHaveCount(0);
  expect(sockets).toHaveLength(1);
});

test('a question open while the connection drops sends nothing until the page is back', async ({ page }) => {
  const { production, proxied, row, mac, question } = await lightsOnTwoMacs(page);
  await mac.selectOption('Production Mac');
  await expect(moveIn(question)).toBeEnabled();

  proxied.proxy.drop();

  await expect(moveIn(question)).toBeDisabled();
  await expect(cancelIn(question)).toBeEnabled();
  proxied.proxy.restore();
  await expect(moveIn(question)).toBeEnabled();
  expect(production.accepted()).toBe(0);
  await moveIn(question).tap();
  await expect(row.locator('.connection-picked')).toHaveText('Mac: Production Mac');
});

test('a question closes for good once another producer page has moved the lights there', async ({ page, context }) => {
  const { proxied, row, mac, question } = await lightsOnTwoMacs(page);
  await mac.selectOption('Production Mac');
  await expect(cancelIn(question)).toBeFocused();
  const other = await openLights(await context.newPage(), proxied);

  await other.mac.selectOption('Production Mac');
  await moveIn(other.question).tap();

  await expect(row.locator('.connection-picked')).toHaveText('Mac: Production Mac');
  await expect(question).toHaveCount(0);
  await expect(mac).toBeFocused();
  // Back on the iMac, the question the first page closed stays closed. The other page hears of its own move
  // on its own socket, maybe after the first page does, and until then the iMac is still its pick, so a
  // choice of it there asks nothing, and no person could make one.
  await expect(other.mac).toHaveValue('Production Mac');
  await other.mac.selectOption('iMac');
  await other.row.getByRole('dialog').getByRole('button', { name: 'Move the lights', exact: true }).tap();
  await expect(row.locator('.connection-picked')).toHaveText('Mac: iMac');
  await expect(question).toHaveCount(0);
});

// The question for a move back to the iMac, and a choice made with a key on the menu as it stands, focus and
// all. selectOption sets the value and sends the change itself, so it can't show a choice Safari says nothing of.
const backToIMac = (row: Locator) => row.getByRole('dialog', { name: 'Move the lights to iMac? Move the Gadget II and open the show file there first.' });
async function pickByKey(page: Page, mac: Locator, key: string) {
  await expect(mac).toBeFocused();
  await page.keyboard.press(key);
}

for (const { second: answers, when } of [
  { second: true, when: 'the lights have moved to the second' },
  { second: false, when: 'the lights have moved to a second that does not answer' },
]) {
  test(`picking the first Mac again asks each time once ${when}, and the menu shows the lights' Mac after each answer`, async ({ page }) => {
    const { iMac, production, row, mac, question } = await lightsOnTwoMacs(page);
    if (!answers) await production.close();
    await mac.selectOption('Production Mac');
    await moveIn(question).tap();
    await expect(row.locator('.connection-picked')).toHaveText('Mac: Production Mac');
    await expect(mac).toHaveValue('Production Mac');

    for (const answer of ['Cancel', 'Cancel', 'Move the lights']) {
      await pickByKey(page, mac, 'i');
      await expect(backToIMac(row)).toBeVisible();
      await expect(mac).toHaveValue('Production Mac');
      expect(iMac.accepted()).toBe(1);
      await backToIMac(row).getByRole('button', { name: answer, exact: true }).tap();
      await expect(row.getByRole('dialog')).toHaveCount(0);
      await expect(mac).toHaveValue(answer === 'Cancel' ? 'Production Mac' : 'iMac');
    }
    await expect(row.locator('.connection-picked')).toHaveText('Mac: iMac');
  });
}

test('picking the first Mac again asks when another producer page moved the lights while the menu had the focus', async ({ page, context }) => {
  const { proxied, row, mac } = await lightsOnTwoMacs(page);
  await mac.focus();
  const other = await openLights(await context.newPage(), proxied);
  await other.mac.selectOption('Production Mac');
  await moveIn(other.question).tap();
  await page.bringToFront();
  await expect(mac).toHaveValue('Production Mac');

  await pickByKey(page, mac, 'i');

  await expect(backToIMac(row)).toBeVisible();
  await expect(mac).toHaveValue('Production Mac');
});

test("the ProPresenter row's playlist pick still sends at once, with no question, and its menu keeps the focus", async ({ page }) => {
  pro = await startFakeProPresenter();
  const iMac = await startFakeEos();
  first = iMac;
  const production = await startFakeEos();
  second = production;
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  folder = await mkdtemp(join(REPO_ROOT, 'dist/e2e-lights-failover-'));
  const path = await configs.write({ propresenter: { host: '127.0.0.1', port: pro.port }, eos: hostsOn(iMac, production) });
  const kinds = { propresenter: proPresenterKind({ statePath: join(folder, 'propresenter-picks.json'), clock: manualClock() }), eos: eosKind({ clock: manualClock() }) };
  e2e = await startE2eRig({}, SET, { connectionsConfig: path, targetKinds: kinds });
  await page.goto(e2e.producerUrl);
  const connections = page.getByRole('region', { name: 'Connections' });
  const row = connections.getByRole('listitem', { name: 'ProPresenter' });
  await expect(row.locator('.connection-status')).toHaveText('Online');
  // The Lights row on the same page offers its Macs, so the page has a pick that asks.
  await expect(connections.getByRole('listitem', { name: 'Lights' }).getByRole('combobox', { name: 'Mac' })).toHaveValue('iMac');
  const playlist = row.getByRole('combobox', { name: 'Playlist' });
  await expect(playlist).toBeEnabled();

  // A name typed into the menu picks as it goes, and a menu that lost the focus on the way would lose the rest.
  await playlist.focus();
  const blurs = await playlist.evaluateHandle((select) => {
    const seen: string[] = [];
    select.addEventListener('blur', () => seen.push('blur'));
    return seen;
  });

  await playlist.selectOption({ label: OCTOBER_25.name });

  await expect(connections.getByRole('dialog')).toHaveCount(0);
  await expect(row).toContainText(`Playlist: ${OCTOBER_25.name}`);
  await expect(playlist).toHaveValue(OCTOBER_25.id);
  await expect(playlist).toBeFocused();
  expect(await blurs.jsonValue()).toEqual([]);
  await expect.poll(() => pro?.requests.some(({ path }) => path === `/v1/playlist/${OCTOBER_25.id}`)).toBe(true);
});
