import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import { cueBeat, startCues, type Cue } from '../src/server/cues.ts';
import type { Connection, ProducerSnapshot } from '../src/shared/snapshot.ts';
import { armedRig, BEAT_MS, closeRig, near, rig } from './armed-rig.ts';
import { BRIDGE, SET as COUNT_IN_SET } from './count-in-set.ts';
import { startController } from './controller-rig.ts';
import { fakeTarget, type FakeTarget } from './fake-target.ts';
import { linesOf, newLogDir, removeLogDirs, withoutTime } from './harness.ts';

// How late each cue reaches each target: the time the server handed it over, on the rig's manual
// clock, minus the time its beat was due, from the last report of the playhead and Live's tempo. The
// fake Live moves its playhead on its own clock, so a report reaches the server with the server's
// clock where the test left it.

afterEach(async () => {
  await closeRig();
  await removeLogDirs();
});

// Each line's section and lateness, and its reason only when it has one, so a measured line shows
// it has none.
const briefly = (lines: Record<string, unknown>[]) =>
  lines.map(({ section, lateMs, unmeasured }) => (unmeasured === undefined ? { section, lateMs } : { section, lateMs, unmeasured }));

const SONG: CuePoint[] = [
  { name: '1 - Intro (Way Maker)', time: 0 },
  { name: '1 - Verse', time: 16 },
  { name: '1 - Chorus', time: 32 },
  { name: '1 - End', time: 48 },
];

const NOT_MEASURED: Connection['lateness'] = { last: null, median: null, acted: null, actedMedian: null };

describe('the lateness of a cue', () => {
  it('counts a start from stopped from the start, not from the report of the playhead before it', async () => {
    const { lateness, setPlaying, moveTo } = await armedRig(SONG, { playing: false, position: 16 });
    // Live sits on the Verse's downbeat, reported at clock 0, and starts 3 seconds later.
    await rig!.advanceConnected(3000);
    await setPlaying(true);

    expect(lateness().last).toBe(0);

    // Stopped a quarter of a beat past the Chorus's downbeat, Live starts there 2 seconds on: the cue is
    // due a quarter of a beat before the start, whatever the wait since the report.
    await setPlaying(false);
    await moveTo(32);
    await moveTo(32.25);
    await rig!.advanceConnected(2000);
    await setPlaying(true);

    expect(lateness().last).toBe(125);
  });

  it("carries the report on to the beat at Live's tempo, not at 120 BPM", async () => {
    // At 100 BPM a beat is 600 ms.
    const { lateness, next } = await armedRig(SONG, { playing: true, position: 8, tempo: 100 });

    // 8.5 beats at 100 BPM take 5100 ms, so the first report in the Verse is at 16.5, half a beat late.
    const seen = next((snapshot) => near(snapshot.position, 16.5));
    rig!.live.advance(5100);
    await seen;

    expect(lateness().last).toBe(300);
  });

  it.each([17, 24])(
    'measures the wrap of a brace set by hand from %s, inside the Verse, against the brace start it wraps to',
    async (start) => {
      const target = fakeTarget({ name: 'propresenter', label: 'ProPresenter' });
      const { lateness, next, play } = await armedRig(SONG, { playing: true, position: 36 }, [target]);
      const braced = next((snapshot) => snapshot.loop?.start === start && snapshot.loop.length === 40 - start);
      rig!.live.setLoop({ on: true, start, length: 40 - start });
      await braced;

      // From 36, 4 beats reach the brace end at 40, which Live wraps to the brace start, and the first
      // report is half a beat after it.
      await play(4.5, start + 0.5);

      expect(target.cues.at(-1)).toMatchObject({ name: 'Verse', cause: 'loop' });
      expect(lateness().last).toBe(250);
    },
  );

  it.each([
    { to: 16, late: 0 },
    { to: 17, late: BEAT_MS },
    { to: 20, late: null },
  ])('measures a drag back to $to, before a hand brace from 24 inside the Verse, against the Verse start', async ({ to, late }) => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const target = fakeTarget({ name: 'propresenter', label: 'ProPresenter' });
    const { lateness, moveTo, next } = await armedRig(SONG, { playing: true, position: 36 }, [target], { latenessLog: { path } });
    const braced = next((snapshot) => snapshot.loop?.start === 24 && snapshot.loop.length === 16);
    rig!.live.setLoop({ on: true, start: 24, length: 16 });
    await braced;

    // A drag back from the Chorus into the Verse while the brace is on raises a loop cue, but the
    // playhead never reached the brace start, so the beat is the Verse's downbeat at 16: a drag less
    // than half a bar past it reads as late, and one a whole bar past is unmeasured, with its reason.
    await moveTo(to);

    expect(target.cues.at(-1)).toMatchObject({ name: 'Verse', cause: 'loop' });
    expect(lateness().last).toBe(late);
    const logged = late === null ? [{ section: 'Verse', lateMs: null, unmeasured: 'not-played-across' }] : [{ section: 'Verse', lateMs: late }];
    await vi.waitFor(async () => expect(briefly(await linesOf(path))).toEqual(logged));
  });

  it('measures a jump against the start of the section it lands on', async () => {
    const { lateness, lead, liveHas, play } = await armedRig(SONG, { playing: true, position: 0 });

    await lead({ kind: 'jump', song: 1, section: 2 }, (snapshot) => snapshot.jump?.section === 2);
    await liveHas('/live/song/cue_point/jump', 1);
    // The bar line is beat 4, so Live lands on the Chorus, 32, and the first report is a beat and a
    // half into it.
    await play(5.5, 33.5);

    expect(lateness().last).toBe(750);
  });
});

