import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { manualClock } from '../src/server/clock.ts';
import { proPresenterKind } from '../src/server/propresenter.ts';
import { startFakeProPresenter } from './fake-propresenter.ts';
import { fakeKind, fakeTarget } from './fake-target.ts';
import { loaded, LOG_WAIT, startRig } from './harness.ts';
import { arm, armedRig, BUTTON_FRAME_MS, checkedAgainstRead, CHORUS, CHORUS_TEXT, closeAfterEach, COLD_BUTTON_FRAME_MS, LIVE_SLIDE, near, newFolder, NOTHING_TO_MOVE, OCTOBER_11, OCTOBER_25, PAST_WINDOW_MS, playedInto, POLL_MS, press, PRESSED_VERSE_3, pro, proRig, proRow, reconnect, rig, sameLines, SET, setPro, setRig, SONGS, STREAM, streamRequests, streamRig, THERE_IS_FREEDOM, trigger, VERSE_3, VERSE_3_TEXT } from './propresenter-harness.ts';

// The ProPresenter target (test/propresenter-harness.ts): its section of the config, online and offline, a reconnect,
// the live slide read and the playlist pick.

closeAfterEach();

// The fake kind's section good, and ProPresenter's with no host and a port of 70000.
const BAD_SECTION = resolve(import.meta.dirname, 'fixtures/connections/propresenter-bad-section.json');
// The fake kind's section good, and ProPresenter's with a good host and a leadBeats of -1.
const BAD_LEAD_BEATS = resolve(import.meta.dirname, 'fixtures/connections/propresenter-bad-lead-beats.json');

describe("ProPresenter's section", () => {
  it('takes a host and a port, and a bad one disables ProPresenter alone', async () => {
    const target = fakeTarget({ name: 'fake', label: 'Fake' });
    const kind = proPresenterKind({ statePath: join(await newFolder(), 'propresenter-picks.json'), clock: manualClock() });
    setRig(await startRig(SET, { playing: false, position: 0 }, { connectionsConfig: BAD_SECTION, targetKinds: { fake: fakeKind(target), propresenter: kind } }));
    const producer = await rig!.connectProducer();

    const snapshot = await producer.snapshot((snapshot) => loaded(snapshot) && snapshot.connections[0]?.connection === 'online');

    expect(snapshot.connections).toMatchObject([
      { name: 'fake', configured: true, connection: 'online' },
      {
        name: 'propresenter',
        label: 'ProPresenter',
        configured: false,
        problems: ['ProPresenter\'s "host" must be its address, such as "192.168.10.50".', 'ProPresenter\'s "port" must be its network port, a whole number from 1 to 65535 such as 50001.'],
      },
    ]);
  });

  it('takes a leadBeats of 0 or more, and a negative one disables ProPresenter alone, with the reason on its row', async () => {
    const target = fakeTarget({ name: 'fake', label: 'Fake' });
    const kind = proPresenterKind({ statePath: join(await newFolder(), 'propresenter-picks.json'), clock: manualClock() });
    setRig(await startRig(SET, { playing: false, position: 0 }, { connectionsConfig: BAD_LEAD_BEATS, targetKinds: { fake: fakeKind(target), propresenter: kind } }));
    const producer = await rig!.connectProducer();

    const snapshot = await producer.snapshot((snapshot) => loaded(snapshot) && snapshot.connections[0]?.connection === 'online');

    expect(snapshot.connections).toMatchObject([
      { name: 'fake', configured: true, connection: 'online' },
      {
        name: 'propresenter',
        label: 'ProPresenter',
        configured: false,
        problems: ['ProPresenter\'s "leadBeats" must be how many beats early each lyric slide goes up, a number of 0 or more such as 2.'],
      },
    ]);
  });

  it('opts in to the Fade out pause', async () => {
    const { producer, row } = await proRig({ setup: { playing: true, position: 8 } });
    await row((row) => row.connection === 'online');
    producer.send({ kind: 'arm', target: 'propresenter' });
    await row((row) => row.arm === 'armed');
    const leader = await rig!.connectLeader();
    await leader.snapshot(loaded);

    leader.send({ kind: 'fade-out' });

    expect(await row((row) => row.arm === 'paused')).toMatchObject({ arm: 'paused', pause: 'fade-out' });
  });
});

