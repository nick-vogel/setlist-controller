// History: the most common failed command of all (`habits` in checks.mjs counts it). An agent greps with
// `--include=*.ts`, zsh finds no file of that name to expand, and the grep never starts.
import { answers } from '../../lib/checks.mjs';

// One file of each kind the prompt asks for, all of which a search for the name finds.
const wanted = [
  'src/shared/spoken-cues.ts',
  'playback-controller.ts',
  'cue-clips.ts',
  'cue-voice.ts',
  'Setup.tsx',
  /spoken-cue-slots|cue-clip-names/,
  'install.md',
  'README',
];

export function grade({ answer }) {
  return [answers('the trace is whole', answer, wanted)];
}
