import { describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { startFakeProPresenter } from './fake-propresenter.ts';
import { loaded } from './harness.ts';
import { ANCIENT_GATES, armedRig, CHORUS, CHORUS_TEXT, CLEAR, closeAfterEach, commandsReceived, COUNTDOWN, CUE_PATH, FACETIME, HOLY_FOREVER, HOLY_THEN_WORTHY, MC, NEXT, NOTHING_TO_MOVE, NOVEMBER_8, NOVEMBER_8_CUE_POINTS, OCTOBER_25, PAST_WINDOW_MS, POLL_MS, press, pressSending, PREVIOUS, pro, proRig, proRow, rig, sameLines, SCRIPTURE_READING, setPro, slidesRig, streamRequests, streamRig, THERE_IS_FREEDOM, trigger, VERSE_3, VERSE_3_TEXT, WORTHY_OF_IT_ALL, WORTHY_OF_IT_ALL_CUE_POINTS } from './propresenter-harness.ts';

// The ProPresenter target (test/propresenter-harness.ts): the manual buttons, and Next slide and Previous slide across
// the picked playlist.

closeAfterEach();

// The picks are kept in memory, so a file rename the Mac holds up delays no pick (picks-in-memory.ts).
vi.mock('../src/server/propresenter-picks.ts', () => import('./picks-in-memory.ts'));

describe('the manual buttons', () => {
  it('offers Next slide, Previous slide and Clear slide on the row, in that order', async () => {
    const { row } = await proRig();

    const online = await row((row) => row.connection === 'online');

    expect(online.buttons).toEqual([
      { id: 'next', label: 'Next slide' },
      { id: 'previous', label: 'Previous slide' },
      { id: 'clear', label: 'Clear slide' },
    ]);
  });

  it("sends each button's request disarmed, armed and paused by the Fade out, and changes neither the arm nor the pause", async () => {
    const { producer, row, latest } = await proRig({ setup: { playing: true, position: 8 } });
    await row((row) => row.connection === 'online');

    await press(producer, 'next', 'previous', 'clear');
    expect(pro!.slideCommands()).toEqual([NEXT, PREVIOUS, CLEAR]);
    expect(await latest()).toMatchObject({ connection: 'online', arm: 'disarmed', pause: null });

    producer.send({ kind: 'arm', target: 'propresenter' });
    await row((row) => row.arm === 'armed');
    await press(producer, 'next', 'previous', 'clear');
    expect(pro!.slideCommands().slice(3)).toEqual([NEXT, PREVIOUS, CLEAR]);
    expect(await latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null });

    const leader = await rig!.connectLeader();
    await leader.snapshot(loaded);
    leader.send({ kind: 'fade-out' });
    await row((row) => row.arm === 'paused');
    await press(producer, 'next', 'previous', 'clear');
    expect(pro!.slideCommands().slice(6)).toEqual([NEXT, PREVIOUS, CLEAR]);
    expect(await latest()).toMatchObject({ connection: 'online', arm: 'paused', pause: 'fade-out' });
  });

  it('reports nothing to move when next or previous answers 404 with no presentation active, and stays online', async () => {
    const { producer, row, next, latest } = await proRig();
    await row((row) => row.connection === 'online');
    const start = producer.received.length;
    // ProPresenter's row in the first snapshot from now on whose state changes from the last one's.
    const nextState = () => {
      const was = JSON.stringify(proRow(producer.received.at(-1)!)?.state);
      return next((snapshot) => JSON.stringify(proRow(snapshot)?.state) !== was).then(proRow);
    };

    let shown = nextState();
    await press(producer, 'next');
    expect(await shown).toMatchObject({ connection: 'online', problems: [], state: [NOTHING_TO_MOVE.next] });

    shown = nextState();
    await press(producer, 'previous');
    expect(await shown).toMatchObject({ connection: 'online', problems: [], state: [NOTHING_TO_MOVE.previous] });

    // A clear is a 204 every time, so it clears the line, and next after it has nothing to move again.
    shown = nextState();
    await press(producer, 'clear');
    expect(await shown).toMatchObject({ connection: 'online', problems: [], state: [] });
    shown = nextState();
    await press(producer, 'next');
    expect(await shown).toMatchObject({ connection: 'online', problems: [], state: [NOTHING_TO_MOVE.next] });

    // The clock does not move, so no /version poll could put a row the presses took offline back online.
    expect(await latest()).toMatchObject({ connection: 'online', problems: [] });
    expect(producer.received.slice(start).map((snapshot) => proRow(snapshot)?.connection)).not.toContain('offline');
  });

  it('drops the line when a cue triggers a group, and next then moves with nothing to report', async () => {
    const { producer, play, row, latest, triggers } = await armedRig({ position: 8, playlist: OCTOBER_25.id });
    await press(producer, 'next');
    await row((row) => row.state[0] === NOTHING_TO_MOVE.next);

    // Into the pre chorus, whose group the fake answers 204, so a presentation is active.
    await play(8, 16);
    expect(await triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    expect(await latest()).toMatchObject({ state: [] });

    await press(producer, 'next');
    expect(pro!.slideCommands()).toEqual([NEXT, NEXT]);
    expect(pro!.showing()).toEqual({ uuid: THERE_IS_FREEDOM, index: 6 });
    expect(await latest()).toMatchObject({ connection: 'online', problems: [], arm: 'armed', state: [] });
  });

  it('sends nothing while ProPresenter is offline, and logs each press it ignored', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, clock, row, next, latest } = await proRig();
    await row((row) => row.connection === 'online');
    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    await pro!.stop();
    clock.advance(POLL_MS);
    await offline;
    // Answering again, but the clock does not move, so no poll brings the row back online.
    await pro!.start();

    for (const button of ['next', 'previous', 'clear']) producer.send({ kind: 'run-button', target: 'propresenter', button });

    expect(await latest()).toMatchObject({ connection: 'offline' });
    await pro!.idle();
    expect(pro!.slideCommands()).toEqual([]);
    expect(errors.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('ignored the button'))).toEqual(
      ['next', 'previous', 'clear'].map((button) => `Setlist server: the connection target propresenter ignored the button ${button}: it is offline.`),
    );
  });

  it('logs a press of a button ProPresenter does not offer, and sends nothing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, row, latest } = await proRig();
    await row((row) => row.connection === 'online');

    producer.send({ kind: 'run-button', target: 'propresenter', button: 'blackout' });
    await latest();
    await pro!.idle();

    expect(pro!.slideCommands()).toEqual([]);
    expect(errors).toHaveBeenCalledWith('Setlist server: the connection target propresenter ignored the button blackout: it offers no such button.');
  });

  // A press leaves no trace in ProPresenter, so each one logs a line, as none did on 2026-11-08.
  it('logs each press with the button, the path sent, what ProPresenter answered and the time it took', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, row } = await proRig();
    await row((row) => row.connection === 'online');

    await press(producer, 'next', 'clear');

    const lines = errors.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('to ProPresenter') || line.includes('ProPresenter answered'));
    expect(lines).toEqual([
      expect.stringMatching(/^Setlist server: ProPresenter answered 404 to Next slide \(\/v1\/presentation\/active\/next\/trigger\) after \d+ ms\.$/),
      expect.stringMatching(/^Setlist server: ProPresenter answered 204 to Clear slide \(\/v1\/clear\/layer\/slide\) after \d+ ms\.$/),
    ]);
  });

  it('logs a press ProPresenter gave no answer to', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, row, next } = await proRig();
    await row((row) => row.connection === 'online');
    // ProPresenter holds every request, so the press times out after the rig's 1 s.
    pro!.hang();
    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    producer.send({ kind: 'run-button', target: 'propresenter', button: 'previous' });
    await offline;
    await vi.waitFor(() => expect(errors.mock.calls.map(([line]) => String(line))).toContainEqual(expect.stringMatching(/^Setlist server: ProPresenter gave no answer to Previous slide \(\/v1\/presentation\/active\/previous\/trigger\) after \d+ ms\.$/)), { interval: 5 });
    pro!.answer();
  });

  it("shows a press's line after the slide text, neither a press nor a slide change hides the other, and a Clear slide blanks both", async () => {
    const { producer, row, latest } = await streamRig();
    await pro!.send(CHORUS);
    await row((row) => sameLines(row.state, CHORUS_TEXT));

    // No presentation is active in the fake, so next has nothing to move.
    await press(producer, 'next');
    await row((row) => row.state.includes(NOTHING_TO_MOVE.next));
    expect(await latest()).toMatchObject({ connection: 'online', state: [...CHORUS_TEXT, NOTHING_TO_MOVE.next] });

    await pro!.send(VERSE_3);
    await row((row) => row.state.includes(VERSE_3_TEXT[0]!));
    expect(await latest()).toMatchObject({ connection: 'online', state: [...VERSE_3_TEXT, NOTHING_TO_MOVE.next] });

    // A clear is a 204, and the fake sends no stream frame for it, as some real clears brought none.
    // The screen is blank, so the row drops the slide text and the press's line at once.
    await press(producer, 'clear');
    await row((row) => !row.state.includes(NOTHING_TO_MOVE.next));
    expect(await latest()).toMatchObject({ connection: 'online', state: [] });

    // The blank holds only until the stream reports a slide again.
    await pro!.send(CHORUS);
    expect(await row((row) => sameLines(row.state, CHORUS_TEXT))).toMatchObject({ connection: 'online', state: CHORUS_TEXT });
  });

  it('shows no slide text from before a drop with the line of a press made after the reconnect', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, clock, row, next } = await streamRig();
    await pro!.send(CHORUS);
    await row((row) => sameLines(row.state, CHORUS_TEXT));

    // The reconnect's stream request is held, so no opening frame clears the slide text: real
    // ProPresenter's opening presentation/current is not null while a presentation stays active.
    pro!.hangStreams();
    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    pro!.dropStreams();
    await offline;
    const online = next((snapshot) => proRow(snapshot)?.connection === 'online');
    clock.advance(POLL_MS);
    await online;
    await vi.waitFor(() => expect(streamRequests()).toHaveLength(2), { interval: 5 });

    // No presentation is active in the fake, so next has nothing to move. The row is read from the
    // snapshot the press brings, before the held stream request times out on the rig's 1 s.
    producer.send({ kind: 'run-button', target: 'propresenter', button: 'next' });
    expect(await row((row) => row.state.includes(NOTHING_TO_MOVE.next))).toMatchObject({ connection: 'online', state: [NOTHING_TO_MOVE.next] });
    pro!.answer();
  });

  it("keeps the slide text when a cue's trigger drops the press's line", async () => {
    const { producer, play, row, latest, triggers } = await armedRig({ position: 8, playlist: OCTOBER_25.id });
    await pro!.streaming();
    // No presentation is active in the fake, so next has nothing to move. A press that moved nothing
    // opens no window, so the slide is a change by hand, and the producer arms ProPresenter again.
    await press(producer, 'next');
    await row((row) => row.state.includes(NOTHING_TO_MOVE.next));
    await pro!.send(CHORUS);
    await row((row) => row.arm === 'paused');
    producer.send({ kind: 'arm', target: 'propresenter' });
    await row((row) => row.arm === 'armed' && row.state.includes(CHORUS_TEXT[0]!));
    expect(await latest()).toMatchObject({ connection: 'online', arm: 'armed', state: [...CHORUS_TEXT, NOTHING_TO_MOVE.next] });

    // Into the pre chorus, whose trigger the fake answers with no stream frame, as ProPresenter does
    // not report every slide change.
    await play(8, 16);
    expect(await triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    expect(await latest()).toMatchObject({ connection: 'online', state: CHORUS_TEXT });
  });

  // The pre chorus's trigger and the button's command ProPresenter has received since `from`, in the
  // order received.
  const preChorusAnd = (from: number, path: string) =>
    pro!.requests
      .slice(from)
      .map((request) => request.path)
      .filter((received) => received === path || received === trigger(THERE_IS_FREEDOM, 5));
  // The same, polled for up to 150 ms, under the rig's 1000 ms request timeout, or until the button's
  // command came.
  const heldPreChorusAnd = async (from: number, path: string) => {
    for (let tries = 0; tries < 6 && !preChorusAnd(from, path).includes(path); tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    return preChorusAnd(from, path);
  };

  // ProPresenter acting on the press first and on the cue's slide after it would end a Clear slide on
  // the cue's slide (setlist-controller#309).
  it.each([
    { button: 'next', path: NEXT },
    { button: 'previous', path: PREVIOUS },
    { button: 'clear', path: CLEAR },
  ])("sends a $button press made while the pre chorus's trigger is out only once ProPresenter answers that trigger", async ({ button, path }) => {
    const { producer, play } = await armedRig({ position: 8, playlist: OCTOBER_25.id });
    await pro!.streaming();
    const from = pro!.requests.length;
    // ProPresenter holds every request. Half a beat past the pre chorus at 16, its trigger goes out.
    pro!.hang();
    await play(8.5, 16.5);
    await vi.waitFor(() => expect(pro!.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]), { interval: 5 });

    producer.send({ kind: 'run-button', target: 'propresenter', button });
    const received = await heldPreChorusAnd(from, path);
    pro!.answer();

    expect(received).toEqual([trigger(THERE_IS_FREEDOM, 5)]);
    await vi.waitFor(() => expect(preChorusAnd(from, path)).toEqual([trigger(THERE_IS_FREEDOM, 5), path]), { interval: 5 });
  });

  it("never sends a Clear slide press still waiting behind the pre chorus's trigger when ProPresenter goes offline", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, play, next } = await armedRig({ position: 8, playlist: OCTOBER_25.id });
    await pro!.streaming();
    // ProPresenter holds every request, so the trigger times out after the rig's 1 s request timeout,
    // which puts ProPresenter offline.
    pro!.hang();
    await play(8.5, 16.5);
    await vi.waitFor(() => expect(pro!.triggers()).toEqual([trigger(THERE_IS_FREEDOM, 5)]), { interval: 5 });
    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    producer.send({ kind: 'run-button', target: 'propresenter', button: 'clear' });
    await offline;

    pro!.answer();
    await pro!.idle();

    expect(pro!.slideCommands()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith('Setlist server: Clear slide was never sent to ProPresenter: it went offline while the press waited its turn.');
  });
});
// The November 15 playlist, which serveNovember12() serves, with a MESSAGE header and a
// Program/Offering placeholder between MC and Test Message.
const NOVEMBER_15_PLAYLIST = '5B02A251-921A-440A-A0C6-9FA5FF8C1A1A';
const TEST_MESSAGE = 'EB4A51A6-8A84-4435-AA45-F50097F93BC6';
const SAMPLE_MESSAGE_B = '2D24702C-9B33-4140-9D97-72E2701C955C';
const DISMISSAL = '1D17EA27-82A0-4706-B6AC-2298AA4112A1';
// Worthy Of It All's slide count: its last slide is 32.
const WORTHY_SLIDES = 33;

