import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import module from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Repro for setlist-controller#104 pre-PR review 1 finding 2:
// eosTarget.stop() resolves before an in-flight keep.store.save() finishes writing lights-picks.json.
// Run from the repo root: node docs/reviews/setlist-controller-104/repro/review-1-stop-before-save.ts
module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node:net') return { url: 'mock:net', shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock:net') {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export function createConnection() { return globalThis.__reproMockConn(); }',
      };
    }
    return nextLoad(url, context);
  },
});

(globalThis as Record<string, unknown>).__reproMockConn = () =>
  Object.assign(new EventEmitter(), {
    write() {},
    destroy() {
      queueMicrotask(() => this.emit('close'));
    },
  });

const repoRoot = process.cwd();
const { eosKind } = await import(pathToFileURL(join(repoRoot, 'src/server/eos.ts')).href);
const { manualClock } = await import(pathToFileURL(join(repoRoot, 'src/server/clock.ts')).href);
const { readFlags, FLAGS } = await import(pathToFileURL(join(repoRoot, 'src/server/flags.ts')).href);

const dir = await mkdtemp(join(tmpdir(), 'repro-104-stop-'));
try {
  const statePath = join(dir, 'lights-picks.json');
  const configPath = join(dir, 'connections-production.json');
  const section = {
    hosts: [
      { name: 'iMac', host: '192.0.2.1', port: 3032 },
      { name: 'Production Mac', host: '192.0.2.2', port: 3033 },
    ],
    cueList: 1,
  };
  const noop = () => {};
  const report = {
    status: noop,
    changedByHand: noop,
    movedOut: noop,
    state: noop,
    actedOn: noop,
    missed: noop,
    problem: noop,
    pick: noop,
    switched: noop,
    fileChanged: noop,
  };

  const made = eosKind({ clock: manualClock(), statePath }).create(
    section,
    readFlags({ release_lights_failover: true }, FLAGS),
    { configPath },
  );
  assert('target' in made, 'expected eosKind.create to return a target');
  const { target } = made;

  await target.start(report);
  await target.pick?.('Production Mac', null);
  await target.stop();

  const stored = JSON.parse(await readFile(statePath, 'utf8')) as unknown;
  assert.deepEqual(stored, { picks: { [configPath]: 'Production Mac' } });
  console.log('PASS: lights-picks.json was flushed before stop() resolved');
} finally {
  await new Promise((r) => setTimeout(r, 50));
  await rm(dir, { recursive: true, force: true });
}