describe('the last lateness and the median', () => {
  it('give the latest cue, and the median of the cues so far by nearest rank, the lower middle one on an even count', async () => {
    const { lateness, play } = await armedRig(SONG, { playing: true, position: 8 });

    await play(8.5, 16.5);
    await play(15.75, 32.25);
    // 125 and 250: rank ceil(0.5 * 2) = 1 is 125, never the mean of the two.
    expect(lateness()).toEqual({ last: 125, median: 125, acted: null, actedMedian: null });

    await play(16.75, 49);
    expect(lateness()).toEqual({ last: 500, median: 250, acted: null, actedMedian: null });
  });

  it('count the last 50 cues for the median', async () => {
    const { lateness, lead, play } = await armedRig(SONG, { playing: true, position: 20 });
    await lead({ kind: 'loop' }, (snapshot) => snapshot.loop?.section?.section === 1);
    let at = 20;
    // Each wrap of the Verse's loop reaches the Verse `beats` past its downbeat at 16, after a report
    // late in the Verse, as Live reports the playhead on its way round. A report further on in the
    // section than the last is only playback, and raises no cue.
    const wrap = async (beats: number) => {
      await play(30 - at, 30);
      await play(2 + beats, 16 + beats);
      at = 16 + beats;
    };

    // The first cue is on time, then 25 are 250 ms late and 24 are 500 ms late, in turn.
    await wrap(0);
    for (let cue = 2; cue <= 50; cue += 1) await wrap(cue % 2 === 0 ? 0.5 : 1);
    expect(lateness()).toEqual({ last: 250, median: 250, acted: null, actedMedian: null });

    // The 51st, 500 ms late, drops the first: 25 at 250 and 25 at 500, and rank 25 is 250.
    await wrap(1);
    expect(lateness()).toEqual({ last: 500, median: 250, acted: null, actedMedian: null });
  });
});

