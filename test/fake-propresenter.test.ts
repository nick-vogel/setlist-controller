import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeProPresenter, type FakeProPresenter } from './fake-propresenter.ts';

// Wire-conformance checks for the fake ProPresenter against recorded captures in test/fixtures/propresenter/.

const FIXTURES = resolve(import.meta.dirname, 'fixtures/propresenter');
type Command = { label: string; path: string; status: number };
const COMMANDS = JSON.parse(readFileSync(resolve(FIXTURES, 'commands-2026-11-02.json'), 'utf8')) as Command[];
type Frame = { url: string; data: unknown };
const CHUNKS = (JSON.parse(readFileSync(resolve(FIXTURES, 'stream-status-updates-2026-11-02.json'), 'utf8')) as { chunks: { t: number; frame: Frame }[] }).chunks;

const ANCIENT_GATES = '5A606BC5-9279-4509-983E-88092AE567F0';
const THERE_IS_FREEDOM = '894B40A0-42FE-411E-B915-F1919C6DA33E';
const HOUSE_OF_THE_LORD = 'E7B9D242-CF4D-40B2-A570-BA1AB638C967';
const NEXT = '/v1/presentation/active/next/trigger';
const CLEAR = '/v1/clear/layer/slide';
const indexTrigger = (uuid: string, index: number | string) => `/v1/presentation/${uuid}/${index}/trigger`;

let pro: FakeProPresenter | undefined;

afterEach(async () => {
  await pro?.close();
  pro = undefined;
});

const get = async (path: string) => {
  const response = await fetch(`http://127.0.0.1:${pro!.port}${path}`);
  const text = await response.text();
  return { status: response.status, body: text === '' ? undefined : (JSON.parse(text) as unknown) };
};

const texts = (data: unknown) => {
  const { current, next } = data as { current: { text: string } | null; next: { text: string } | null };
  return { current: current?.text ?? null, next: next?.text ?? null };
};

const recordedSlide = (t: number) => texts(CHUNKS.find((chunk) => chunk.t === t && chunk.frame.url === 'status/slide')!.frame.data);

const openStream = async (asked: string[]) => {
  const response = await fetch(`http://127.0.0.1:${pro!.port}/v1/status/updates`, { method: 'POST', body: JSON.stringify(asked) });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      text += decoder.decode(value, { stream: true });
    }
  })().catch(() => {});
  await pro!.streaming();
  return {
    frames: () =>
      text
        .split('\r\n\r\n')
        .slice(0, -1)
        .map((chunk) => JSON.parse(chunk) as Frame),
    async close() {
      await reader.cancel();
      await reading;
    },
  };
};

describe('fake ProPresenter wire conformance against recorded captures', () => {
  it('answers recorded index triggers, next, and clear with the recorded status codes (2026-11-02)', async () => {
    pro = await startFakeProPresenter();
    const replayed = COMMANDS.filter(({ path }) => /\/-?\d+\/trigger$/.test(path) || path === NEXT || path === CLEAR);
    expect(replayed.length).toBeGreaterThan(10);

    const answered: { label: string; status: number }[] = [];
    for (const { label, path } of replayed) {
      answered.push({ label, status: (await get(path.replace(THERE_IS_FREEDOM, HOUSE_OF_THE_LORD))).status });
    }

    expect(answered).toEqual(replayed.map(({ label, status }) => ({ label, status })));
  });

  it('tracks live slide and next slide to match recorded status/slide frames (2026-11-02)', async () => {
    pro = await startFakeProPresenter();

    for (const [uuid, index, t] of [
      [ANCIENT_GATES, 1, 4635],
      [ANCIENT_GATES, 2, 5884],
    ] as const) {
      expect((await get(indexTrigger(uuid, index))).status).toBe(204);
      const live = await get('/v1/status/slide');
      expect(live.status).toBe(200);
      expect(texts(live.body)).toEqual(recordedSlide(t));
    }
    expect((await get(indexTrigger(ANCIENT_GATES, 57))).status).toBe(204);
    expect(await get('/v1/status/slide')).toEqual({ status: 204, body: undefined });
  });

  it('matches the 2026-11-10 opening stream frames and live slide read', async () => {
    const recordedCommands = JSON.parse(readFileSync(resolve(FIXTURES, 'commands-2026-11-10.json'), 'utf8')) as (Command & { body: unknown })[];
    const opened = JSON.parse(readFileSync(resolve(FIXTURES, 'stream-status-updates-2026-11-10.json'), 'utf8')) as { request: string[]; chunks: { t: number; frame: Frame }[] };
    const holyForever = '27B59282-5C91-478D-B677-23BE463959BB';
    const recordedRead = recordedCommands.find(({ label }) => label === 'status/slide with Holy Forever Verse 1 slide 2 showing')!;
    const recordedOpen = opened.chunks.filter(({ t }) => t <= 166).map(({ frame }) => frame);

    pro = await startFakeProPresenter();
    expect((await get(indexTrigger(holyForever, 2))).status).toBe(204);

    const stream = await openStream(opened.request);
    await stream.close();
    const frames = stream.frames();
    expect(frames.map(({ url }) => url)).toEqual(recordedOpen.map(({ url }) => url));
    expect(texts(frames[2]!.data)).toEqual(texts(recordedOpen[2]!.data));

    const read = await get('/v1/status/slide');
    expect(read.status).toBe(recordedRead.status);
    expect(texts(read.body)).toEqual(texts(recordedRead.body));
  });

  it('serves the recorded library list and 2026-11-12 session playlists, presentations, and PNG thumbnails', async () => {
    const session = resolve(FIXTURES, '2026-11-12');
    const recorded = (file: string) => JSON.parse(readFileSync(resolve(session, file), 'utf8')) as { path: string; status: number; body?: unknown; body_file?: string; body_bytes?: number };
    const november15 = '5B02A251-921A-440A-A0C6-9FA5FF8C1A1A';
    const grace = '3CE373C7-68E1-49F7-AADF-670D1712E759';

    pro = await startFakeProPresenter();
    expect((await get('/v1/libraries')).status).toBe(200);
    expect((await get('/v1/library/Default')).status).toBe(200);

    pro.serveNovember12();
    const playlist = recorded(`v1_playlist_${november15}.json`);
    expect(await get(playlist.path)).toEqual({ status: playlist.status, body: playlist.body });

    const thumb = recorded(`v1_presentation_${grace}_thumbnail_0.json`);
    const response = await fetch(`http://127.0.0.1:${pro.port}${thumb.path}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(bytes.equals(readFileSync(resolve(session, thumb.body_file!)))).toBe(true);
  });
});

describe('waiting for the adapter', () => {
  it('idle() waits for the answer to a request still on its way when the machine stalls', async () => {
    pro = await startFakeProPresenter();
    let read = false;
    void get('/version').then(() => (read = true));
    // Holds the process, as a loaded machine does, so every timer comes due before a socket is read again.
    setImmediate(() => {
      const end = performance.now() + 100;
      while (performance.now() < end);
    });

    await pro.idle();

    expect(read).toBe(true);
  });
});