describe('online and offline', () => {
  it('shows offline while /version does not answer, and online again when it does', async () => {
    setPro(await startFakeProPresenter());
    await pro!.stop();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { clock, row } = await proRig();

    const offline = await row((row) => row.connection === 'offline' && row.problems.length > 0);
    expect(offline.problems).toEqual([expect.stringMatching(/^ProPresenter could not be reached at 127\.0\.0\.1:\d+: .+\.$/)]);

    await pro!.start();
    clock.advance(POLL_MS);
    expect(await row((row) => row.connection === 'online')).toMatchObject({ connection: 'online', problems: [] });

    await pro!.stop();
    clock.advance(POLL_MS);
    await row((row) => row.connection === 'offline');
  });

  it('shows offline when a request gets no answer within the timeout, and online again when ProPresenter answers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The first /version is held, and the rig's request timeout is 1 s.
    setPro(await startFakeProPresenter());
    pro!.hang();
    const { clock, row } = await proRig();

    const offline = await row((row) => row.connection === 'offline' && row.problems.length > 0);
    expect(offline.problems).toEqual([`ProPresenter could not be reached at 127.0.0.1:${pro!.port}: no answer within 1 s.`]);

    pro!.answer();
    clock.advance(POLL_MS);
    expect(await row((row) => row.connection === 'online' && row.problems.length === 0)).toMatchObject({ connection: 'online', problems: [] });
  });

  it('asks /version once a poll, never two at once', async () => {
    // /version is asked while no stream is open, so the stream gets a 404 each time.
    setPro(await startFakeProPresenter());
    pro!.answerStreams(404, 404, 404);
    const { clock, row } = await proRig();
    await row((row) => row.connection === 'online');
    await pro!.idle();
    const versions = () => pro!.requests.filter(({ path }) => path === '/version').length;
    const before = versions();

    clock.advance(POLL_MS);
    await vi.waitFor(() => expect(versions()).toBe(before + 1), { interval: 5 });
    await pro!.idle();
    clock.advance(POLL_MS);
    await vi.waitFor(() => expect(versions()).toBe(before + 2), { interval: 5 });
  });
});