describe('what is not measured', () => {
  it('leaves a disarmed, paused or offline target unmeasured', async () => {
    const targets = ['armed', 'disarmed', 'paused', 'offline'].map((name) => fakeTarget({ name, label: name }));
    const [, disarmed, paused, offline] = targets as [FakeTarget, FakeTarget, FakeTarget, FakeTarget];
    const { lateness, next, producer, play } = await armedRig(SONG, { playing: true, position: 8 }, targets);
    const row = (name: string) => (snapshot: ProducerSnapshot) => snapshot.connections.find((connection) => connection.name === name)!;
    let seen = next((snapshot) => row('disarmed')(snapshot).arm === 'disarmed');
    producer.send({ kind: 'disarm', target: disarmed.name });
    await seen;
    seen = next((snapshot) => row('paused')(snapshot).arm === 'paused');
    paused.changeByHand();
    await seen;
    seen = next((snapshot) => row('offline')(snapshot).connection === 'offline');
    offline.goOffline();
    await seen;

    await play(8.5, 16.5);

    expect(lateness('armed').last).toBe(250);
    for (const name of ['disarmed', 'paused', 'offline']) expect(lateness(name), name).toEqual(NOT_MEASURED);
  });

  it("measures a count-in's landing cue, and logs no line for the bars before it", async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const { lead, play } = await armedRig(COUNT_IN_SET, { playing: false, position: 40 }, undefined, { latenessLog: { path } });

    // Live's count-in setting is 1 bar, so the count to the Bridge, 40, starts in the Verse.
    await lead({ kind: 'count-in', song: 1, section: BRIDGE }, (snapshot) => snapshot.playing && near(snapshot.position, 36));
    await play(2, 38);
    await play(3, 41);

    await vi.waitFor(async () =>
      expect((await linesOf(path)).map(({ section, cause, lateMs }) => ({ section, cause, lateMs }))).toEqual([{ section: 'Bridge', cause: 'count-in', lateMs: 500 }]),
    );
  });

  it('leaves a cue the playhead was dragged to mid-section unmeasured', async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const target = fakeTarget({ name: 'propresenter', label: 'ProPresenter' });
    const { lateness, moveTo, play } = await armedRig(SONG, { playing: true, position: 34 }, [target], { latenessLog: { path } });
    const cue = () => target.cues.at(-1);

    // A drag back from the Chorus to 24, 8 beats into the Verse, raises the Verse, never due at 24.
    await moveTo(24);
    expect(cue()).toMatchObject({ name: 'Verse', cause: 'played-into' });
    expect(lateness()).toEqual(NOT_MEASURED);

    // A drag forward from the Verse to 40, 8 beats into the Chorus.
    await moveTo(40);
    expect(cue()).toMatchObject({ name: 'Chorus', cause: 'played-into' });
    expect(lateness()).toEqual(NOT_MEASURED);

    // A cue the playhead plays across is still measured: back to the Verse, then on into the End.
    await moveTo(44);
    await play(4.5, 48.5);
    expect(lateness().last).toBe(250);
    // The two drags each leave an unmeasured line, and the End its measured one, with no reason.
    const logged = [
      { section: 'Verse', lateMs: null, unmeasured: 'not-played-across' },
      { section: 'Chorus', lateMs: null, unmeasured: 'not-played-across' },
      { section: 'End', lateMs: 250 },
    ];
    await vi.waitFor(async () => expect(briefly(await linesOf(path))).toEqual(logged));
  });

  it('leaves a cue raised ahead of the playhead unmeasured, never negative', () => {
    // The fake Live cannot report a start before the jump it was sent with, so this drives the
    // controller and the cues directly, wired as the server wires them.
    const set: CuePoint[] = [
      { name: '1 - Intro', time: 0 },
      { name: '1 - Verse', time: 16 },
      { name: '1 - End', time: 48 },
      { name: '2 - Intro', time: 64 },
      { name: '2 - Verse', time: 80 },
      { name: '2 - End', time: 92 },
      { name: '3 - Intro', time: 96 },
      { name: '3 - Verse', time: 100 },
      { name: '3 - End', time: 120 },
    ];
    const measured: { cue: Cue; late: number | null }[] = [];
    const cues = startCues((cue) => {
      const { set, loop, position } = controller.snapshot();
      const beat = set && cueBeat(set, cue, loop, position);
      const due = beat === null ? null : controller.dueAt(beat);
      measured.push({ cue, late: due === null ? null : clock.now() - due });
    });
    const { controller, clock } = startController(set, { onChange: (state) => cues.observe(state) });
    const playFromStart = (song: number) => {
      cues.command({ kind: 'play-from-start', song });
      controller.command({ kind: 'play-from-start', song });
    };
    controller.fromLive({ kind: 'position', beats: 100 });

    // Stopped on song 3's Verse, Play from start for song 2 and then song 1, before Live reports
    // anything; Live reports the start, then the playhead on song 2's Intro, 35.75 beats before the Verse.
    playFromStart(2);
    playFromStart(1);
    controller.fromLive({ kind: 'playing', playing: true });
    controller.fromLive({ kind: 'position', beats: 64.25 });

    expect(measured.map(({ cue, late }) => `${cue.song}/${cue.name} ${cue.cause} ${late}`)).toContain('3/Verse played-into null');
    expect(measured.filter(({ late }) => late !== null && late < 0)).toEqual([]);
  });

  it('gives a due time for a beat within half a bar of the report, either side, and none further', () => {
    const { controller } = startController(SONG);
    controller.fromLive({ kind: 'playing', playing: true });

    controller.fromLive({ kind: 'position', beats: 15.99995 });
    expect(controller.dueAt(16)).not.toBeNull();

    controller.fromLive({ kind: 'position', beats: 15.75 });
    expect([13.75, 14, 16, 17.5, 17.75].map((beat) => controller.dueAt(beat))).toEqual([null, -875, 125, 875, null]);
  });
});

