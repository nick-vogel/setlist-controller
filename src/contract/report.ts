import {
  CLIP_STARTS_ON_BAR_LINE,
  CONTINUE_IGNORES_SET,
  FIRE_REPLACES_STOP,
  LOCATORS,
  PARKED_PLAYS_FROM_BAR,
  PLAYHEAD_AFTER_STOP,
  PLAYS_FROM_LOCATOR,
  PLAYS_FROM_SET_TIME,
  PLAYS_FROM_SET_TIME_AFTER_JUMP,
  PLAYS_FROM_SET_TIME_IN_JUMP_TICK,
  RENAME_IN_PLACE,
  RENAME_RESTORES,
  RESUMES_AT_STOP_POINT,
  SECOND_JUMP_REPLACES,
  SET_LEAVES_LOOP_ON,
  SET_REPORTED,
  START_IGNORES_SET,
  STOP_LETS_CLIP_PLAY_ON,
  STOP_TAKES_BACK_WAITING_CLIP,
  type RunRecord,
  type Value,
} from './run.ts';
import { isTestSet, locatorLine, TEST_SET, TEST_SET_SIGNATURE, TEST_SET_TEMPO, TEST_SET_TRACKS, trackLine } from './test-set.ts';

// The two outputs of one run: the comparison file, which compare mode diffs, and the readable report.

export const FORMAT = 1;

export type ComparisonFile = {
  format: number;
  target: RunRecord['target'];
  ranAt: string;
  version: string;
  aborted?: string;
  // Only this part is compared. Every value in it is timing-independent by construction.
  steps: Record<string, Record<string, Value>>;
};

export function toComparisonFile(run: RunRecord): ComparisonFile {
  return {
    format: FORMAT,
    target: run.target,
    ranAt: run.ranAt,
    version: run.version,
    ...(run.aborted !== undefined && { aborted: run.aborted }),
    steps: Object.fromEntries(run.steps.map((step) => [step.name, step.observations])),
  };
}

// The behaviours the fake Live assumes and the hardware check confirms, by step and observation.
const BEHAVIOURS: { label: string; step: string; observation: string; fake: string }[] = [
  { label: 'A jump then start_playing plays from the locator', ...PLAYS_FROM_LOCATOR, fake: 'yes' },
  { label: 'A set current_song_time while stopped then start_playing plays from that beat', ...PLAYS_FROM_SET_TIME, fake: 'no' },
  {
    label: 'A jump while stopped, start_playing and set current_song_time in one tick play from that beat',
    ...PLAYS_FROM_SET_TIME_IN_JUMP_TICK,
    fake: 'yes',
  },
  {
    label: 'A jump while stopped, then start_playing and set current_song_time together once Live reports the jump, plays from that beat',
    ...PLAYS_FROM_SET_TIME_AFTER_JUMP,
    fake: 'yes',
  },
  { label: 'continue_playing after a stop and a jump resumes at the stop point', ...RESUMES_AT_STOP_POINT, fake: 'yes' },
  { label: 'A second quantized jump replaces a waiting one', ...SECOND_JUMP_REPLACES, fake: 'yes' },
  { label: 'A fired clip starts on the next bar line', ...CLIP_STARTS_ON_BAR_LINE, fake: 'yes' },
  { label: "A stop of the track's clips takes back a fired clip that waits for the bar line", ...STOP_TAKES_BACK_WAITING_CLIP, fake: 'yes' },
  { label: "A stop of the track's clips lets a playing clip play on to the bar line", ...STOP_LETS_CLIP_PLAY_ON, fake: 'yes' },
  { label: "A clip fired after a stop of the track's clips starts on the bar line", ...FIRE_REPLACES_STOP, fake: 'yes' },
  { label: 'Where Live leaves the playhead after stop_playing', ...PLAYHEAD_AFTER_STOP, fake: 'at stop point' },
  { label: 'A set current_song_time while stopped is reported at once', ...SET_REPORTED, fake: 'yes' },
  { label: 'A set current_song_time while stopped leaves the loop on', ...SET_LEAVES_LOOP_ON, fake: 'yes' },
  { label: 'continue_playing after a stopped set current_song_time resumes at the stop point', ...CONTINUE_IGNORES_SET, fake: 'yes' },
  { label: 'start_playing after a stopped set current_song_time ignores the sought beat', ...START_IGNORES_SET, fake: 'yes' },
  {
    label: 'A jump while stopped, then in a later tick start_playing and set current_song_time together, plays from the sought bar',
    ...PARKED_PLAYS_FROM_BAR,
    fake: 'yes',
  },
  { label: 'A locator renamed with cue_point/set/name keeps its index and beat, and get/cue_points reads the new name at once', ...RENAME_IN_PLACE, fake: 'yes' },
  { label: 'A second cue_point/set/name puts the first name back', ...RENAME_RESTORES, fake: 'yes' },
];