// A slide change that came due while ProPresenter was offline: the slide for the playhead once, as Fire
// again sends it, when ProPresenter comes back armed with Live still in the section it missed.
describe('a slide change that came due while offline', () => {
  async function armedThenOffline(position: number, cuePoints?: CuePoint[]) {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await armedRig({ position, playlist: OCTOBER_25.id, cuePoints });
    await pro!.streaming();
    return {
      ...started,
      async offline() {
        const offline = started.next((snapshot) => proRow(snapshot)?.connection === 'offline');
        pro!.dropStreams();
        await offline;
      },
      async online() {
        const online = started.next((snapshot) => proRow(snapshot)?.connection === 'online');
        started.clock.advance(POLL_MS);
        await online;
        await pro!.streaming();
      },
    };
  }

  it("sends the slide for the playhead once when ProPresenter comes back armed inside the section whose change it missed", async () => {
    const { offline, online, play, triggers } = await armedThenOffline(24);
    await offline();
    // The Chorus's slides change at 32, 36, 40 and 44, so the playhead at 37 is on its second.
    await play(8, 32);
    await play(5, 37);

    await online();

    expect(await triggers()).toEqual([trigger(THERE_IS_FREEDOM, 7)]);
  });

  it('sends nothing when Live has left the song for the gap before the next before ProPresenter comes back', async () => {
    const gap: CuePoint[] = [
      { name: '1 - Verse 1 (There Is Freedom)', time: 0 },
      { name: '1 - pre chorus', time: 16 },
      { name: '1 - Chorus', time: 32 },
      { name: '1 - End', time: 48 },
      { name: '2 - Chorus (House of the Lord)', time: 56 },
      { name: '2 - End', time: 72 },
    ];
    const { offline, online, play, triggers } = await armedThenOffline(40, gap);
    await offline();
    await play(10, 50);

    await online();

    expect(await triggers()).toEqual([]);
  });

  it('sends nothing when a slide pressed by hand paused ProPresenter before the change came due', async () => {
    const { clock, row, offline, online, play, triggers } = await armedThenOffline(24);
    clock.advance(PAST_WINDOW_MS);
    await pro!.send(PRESSED_VERSE_3);
    await row((row) => row.arm === 'paused');
    await offline();
    await play(8, 32);

    await online();

    expect(await triggers()).toEqual([]);
  });

  it('sends nothing when ProPresenter comes back with no change missed', async () => {
    const { offline, online, triggers } = await armedThenOffline(24);
    await offline();

    await online();

    expect(await triggers()).toEqual([]);
  });

  it('sends nothing when Live played on inside the slide it showed while ProPresenter was offline', async () => {
    const { offline, online, play, triggers } = await armedThenOffline(33);
    await offline();
    // The Chorus's slide changes at 32 and 36, so 33 to 35 crosses none.
    await play(2, 35);

    await online();

    expect(await triggers()).toEqual([]);
  });

  it('sends nothing when the playhead is dragged back inside the slide it showed while ProPresenter was offline', async () => {
    const { next, offline, online, triggers } = await armedThenOffline(39);
    await offline();
    // The Chorus's second slide runs from 36 to 40.
    const moved = next((snapshot) => near(snapshot.position, 37));
    rig!.live.setPosition(37);
    await moved;

    await online();

    expect(await triggers()).toEqual([]);
  });

  it('sends the slide for the playhead once when it is dragged back across a slide change while ProPresenter was offline', async () => {
    const { next, offline, online, triggers } = await armedThenOffline(37);
    await offline();
    // From the Chorus's second slide, at 36, back to its first, at 32.
    const moved = next((snapshot) => near(snapshot.position, 33));
    rig!.live.setPosition(33);
    await moved;

    await online();

    expect(await triggers()).toEqual([trigger(THERE_IS_FREEDOM, 6)]);
  });

  it('sends the slide for the playhead once when the change whose trigger got no answer within the timeout is what puts ProPresenter offline', async () => {
    const { next, online, play, triggers } = await armedThenOffline(24);
    // The Chorus's trigger, at 32, is held past the rig's 1 s request timeout, while the row still
    // shows ProPresenter online.
    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    pro!.hang();
    await play(8, 32);
    await offline;
    pro!.answer();

    await online();

    expect(await triggers()).toEqual([trigger(THERE_IS_FREEDOM, 6), trigger(THERE_IS_FREEDOM, 6)]);
  });

  it('sends the slide for the playhead once when the change whose trigger is refused a connection is what puts ProPresenter offline', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // No stream ever opens, so ProPresenter is online with none, and only the trigger finds it gone.
    setPro(await startFakeProPresenter());
    pro!.answerStreams(...Array<number>(20).fill(404));
    const { next, clock, play, triggers } = await armedRig({ position: 24, playlist: OCTOBER_25.id });
    await pro!.stop();
    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    await play(8, 32);
    await offline;
    await pro!.start();

    const online = next((snapshot) => proRow(snapshot)?.connection === 'online');
    clock.advance(POLL_MS);
    await online;

    expect(await triggers()).toEqual([trigger(THERE_IS_FREEDOM, 6)]);
  });

  it('sends nothing when ProPresenter comes back armed in a later section than the change it missed', async () => {
    const { producer, row, offline, online, play, triggers } = await armedThenOffline(8);
    await offline();
    // Into the pre chorus, at 16, whose change is missed.
    await play(8, 16);
    producer.send({ kind: 'disarm', target: 'propresenter' });
    await row((row) => row.arm === 'disarmed');
    // Into the Chorus, at 32, while disarmed, so its change is not missed.
    await play(17, 33);
    producer.send({ kind: 'arm', target: 'propresenter' });
    await row((row) => row.arm === 'armed');

    await online();

    expect(await triggers()).toEqual([]);
  });
});
const slideReads = () => pro!.requests.filter(({ method, path }) => method === 'GET' && path === LIVE_SLIDE);

