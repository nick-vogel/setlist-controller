import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { startFakeProPresenter } from './fake-propresenter.ts';
import { ANCIENT_GATES, armedRig, BEAT_MS, BUTTON_FRAME_MS, CLEAR, closeAfterEach, commandsReceived, FACETIME, HOLY_FOREVER, HOLY_THEN_WORTHY, MC, newFolder, NEXT, NOTHING_TO_MOVE, NOVEMBER_8, NOVEMBER_8_CUE_POINTS, OCTOBER_25, PAST_WINDOW_MS, POLL_MS, press, pressSending, PREVIOUS, pro, proRow, rig, SCRIPTURE_READING, setPro, slidesRig, THERE_IS_FREEDOM, trigger, WORTHY_OF_IT_ALL } from './propresenter-harness.ts';

// The ProPresenter target (test/propresenter-harness.ts): the manual buttons move the slides.

closeAfterEach();

// The picks are kept in memory, so a file rename the Mac holds up delays no pick (picks-in-memory.ts).
vi.mock('../src/server/propresenter-picks.ts', () => import('./picks-in-memory.ts'));

// Next slide and Previous slide move the slides ProPresenter shows on every press, which the fake
// keeps (showing()): disarmed, armed between two planned changes, inside the lyric lead after a slide
// went early, and after a clear, a cue's or Clear slide's, armed or paused (setlist-controller#377).
describe('the manual buttons move the slides', () => {
  it('moves one slide on with each Next slide and one back with each Previous slide, disarmed, after Fire again put a slide up', async () => {
    // Inside Ancient Gates' Verse 1, from 16, whose first slide is 1 and second, on 20, is 2.
    const { producer, row } = await slidesRig(18, { cuePoints: NOVEMBER_8_CUE_POINTS });
    producer.send({ kind: 'disarm', target: 'propresenter' });
    await row((row) => row.arm === 'disarmed');
    producer.send({ kind: 'fire-again', target: 'propresenter' });
    await vi.waitFor(() => expect(pro!.triggers()).toEqual([trigger(ANCIENT_GATES, 1)]), { interval: 5 });
    await pro!.idle();

    await press(producer, 'next');
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 2 });
    await press(producer, 'next', 'next');
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 4 });
    await press(producer, 'previous');
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 3 });
    await press(producer, 'previous', 'previous');

    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 1 });
    expect(pro!.slideCommands()).toEqual([NEXT, NEXT, NEXT, PREVIOUS, PREVIOUS, PREVIOUS]);
  });

  it('moves one slide on with Next slide while armed and playing between two planned changes, and the screen stays there until the next one', async () => {
    const { producer, play, row, sent } = await slidesRig(12, { cuePoints: NOVEMBER_8_CUE_POINTS });
    // Into Verse 1 on 16, its first slide; its second goes on 20.
    await play(4.5, 16.5);
    expect(await sent()).toEqual([trigger(ANCIENT_GATES, 1)]);

    await press(producer, 'next', 'next');
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 3 });
    await play(3, 19.5);
    expect(await sent()).toEqual([trigger(ANCIENT_GATES, 1)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 3 });
    expect(await row((row) => row.arm === 'armed')).toMatchObject({ arm: 'armed', pause: null });

    // The planned change on 20 sends its slide by its index, as it would have.
    await play(1, 20.5);
    expect(await sent()).toEqual([trigger(ANCIENT_GATES, 1), trigger(ANCIENT_GATES, 2)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 2 });
  });

  // Worthy Of It All with an 8-bar Bridge (slides 18 to 21, the last on 88), a 1-bar Vamp on 96 with
  // no group, which clears, and the Chorus's second occurrence (slides 11 to 13) on 100, its first
  // slide on a pickup on 97.5, sent 2 beats early on 95.5, which the Vamp's clear then never blanks.
  const VAMP_CUE_POINTS: CuePoint[] = [
    { name: '1 - Verse 1 (Worthy Of It All)', time: 0 },
    { name: '1 - Chorus', time: 16 },
    { name: '1 - Bridge', time: 64 },
    { name: '1 - Vamp', time: 96 },
    { name: '1 - Chorus', time: 100 },
    { name: '1 - End', time: 132 },
  ];
  it.each([
    { button: 'previous', path: PREVIOUS, index: 10 },
    { button: 'next', path: NEXT, index: 12 },
  ])("keeps the slide a $button press moved to inside the lyric lead, after the Chorus's first slide went early, and sends nothing on the Chorus's downbeat", async ({ button, path, index }) => {
    setPro(await startFakeProPresenter());
    pro!.listNovember8();
    const timing = join(await newFolder(), 'slide-timing.json');
    await writeFile(timing, JSON.stringify({ 'Worthy Of It All': [{ section: 'Chorus', occurrence: 2, start: -0.625 }] }));
    const { producer, play, sent } = await armedRig({ position: 84, playlist: NOVEMBER_8.id, cuePoints: VAMP_CUE_POINTS, slideTiming: timing, leadBeats: 'default' });
    await play(6, 90);
    const reported = rig!.clock.now();
    const before = (await sent()).length;
    await rig!.advanceConnected(reported + 5.5 * BEAT_MS - rig!.clock.now());
    expect((await sent()).slice(before)).toEqual([trigger(WORTHY_OF_IT_ALL, 11)]);
    await play(6.25, 96.25);

    await press(producer, button);
    expect(pro!.slideCommands()).toEqual([path]);
    expect(pro!.showing()).toEqual({ uuid: WORTHY_OF_IT_ALL, index });
    await play(4.25, 100.5);

    expect((await sent()).slice(before)).toEqual([trigger(WORTHY_OF_IT_ALL, 11)]);
    expect(pro!.showing()).toEqual({ uuid: WORTHY_OF_IT_ALL, index });
  });

  // Ancient Gates armed from 12: Verse 1's first slide on 16 and its second, slide 2, on 20, then the
  // Turnaround's clear on 24, which leaves no presentation active in ProPresenter.
  const afterTurnaround = async () => {
    const started = await slidesRig(12, { cuePoints: NOVEMBER_8_CUE_POINTS });
    await pro!.streaming();
    await started.play(4, 16);
    await started.play(4.5, 20.5);
    await started.play(3.5, 24);
    expect(await started.sent()).toEqual([trigger(ANCIENT_GATES, 1), trigger(ANCIENT_GATES, 2), CLEAR]);
    expect(pro!.showing()).toBeNull();
    return started;
  };

  it("sends Next slide after the Turnaround's clear as the index trigger of the slide after the last slide shown, and the screen shows it", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { producer, latest } = await afterTurnaround();

    await press(producer, 'next');

    expect(errors).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^Setlist server: ProPresenter answered 204 to Next slide \\(/v1/presentation/${ANCIENT_GATES}/3/trigger\\) after \\d+ ms\\.$`)));

    expect(commandsReceived().slice(3)).toEqual([trigger(ANCIENT_GATES, 3)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 3 });
    expect(await latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null });
    expect((await latest()).state).not.toContain(NOTHING_TO_MOVE.next);
  });

  it('moves on after a clear from the slide earlier presses moved to, not the slide the cue showed', async () => {
    const { producer, play, sent } = await slidesRig(12, { cuePoints: NOVEMBER_8_CUE_POINTS });
    await play(4.5, 16.5);
    expect(await sent()).toEqual([trigger(ANCIENT_GATES, 1)]);

    await press(producer, 'next', 'next', 'previous', 'next', 'clear', 'next');

    expect(commandsReceived().slice(1)).toEqual([NEXT, NEXT, PREVIOUS, NEXT, CLEAR, trigger(ANCIENT_GATES, 4)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 4 });
  });

  // Two presses handed while the Turnaround's clear is still out: the first goes as the index trigger
  // and the second by the active path, so the second brings the slide next to the first's, and its
  // frame, past the window, never pauses an armed ProPresenter, with or without the first's frame.
  it.each([
    { button: 'next', first: 3, second: 4, path: NEXT, firstFrame: false },
    { button: 'next', first: 3, second: 4, path: NEXT, firstFrame: true },
    { button: 'previous', first: 2, second: 1, path: PREVIOUS, firstFrame: false },
    { button: 'previous', first: 2, second: 1, path: PREVIOUS, firstFrame: true },
  ])("never pauses on the frame of the second of two $button presses made while the Turnaround's clear is still out, the first's frame sent: $firstFrame", async ({ button, first, second, path, firstFrame }) => {
    const { producer, play, row, clock, latest, sent } = await slidesRig(12, { cuePoints: NOVEMBER_8_CUE_POINTS });
    await pro!.streaming();
    await play(4, 16);
    await play(4.5, 20.5);
    expect(await sent()).toEqual([trigger(ANCIENT_GATES, 1), trigger(ANCIENT_GATES, 2)]);
    pro!.hang();
    await play(3.5, 24);
    await vi.waitFor(() => expect(commandsReceived().slice(2)).toEqual([CLEAR]), { interval: 5 });
    producer.send({ kind: 'run-button', target: 'propresenter', button });
    producer.send({ kind: 'run-button', target: 'propresenter', button });
    await new Promise((resolve) => setTimeout(resolve, 100));
    pro!.answer();
    await vi.waitFor(() => expect(commandsReceived().slice(2)).toEqual([CLEAR, trigger(ANCIENT_GATES, first), path]), { interval: 5 });
    await pro!.idle();
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: second });

    clock.advance(PAST_WINDOW_MS);
    if (firstFrame) await pro!.sendSlide(ANCIENT_GATES, first);
    await pro!.sendSlide(ANCIENT_GATES, second);

    expect(await latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null });
    expect(await row((row) => row.arm === 'armed')).toMatchObject({ arm: 'armed', pause: null });
  });

  it.each([
    { button: 'next', index: 3 },
    { button: 'previous', index: 2 },
  ])("moves the slides with $button after the Turnaround's clear while paused by the Fade out", async ({ button, index }) => {
    const { producer, leader, row } = await afterTurnaround();
    leader.send({ kind: 'fade-out' });
    await row((row) => row.arm === 'paused');

    await press(producer, button);

    expect(commandsReceived().slice(3)).toEqual([trigger(ANCIENT_GATES, index)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index });
    expect(await row((row) => row.arm === 'paused')).toMatchObject({ arm: 'paused', pause: 'fade-out' });
  });

  it.each([
    { button: 'next', index: 2 },
    { button: 'previous', index: 1 },
  ])('moves the slides with $button after a Clear slide press, disarmed, after Fire again put a slide up', async ({ button, index }) => {
    const { producer, row } = await slidesRig(18, { cuePoints: NOVEMBER_8_CUE_POINTS });
    producer.send({ kind: 'disarm', target: 'propresenter' });
    await row((row) => row.arm === 'disarmed');
    producer.send({ kind: 'fire-again', target: 'propresenter' });
    await vi.waitFor(() => expect(pro!.triggers()).toEqual([trigger(ANCIENT_GATES, 1)]), { interval: 5 });
    await pro!.idle();

    await press(producer, 'clear', button);

    expect(commandsReceived().slice(1)).toEqual([CLEAR, trigger(ANCIENT_GATES, index)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index });
  });

  // No presentation is active then, which ProPresenter says on the stream or by its 404 alone
  // (setlist-controller#334). The song is on Ancient Gates' slide 2, index 2.
  const clearedInProPresenter = async () => {
    // Its status/slide with no slide and its presentation/current with no presentation, as recorded.
    await fetch(`http://127.0.0.1:${pro!.port}${CLEAR}`);
    await pro!.send(158238);
    await pro!.send(158330);
  };
  const restarted = async ({ next, clock }: Pick<Awaited<ReturnType<typeof armedRig>>, 'next' | 'clock'>, during = async () => {}) => {
    const offline = next((snapshot) => proRow(snapshot)?.connection === 'offline');
    await pro!.stop();
    await offline;
    pro!.clearSlide();
    await during();
    await pro!.start();
    const online = next((snapshot) => proRow(snapshot)?.connection === 'online');
    clock.advance(POLL_MS);
    await online;
    await pro!.streaming();
  };
  it.each([
    { button: 'next', path: NEXT, index: 3, after: 'a clear made in ProPresenter', make: clearedInProPresenter },
    { button: 'previous', path: PREVIOUS, index: 2, after: 'a clear made in ProPresenter', make: clearedInProPresenter },
    { button: 'next', path: NEXT, index: 3, after: 'ProPresenter restarts', make: restarted },
    { button: 'previous', path: PREVIOUS, index: 2, after: 'ProPresenter restarts', make: restarted },
  ])('puts up the slide next to the last one shown for $button after $after, and stays armed', async ({ button, path, index, make }) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await slidesRig(12, { cuePoints: NOVEMBER_8_CUE_POINTS });
    const { producer, play, sent, clock, latest } = started;
    await pro!.streaming();
    await play(4, 16);
    await play(4.5, 20.5);
    expect(await sent()).toEqual([trigger(ANCIENT_GATES, 1), trigger(ANCIENT_GATES, 2)]);
    await make(started);
    clock.advance(PAST_WINDOW_MS);
    const before = commandsReceived().length;

    await pressSending(producer, button, 2);

    expect(commandsReceived().slice(before)).toEqual([path, trigger(ANCIENT_GATES, index)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index });
    // Its frame, late, is the press's own.
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(ANCIENT_GATES, index);
    expect(await latest()).toMatchObject({ arm: 'armed', pause: null, connection: 'online' });
    expect((await latest()).state).not.toContain(NOTHING_TO_MOVE[button as 'next' | 'previous']);

    // From there the buttons move as ever.
    await press(producer, 'next');
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: index + 1 });
  });

  it.each([
    { button: 'next', path: NEXT },
    { button: 'previous', path: PREVIOUS },
  ])("says nothing to move for $button after ProPresenter restarts and refuses the next song's trigger, and never shows the song before", async ({ button, path }) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await slidesRig(4, { cuePoints: HOLY_THEN_WORTHY });
    const { play, producer, row } = started;
    await pro!.streaming();
    producer.send({ kind: 'fire-again', target: 'propresenter' });
    await vi.waitFor(() => expect(pro!.showing()?.uuid).toBe(HOLY_FOREVER), { interval: 5 });
    // The band goes on into Worthy Of It All while ProPresenter is closed, and it refuses the slide the
    // server sends once it is back.
    await restarted(started, async () => {
      await play(12.5, 16.5);
      pro!.answerTriggers(500);
    });
    await row((row) => row.state.some((line) => line.startsWith('Trigger refused for Worthy Of It All')));

    await pressSending(producer, button, 1);

    expect(commandsReceived().at(-1)).toBe(path);
    expect(pro!.showing()).toBeNull();
    await row((row) => row.state.includes(NOTHING_TO_MOVE[button as 'next' | 'previous']));
  });

  it.each(['next', 'previous'])("says nothing to move for %s after a clear made in ProPresenter when the song before's slide was still out as the next song's was refused", async (button) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { play, producer, row } = await slidesRig(9, { cuePoints: HOLY_THEN_WORTHY });
    await pro!.streaming();
    producer.send({ kind: 'fire-again', target: 'propresenter' });
    await vi.waitFor(() => expect(pro!.showing()?.uuid).toBe(HOLY_FOREVER), { interval: 5 });
    await pro!.idle();
    // A slow ProPresenter: Holy Forever's next slide is out as Live plays into Worthy Of It All.
    pro!.hang();
    await play(3.5, 12.5);
    await vi.waitFor(() => expect(commandsReceived()).toHaveLength(2), { interval: 5 });
    await play(4, 16.5);
    pro!.answerTriggers(204, 500);
    pro!.answer();
    await row((row) => row.state.some((line) => line.startsWith('Trigger refused for Worthy Of It All')));
    expect(pro!.showing()?.uuid).toBe(HOLY_FOREVER);
    await clearedInProPresenter();

    await pressSending(producer, button, 1);

    expect(pro!.showing()).toBeNull();
    await row((row) => row.state.includes(NOTHING_TO_MOVE[button as 'next' | 'previous']));
  });

  // Holy Forever opens and ends on a slide with no words, told apart by the slide after it.
  it.each([
    { button: 'next', index: 3, frames: true },
    { button: 'previous', index: 2, frames: true },
    { button: 'next', index: 3, frames: false },
  ])('puts up the slide next to the last one shown for $button after a clear made in ProPresenter in a song opened by hand on a slide with no words, its presses reported: $frames', async ({ button, index, frames }) => {
    const { producer, clock } = await afterTurnaround();
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(HOLY_FOREVER, 0);
    for (const shown of [1, 2]) {
      await press(producer, 'next');
      if (frames) await pro!.sendSlide(HOLY_FOREVER, shown);
    }
    clock.advance(PAST_WINDOW_MS);
    await clearedInProPresenter();

    await pressSending(producer, button, 2);

    expect(pro!.showing()).toEqual({ uuid: HOLY_FOREVER, index });
  });

  // Scripture Reading opens on two slides with no words, so only the slide with words after them says
  // where it is.
  it('puts up the slide next to the last one shown after a clear made in ProPresenter once Next slide went from slides with no words to one with words', async () => {
    const { producer, clock } = await afterTurnaround();
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(SCRIPTURE_READING, 1);
    await press(producer, 'next');
    await pro!.sendSlide(SCRIPTURE_READING, 2);
    clock.advance(PAST_WINDOW_MS);
    await clearedInProPresenter();

    await pressSending(producer, 'previous', 2);

    expect(pro!.showing()).toEqual({ uuid: SCRIPTURE_READING, index: 2 });
  });

  // Worthy Of It All opens with a slide with no words and Verse 1 twice, slides 0 and 7, so the frames
  // fit both, and its choruses repeat too.
  it.each([
    { button: 'next', path: NEXT },
    { button: 'previous', path: PREVIOUS },
  ])('says nothing to move for $button after a clear made in ProPresenter in a song opened by hand on one of two like slides, rather than go on from the other', async ({ button, path }) => {
    const { producer, clock, row } = await afterTurnaround();
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(WORTHY_OF_IT_ALL, 7);
    for (let shown = 8; shown <= 11; shown += 1) {
      await press(producer, 'next');
      await pro!.sendSlide(WORTHY_OF_IT_ALL, shown);
    }
    clock.advance(PAST_WINDOW_MS);
    await clearedInProPresenter();

    await pressSending(producer, button, 1);

    expect(commandsReceived().at(-1)).toBe(path);
    expect(pro!.showing()).toBeNull();
    await row((row) => row.state.includes(NOTHING_TO_MOVE[button as 'next' | 'previous']));
  });

  // Ancient Gates holds Chorus 1 twice, slides 5 and 6, before Verse 3, and 12 and 13, before Chorus 2.
  // A cue puts up slide 5, and the operator clicks its copy in ProPresenter.
  const onChorus = async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setPro(await startFakeProPresenter());
    pro!.listNovember8();
    const cuePoints: CuePoint[] = [
      { name: '1 - Verse 1 (Ancient Gates)', time: 0 },
      { name: '1 - Chorus 1', time: 16 },
      { name: '1 - End', time: 48 },
    ];
    const started = await armedRig({ position: 12, playlist: NOVEMBER_8.id, cuePoints });
    await pro!.streaming();
    await started.play(4, 16);
    expect((await started.sent()).at(-1)).toBe(trigger(ANCIENT_GATES, 5));
    await pro!.sendSlide(ANCIENT_GATES, 5);
    return started;
  };
  it.each([
    { how: 'over a screen cleared in ProPresenter', change: clearedInProPresenter, wait: PAST_WINDOW_MS + BUTTON_FRAME_MS },
    { how: "within 3 s of the cue's own frame", change: async () => {}, wait: PAST_WINDOW_MS },
  ])('says nothing to move after a clear made in ProPresenter when the operator went to a copy of the last slide $how, rather than go on from the first', async ({ change, wait }) => {
    const { producer, clock, row } = await onChorus();
    clock.advance(wait);
    await change();
    await pro!.sendSlide(ANCIENT_GATES, 12);
    clock.advance(PAST_WINDOW_MS + BUTTON_FRAME_MS);
    await clearedInProPresenter();

    await pressSending(producer, 'next', 1);

    expect(pro!.showing()).toBeNull();
    await row((row) => row.state.includes(NOTHING_TO_MOVE.next));
  });

  it("says nothing to move after a clear made in ProPresenter when the operator went to a copy of the slide Next slide brought, with other words after it", async () => {
    const { producer, clock } = await onChorus();
    await press(producer, 'next');
    // The press brings no frame, so the copy's frame, slide 13's, could be its own but for its next slide.
    await pro!.sendSlide(ANCIENT_GATES, 13);
    clock.advance(PAST_WINDOW_MS + BUTTON_FRAME_MS);
    await clearedInProPresenter();

    await pressSending(producer, 'next', 1);

    expect(pro!.showing()).toBeNull();
  });

  it('goes on from the last slide shown after a cue alone, on a slide the song holds twice', async () => {
    const { producer, clock } = await onChorus();
    clock.advance(PAST_WINDOW_MS + BUTTON_FRAME_MS);
    await clearedInProPresenter();

    await pressSending(producer, 'next', 2);

    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 6 });
  });

  it('never puts up a wrong slide after a clear made in ProPresenter when a slide was pressed by hand just after Next slide, inside its window', async () => {
    const { producer, clock, row } = await afterTurnaround();
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(SCRIPTURE_READING, 2);
    await press(producer, 'next');
    await pro!.sendSlide(SCRIPTURE_READING, 3);
    // The operator goes back to slide 1, one of two with no words, before the window is over.
    await pro!.sendSlide(SCRIPTURE_READING, 0);
    await press(producer, 'next');
    expect(pro!.showing()).toEqual({ uuid: SCRIPTURE_READING, index: 1 });
    clock.advance(PAST_WINDOW_MS);
    await clearedInProPresenter();

    await pressSending(producer, 'previous', 1);

    expect(pro!.showing()).toBeNull();
    await row((row) => row.state.includes(NOTHING_TO_MOVE.previous));
  });

  it('says nothing to move for Previous slide after a clear made in ProPresenter in a song opened by hand with no frame of its slide, after a song that ended on a slide with no words', async () => {
    const { producer, clock, row } = await afterTurnaround();
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(ANCIENT_GATES, 57);
    // Holy Forever's first slide, shown by hand, with its presentation/current alone.
    const host = `http://127.0.0.1:${pro!.port}`;
    await fetch(`${host}${trigger(HOLY_FOREVER, 0)}`);
    const data: unknown = await (await fetch(`${host}/v1/presentation/${HOLY_FOREVER}`)).json();
    await pro!.sendRaw(`${JSON.stringify({ url: 'presentation/current', data })}\r\n\r\n`);
    await press(producer, 'next', 'next');
    expect(pro!.showing()).toEqual({ uuid: HOLY_FOREVER, index: 2 });
    clock.advance(PAST_WINDOW_MS);
    await clearedInProPresenter();

    await pressSending(producer, 'previous', 1);

    expect(pro!.showing()).toBeNull();
    await row((row) => row.state.includes(NOTHING_TO_MOVE.previous));
  });

  // MC's slides have no words, and a frame says no more than its slide's text and the next one's, so the
  // server cannot tell which of them the operator went to.
  it.each([
    { button: 'next', path: NEXT },
    { button: 'previous', path: PREVIOUS },
  ])('says nothing to move for $button after a clear made in ProPresenter over a slide with no words reached by hand, rather than put a wrong one up', async ({ button, path }) => {
    const { producer, row } = await afterTurnaround();
    for (const index of [0, 1, 2, 3]) await pro!.sendSlide(MC, index);
    await clearedInProPresenter();

    await pressSending(producer, button, 1);

    expect(commandsReceived().at(-1)).toBe(path);
    expect(pro!.showing()).toBeNull();
    await row((row) => row.state.includes(NOTHING_TO_MOVE[button as 'next' | 'previous']));
  });

  it("crosses into slide 1 of the next presentation item for Next slide after a clear when the last slide shown was the presentation's last", async () => {
    // There Is Freedom's End triggers its Ending group, slide 36, the presentation's last.
    const ending: CuePoint[] = [
      { name: '1 - Verse 1 (There Is Freedom)', time: 0 },
      { name: '1 - Chorus', time: 16 },
      { name: '1 - End', time: 32 },
    ];
    const { producer, play, row, sent } = await armedRig({ position: 24, playlist: OCTOBER_25.id, cuePoints: ending });
    await play(8, 32);
    expect(await sent()).toEqual([trigger(THERE_IS_FREEDOM, 36)]);

    await press(producer, 'clear');
    await pressSending(producer, 'next', 2);

    // The index trigger past the last slide answers 404, so the press crosses into Holy Forever,
    // October 25's next item.
    expect(commandsReceived().slice(1)).toEqual([CLEAR, trigger(THERE_IS_FREEDOM, 37), trigger(HOLY_FOREVER, 0)]);
    expect(pro!.showing()).toEqual({ uuid: HOLY_FOREVER, index: 0 });
    expect((await row((row) => row.connection === 'online')).state).not.toContain(NOTHING_TO_MOVE.next);
  });

  // setlist-controller#418: the last slide shown follows the presentation ProPresenter names active.
  it("moves Next slide on inside another presentation an operator triggered by hand after the Turnaround's clear, never back into the song", async () => {
    const { producer } = await afterTurnaround();
    // Facetime's first slide, triggered by hand in ProPresenter.
    await pro!.sendSlide(FACETIME, 0);

    await press(producer, 'next');

    expect(commandsReceived().slice(3)).toEqual([NEXT]);
    expect(pro!.showing()).toEqual({ uuid: FACETIME, index: 1 });
  });

  it("moves Next slide on inside another presentation triggered by hand after the Turnaround's clear when its presentation/current frame comes after its slide", async () => {
    const { producer } = await afterTurnaround();
    // Facetime's second slide, triggered by hand, its presentation/current after its status/slide.
    await pro!.sendSlide(FACETIME, 1, { currentLast: true });

    await press(producer, 'next');

    expect(commandsReceived().slice(3)).toEqual([NEXT]);
    expect(pro!.showing()).toEqual({ uuid: FACETIME, index: 2 });
  });

  it.each([
    { button: 'next', path: NEXT },
    { button: 'previous', path: PREVIOUS },
  ])("says nothing to move for $button after a clear when ProPresenter refused the next song's trigger, and never shows the song before", async ({ button, path }) => {
    const { producer, play, row, sent } = await afterTurnaround();
    // Ancient Gates' Interlude on 32 and its End on 40 clear, then ProPresenter refuses Holy Forever's
    // Count Off on 44, so no slide of the presentation last triggered has shown.
    await play(8, 32);
    await play(8, 40);
    pro!.answerTriggers(500);
    await play(4.5, 44.5);
    expect((await sent()).slice(3)).toEqual([CLEAR, CLEAR, trigger(HOLY_FOREVER, 0)]);
    await row((row) => row.state.some((line) => line.startsWith('Trigger refused for Holy Forever')));

    await press(producer, button);

    expect(commandsReceived().slice(6)).toEqual([path]);
    expect(pro!.showing()).toBeNull();
    expect(await row((row) => row.state.includes(NOTHING_TO_MOVE[button as 'next' | 'previous']))).toMatchObject({ connection: 'online' });
  });

  it.each([
    { button: 'next', index: 4 },
    { button: 'previous', index: 3 },
  ])("moves the slides with $button after a Clear slide from a slide pressed by hand in the song whose first trigger ProPresenter refused", async ({ button, index }) => {
    const { producer, play, row, clock, sent } = await afterTurnaround();
    await play(8, 32);
    await play(8, 40);
    pro!.answerTriggers(500);
    await play(4.5, 44.5);
    expect((await sent()).slice(3)).toEqual([CLEAR, CLEAR, trigger(HOLY_FOREVER, 0)]);
    await row((row) => row.state.some((line) => line.startsWith('Trigger refused for Holy Forever')));
    // The operator puts Holy Forever's slide 3 up by hand in ProPresenter.
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(HOLY_FOREVER, 3);

    await press(producer, 'clear', button);

    expect(commandsReceived().slice(6)).toEqual([CLEAR, trigger(HOLY_FOREVER, index)]);
    expect(pro!.showing()).toEqual({ uuid: HOLY_FOREVER, index });
  });

  it.each([
    { button: 'next', index: 2 },
    { button: 'previous', index: 1 },
  ])('moves the slides with $button after a Clear slide from the slide of a refused cue that the operator pressed by hand', async ({ button, index }) => {
    const { producer, play, clock, sent } = await afterTurnaround();
    await play(8, 32);
    await play(8, 40);
    // ProPresenter refuses Holy Forever's Count Off, Intro and Verse 1, whose first slide is slide 1.
    pro!.answerTriggers(500, 500, 500);
    await play(4.5, 44.5);
    await play(4, 48.5);
    await play(8, 56.5);
    expect((await sent()).slice(3)).toEqual([CLEAR, CLEAR, trigger(HOLY_FOREVER, 0), trigger(HOLY_FOREVER, 0), trigger(HOLY_FOREVER, 1)]);
    await pro!.idle();
    // The operator puts Verse 1's first slide up by hand in ProPresenter, as the cue should have.
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(HOLY_FOREVER, 1);

    await press(producer, 'clear', button);

    expect(commandsReceived().slice(8)).toEqual([CLEAR, trigger(HOLY_FOREVER, index)]);
    expect(pro!.showing()).toEqual({ uuid: HOLY_FOREVER, index });
  });

  it('moves on from a slide pressed by hand: Next slide after a Clear slide sends the index trigger of the slide after it', async () => {
    const { producer, play, row, clock, sent } = await slidesRig(12, { cuePoints: NOVEMBER_8_CUE_POINTS });
    await pro!.streaming();
    await play(4, 16);
    expect(await sent()).toEqual([trigger(ANCIENT_GATES, 1)]);
    // Verse 3 slide 1, slide 7, pressed by hand, which pauses ProPresenter.
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(ANCIENT_GATES, 7);
    await row((row) => row.arm === 'paused');

    await press(producer, 'clear', 'next');

    expect(commandsReceived().slice(1)).toEqual([CLEAR, trigger(ANCIENT_GATES, 8)]);
    expect(pro!.showing()).toEqual({ uuid: ANCIENT_GATES, index: 8 });
  });

  it.each([
    { button: 'next', index: 3 },
    { button: 'previous', index: 2 },
  ])("never pauses on the frame of $button's index trigger after a clear, past the window", async ({ button, index }) => {
    const { producer, clock, latest } = await afterTurnaround();
    clock.advance(PAST_WINDOW_MS);

    await press(producer, button);
    clock.advance(PAST_WINDOW_MS);
    await pro!.sendSlide(ANCIENT_GATES, index);

    expect(await latest()).toMatchObject({ connection: 'online', arm: 'armed', pause: null, state: [expect.stringContaining('Ancient Gates / '), expect.any(String)] });
  });
});