describe('a target that reports acting on a cue', () => {
  it('shows how late it acted, as the last and the median, and only for the cue it was last handed', async () => {
    const slides = fakeTarget({ name: 'slides', label: 'Slides', acknowledges: true });
    const lights = fakeTarget({ name: 'lights', label: 'Lights' });
    const { lateness, next, play } = await armedRig(SONG, { playing: true, position: 8 }, [slides, lights]);
    const acted = (name: string, ms: number) => next((snapshot) => snapshot.connections.find((row) => row.name === name)?.lateness.acted === ms);

    await play(8.5, 16.5);
    const verse = slides.cues.at(-1)!;
    await rig!.advanceConnected(120);
    let seen = acted('slides', 370);
    slides.act();
    lights.act();
    await seen;

    expect(lateness('slides')).toEqual({ last: 250, median: 250, acted: 370, actedMedian: 370 });
    expect(lateness('lights')).toEqual({ last: 250, median: 250, acted: null, actedMedian: null });

    // The Chorus, handed 125 ms late: a report of acting on the Verse now changes nothing.
    await play(15.75, 32.25);
    slides.act(verse);
    await rig!.advanceConnected(60);
    seen = acted('slides', 185);
    slides.act();
    await seen;

    // Both medians by nearest rank: 125 of 125 and 250, and 185 of 185 and 370.
    expect(lateness('slides')).toEqual({ last: 125, median: 125, acted: 185, actedMedian: 185 });
  });
});