export function toReport(run: RunRecord): string {
  const { target } = run;
  const lines: string[] = [];
  lines.push(`# Contract check against the ${target.kind === 'fake' ? 'fake Live' : 'real AbletonOSC'}`);
  lines.push('');
  lines.push(`- Ran at: ${run.ranAt}`);
  lines.push(
    `- Target: ${target.host}, sending to port ${target.port}, ${target.replyPort === 0 ? 'replies to the sending port' : `replies on port ${target.replyPort}`}`,
  );
  lines.push(`- Live version: ${run.version}`);
  const steps = Object.fromEntries(run.steps.map((step) => [step.name, step]));
  const locators = steps[LOCATORS.step]?.observations[LOCATORS.observation];
  lines.push(`- Test set: ${locators === undefined ? 'not read' : isTestSet(locators) ? 'yes, the locators match' : 'no, the locators differ'}`);
  lines.push('');
  if (run.aborted) {
    lines.push(`**The run stopped early.** ${run.aborted.replace(/\n/g, '\n\n')}`);
    lines.push('');
  }
  for (const warning of run.warnings) lines.push(`**Warning.** ${warning}`, '');

  lines.push('## The behaviours');
  lines.push('');
  lines.push('| Behaviour | Observed | The fake Live assumes |');
  lines.push('|---|---|---|');
  for (const behaviour of BEHAVIOURS) {
    const value = steps[behaviour.step]?.observations[behaviour.observation];
    lines.push(`| ${behaviour.label} | ${value === undefined ? 'not reached' : show(value)} | ${behaviour.fake} |`);
  }
  lines.push('');

  lines.push('## The test set');
  lines.push('');
  lines.push(`${TEST_SET_TEMPO} BPM in ${TEST_SET_SIGNATURE.numerator}/${TEST_SET_SIGNATURE.denominator}, locators:`);
  lines.push('');
  for (const cue of TEST_SET) lines.push(`- ${locatorLine(cue)}`);
  lines.push('');
  lines.push("Tracks, in Live's order:");
  lines.push('');
  for (const track of TEST_SET_TRACKS) lines.push(`- ${trackLine(track)}`);
  lines.push('');

  lines.push('## Steps');
  for (const step of run.steps) {
    lines.push('');
    lines.push(`### ${step.name}: ${step.title}`);
    lines.push('');
    lines.push('Sent:');
    lines.push('');
    if (step.sent.length === 0) lines.push('- nothing');
    for (const sent of step.sent) lines.push(`- +${sent.at} ms \`${sent.address}\`${sent.args ? ` ${sent.args}` : ''}`);
    lines.push('');
    lines.push('Received:');
    lines.push('');
    if (step.received.length === 0) lines.push('- nothing');
    for (const received of step.received) {
      lines.push(`- +${received.at} ms \`${received.address}\` ,${received.types}${received.args ? ` ${received.args}` : ''}`);
    }
    lines.push('');
    lines.push('Observations:');
    lines.push('');
    const observations = Object.entries(step.observations);
    if (observations.length === 0) lines.push('- none');
    for (const [name, value] of observations) lines.push(`- ${name}: ${show(value)}`);
    for (const note of step.notes) lines.push('', `Note: ${note}`);
  }
  lines.push('');
  return lines.join('\n');
}

export function show(value: Value): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}
