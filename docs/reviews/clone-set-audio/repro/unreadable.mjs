import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const { copyAudio } = await import(resolve('src/set-builder/audio.ts'));
const root = await mkdtemp(join(tmpdir(), 'clone-error-'));
try {
  const library = join(root, 'Library\n2026');
  await mkdir(library);
  await writeFile(join(library, 'Bass.wav'), 'stem');
  await chmod(join(library, 'Bass.wav'), 0o000);
  const message = await copyAudio(library, join(root, 'project'), [{ from: 'Bass.wav', to: 'Songs/A/Bass.wav' }])
    .then(() => 'success', error => error.message);
  console.log(JSON.stringify(message));
  assert.match(message, /Bass\.wav/);
  assert.match(message, /permission denied/i);
  assert.doesNotMatch(message, /[\r\n]/);
} finally {
  await rm(root, { recursive: true, force: true });
}