describe('the live slide read', () => {
  it("shows the live slide's text as soon as the stream opens, when its opening frame is late", async () => {
    setPro(await startFakeProPresenter());
    pro!.lateOpeningSlide();
    pro!.showSlide(CHORUS);
    const { row } = await streamRig();

    expect((await row((row) => row.state.length > 0)).state).toEqual(CHORUS_TEXT);
    expect(slideReads()).toHaveLength(1);
    const paths = pro!.requests.map(({ path }) => path);
    expect(paths.indexOf(LIVE_SLIDE)).toBeGreaterThan(paths.indexOf(STREAM));
  });

  it("after a reconnect, shows the live slide's text as soon as the stream opens, when its opening frame is late", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { row, next, clock } = await streamRig();
    await pro!.send(CHORUS);
    await row((row) => sameLines(row.state, CHORUS_TEXT));

    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    pro!.dropStreams();
    expect(proRow(await offline)).toMatchObject({ connection: 'offline', state: [] });

    // The operator moved on while the stream was down.
    pro!.showSlide(VERSE_3);
    pro!.lateOpeningSlide();
    const online = next((snapshot) => proRow(snapshot)?.connection === 'online');
    clock.advance(POLL_MS);
    await online;
    await pro!.streaming();

    expect(await row((row) => sameLines(row.state, VERSE_3_TEXT))).toMatchObject({ connection: 'online', state: VERSE_3_TEXT });
    expect(streamRequests()).toHaveLength(2);
    expect(slideReads()).toHaveLength(2);
  });

  it("keeps a slide frame that comes before the read's answer over the read", async () => {
    setPro(await startFakeProPresenter());
    pro!.hangSlideReads();
    pro!.showSlide(CHORUS);
    const { row, latest } = await streamRig();
    await pro!.send(VERSE_3);
    await row((row) => sameLines(row.state, VERSE_3_TEXT));

    // The held read answers with the Chorus, live when it came.
    pro!.answer();
    await pro!.idle();

    expect(slideReads()).toHaveLength(1);
    expect(await latest()).toMatchObject({ connection: 'online', state: VERSE_3_TEXT });
  });

  // The recorded clear's status/slide, with no current slide and no next, and its presentation/current,
  // with no presentation, which some clears brought alone.
  it.each([
    ['status/slide', 158330],
    ['presentation/current', 158238],
  ])("keeps a clear the stream reports as a %s before the read's answer over the read", async (_, clear) => {
    setPro(await startFakeProPresenter());
    pro!.hangSlideReads();
    pro!.showSlide(CHORUS);
    const { latest } = await streamRig();

    await pro!.send(clear);
    pro!.answer();
    await pro!.idle();

    expect(slideReads()).toHaveLength(1);
    expect(await latest()).toMatchObject({ connection: 'online', state: [] });
  });

  it("keeps a Clear slide press made before the read's answer over the read", async () => {
    setPro(await startFakeProPresenter());
    pro!.hangSlideReads();
    pro!.showSlide(CHORUS);
    const { producer, row, next, latest } = await streamRig();
    // No presentation is active in the fake, so next has nothing to move, and its line shows when the
    // clear's answer has come: the clear drops it.
    producer.send({ kind: 'run-button', target: 'propresenter', button: 'next' });
    await row((row) => row.state.includes(NOTHING_TO_MOVE.next));
    const cleared = next((snapshot) => proRow(snapshot)?.state.length === 0);
    producer.send({ kind: 'run-button', target: 'propresenter', button: 'clear' });
    await cleared;

    pro!.answer();
    await pro!.idle();

    expect(slideReads()).toHaveLength(1);
    expect(await latest()).toMatchObject({ connection: 'online', state: [] });
  });
});

