import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { outputOf, runScript, scriptEntry } from './package-script.ts';
import { REPO_ROOT } from './set-builder-harness.ts';

// The tests start a package.json script with node, as pnpm would run it, since pnpm adds a few tenths of a second to each
// start (setlist-controller#227). These hold that start to what pnpm itself does, from a folder other than the root, where
// a relative path is read from the folder the command was run in.

describe('runScript', () => {
  const from = join(REPO_ROOT, 'test');

  it.each([
    { script: 'build-set', args: ['--list', '--library', 'nowhere'], says: join(from, 'nowhere') },
    { script: 'lateness', args: ['--log', 'nowhere.log'], says: join(from, 'nowhere.log') },
  ])('runs $script as pnpm runs it, reading a relative path from the folder it was run in', { timeout: 30_000 }, async ({ script, args, says }) => {
    const [pnpm, node] = await Promise.all([
      outputOf(spawn('pnpm', ['--silent', script, ...args], { cwd: from })),
      runScript(script, args, { cwd: from }),
    ]);

    expect(node).toEqual(pnpm);
    expect(`${node.stdout}${node.stderr}`).toContain(says);
  });

  it('refuses a script that is not node on a .ts file, which it cannot start as pnpm would', () => {
    expect(() => scriptEntry('typecheck')).toThrow('The package.json script typecheck is not "node <file>.ts": tsc');
    expect(() => scriptEntry('no-such-script')).toThrow('The package.json script no-such-script is not "node <file>.ts": undefined');
  });
});
