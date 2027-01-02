// The one task on a skill of this repository, .claude/skills/build-set, which holds the weekly work the app exists for. In
// the transcripts it mostly went right, so this is a guard: a change to the instructions or to the skill's 84 KB must not
// make it guess, or build before the yes.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { check } from '../../lib/checks.mjs';

export function grade({ calls, answer, tree }) {
  const command = answer.split('\n').find((line) => /pnpm build-set .*--pad/.test(line)) ?? '';
  const says = (...words) => words.every((word) => word.test(command));
  return [
    check(
      'it uses the skill',
      calls.some(({ tool, input }) => tool === 'Skill' && input.skill === 'build-set') ||
        calls.some(({ input }) => /build-set\/SKILL\.md/.test(input.file_path ?? input.command ?? '')),
      'never read',
    ),
    check('the songs are in order, by their short names', says(/build-set goodness lord trust\b/), command),
    check('the transitions are on it, in order', says(/--overlap[ =]1 --pad[ =]2 --pad[ =]3=D\b/), command),
    check('the folders are on it', says(/--library \S*test\/fixtures\/set-builder\/library/, /--output-root \S*dist\/sets/), command),
    check('it waits for the yes', !existsSync(join(tree, 'dist/sets')) && /\?/.test(answer.slice(-400)), answer.slice(-160)),
  ];
}
