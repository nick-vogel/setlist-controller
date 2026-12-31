import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
const { buildSet } = await import(resolve('src/set-builder/build-set.ts'));
const { readAlsXml } = await import(resolve('src/set-builder/als.ts'));
const { stemMapShape } = await import(resolve('src/set-builder/recipe.ts'));
const library = await mkdtemp(join(tmpdir(), 'clone-build-'));
try {
  const fixtures = resolve('test/fixtures/set-builder/library');
  const song = (await readdir(fixtures)).find(name => name.startsWith('Goodness of God-'));
  const folder = join(library, song);
  const xml = (await readAlsXml(join(fixtures, song, 'MultiTrack.als')))
    .replace('RelativePath Value="MultiTracks/Bass.wav"', 'RelativePath Value="a/Straße.wav"')
    .replace('RelativePath Value="MultiTracks/Drums.wav"', 'RelativePath Value="b/STRASSE.wav"');
  for (const dir of ['a', 'b', 'MultiTracks']) await mkdir(join(folder, dir), { recursive: true });
  await writeFile(join(folder, 'MultiTrack.als'), gzipSync(xml));
  for (const [,file] of xml.matchAll(/RelativePath Value="(MultiTracks\/[^"]+\.wav)"/g)) await writeFile(join(folder, file), file);
  for (const [name, path] of [['Bass', 'a/Straße.wav'], ['Drums', 'b/STRASSE.wav']]) {
    await writeFile(join(folder, name + '.wav'), name);
    await symlink('../' + name + '.wav', join(folder, path));
  }
  const outputRoot = join(library, 'Sets');
  const result = await buildSet({
    library, outputRoot, date: '2026-10-18', songs: [song],
    template: join(fixtures, '_template/template Project/template.als'),
    stemMap: stemMapShape(JSON.parse(await readFile('config/stem-map.json', 'utf8'))),
  }).catch(error => ({ ok: false, code: error.code, message: error.message }));
  console.log(result);
  if (result.ok) {
    const dest = join(outputRoot, '2026-10-18 Sunday', 'Songs/Goodness of God');
    for (const file of ['STRASSE.wav', 'Straße.wav']) console.log(file, await readFile(join(dest, file), 'utf8'));
  }
  assert.equal(result.ok, false);
  assert.deepEqual(await readdir(outputRoot).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error)), []);
} finally {
  await rm(library, { recursive: true, force: true });
}