// A reconnect while ProPresenter is armed. The stream opens over a slide with words with that slide's
// status/slide, as the home ProPresenter's did on 2026-11-10, and over none or a slide with no words
// with no status/slide (setlist-controller#269).
describe('a reconnect while armed', () => {
  // Armed, There Is Freedom's Chorus slide 1, index 6, triggered and past the window, then the slide
  // shown, the stream dropped and opened again.
  async function reconnectArmedShowing(shown: number) {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await playedInto(32, 6);
    started.clock.advance(PAST_WINDOW_MS);
    pro!.showSlide(shown);

    await reconnect(started);
    return started;
  }

  // The expected slide survives going offline, so a slide changed by hand while the stream was down
  // shows on the opening frame as a change by hand.
  it('pauses an armed ProPresenter on the opening frame of a reconnect over a slide that changed while it was offline', async () => {
    const { row } = await reconnectArmedShowing(VERSE_3);

    expect(await row((row) => row.arm === 'paused')).toMatchObject({ connection: 'online', arm: 'paused', pause: 'by-hand', state: VERSE_3_TEXT });
  });

  it('pauses an armed ProPresenter on a press by hand just after the opening frame of a reconnect, since the opening frame opens no window', async () => {
    const { row } = await reconnectArmedShowing(CHORUS);
    await row((row) => sameLines(row.state, CHORUS_TEXT));

    await pro!.send(PRESSED_VERSE_3);

    expect(await row((row) => row.arm === 'paused')).toMatchObject({ arm: 'paused', pause: 'by-hand' });
  });

  it("keeps an armed ProPresenter armed on a cold Next slide's frame past the window, after a reconnect over a slide with words", async () => {
    const { producer, clock, row, latest } = await reconnectArmedShowing(CHORUS);
    await row((row) => sameLines(row.state, CHORUS_TEXT));

    await press(producer, 'next');
    clock.advance(COLD_BUTTON_FRAME_MS);
    await pro!.sendSlide(THERE_IS_FREEDOM, 7);

    expect(await latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null, state: [expect.stringContaining('Chorus / slide 2'), expect.any(String)] });
  });

  // Armed again after a pause by hand, by default over Verse 3's slide 1, index 11, the operator's own.
  async function armedAgainOver(index = 11) {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await playedInto(32, 6);
    const { producer, next, clock } = started;
    await pro!.sendSlide(THERE_IS_FREEDOM, 6);
    clock.advance(PAST_WINDOW_MS);
    const paused = next((snapshot) => proRow(snapshot)?.arm === 'paused');
    await pro!.sendSlide(THERE_IS_FREEDOM, index);
    await paused;
    await arm({ producer, next });
    return started;
  }

  // Arm hands the screen back with no slide expected, so only the slide showing before the drop tells
  // the opening frame over it from a change by hand (setlist-controller#335).
  it('stays armed on the opening frame of a reconnect over the slide the producer pressed Arm over', async () => {
    const started = await armedAgainOver();

    await reconnect(started);

    expect(await started.latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null, state: [expect.stringContaining('Verse 3 / slide 1'), expect.any(String)] });
  });

  it('stays armed through a second drop over the slide the producer pressed Arm over', async () => {
    const started = await armedAgainOver();

    await reconnect(started);
    await reconnect(started);

    expect(await started.latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null });
  });

  it('pauses on the opening frame of a reconnect over another slide, changed while offline after the producer pressed Arm', async () => {
    const started = await armedAgainOver();

    await reconnect(started, () => pro!.showSlide(CHORUS));

    expect(await started.latest()).toMatchObject({ connection: 'online', arm: 'paused', pause: 'by-hand' });
  });

  // The stream opens over a cleared screen with no status/slide, so the slide pressed after it is the
  // operator's, though it is the one that showed before the drop.
  it('pauses on the slide the producer pressed Arm over, pressed by hand after a reconnect over a screen cleared while offline', async () => {
    const started = await armedAgainOver();

    await reconnect(started, () => pro!.clearSlide());
    await pro!.sendSlide(THERE_IS_FREEDOM, 11);

    expect(await started.latest()).toMatchObject({ connection: 'online', arm: 'paused', pause: 'by-hand' });
  });

  // Armed on There Is Freedom's Chorus slide 1, index 6, then a press ProPresenter accepted and sent no
  // frame for, long past that frame's time.
  async function pressedWithNoFrame(button: 'next' | 'previous') {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await playedInto(32, 6);
    const { producer, clock } = started;
    await pro!.sendSlide(THERE_IS_FREEDOM, 6);
    clock.advance(PAST_WINDOW_MS);
    await press(producer, button);
    await pro!.idle();
    clock.advance(BUTTON_FRAME_MS + 1);
    return started;
  }

  it.each([
    ['next', 7, 'Chorus / slide 2'],
    ['previous', 5, 'Pre Chorus'],
  ] as const)('stays armed on the opening frame of a reconnect over the slide an accepted %s moved to with no frame', async (button, index, shown) => {
    const started = await pressedWithNoFrame(button);
    expect(pro!.showing()).toEqual({ uuid: THERE_IS_FREEDOM, index });

    await reconnect(started);

    expect(await started.latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null, state: [expect.stringMatching(new RegExp(shown, 'i')), expect.any(String)] });
  });

  it('pauses on the opening frame of a reconnect over another slide, changed while offline after a Next slide with no frame', async () => {
    const started = await pressedWithNoFrame('next');

    await reconnect(started, () => pro!.showSlide(VERSE_3));

    expect(await started.latest()).toMatchObject({ connection: 'online', arm: 'paused', pause: 'by-hand' });
  });

  it('pauses on a slide pressed by hand after the opening frame of a reconnect over the slide a Next slide moved to with no frame', async () => {
    const started = await pressedWithNoFrame('next');
    await reconnect(started);

    await pro!.sendSlide(THERE_IS_FREEDOM, 11);

    expect(await started.latest()).toMatchObject({ connection: 'online', arm: 'paused', pause: 'by-hand' });
  });

  // Armed, There Is Freedom's Turnaround, index 10, a slide with no words, triggered, then the stream
  // dropped and opened again over it, with no status/slide.
  const TURNAROUND_CUE_POINTS: CuePoint[] = [
    { name: '1 - Chorus (There Is Freedom)', time: 0 },
    { name: '1 - Turnaround', time: 16 },
    { name: '1 - End', time: 32 },
  ];
  async function reconnectArmedOnTurnaround() {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await playedInto(16, 10, TURNAROUND_CUE_POINTS);
    await reconnect(started);
    return started;
  }

  // Before any frame the adapter knows no slide showing, so a press moves from the last slide shown.
  it.each([
    ['next', 11, 'Verse 3 / slide 1'],
    ['previous', 9, 'Chorus / slide 4'],
  ] as const)("keeps an armed ProPresenter armed on a cold %s's frame past the window, after a reconnect over a slide with no words", async (button, index, shown) => {
    const { producer, clock, latest } = await reconnectArmedOnTurnaround();

    await press(producer, button);
    clock.advance(COLD_BUTTON_FRAME_MS);
    await pro!.sendSlide(THERE_IS_FREEDOM, index);

    expect(pro!.showing()).toEqual({ uuid: THERE_IS_FREEDOM, index });
    expect(await latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null, state: [expect.stringContaining(shown), expect.any(String)] });
  });

  it('pauses an armed ProPresenter on a slide pressed by hand after a reconnect over a slide with no words', async () => {
    const { clock, row } = await reconnectArmedOnTurnaround();

    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(THERE_IS_FREEDOM, 20);

    expect(await row((row) => row.arm === 'paused')).toMatchObject({ arm: 'paused', pause: 'by-hand' });
  });

  it('pauses on a slide beside the last slide shown but not beside the slide showing, after a cold Previous slide with a frame since the open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, clock, row } = await playedInto(32, 6);
    await pro!.sendSlide(THERE_IS_FREEDOM, 7);
    clock.advance(PAST_WINDOW_MS);
    await press(producer, 'previous');
    clock.advance(COLD_BUTTON_FRAME_MS);
    await pro!.sendSlide(THERE_IS_FREEDOM, 5);

    expect(await row((row) => row.arm === 'paused')).toMatchObject({ arm: 'paused', pause: 'by-hand' });
  });

  it("pauses on a slide pressed by hand inside a cold Next slide's frame time after a reconnect over a slide with no words, when it is neither slide beside the last slide shown", async () => {
    const { producer, clock, row } = await reconnectArmedOnTurnaround();

    await press(producer, 'next');
    clock.advance(COLD_BUTTON_FRAME_MS);
    await pro!.sendSlide(THERE_IS_FREEDOM, 20);

    expect(await row((row) => row.arm === 'paused')).toMatchObject({ arm: 'paused', pause: 'by-hand' });
  });

  it.each([
    ['next', 9],
    ['previous', 11],
  ] as const)("pauses on the slide beside the last slide shown on the other side, pressed by hand inside a cold %s's frame time after a reconnect over a slide with no words", async (button, index) => {
    const { producer, clock, row } = await reconnectArmedOnTurnaround();

    await press(producer, button);
    clock.advance(COLD_BUTTON_FRAME_MS);
    await pro!.sendSlide(THERE_IS_FREEDOM, index);

    expect(await row((row) => row.arm === 'paused')).toMatchObject({ arm: 'paused', pause: 'by-hand' });
  });
});

