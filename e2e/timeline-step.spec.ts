import { expect, test, type Page } from '@playwright/test';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { loaded } from '../test/harness.ts';
import { startE2eRig, type E2eRig } from './rig.ts';

// Timeline view's Previous and Next cross into the neighbouring song, and show disabled where the
// press would be refused or has nowhere to go (setlist-controller#53). One page load per test, for
// WebKit's page-load limit on this Mac (setlist-controller#36).

// Three songs in 4/4, in time order, so a cue's index is its place in the list. Song 1 has a Pad and
// an End, then two bars before song 2. Song 2 has no End, so song 3's first locator closes it.
const SET: CuePoint[] = [
  { name: '1 - Count Off (Build My Life)', time: 0 },
  { name: '1 - Intro', time: 8 },
  { name: '1 - Verse', time: 24 },
  { name: '1 - Ending', time: 40 },
  { name: '1 - Pad', time: 56 },
  { name: '1 - End', time: 64 },
  { name: '2 - Count Off (Goodness of God)', time: 72 },
  { name: '2 - Intro', time: 80 },
  { name: '2 - Chorus', time: 96 },
  { name: '3 - Count Off', time: 112 },
  { name: '3 - Intro', time: 120 },
  { name: '3 - Verse', time: 136 },
  { name: '3 - End', time: 152 },
];
const SONG_1_ENDING_CUE = 3;
const SONG_2_COUNT_OFF_CUE = 6;
const SONG_2_INTRO_CUE = 7;

const JUMP = '/live/song/cue_point/jump';
const START = '/live/song/start_playing';
const CONTINUE = '/live/song/continue_playing';

let e2e: E2eRig | undefined;

test.afterEach(async () => {
  await e2e?.close();
  e2e = undefined;
});

async function switchToTimeline(page: Page) {
  await page.getByRole('group', { name: 'Leader view' }).getByRole('button', { name: 'Timeline' }).click();
  await expect(page.locator('.timeline-view')).toBeVisible();
}

test("stopped at a song's End, Previous goes back to its Ending and Next on to the next song's Intro, where Play starts Live", async ({ page }) => {
  e2e = await startE2eRig({ playing: false, position: 66 }, SET);
  const { rig } = e2e;
  const watcher = await rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && snapshot.position === 66 && snapshot.now === null);

  await page.goto(e2e.leaderUrl);
  await switchToTimeline(page);
  const transport = page.getByRole('region', { name: 'Timeline transport' });
  const previous = transport.getByRole('button', { name: 'Previous' });
  const next = transport.getByRole('button', { name: 'Next' });

  await expect(previous).toBeEnabled();
  await expect(next).toBeEnabled();
  await previous.click();
  await expect.poll(() => rig.received(JUMP).at(-1)?.args).toEqual([SONG_1_ENDING_CUE]);
  await watcher.snapshot((snapshot) => snapshot.now?.song === 1 && snapshot.now.section === 3);

  rig.live.setPosition(66);
  await watcher.snapshot((snapshot) => snapshot.position === 66 && snapshot.now === null);
  await expect(next).toBeEnabled();
  await next.click();
  await expect.poll(() => rig.received(JUMP).at(-1)?.args).toEqual([SONG_2_INTRO_CUE]);
  await watcher.snapshot((snapshot) => snapshot.position === 80 && snapshot.now?.song === 2 && snapshot.now.section === 1);

  // The stopped step parked at the Intro's start, so Play starts Live there, not from where it stopped.
  await transport.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => rig.received(START).length).toBe(1);
  await watcher.snapshot((snapshot) => snapshot.playing && snapshot.position === 80);
  expect(rig.received(CONTINUE)).toEqual([]);
});

test("playing with Safe Mode on, Timeline view's Previous on a song's Intro shows disabled until Safe Mode is off, while Setlist view's stays in the song", async ({ page }) => {
  e2e = await startE2eRig({ playing: true, position: 84 }, SET);
  const { rig } = e2e;
  const watcher = await rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && snapshot.playing && snapshot.position === 84);

  await page.goto(e2e.leaderUrl);

  // Setlist view's Previous goes back to the song's own Count Off, as before.
  const setlistPrevious = page.getByRole('region', { name: 'Section controls' }).getByRole('button', { name: 'Previous' });
  await expect(setlistPrevious).toBeEnabled();
  await setlistPrevious.click();
  await expect.poll(() => rig.received(JUMP).at(-1)?.args).toEqual([SONG_2_COUNT_OFF_CUE]);

  await switchToTimeline(page);
  const transport = page.getByRole('region', { name: 'Timeline transport' });
  const previous = transport.getByRole('button', { name: 'Previous' });
  await expect(previous).toBeDisabled();
  await expect(transport.getByRole('button', { name: 'Next' })).toBeEnabled();

  await page.getByRole('button', { name: /Safe Mode/ }).click();
  await expect(page.getByRole('button', { name: 'Safe Mode: Off' })).toBeVisible();
  await expect(previous).toBeEnabled();
  await previous.click();
  await expect.poll(() => rig.received(JUMP).at(-1)?.args).toEqual([SONG_1_ENDING_CUE]);
  await watcher.snapshot((snapshot) => snapshot.jump?.song === 1 && snapshot.jump.section === 3);
});

test("Previous shows disabled on the first song's first section, and Next after the last song's End", async ({ page }) => {
  e2e = await startE2eRig({ playing: false, position: 10 }, SET);
  const { rig } = e2e;
  const watcher = await rig.connectViewer();
  await watcher.snapshot((snapshot) => loaded(snapshot) && snapshot.position === 10);

  await page.goto(e2e.leaderUrl);
  await switchToTimeline(page);
  const transport = page.getByRole('region', { name: 'Timeline transport' });
  const previous = transport.getByRole('button', { name: 'Previous' });
  const next = transport.getByRole('button', { name: 'Next' });

  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();

  rig.live.setPosition(154);
  await watcher.snapshot((snapshot) => snapshot.position === 154);
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  expect(rig.received(JUMP)).toEqual([]);
});
