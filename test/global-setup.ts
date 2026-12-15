import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareGoldenLibrary, REPO_ROOT } from './set-builder-harness.ts';

// Builds the set-builder fixture library once per Vitest run and removes it on teardown so workers
// never rebuild it per file or leak dist/set-builder-golden-* folders.
export async function setup() {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  const dir = await mkdtemp(join(REPO_ROOT, 'dist/set-builder-golden-'));
  process.env.SETLIST_GOLDEN_LIBRARY = await prepareGoldenLibrary(dir);
  return async () => {
    delete process.env.SETLIST_GOLDEN_LIBRARY;
    await rm(dir, { recursive: true, force: true });
  };
}
