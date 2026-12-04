import { fileURLToPath } from 'node:url';
import { defineConfig, devices, webkit, type LaunchOptions } from '@playwright/test';

// WebKit on a Mac starts with its window animations off. The WebKit that Playwright 1.62 ships
// (build 2336) leaves a thread stuck in a window animation for each page it opens while the display
// is asleep, and once about 70 are stuck no page loads again: page.goto hangs with no request sent
// (microsoft/playwright#42385, fixed from WebKit build 2352). One browser serves the whole run, so
// a run at night failed at the 70th page or so, whichever test that was
// (e2e/browser-pages.spec.ts). The script adds the setting Playwright cannot pass itself.
function webkitLaunchOptions(): LaunchOptions {
  if (process.platform !== 'darwin') return {};
  process.env.SETLIST_E2E_WEBKIT = webkit.executablePath();
  return { executablePath: fileURLToPath(new URL('e2e/webkit-without-window-animations.sh', import.meta.url)) };
}

// Seam 3: what only a browser can prove, against the real server and the fake Live, in WebKit as on
// the leader's iPad and in Chromium as on a band member's Android phone. Every spec runs in both.
// Run by hand with `pnpm test:e2e`, never in CI. Each test starts its own server and fake Live
// in-process (e2e/rig.ts), on ports the OS assigns, so there is no webServer here.
export default defineConfig({
  testDir: 'e2e',
  // One at a time: the hold test times real milliseconds.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  reporter: 'list',
  projects: [
    {
      // WebKit, as on the leader's iPad and the band's iPhones.
      name: 'webkit-ipad',
      use: { ...devices['iPad (gen 7)'], launchOptions: webkitLaunchOptions() },
    },
    {
      // Chromium, as on the band's Android phones.
      name: 'chromium-android',
      use: { ...devices['Pixel 7'] },
    },
  ],
});
