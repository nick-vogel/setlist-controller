import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const { copyAudio } = await import(resolve('src/set-builder/audio.ts'));
const mode = process.argv[2];
assert.ok(['links', 'existing', 'mixed', 'folders'].includes(mode));
const root = await mkdtemp(join(tmpdir(), 'clone-order-'));
try {
  const out = join(root, 'project');
  for (const folder of ['a', 'b', 'project/Songs/X']) await mkdir(join(root, folder), { recursive: true });
  const first = mode === 'existing' ? 'Bass.wav' : 'Straße.wav';
  const second = mode === 'existing' ? first : 'STRASSE.wav';
  const target = join(out, 'Songs/X', first);
  await writeFile(join(root, 'a.wav'), 'first');
  await writeFile(join(root, 'b.wav'), 'second');
  const copies = [];
  if (mode === 'folders') {
    await writeFile(join(root, 'a/Intro.wav'), 'intro');
    copies.push({ from: 'a/Intro.wav', to: 'Songs/X/Intro.wav' });
    await writeFile(join(root, 'a', first), 'first');
  } else {
    await symlink(join(root, 'a.wav'), mode === 'existing' ? target : join(root, 'a', first));
  }
  if (mode !== 'existing') copies.push({ from: 'a/' + first, to: (mode === 'folders' ? 'Songs/x/' : 'Songs/X/') + first });
  if (mode === 'links' || mode === 'existing') await symlink(join(root, 'b.wav'), join(root, 'b', second));
  else await writeFile(join(root, 'b', second), 'second');
  copies.push({ from: 'b/' + second, to: 'Songs/X/' + second });
  const error = await copyAudio(root, out, copies).then(() => 'success', e => e.code ?? e.message);
  const actual = { error, bytes: await readFile(target, 'utf8'), link: (await lstat(target)).isSymbolicLink() };
  console.log(mode, actual);
  assert.match(error, /^(ERR_FS_CP_)?EEXIST$/);
  assert.equal(actual.bytes, 'first');
  assert.equal(actual.link, mode !== 'folders');
} finally {
  await rm(root, { recursive: true, force: true });
}
