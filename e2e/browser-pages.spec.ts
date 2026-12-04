import { expect, test } from '@playwright/test';

// One browser serves every test in a run, and the suite opens well over a hundred pages in it. The
// WebKit that Playwright 1.62 ships (build 2336) leaves a thread behind in a window animation for
// each page it opens while the Mac's display is asleep, and once about 70 are stuck the next page's
// navigation never starts: page.goto hangs with no request sent (microsoft/playwright#42385). An
// unattended run at night has the display asleep, so this proves the browser the config launches
// keeps opening pages past that point. With the display awake it passes either way.
test('the browser opens a hundred pages, one after another, and loads each one', async ({ browser }) => {
  for (let opened = 1; opened <= 100; opened++) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`data:text/html,<p>Page ${opened}</p>`, { timeout: 5000 });
      await expect(page.getByText(`Page ${opened}`)).toBeVisible();
    } finally {
      await context.close();
    }
  }
});
