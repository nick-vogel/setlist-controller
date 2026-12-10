// The pco-charts skill's one tool: reads and writes the chord chart, chart key and sequence of the arrangements a
// date's plan uses, in Planning Center Services. It reads the token as the build does (plan-reader.ts), from the file
// the install writes out of the SOPS file. Every write first saves what each of the plan's arrangements holds, and then
// reads the arrangement back and says whether Planning Center kept what it was sent.
//
//   node .claude/skills/pco-charts/pco-charts.ts <YYYY-MM-DD> show
//   node .claude/skills/pco-charts/pco-charts.ts <YYYY-MM-DD> chart "<plan song title>" <chart file> <key>
//   node .claude/skills/pco-charts/pco-charts.ts <YYYY-MM-DD> order "<plan song title>" <section> <section> ...
//
// The write is a PATCH of /songs/<song>/arrangements/<arrangement>, whose assignable attributes include chord_chart,
// chord_chart_key and sequence (Planning Center's OpenAPI spec, services/v2/open_api/2018-11-01). The plan item's own
// arrangement path answers 404.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { API_BASE, readToken, tokenFilePath, USER_AGENT } from '../../../src/set-builder/plan-reader.ts';

type Link = { id: string } | null | undefined;
type ApiRecord = { type: string; id: string; attributes: Record<string, unknown>; relationships?: Record<string, { data?: Link }> };
type ApiDocument = { data: ApiRecord[]; included?: ApiRecord[] };
type Arrangement = { chord_chart?: string | null; chord_chart_key?: string | null; sequence?: string[]; has_chords?: boolean };
type PlanSong = { title: string; songId: string; arrangementId: string; arrangement: string; before: Arrangement };

const BACKUPS = join(homedir(), 'Library/Application Support/setlist-controller/chart-backups');
const SERVICE_TYPE = 'Service';
const USAGE = 'Usage: pco-charts.ts <YYYY-MM-DD> show | chart "<title>" <chart file> <key> | order "<title>" <section> ...';

const [date = '', command = '', ...rest] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !['show', 'chart', 'order'].includes(command)) fail(USAGE);

const token = await readToken(tokenFilePath(process.env.PCO_ENV, process.cwd()));
if (!token.ok) fail(token.problem);
const headers = { Authorization: token.authorization, Accept: 'application/json', 'User-Agent': USER_AGENT };

const songs = await planSongs();
if (command === 'show') {
  for (const song of songs) {
    const { chord_chart: chart, chord_chart_key: key, sequence } = song.before;
    console.log(`${song.title} | arrangement ${song.arrangement} | key ${key ?? 'none'} | chart ${(chart ?? '').length} characters`);
    console.log(`  order: ${sequence?.length ? sequence.join(', ') : 'none'}`);
  }
} else {
  const [title = '', ...values] = rest;
  const song = songs.find((each) => each.title.toLowerCase() === title.toLowerCase());
  if (song === undefined) fail(`The ${date} plan has no song "${title}". Its songs are ${songs.map((each) => each.title).join(', ')}.`);
  let sent: Arrangement;
  if (command === 'chart') {
    const [file, key] = values;
    if (file === undefined || key === undefined || values.length !== 2) fail(USAGE);
    sent = { chord_chart: await readFile(file, 'utf8'), chord_chart_key: key };
  } else {
    if (values.length === 0) fail(USAGE);
    sent = { sequence: values };
  }
  console.log(`Saved what the plan's arrangements held before: ${await backup(songs)}`);
  const back = await patch(song, sent);
  const kept =
    sent.sequence !== undefined
      ? JSON.stringify(back.sequence) === JSON.stringify(sent.sequence)
      : back.chord_chart?.trim() === sent.chord_chart?.trim() && back.chord_chart_key === sent.chord_chart_key;
  console.log(`${song.title}: ${kept ? 'kept' : 'NOT kept'} | key ${back.chord_chart_key ?? 'none'} | has chords ${back.has_chords} | order ${back.sequence?.join(', ') || 'none'}`);
  if (!kept) process.exitCode = 1;
}

function fail(line: string): never {
  console.error(line);
  process.exit(1);
}

async function get(path: string): Promise<ApiDocument> {
  const answer = await fetch(API_BASE + path, { headers, signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) fail(`Planning Center answered ${answer.status} to ${path.split('?')[0]}.`);
  return (await answer.json()) as ApiDocument;
}

// The plan's songs on the date, each with its arrangement as it stands now.
async function planSongs(): Promise<PlanSong[]> {
  const types = await get('/service_types?per_page=100');
  const type = types.data.find((each) => each.attributes.name === SERVICE_TYPE);
  if (type === undefined) fail(`Planning Center has no service type "${SERVICE_TYPE}".`);
  const onDate = (each: ApiRecord) => String(each.attributes.sort_date).startsWith(date);
  let plan = (await get(`/service_types/${type.id}/plans?filter=future&order=sort_date&per_page=50`)).data.find(onDate);
  plan ??= (await get(`/service_types/${type.id}/plans?filter=past&order=-sort_date&per_page=50`)).data.find(onDate);
  if (plan === undefined) fail(`"${SERVICE_TYPE}" has no plan on ${date} in Planning Center.`);
  const items = await get(`/service_types/${type.id}/plans/${plan.id}/items?include=song,arrangement&per_page=100`);
  return items.data
    .filter((item) => item.attributes.item_type === 'song')
    .flatMap((item) => {
      const songId = item.relationships?.song?.data?.id;
      const arrangementId = item.relationships?.arrangement?.data?.id;
      const arrangement = items.included?.find((each) => each.type === 'Arrangement' && each.id === arrangementId);
      if (songId === undefined || arrangement === undefined) {
        console.error(`${String(item.attributes.title)} has no song or no arrangement in the plan, so it is left out.`);
        return [];
      }
      return [{ title: String(item.attributes.title), songId, arrangementId: arrangement.id, arrangement: String(arrangement.attributes.name), before: arrangement.attributes as Arrangement }];
    });
}

// Saves each song's chord chart, chart key and sequence as they stand, in a new file, and gives its path.
async function backup(all: PlanSong[]): Promise<string> {
  await mkdir(BACKUPS, { recursive: true });
  const file = join(BACKUPS, `${date} ${new Date().toISOString().replaceAll(':', '-')}.json`);
  const saved = all.map(({ title, songId, arrangementId, arrangement, before }) => ({
    title,
    songId,
    arrangementId,
    arrangement,
    chordChart: before.chord_chart ?? null,
    chordChartKey: before.chord_chart_key ?? null,
    sequence: before.sequence ?? [],
  }));
  await writeFile(file, JSON.stringify({ date, songs: saved }, null, 2));
  return file;
}

async function patch(song: PlanSong, attributes: Arrangement): Promise<Arrangement> {
  const path = `/songs/${song.songId}/arrangements/${song.arrangementId}`;
  const answer = await fetch(API_BASE + path, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: { type: 'Arrangement', attributes } }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!answer.ok) fail(`Planning Center answered ${answer.status} to PATCH ${path}.`);
  return ((await answer.json()) as { data: ApiRecord }).data.attributes as Arrangement;
}
