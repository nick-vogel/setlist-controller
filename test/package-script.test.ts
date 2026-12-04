import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptEntry, spawnScript } from './package-script.ts';
import { REPO_ROOT } from './set-builder-harness.ts';

// The tests start a package.json script with node, as pnpm would run it, since pnpm adds a few tenths of a second to each
// start (setlist-controller#227). These hold that start to what pnpm itself does, from a folder other than the root, where
// a relative path is read from the folder the command was run in.

function output(child: ChildProcessWithoutNullStreams): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

describe('spawnScript', () => {
  const from = join(REPO_ROOT, 'test');

  it.each([
    { script: 'build-set', args: ['--list', '--library', 'nowhere'], says: join(from, 'nowhere') },
    { script: 'lateness', args: ['--log', 'nowhere.log'], says: join(from, 'nowhere.log') },
  ])('runs $script as pnpm runs it, reading a relative path from the folder it was run in', { timeout: 30_000 }, async ({ script, args, says }) => {
    const [pnpm, node] = await Promise.all([
      output(spawn('pnpm', ['--silent', script, ...args], { cwd: from })),
      output(spawnScript(script, args, { cwd: from })),
    ]);

    expect(node).toEqual(pnpm);
    expect(`${node.stdout}${node.stderr}`).toContain(says);
  });

  it("reads the script's entry from package.json", () => {
    expect(scriptEntry('build-set')).toBe(join(REPO_ROOT, 'src/set-builder/main.ts'));
    expect(scriptEntry('lateness')).toBe(join(REPO_ROOT, 'src/lateness/main.ts'));
  });
});