describe('the lateness log', () => {
  // A line as the log writes it, but for its wall-clock time.
  const line = (target: string, section: string, lateMs: number, actedMs: number | null = null) => ({
    target,
    song: 1,
    title: 'Way Maker',
    section,
    cause: 'played-into',
    lateMs,
    actedMs,
  });

  it('gets one line per cue for each target handed it, with every field and the exact lateness', async () => {
    const path = join(await newLogDir(), 'logs/cue-lateness.log');
    const targets = [fakeTarget({ name: 'propresenter', label: 'ProPresenter' }), fakeTarget({ name: 'lights', label: 'Lights' })];
    const started = Date.now();
    const { play } = await armedRig(SONG, { playing: true, position: 8 }, targets, { latenessLog: { path } });

    await play(8.5, 16.5);
    await play(15.75, 32.25);
    await play(16.25, 48.5);

    const expected = [
      line('propresenter', 'Verse', 250),
      line('lights', 'Verse', 250),
      line('propresenter', 'Chorus', 125),
      line('lights', 'Chorus', 125),
      line('propresenter', 'End', 250),
      line('lights', 'End', 250),
    ];
    await vi.waitFor(async () => expect(withoutTime(await linesOf(path))).toEqual(expected));
    for (const { time } of await linesOf(path)) {
      expect(time).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      expect(Date.parse(time as string)).toBeGreaterThanOrEqual(started);
      expect(Date.parse(time as string)).toBeLessThanOrEqual(Date.now());
    }
  });

  it("carries the acted-on lateness for a target that reports it, and null for a cue it never acted on", async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const slides = fakeTarget({ name: 'slides', label: 'Slides', acknowledges: true });
    const lights = fakeTarget({ name: 'lights', label: 'Lights' });
    const { play } = await armedRig(SONG, { playing: true, position: 8 }, [slides, lights], { latenessLog: { path } });

    await play(8.5, 16.5);
    await rig!.advanceConnected(120);
    slides.act();
    // The slides never act on the Chorus, so its line comes, with null, when the End is handed over.
    await play(15.75, 32.25);
    await play(16.75, 49);
    // Nor on the End, so its line comes when the server closes.
    await closeRig();

    expect(withoutTime(await linesOf(path))).toEqual([
      line('lights', 'Verse', 250),
      line('slides', 'Verse', 250, 370),
      line('lights', 'Chorus', 125),
      line('slides', 'Chorus', 125),
      line('lights', 'End', 500),
      line('slides', 'End', 500),
    ]);
  });

  it('writes the line of a cue a target never acted on when the target goes offline', async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const slides = fakeTarget({ name: 'slides', label: 'Slides', acknowledges: true });
    const { play } = await armedRig(SONG, { playing: true, position: 8 }, [slides], { latenessLog: { path } });

    await play(8.5, 16.5);
    expect(await linesOf(path)).toEqual([]);
    slides.goOffline();

    await vi.waitFor(async () => expect(withoutTime(await linesOf(path))).toEqual([line('slides', 'Verse', 250)]));
  });

  it('gets one line for each Fire again, armed or not, with no lateness and the reason, and the row keeps its lateness', async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const targets = [fakeTarget({ name: 'armed', label: 'Armed' }), fakeTarget({ name: 'disarmed', label: 'Disarmed' })];
    const { lateness, next, producer, play } = await armedRig(SONG, { playing: true, position: 8 }, targets, { latenessLog: { path } });
    const seen = next((snapshot) => snapshot.connections.find((row) => row.name === 'disarmed')!.arm === 'disarmed');
    producer.send({ kind: 'disarm', target: 'disarmed' });
    await seen;
    await play(8.5, 16.5);
    await vi.waitFor(async () => expect(await linesOf(path)).toHaveLength(1));

    // Fire again twice on the armed target and once on the disarmed one, a beat on in the Verse.
    await play(1, 17.5);
    for (const name of ['armed', 'disarmed', 'armed']) producer.send({ kind: 'fire-again', target: name });
    await producer.flush();

    const fired = (target: string) => ({ ...line(target, 'Verse', 0), cause: 'fire-again', lateMs: null, unmeasured: 'fire-again' });
    const expected = [line('armed', 'Verse', 250), fired('armed'), fired('disarmed'), fired('armed')];
    await vi.waitFor(async () => expect(withoutTime(await linesOf(path))).toEqual(expected));
    expect(lateness('armed')).toEqual({ last: 250, median: 250, acted: null, actedMedian: null });
    expect(lateness('disarmed')).toEqual(NOT_MEASURED);
  });

  it('settles the line of a cue an acknowledging target has not acted on before the line of a Fire again', async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    const slides = fakeTarget({ name: 'slides', label: 'Slides', acknowledges: true });
    const { producer, play } = await armedRig(SONG, { playing: true, position: 8 }, [slides], { latenessLog: { path } });

    await play(8.5, 16.5);
    producer.send({ kind: 'fire-again', target: 'slides' });
    await producer.flush();
    // The slides act after the Fire again, on the cue it handed them, which counts for nothing.
    slides.act();

    const expected = [line('slides', 'Verse', 250), { ...line('slides', 'Verse', 0), cause: 'fire-again', lateMs: null, unmeasured: 'fire-again' }];
    await vi.waitFor(async () => expect(withoutTime(await linesOf(path))).toEqual(expected));
    expect((await linesOf(path))[0]).toHaveProperty('actedMs', null);
  });

  it('moves the file to .1 before a line would take it past its size, and starts a new file with that line', async () => {
    const path = join(await newLogDir(), 'cue-lateness.log');
    // Each line is about 150 bytes, so two fit and a third does not.
    const { play } = await armedRig(SONG, { playing: true, position: 8 }, undefined, { latenessLog: { path, maxBytes: 400 } });

    await play(8.5, 16.5);
    await play(15.75, 32.25);
    await vi.waitFor(async () => expect(await linesOf(path)).toHaveLength(2));
    await play(16.25, 48.5);

    await vi.waitFor(async () => expect(withoutTime(await linesOf(path))).toEqual([line('propresenter', 'End', 250)]));
    expect(withoutTime(await linesOf(`${path}.1`))).toEqual([line('propresenter', 'Verse', 250), line('propresenter', 'Chorus', 125)]);
    expect((await readFile(`${path}.1`, 'utf8')).endsWith('\n')).toBe(true);
  });
});
