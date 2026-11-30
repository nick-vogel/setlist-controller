import { expect, test, type Page } from '@playwright/test';
import { PROBE_INTERVAL_MS, SILENT_BEFORE_LOST_MS } from '../src/server/live-bridge.ts';
import { SOCKET_PATHS } from '../src/shared/routes.ts';
import { loaded } from '../test/harness.ts';
import { startE2eRig, type E2eRig } from './rig.ts';

let e2e: E2eRig | undefined;

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
});

const CONTINUE = '/live/song/continue_playing';
const START = '/live/song/start_playing';
const JUMP = '/live/song/cue_point/jump';

const playButton = (page: Page) => page.locator('section.transport button.play');

test('Play sits beside Play from start, resumes Live where it stopped, and is disabled while playing or disconnected', async ({ page }) => {
  e2e = await startE2eRig({ playing: true, position: 20 });
  const watcher = await e2e.rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && snapshot.playing && snapshot.position === 20);
  await page.goto(e2e.leaderUrl);

  // Disabled while Live plays.
  await expect(playButton(page)).toHaveAccessibleName('Play');
  await expect(playButton(page)).toBeDisabled();

  // Stop mid-Verse (beat 20): Play becomes enabled.
  e2e.rig.live.setPlaying(false);
  await watcher.snapshot((snapshot) => !snapshot.playing);
  await expect(playButton(page)).toBeEnabled();

  // Clicking Play sends continue_playing (never start_playing), resumes Live at beat 20, and
  // disables Play again while Live plays.
  const from = watcher.received.length;
  await playButton(page).click();
  await expect.poll(() => e2e?.rig.received(CONTINUE).length).toBe(1);
  expect(e2e.rig.received(START)).toEqual([]);
  expect(e2e.rig.received(JUMP)).toEqual([]);
  const resumed = await watcher.snapshot((snapshot) => snapshot.playing && watcher.received.indexOf(snapshot) >= from);
  expect(resumed.position).toBe(20);
  await expect(playButton(page)).toBeDisabled();

  // Stop on End (between songs): Play is still enabled while Live is connected and stopped.
  e2e.rig.live.setPlaying(false);
  e2e.rig.live.setPosition(48);
  await watcher.snapshot((snapshot) => !snapshot.playing && snapshot.position === 48 && snapshot.now === null);
  await expect(playButton(page)).toBeEnabled();

  // Live disconnects: Play becomes disabled; reconnecting stopped re-enables it.
  await e2e.rig.stopLive();
  e2e.rig.clock.advance(SILENT_BEFORE_LOST_MS);
  await watcher.snapshot((snapshot) => snapshot.live === 'not-connected');
  await expect(playButton(page)).toBeDisabled();

  await e2e.rig.startLive({ playing: false, position: 20 });
  e2e.rig.clock.advance(PROBE_INTERVAL_MS);
  await expect(playButton(page)).toBeEnabled({ timeout: 5000 });
});

test('Play works on the producer page, and is absent and rejected on the view-only page', async ({ context }) => {
  e2e = await startE2eRig({ playing: false, position: 20 });
  const watcher = await e2e.rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && !snapshot.playing && snapshot.position === 20);

  // View-only page has no Play button and forcing play over its socket does nothing.
  const viewer = await context.newPage();
  await viewer.goto(e2e.viewerUrl);
  await expect(viewer.getByText('Verse', { exact: true }).first()).toBeVisible();
  await expect(playButton(viewer)).toHaveCount(0);
  await viewer.evaluate(async (path) => {
    const socket = new WebSocket(`ws://${location.host}${path}`);
    await new Promise((resolve) => socket.addEventListener('open', resolve));
    socket.send(JSON.stringify({ kind: 'play' }));
    const closed = new Promise((resolve) => socket.addEventListener('close', resolve));
    socket.close();
    await closed;
  }, SOCKET_PATHS.viewer);
  expect(e2e.rig.received(CONTINUE)).toEqual([]);

  // Producer page has Play in the transport row and resumes Live from beat 20.
  const producer = await context.newPage();
  await producer.goto(e2e.producerUrl);
  await expect(playButton(producer)).toBeEnabled();
  await playButton(producer).click();

  await expect.poll(() => e2e?.rig.received(CONTINUE).length).toBe(1);
  expect(e2e.rig.received(START)).toEqual([]);
  await watcher.snapshot((snapshot) => snapshot.playing && snapshot.position === 20);
  await expect(playButton(producer)).toBeDisabled();
});
