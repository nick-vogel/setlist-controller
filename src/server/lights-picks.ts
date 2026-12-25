import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

// The Mac the producer picked for the lights, kept in a small JSON file in the server's settings
// folder, so a pick survives a restart. A pick is kept per connections config file, by the file's
// absolute path, so the dev and production configs keep picks of their own; the Mac is kept by its
// name from the lights' "hosts" list.
//
//   { "picks": { "/Users/nick/Library/Application Support/setlist-controller/connections-production.json": "Production Mac" } }
//
// A missing file is no pick, logged. An unreadable file, or one of another shape, is no pick,
// logged as an error and never thrown, and so is a write that fails. A write goes to a temporary
// file in the same folder, then a rename, so a crash never leaves half a file. It loads no native
// package, so the set builder can read it too: the lights step reads it with a log that prints
// none of these lines, says in a line of its own when the file cannot be read (setlist-controller#244), and never writes
// it (setlist-controller#105).

// The file's name in the settings folder.
export const LIGHTS_PICKS_FILE = 'lights-picks.json';

export type LightsPicksStore = {
  // Reads the file. Until it resolves the store holds no picks.
  load(): Promise<void>;
  // The name of the Mac picked with that connections config file, or null when it has none.
  get(configPath: string): string | null;
  // Keeps the Mac's name for that connections config file, and every other file's pick, and writes
  // the file. Resolves once written, or once a failed write is logged.
  save(configPath: string, mac: string): Promise<void>;
};

// Where the store's lines go: the server's log, by default. The set builder prints none of them.
export type LightsPicksLog = { info(line: string): void; error(line: string, error: unknown): void };

const SERVER_LOG: LightsPicksLog = {
  info: (line) => console.log(line),
  error: (line, error) => console.error(line, error),
};

export function lightsPicksStore(path: string, log: LightsPicksLog = SERVER_LOG): LightsPicksStore {
  // The Mac's name by the absolute path of its connections config file.
  let picks: Record<string, string> = {};
  // Writes go one at a time, in order, so the file holds the last.
  let writing: Promise<void> = Promise.resolve();
  let writes = 0;

  const write = async (text: string) => {
    writes += 1;
    const temporary = `${path}.${process.pid}.${writes}.tmp`;
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(temporary, text);
      await rename(temporary, path);
    } catch (error) {
      log.error(`Setlist server: could not keep the lights' Mac pick in ${path}`, error);
    }
  };

  return {
    async load() {
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') log.info(`Setlist server: no lights' Mac pick kept yet in ${path}, so the lights start on the first Mac`);
        else log.error(`Setlist server: could not read the lights' Mac pick in ${path}, so the lights start on the first Mac`, error);
        return;
      }
      try {
        picks = parse(JSON.parse(text));
      } catch (error) {
        log.error(`Setlist server: the lights' Mac pick in ${path} could not be read, so the lights start on the first Mac`, error);
      }
    },
    get(configPath) {
      const key = resolve(configPath);
      return Object.hasOwn(picks, key) ? (picks[key] as string) : null;
    },
    save(configPath, mac) {
      picks = { ...picks, [resolve(configPath)]: mac };
      const text = `${JSON.stringify({ picks }, null, 2)}\n`;
      writing = writing.then(() => write(text));
      return writing;
    },
  };
}

// The file's picks, each checked; a file of another shape throws.
function parse(value: unknown): Record<string, string> {
  const picks = (value as { picks?: unknown } | null)?.picks;
  if (typeof picks !== 'object' || picks === null || Array.isArray(picks)) throw new Error('The file has no "picks" object.');
  const entries = Object.entries(picks);
  if (!entries.every(([, mac]) => typeof mac === 'string' && mac.trim() !== '')) throw new Error("A pick in the file is not a Mac's name.");
  return Object.fromEntries(entries) as Record<string, string>;
}
