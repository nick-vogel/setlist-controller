// The pco-charts skill's tool. It finds the plan by readPlan and writes by writeArrangement, so the plan reader stays
// the one module that talks to Planning Center. A write waits for a backup of every arrangement of the plan, and of the
// one it writes when the plan does not link it, exactly as Planning Center holds each and with its ids, so restore puts
// an arrangement back as it was, wherever the plan points now.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { APP_SUPPORT } from '../../../src/server/app-support.ts';
import { sameName } from '../../../src/set-builder/name-rule.ts';
import { connect, readArrangement, readPlan, writeArrangement, type ArrangementChange, type ArrangementHeld, type ArrangementIds, type PlanArrangement } from '../../../src/set-builder/plan-reader.ts';
import { defaultSetDate, isDate } from '../../../src/set-builder/set-date.ts';
import { listed } from '../../../src/set-builder/song-cues.ts';

const USAGE = `Usage, from the repo root:
  node .claude/skills/pco-charts/pco-charts.ts show [plan options]
  node .claude/skills/pco-charts/pco-charts.ts chart "<plan song title>" <chart file> <key> [plan options]
  node .claude/skills/pco-charts/pco-charts.ts order "<plan song title>" <section> ... [plan options]
  node .claude/skills/pco-charts/pco-charts.ts restore <backup file> "<song title>" [<arrangement id>]
The plan options are the build's: --date YYYY-MM-DD (the coming Sunday by default), --service-type <name or id>
(Service by default) and --plan-id <id>. restore takes the backup's own, and, when the backup holds the song more than
once, an arrangement id.`;

// A backup: the plan it was saved from, and each song's arrangement, by its ids, as Planning Center held it.
type Backup = { date: string; serviceType: string; planId?: string; songs: (PlanArrangement & { title: string })[] };

const { values, positionals } = (() => {
  try {
    return parseArgs({ allowPositionals: true, options: { date: { type: 'string' }, 'service-type': { type: 'string' }, 'plan-id': { type: 'string' } } });
  } catch (error) {
    return usage(oneLine(error));
  }
})();
const [command = '', ...rest] = positionals;
const arity = { show: rest.length === 0, chart: rest.length === 3, order: rest.length >= 2, restore: rest.length === 2 || rest.length === 3 };
if (!Object.hasOwn(arity, command) || !arity[command as keyof typeof arity]) usage(`"${positionals.join(' ')}" is no command this tool takes.`);
if (command === 'restore' && Object.keys(values).length > 0) usage('restore takes the plan options of its backup, and no others.');
if (values.date !== undefined && !isDate(values.date)) usage(`--date must be a real date written YYYY-MM-DD, not ${values.date}.`);
if (values['plan-id']?.trim() === '') usage("--plan-id names no plan. Give it the plan's id: --plan-id <id>.");
if (command === 'chart' && rest[2]?.trim() === '') usage('chart needs a key, such as G or Bb.');
if (command === 'order' && rest.slice(1).some((section) => section.trim() === '')) usage('order takes section names, not blank text.');
if (command === 'restore' && rest[2]?.trim() === '') usage('restore takes an arrangement id, not blank text.');

const [first = '', second = '', ...more] = rest;
const backup = command === 'restore' ? await read(first) : undefined;
const plan: Omit<Backup, 'songs'> = backup
  ? { date: backup.date, serviceType: backup.serviceType, ...(backup.planId === undefined ? {} : { planId: backup.planId }) }
  : { date: values.date ?? defaultSetDate(new Date()), serviceType: values['service-type'] ?? 'Service', ...(values['plan-id'] === undefined ? {} : { planId: values['plan-id'] }) };
const connected = await connect(process.env, process.cwd());
if (!connected.ok) fail(connected.problem);
const { connection } = connected;
// restore reads no plan: it writes the arrangement its backup names, which a plan since emptied or deleted still has.
const reading = backup === undefined ? await readPlan({ ...connection, ...plan }) : undefined;
if (reading?.ok === false) fail(reading.problems.join('\n'));
const { id: planId = plan.planId, songs = [] } = reading?.plan ?? {};

if (command === 'show') {
  for (const { title, arrangement } of songs) {
    if (arrangement === undefined) {
      console.log(`${title} | no arrangement`);
      continue;
    }
    const { chord_chart: chart, chord_chart_key: key, sequence } = arrangement.held;
    console.log(`${title} | key ${key?.trim() || 'none'} | chart ${(chart ?? '').length} characters\n  order: ${sequence.length > 0 ? sequence.join(', ') : 'none'}`);
  }
} else {
  const { title, target, change } = await writeFor();
  const now = backup === undefined ? undefined : await readArrangement({ ...connection, ids: target });
  if (now?.ok === false) fail(`Nothing was written: ${now.problem}`);
  const saving = now === undefined
    ? songs.flatMap(({ title: each, arrangement }) => (arrangement === undefined ? [] : [{ title: each, ...arrangement }]))
    : [{ title, songId: target.songId, arrangementId: target.arrangementId, held: now.held }];
  const saved = await save(saving).catch((error: unknown) => fail(`Nothing was written: the backup could not be saved, ${oneLine(error)}.`));
  console.log(`Saved what the plan's arrangements held: ${saved}`);
  const result = await writeArrangement({ ...connection, ids: target, change });
  if (!result.ok) fail(result.problem);
  const kept = keeps(result.held, change);
  const { chord_chart_key: key, sequence } = result.held;
  console.log(`${title}: ${kept ? 'kept' : 'NOT kept'} | key ${key?.trim() || 'none'} | order ${sequence.join(', ') || 'none'}`);
  if (!kept) process.exitCode = 1;
}