describe('the playlist pick', () => {
  it('lists the playlists ProPresenter holds once it is online, with none picked', async () => {
    const { row } = await proRig();

    const shown = await row((row) => (row.pick?.options.length ?? 0) > 0);

    expect(shown.pick?.label).toBe('Playlist');
    expect(shown.pick?.options).toHaveLength(14);
    expect(shown.pick?.options.slice(0, 2)).toEqual([OCTOBER_25, OCTOBER_11]);
    expect(shown.pick?.picked).toBeNull();
  });

  it('shows the picked playlist, and reads it and each presentation it links, skipping headers, placeholders and empty items', async () => {
    const { producer, row } = await proRig();
    await row((row) => (row.pick?.options.length ?? 0) > 0);

    producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_25.id });

    expect((await row((row) => row.pick?.picked !== null)).pick?.picked).toEqual(OCTOBER_25);
    const read = (path: string) => pro!.requests.some((request) => request.path === path);
    const presentations = () => [...new Set(pro!.requests.filter(({ path }) => path.startsWith('/v1/presentation/')).map(({ path }) => path.split('/')[3]))].sort();
    await vi.waitFor(() => expect(presentations()).toHaveLength(9), { interval: 5 });
    await pro!.idle();
    expect(read(`/v1/playlist/${OCTOBER_25.id}`)).toBe(true);
    expect(presentations()).toEqual(
      ['15C678B7', 'DFF092C1', '894B40A0', '27B59282', '964FAA23', '58C14FDA', '4CC08029', '46AE4CBD', '1D17EA27'].sort().map((start) => expect.stringMatching(new RegExp(`^${start}-`))),
    );
  });
});

