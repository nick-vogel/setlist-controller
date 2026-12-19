import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { atemKind } from '../../../../src/server/atem.ts';
import { PRO_ISO_RECORDING, fakeSwitcher } from '../../../../test/fake-switcher.ts';
import { SET, startE2eRig } from '../../../../e2e/rig.ts';

const ATEM = resolve(import.meta.dirname, '../../../../test/fixtures/connections/atem.json');

const browser = await chromium.launch();
try {
  const switcher = fakeSwitcher({ recording: { ...PRO_ISO_RECORDING, state: 'recording', error: 'disk-full' } });
  const e2e = await startE2eRig({}, SET, { connectionsConfig: ATEM, targetKinds: { atem: atemKind({ client: () => switcher }) } });
  const page = await browser.newPage({ viewport: { width: 810, height: 1080 } });
  try {
    await page.goto(e2e.producerUrl);
    const row = page.getByRole('region', { name: 'Connections' }).getByRole('listitem', { name: 'ATEM' });
    await row.getByText('The ATEM stopped recording: its disk is full.').waitFor();
    const onlineError = await row.evaluate((el) => {
      const style = getComputedStyle(el);
      return { className: el.className, borderColor: style.borderTopColor, backgroundColor: style.backgroundColor };
    });

    switcher.goOffline();
    await row.getByText('Offline').waitFor();
    const offlineRed = await row.evaluate((el) => {
      const style = getComputedStyle(el);
      return { className: el.className, borderColor: style.borderTopColor, backgroundColor: style.backgroundColor };
    });

    assert.equal(
      onlineError.borderColor,
      offlineRed.borderColor,
      `Online ATEM row with recording error is not red: class="${onlineError.className}", border=${onlineError.borderColor} (expected ${offlineRed.borderColor})`,
    );
    assert.equal(
      onlineError.backgroundColor,
      offlineRed.backgroundColor,
      `Online ATEM row with recording error background is ${onlineError.backgroundColor} (expected ${offlineRed.backgroundColor})`,
    );
  } finally {
    await page.close();
    await e2e.close();
  }
} finally {
  await browser.close();
}