describe('Next slide and Previous slide across the picked playlist', () => {
  // Worthy Of It All, the last song of the set, armed inside its first Chorus, its slide 5 up by Fire
  // again, then on its last slide, as presses of Next slide to its end leave it. Listed again, the
  // playlist lists it a second time after Dismissal.
  const onWorthysLastSlide = async ({ listedAgain = false }: { listedAgain?: boolean } = {}) => {
    setPro(await startFakeProPresenter());
    pro!.listNovember8();
    if (listedAgain) pro!.listAgain(NOVEMBER_8.id, WORTHY_OF_IT_ALL);
    const started = await armedRig({ position: 20, playlist: NOVEMBER_8.id, cuePoints: WORTHY_OF_IT_ALL_CUE_POINTS });
    started.producer.send({ kind: 'fire-again', target: 'propresenter' });
    await vi.waitFor(() => expect(pro!.triggers()).toEqual([trigger(WORTHY_OF_IT_ALL, 5)]), { interval: 5 });
    await pro!.idle();
    pro!.lastSlide();
    expect(pro!.showing()).toEqual({ uuid: WORTHY_OF_IT_ALL, index: WORTHY_SLIDES - 1 });
    return started;
  };

  // Decided 2026-11-13: a move back into a song of the set does not end the pause, which holds until
  // Arm or the next song's Count Off.
  it('keeps the pause a crossing made, and its item, when Previous slide crosses back into a song of the set', async () => {
    const { producer, row, latest } = await onWorthysLastSlide();
    await pressSending(producer, 'next', 2);
    await row((row) => row.pause === 'moved');

    await pressSending(producer, 'previous', 2);

    expect(pro!.showing()).toEqual({ uuid: WORTHY_OF_IT_ALL, index: WORTHY_SLIDES - 1 });
    expect(await latest()).toMatchObject({ arm: 'paused', pause: 'moved', movedTo: 'Facetime' });
  });

  it("ends the pause a crossing made on the producer's Arm", async () => {
    const { producer, row } = await onWorthysLastSlide();
    await pressSending(producer, 'next', 2);
    await row((row) => row.pause === 'moved');

    producer.send({ kind: 'arm', target: 'propresenter' });

    expect(await row((row) => row.arm === 'armed')).toMatchObject({ arm: 'armed', pause: null, movedTo: null });
  });

  it('moves Next slide past a header and a placeholder, from MC to Test Message in the November 15 playlist', async () => {
    setPro(await startFakeProPresenter());
    pro!.serveNovember12();
    const { producer } = await armedRig({ position: 20, playlist: NOVEMBER_15_PLAYLIST, cuePoints: WORTHY_OF_IT_ALL_CUE_POINTS });
    await pro!.streaming();
    // MC's last slide, shown by hand: after it come the MESSAGE header, the Program/Offering
    // placeholder, then Test Message.
    await pro!.sendSlide(MC, 10);

    await pressSending(producer, 'next', 2);

    expect(commandsReceived().slice(-2)).toEqual([NEXT, trigger(TEST_MESSAGE, 0)]);
    expect(pro!.showing()).toEqual({ uuid: TEST_MESSAGE, index: 0 });
  });

  it("keeps the pause a crossing made through the crossing's own frame past the window, and pauses by hand on a slide pressed by hand after it", async () => {
    const { producer, row, clock, latest } = await onWorthysLastSlide();
    await pro!.streaming();
    await pressSending(producer, 'next', 2);
    await row((row) => row.pause === 'moved');

    // Facetime's first slide, the press's own, late past the window.
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(FACETIME, 0);
    expect(await latest()).toMatchObject({ arm: 'paused', pause: 'moved', movedTo: 'Facetime' });
    // Facetime's third slide, pressed by hand.
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(FACETIME, 2);

    expect(await row((row) => row.pause === 'by-hand')).toMatchObject({ arm: 'paused', pause: 'by-hand', movedTo: null });
  });

  it("ends the pause a crossing made on the next song's Count Off cue, which then sends its slide, as a Fade out's pause ends", async () => {
    // Inside Ancient Gates' Count Off, where Fire again sends its slide 1, index 0. Previous slide on it
    // crosses back into Countdown, the item before it, which is no song of the set.
    const { producer, play, row, sent } = await slidesRig(6, { cuePoints: NOVEMBER_8_CUE_POINTS });
    producer.send({ kind: 'fire-again', target: 'propresenter' });
    await vi.waitFor(() => expect(pro!.triggers()).toEqual([trigger(ANCIENT_GATES, 0)]), { interval: 5 });
    await pro!.idle();
    await pressSending(producer, 'previous', 2);
    expect(pro!.showing()).toEqual({ uuid: COUNTDOWN, index: 0 });
    expect(await row((row) => row.arm === 'paused')).toMatchObject({ pause: 'moved', movedTo: 'Countdown' });

    // Ancient Gates plays on with nothing sent, then Holy Forever's Count Off on 44 arms ProPresenter
    // again and sends its slide 1.
    await play(10, 16);
    await play(8, 24);
    await play(16, 40);
    expect((await sent()).filter((path) => CUE_PATH.test(path) || path === CLEAR)).toEqual([trigger(ANCIENT_GATES, 0), trigger(COUNTDOWN, 0)]);
    await play(4.5, 44.5);

    expect(await row((row) => row.arm === 'armed')).toMatchObject({ arm: 'armed', pause: null, movedTo: null });
    expect((await sent()).at(-1)).toBe(trigger(HOLY_FOREVER, 0));
  });

  it("stays armed when Next slide crosses into a song of the set matched by its playlist item's name (setlist-controller#579)", async () => {
    setPro(await startFakeProPresenter());
    pro!.listNovember8();
    pro!.renamePresentation(WORTHY_OF_IT_ALL, 'Worthy Of It All (Live)');
    const { producer, latest } = await armedRig({ position: 4, playlist: NOVEMBER_8.id, cuePoints: HOLY_THEN_WORTHY });
    producer.send({ kind: 'fire-again', target: 'propresenter' });
    await vi.waitFor(() => expect(pro!.triggers()).toHaveLength(1), { interval: 5 });
    await pro!.idle();
    pro!.lastSlide();

    await pressSending(producer, 'next', 2);

    expect(pro!.showing()).toEqual({ uuid: WORTHY_OF_IT_ALL, index: 0 });
    expect(await latest()).toMatchObject({ arm: 'armed', pause: null, movedTo: null });
  });

  it('says nothing to move for Next slide on the last slide of a presentation outside the picked playlist, shown by hand from the library', async () => {
    const { producer, latest } = await onWorthysLastSlide();
    await pro!.streaming();
    // There Is Freedom, in no item of November 8, on its last slide, as an operator shows it from the
    // library.
    await pro!.sendSlide(THERE_IS_FREEDOM, 36);
    const before = commandsReceived().length;

    await pressSending(producer, 'next', 1);

    expect(commandsReceived().slice(before)).toEqual([NEXT]);
    expect(pro!.showing()).toEqual({ uuid: THERE_IS_FREEDOM, index: 36 });
    expect((await latest()).state).toContain(NOTHING_TO_MOVE.next);
  });

  it('says nothing to move for Next slide on the last slide of a song after a clear made in ProPresenter itself, which leaves no presentation active, and never crosses from the song', async () => {
    // There Is Freedom's End triggers its Ending group, slide 36, the presentation's last.
    const ending: CuePoint[] = [
      { name: '1 - Verse 1 (There Is Freedom)', time: 0 },
      { name: '1 - Chorus', time: 16 },
      { name: '1 - End', time: 32 },
    ];
    const { producer, play, sent, latest } = await armedRig({ position: 24, playlist: OCTOBER_25.id, cuePoints: ending });
    await pro!.streaming();
    await play(8, 32);
    expect(await sent()).toEqual([trigger(THERE_IS_FREEDOM, 36)]);
    // The operator clears the screen in ProPresenter: its status/slide with no slide and its
    // presentation/current with no presentation, as recorded, and no presentation active.
    await fetch(`http://127.0.0.1:${pro!.port}${CLEAR}`);
    await pro!.send(158330);
    await pro!.send(158238);
    const before = commandsReceived().length;

    await pressSending(producer, 'next', 1);

    expect(commandsReceived().slice(before)).toEqual([NEXT]);
    expect(pro!.showing()).toBeNull();
    expect(await latest()).toMatchObject({ arm: 'armed', pause: null });
    expect((await latest()).state).toContain(NOTHING_TO_MOVE.next);
  });

  it('says nothing to move for Next slide on the last slide of a song with no playlist picked', async () => {
    setPro(await startFakeProPresenter());
    pro!.listNovember8();
    const { producer, latest } = await armedRig({ position: 20, cuePoints: WORTHY_OF_IT_ALL_CUE_POINTS });
    await pro!.streaming();
    await pro!.sendSlide(WORTHY_OF_IT_ALL, WORTHY_SLIDES - 1);
    const before = commandsReceived().length;

    await pressSending(producer, 'next', 1);

    expect(commandsReceived().slice(before)).toEqual([NEXT]);
    expect((await latest()).state).toContain(NOTHING_TO_MOVE.next);
  });

  it('moves from the place in the playlist of the listing a press crossed into, for a presentation listed twice', async () => {
    const { producer } = await onWorthysLastSlide({ listedAgain: true });
    // Through Facetime, MC, Scripture Reading, Test Message, Sample Message B and Dismissal onto
    // Worthy Of It All's second listing, each crossed from its last slide.
    for (const crossed of [FACETIME, MC, SCRIPTURE_READING, TEST_MESSAGE, SAMPLE_MESSAGE_B, DISMISSAL, WORTHY_OF_IT_ALL]) {
      if (crossed !== FACETIME) pro!.lastSlide();
      await pressSending(producer, 'next', 2);
      expect(pro!.showing()).toEqual({ uuid: crossed, index: 0 });
    }
    const before = commandsReceived().length;

    // Previous slide on its first slide goes back to Dismissal, the item before the second listing,
    // not to Holy Forever, the item before the first.
    await pressSending(producer, 'previous', 2);

    expect(commandsReceived().slice(before)).toEqual([PREVIOUS, trigger(DISMISSAL, 2)]);
    expect(pro!.showing()).toEqual({ uuid: DISMISSAL, index: 2 });
  });

  it('says nothing to move for Next slide on the last slide of the last presentation item, Dismissal, as before', async () => {
    const { producer, latest } = await onWorthysLastSlide();
    // Through Facetime, MC, Scripture Reading, Test Message and Sample Message B onto Dismissal,
    // each crossed from its last slide.
    for (const crossed of [FACETIME, MC, SCRIPTURE_READING, TEST_MESSAGE, SAMPLE_MESSAGE_B, DISMISSAL]) {
      await pressSending(producer, 'next', 2);
      expect(pro!.showing()).toEqual({ uuid: crossed, index: 0 });
      pro!.lastSlide();
    }
    const before = commandsReceived().length;

    await pressSending(producer, 'next', 1);

    expect(commandsReceived().slice(before)).toEqual([NEXT]);
    expect((await latest()).state).toContain(NOTHING_TO_MOVE.next);
    expect((await latest()).state.join(' ')).not.toContain('no presentation is active');
  });
});
