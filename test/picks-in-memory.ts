import type { PicksStore, StoredPlaylist } from '../src/server/propresenter-picks.ts';
import type { SetList } from '../src/shared/snapshot.ts';

// A stand-in for src/server/propresenter-picks.ts that keeps the picks in memory, so a test writes no picks file. The
// adapter does not wait for a pick's save, but the real save renames a file, which this Mac sometimes holds up for
// seconds, so it can outlast the test. A test file whose subject is not the save takes it with
//
//   vi.mock('../src/server/propresenter-picks.ts', () => import('./picks-in-memory.ts'));
//
// The real save, from a pick to the file, is tested in test/start-up.test.ts, and one held up in
// test/pick-before-save.test.ts.

const keyOf = (set: SetList) => JSON.stringify(set.songs.map(({ number, title }) => [number, title]));

export function picksStore(): PicksStore {
  const picks = new Map<string, StoredPlaylist>();
  return {
    load: async () => {},
    get: (set) => picks.get(keyOf(set)) ?? null,
    save: async (set, playlist) => void picks.set(keyOf(set), playlist),
  };
}