// The song a write names, the arrangement it writes and what it sends: the plan song's arrangement for chart and order,
// and the backup's own for restore.
async function writeFor(): Promise<{ title: string; target: PlanArrangement; change: ArrangementChange }> {
  if (backup !== undefined) {
    const titled = backup.songs.filter((each) => sameName(each.title, second));
    const [named = ''] = more;
    const matches = more.length === 0 ? titled : titled.filter(({ arrangementId }) => arrangementId === named);
    const [was] = matches;
    if (was === undefined) fail(more.length === 0 || titled.length === 0 ? `Nothing was written: ${first} holds no song "${second}".` : `Nothing was written: ${first} holds no arrangement ${named} for "${titled[0]?.title}".`);
    const ids = arrangementsOf(matches);
    if (ids.length > 1) fail(`Nothing was written: ${first} has "${was.title}" ${matches.length} times, with the arrangements ${listed(ids, 'and')}. Name one after the title.`);
    return { title: was.title, target: was, change: was.held };
  }
  const matches = songs.filter((each) => sameName(each.title, first));
  const [song] = matches;
  if (song === undefined) fail(`The ${plan.date} plan has no song "${first}". Its songs are ${songs.map((each) => each.title).join(', ')}.`);
  const ids = arrangementsOf(matches.map(({ arrangement }) => arrangement));
  if (ids.length > 1) fail(`Nothing was written: the ${plan.date} plan has "${song.title}" ${matches.length} times, with the arrangements ${listed(ids, 'and')}.`);
  if (song.arrangement === undefined) fail(`"${song.title}" has no arrangement in the ${plan.date} plan, so there is nothing to write.`);
  if (command === 'order') return { title: song.title, target: song.arrangement, change: { sequence: [second, ...more] } };
  const chart = await readFile(second, 'utf8').catch((error: unknown) => fail(`Nothing was written: ${oneLine(error)}.`));
  return { title: song.title, target: song.arrangement, change: { chord_chart: chart, chord_chart_key: more[0] ?? null } };
}

function arrangementsOf(matches: (ArrangementIds | undefined)[]): string[] {
  return [...new Set(matches.map((each) => each?.arrangementId ?? 'none'))];
}

// A backup file this tool saved, every field checked, or the line that stops the restore.
async function read(file: string): Promise<Backup> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    return fail(`Nothing was written: ${file} cannot be read as a backup, ${oneLine(error)}.`);
  }
  return isBackup(parsed) ? parsed : fail(`Nothing was written: ${file} is no backup this tool saved.`);
}

function isBackup(value: unknown): value is Backup {
  const isText = (item: unknown) => typeof item === 'string';
  const isRecord = (item: unknown): item is Record<string, unknown> => typeof item === 'object' && item !== null;
  const isHeld = (held: unknown) =>
    isRecord(held) &&
    (held.chord_chart === null || isText(held.chord_chart)) &&
    (held.chord_chart_key === null || isText(held.chord_chart_key)) &&
    Array.isArray(held.sequence) &&
    held.sequence.every(isText);
  const isSong = (song: unknown) => isRecord(song) && isText(song.title) && isText(song.songId) && isText(song.arrangementId) && isHeld(song.held);
  return isRecord(value) && isText(value.date) && isText(value.serviceType) && (value.planId === undefined || isText(value.planId)) && Array.isArray(value.songs) && value.songs.every(isSong);
}

// Saves `songs` with the plan in a new file, named for the date, the moment and this process so no save replaces
// another, two runs at one moment included, and gives its path.
async function save(songs: Backup['songs']): Promise<string> {
  const folder = join(APP_SUPPORT, 'chart-backups');
  await mkdir(folder, { recursive: true });
  const file = join(folder, `${plan.date} ${new Date().toISOString().replaceAll(':', '-')} ${process.pid}.json`);
  const saved: Backup = { ...plan, ...(planId === undefined ? {} : { planId }), songs };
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

function oneLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s*\n\s*/g, ' ');
}

function usage(line: string): never {
  console.error(`${line}\n\n${USAGE}`);
  process.exit(2);
}

function fail(lines: string): never {
  console.error(lines);
  process.exit(1);
}
