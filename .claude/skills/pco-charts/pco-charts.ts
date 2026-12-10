// The pco-charts skill's tool. It finds the plan by readPlan and writes by writeArrangement, so the plan reader stays
// the one module that talks to Planning Center. A write waits for a backup of every arrangement of the plan, exactly as
// Planning Center holds it, so restore puts an arrangement back as it was.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { sameName } from '../../../src/set-builder/name-rule.ts';
import {
  API_BASE,
  readPlan,
  readToken,
  requestTimeoutMs,
  tokenFilePath,
  writeArrangement,
  type ArrangementChange,
  type ArrangementHeld,
  type PlanSong,
} from '../../../src/set-builder/plan-reader.ts';
import { defaultSetDate, isDate } from '../../../src/set-builder/set-date.ts';

const USAGE = `Usage, from the repo root:
  node .claude/skills/pco-charts/pco-charts.ts show [plan options]
  node .claude/skills/pco-charts/pco-charts.ts chart "<plan song title>" <chart file> <key> [plan options]
  node .claude/skills/pco-charts/pco-charts.ts order "<plan song title>" <section> ... [plan options]
  node .claude/skills/pco-charts/pco-charts.ts restore <backup file> "<plan song title>" [plan options]
The plan options are the build's: --date YYYY-MM-DD, --service-type <name or id> (Service by default) and --plan-id
<id>. The date is the coming Sunday by default, and for restore the backup's own date.`;

// A backup: the plan's date, and each song's arrangement as Planning Center held it.
type Backup = { date: string; songs: (ArrangementHeld & { title: string })[] };

const { values, positionals } = (() => {
  try {
    return parseArgs({ allowPositionals: true, options: { date: { type: 'string' }, 'service-type': { type: 'string' }, 'plan-id': { type: 'string' } } });
  } catch (error) {
    return usage(error instanceof Error ? error.message : String(error));
  }
})();
const [command = '', ...rest] = positionals;
const arity = { show: rest.length === 0, chart: rest.length === 3, order: rest.length >= 2, restore: rest.length === 2 };
if (!(command in arity) || !arity[command as keyof typeof arity]) usage(`"${positionals.join(' ')}" is no command this tool takes.`);
if (values.date !== undefined && !isDate(values.date)) usage(`--date must be a real date written YYYY-MM-DD, not ${values.date}.`);
if (values['plan-id']?.trim() === '') usage("--plan-id names no plan. Give it the plan's id: --plan-id <id>.");

const [first = '', second = '', ...more] = rest;
const backup = command === 'restore' ? await read(first) : undefined;
const date = values.date ?? backup?.date ?? defaultSetDate(new Date());
const tokenFile = tokenFilePath(process.env.PCO_ENV, process.cwd());
const token = await readToken(tokenFile);
if (!token.ok) fail(token.problem);
const connection = { apiBase: process.env.PCO_API_BASE ?? API_BASE, authorization: token.authorization, tokenFile, timeoutMs: requestTimeoutMs(process.env) };
const reading = await readPlan({ ...connection, serviceType: values['service-type'] ?? 'Service', planId: values['plan-id'], date });
if (!reading.ok) fail(reading.problems.join('\n'));
const { songs } = reading.plan;

if (command === 'show') {
  for (const { title, arrangement } of songs) {
    if (arrangement === undefined) {
      console.log(`${title} | no arrangement`);
      continue;
    }
    const { chord_chart: chart, chord_chart_key: key, sequence } = arrangement.held;
    console.log(`${title} | key ${key ?? 'none'} | chart ${(chart ?? '').length} characters\n  order: ${sequence.length > 0 ? sequence.join(', ') : 'none'}`);
  }
} else {
  const title = command === 'restore' ? second : first;
  const song = songs.find((each) => sameName(each.title, title));
  if (song === undefined) fail(`The ${date} plan has no song "${title}". Its songs are ${songs.map((each) => each.title).join(', ')}.`);
  if (song.arrangement === undefined) fail(`"${song.title}" has no arrangement in the ${date} plan, so there is nothing to write.`);
  const change = await changeFor(song);
  const saved = await save(songs).catch((error: unknown) => fail(`Nothing was written: the backup could not be saved, ${messageOf(error)}.`));
  console.log(`Saved what the plan's arrangements held: ${saved}`);
  const result = await writeArrangement({ ...connection, ids: song.arrangement, change });
  if (!result.ok) fail(result.problem);
  const kept = keeps(result.held, change);
  const { chord_chart_key: key, sequence } = result.held;
  console.log(`${song.title}: ${kept ? 'kept' : 'NOT kept'} | key ${key ?? 'none'} | order ${sequence.join(', ') || 'none'}`);
  if (!kept) process.exitCode = 1;
}

// What the command writes: the chart file's text and key, the order named, or the backup's arrangement for the song.
async function changeFor(song: PlanSong): Promise<ArrangementChange> {
  if (command === 'chart') {
    const chart = await readFile(second, 'utf8').catch((error: unknown) => fail(`Nothing was written: ${messageOf(error)}.`));
    return { chord_chart: chart, chord_chart_key: more[0] ?? null };
  }
  if (command === 'order') return { sequence: [second, ...more] };
  const was = backup?.songs.find((each) => sameName(each.title, song.title));
  if (was === undefined) fail(`Nothing was written: ${first} holds no song "${song.title}".`);
  return { chord_chart: was.chord_chart, chord_chart_key: was.chord_chart_key, sequence: was.sequence };
}

// A backup file, or the line that stops the restore.
async function read(file: string): Promise<Backup> {
  try {
    const backup = JSON.parse(await readFile(file, 'utf8')) as Partial<Backup>;
    if (typeof backup.date === 'string' && Array.isArray(backup.songs)) return { date: backup.date, songs: backup.songs };
  } catch (error) {
    fail(`Nothing was written: ${file} cannot be read as a backup, ${messageOf(error)}.`);
  }
  return fail(`Nothing was written: ${file} is no backup this tool saved.`);
}

// Saves every song's arrangement in a new file, named for the date and the moment so no save replaces another, and gives
// its path.
async function save(all: PlanSong[]): Promise<string> {
  const folder = join(homedir(), 'Library/Application Support/setlist-controller/chart-backups');
  await mkdir(folder, { recursive: true });
  const file = join(folder, `${date} ${new Date().toISOString().replaceAll(':', '-')}.json`);
  const saved: Backup = { date, songs: all.flatMap(({ title, arrangement }) => (arrangement === undefined ? [] : [{ title, ...arrangement.held }])) };
  await writeFile(file, JSON.stringify(saved, null, 2), { flag: 'wx' });
  return file;
}

// Whether the arrangement Planning Center answers with holds what was sent. A chart's text compares trimmed, as readPlan
// reads it, so an empty text is none.
function keeps(held: ArrangementHeld, change: ArrangementChange): boolean {
  return (
    (change.chord_chart === undefined || (change.chord_chart?.trim() || null) === (held.chord_chart?.trim() || null)) &&
    (change.chord_chart_key === undefined || change.chord_chart_key === held.chord_chart_key) &&
    (change.sequence === undefined || JSON.stringify(change.sequence) === JSON.stringify(held.sequence))
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function usage(line: string): never {
  console.error(`${line}\n\n${USAGE}`);
  process.exit(2);
}

function fail(lines: string): never {
  console.error(lines);
  process.exit(1);
}