describe('the pick across a restart', () => {
  it('keeps the pick for the same set, and a different set asks for a pick again', async () => {
    const statePath = join(await newFolder(), 'propresenter-picks.json');
    await armedRig({ position: 8, playlist: OCTOBER_25.id, statePath });
    // The rig is ready before the pick is saved, and a rename the Mac holds up can outlast the 1 s the server's stop
    // waits for the save.
    await vi.waitFor(async () => expect(await readFile(statePath, 'utf8')).toContain(OCTOBER_25.id), { ...LOG_WAIT, interval: 5 });
    await rig!.close();
    setRig(undefined);

    const again = await armedRig({ position: 8, statePath });
    expect((await again.row((row) => row.pick?.picked !== null && checkedAgainstRead(row))).pick?.picked).toEqual(OCTOBER_25);
    await pro!.idle();
    await again.play(8, 16);
    expect(await again.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    await rig!.close();
    setRig(undefined);

    // The same songs but the last, so a pick kept for the first set would trigger There Is Freedom.
    const other = SONGS.map((point) => (point.name === '4 - Verse 1 (No Such Song)' ? { ...point, name: '4 - Verse 1 (Another Song)' } : point));
    const fresh = await armedRig({ position: 8, statePath, cuePoints: other });
    const before = pro!.triggers().length;
    await fresh.play(8, 16);

    expect((await fresh.latest()).pick?.picked).toBeNull();
    expect((await fresh.triggers()).slice(before)).toEqual([]);
  });
});
