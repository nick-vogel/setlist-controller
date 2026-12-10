// The pco-charts skill's tool. It finds the plan by readPlan, as the build does, and writes an arrangement's chord chart,
// chart key or order by writeArrangement, so the plan reader stays the one module that talks to Planning Center. Before
// a write it saves what every arrangement of the plan holds, in a new file, and a failed save stops the write. After
// the write it compares what Planning Center answers with what it sent, and exits 1 when they differ.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { sameName } from '../../../src/set-builder/name-rule.ts';
import {
  API_BASE,
  readPlan,
  readToken,
  tokenFilePath,
  writeArrangement,
  type ArrangementChange,
  type ArrangementChart,
  type PlanSong,
} from '../../../src/set-builder/plan-reader.ts';
import { defaultSetDate } from '../../../src/set-builder/set-date.ts';

const USAGE = `Usage, from the repo root:
  node .claude/skills/pco-charts/pco-charts.ts show [plan options]
  node .claude/skills/pco-charts/pco-charts.ts chart "<plan song title>" <chart file> <key> [plan options]
  node .claude/skills/pco-charts/pco-charts.ts order "<plan song title>" <section> ... [plan options]
  node .claude/skills/pco-charts/pco-charts.ts restore <backup file> "<plan song title>" [plan options]
The plan options are the build's: --date YYYY-MM-DD (the coming Sunday by default), --service-type <name or id>
(Service by default) and --plan-id <id>.`;

// One song of a backup, as the save writes it and restore reads it.
type SavedSong = { title: string; chordChart: string | null; chordChartKey: string | null; sequence: string[] };

const { values, positionals } = (() => {
  try {
    return parseArgs({ allowPositionals: true, options: { date: { type: 'string' }, 'service-type': { type: 'string' }, 'plan-id': { type: 'string' } } });
  } catch (error) {
    return usage(error instanceof Error ? error.message : String(error));
  }
})();
const [command = '', ...rest] = positionals;
const date = values.date ?? defaultSetDate(new Date());
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) usage(`--date must be written YYYY-MM-DD, not ${date}.`);
const arity = { show: rest.length === 0, chart: rest.length === 3, order: rest.length >= 2, restore: rest.length === 2 };
if (!(command in arity) || !arity[command as keyof typeof arity]) usage(`"${positionals.join(' ')}" is no command this tool takes.`);

const tokenFile = tokenFilePath(process.env.PCO_ENV, process.cwd());
const token = await readToken(tokenFile);
if (!token.ok) fail(token.problem);
const value = Number(process.env.PCO_TIMEOUT_MS);
const connection = { apiBase: process.env.PCO_API_BASE ?? API_BASE, authorization: token.authorization, tokenFile, timeoutMs: Number.isFinite(value) && value > 0 ? value : 15_000 };
const reading = await readPlan({ ...connection, serviceType: values['service-type'] ?? 'Service', planId: values['plan-id'], date });
if (!reading.ok) fail(reading.problems.join('\n'));
const { songs } = reading.plan;

if (command === 'show') {
  for (const song of songs) {
    console.log(`${song.title} | key ${song.chartKey ?? 'none'} | chart ${(song.chartText ?? '').length} characters`);
    console.log(`  order: ${song.order.length > 0 ? song.order.join(', ') : 'none'}`);
  }
} else {
  const [first = '', second = '', ...more] = rest;
  const title = command === 'restore' ? second : first;
  const song = songs.find((each) => sameName(each.title, title));
  if (song === undefined) fail(`The ${date} plan has no song "${title}". Its songs are ${songs.map((each) => each.title).join(', ')}.`);
  if (song.arrangement === undefined) fail(`"${song.title}" has no arrangement in the ${date} plan, so there is nothing to write.`);
  const change = await changeFor(song, first, second, more).catch((error: unknown) => fail(`Nothing was written: ${error instanceof Error ? error.message : String(error)}.`));
  const saved = await save(songs).catch((error: unknown) => fail(`Nothing was written: the backup could not be saved, ${error instanceof Error ? error.message : String(error)}.`));
  console.log(`Saved what the plan's arrangements held: ${saved}`);
  const result = await writeArrangement({ ...connection, ids: song.arrangement, change });
  if (!result.ok) fail(result.problem);
  const kept = keeps(result.written, change);
  console.log(`${song.title}: ${kept ? 'kept' : 'NOT kept'} | key ${result.written.chartKey ?? 'none'} | order ${result.written.order.join(', ') || 'none'}`);
  if (!kept) process.exitCode = 1;
}

// What the command writes: the chart file's text and key, the order named, or what the backup saved for the song.
async function changeFor(target: PlanSong, first: string, second: string, more: string[]): Promise<ArrangementChange> {
  if (command === 'chart') return { chord_chart: await readFile(second, 'utf8'), chord_chart_key: more[0] ?? null };
  if (command === 'order') return { sequence: [second, ...more] };
  const backup = JSON.parse(await readFile(first, 'utf8')) as { songs?: SavedSong[] };
  const was = backup.songs?.find((each) => sameName(each.title, target.title));
  if (was === undefined) fail(`${first} holds no song "${target.title}".`);
  return { chord_chart: was.chordChart, chord_chart_key: was.chordChartKey, sequence: was.sequence };
}

// Saves each song's chart, key and order as readPlan read them, in a new file named for the date and the moment, and
// gives its path.
async function save(all: PlanSong[]): Promise<string> {
  const folder = join(homedir(), 'Library/Application Support/setlist-controller/chart-backups');
  await mkdir(folder, { recursive: true });
  const file = join(folder, `${date} ${new Date().toISOString().replaceAll(':', '-')}.json`);
  const saved: SavedSong[] = all.map((each) => ({ title: each.title, chordChart: each.chartText ?? null, chordChartKey: each.chartKey ?? null, sequence: each.order }));
  await writeFile(file, JSON.stringify({ date, songs: saved }, null, 2), { flag: 'wx' });
  return file;
}

// Whether Planning Center's answer holds what was sent, each text compared trimmed, as readPlan reads it.
function keeps(written: ArrangementChart, change: ArrangementChange): boolean {
  const same = (sent: string | null | undefined, got: string | undefined) => (sent?.trim() || undefined) === got;
  const chart = !('chord_chart' in change) || same(change.chord_chart, written.chartText);
  const key = !('chord_chart_key' in change) || same(change.chord_chart_key, written.chartKey);
  const order = change.sequence === undefined || JSON.stringify(change.sequence.map((name) => name.trim())) === JSON.stringify(written.order);
  return chart && key && order;
}

function usage(line: string): never {
  console.error(`${line}\n\n${USAGE}`);
  process.exit(2);
}

function fail(lines: string): never {
  console.error(lines);
  process.exit(1);
}
