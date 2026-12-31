import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOG_WAIT } from '../../../../test/harness.ts';
import {
  armedRig,
  checkedAgainstRead,
  closeAfterEach,
  newFolder,
  OCTOBER_25,
  pro,
  rig,
  setRig,
} from '../../../../test/propresenter-harness.ts';

// Repro for Finding 1: while server.close() waits up to STOP_SAVE_MS (1 s) in connections.stop()
// for a stalled ProPresenter pick save with pages still connected, connections.command() still
// accepts non-pick commands (fire-again, run-button, arm/disarm).

const saves = vi.hoisted(() => [] as { settle: (error?: Error) => void }[]);

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const rename = async (...args: Parameters<typeof fs.rename>) => {
    if (String(args[1]).endsWith('/propresenter-picks.json')) {
      await new Promise<void>((resolve, reject) =>
        saves.push({ settle: (error) => (error ? reject(error) : resolve()) }),
      );
    }
    return fs.rename(...args);
  };
  return { ...fs, rename };
});

let dir: string;
let statePath: string;
beforeEach(async () => {
  saves.length = 0;
  dir = await newFolder();
  statePath = join(dir, 'propresenter-picks.json');
});
closeAfterEach();
afterEach(() => saves.forEach(({ settle }) => settle()));

describe('connections.command() while server.close() waits on a stalled pick save', () => {
  it('ignores fire-again, run-button and disarm while connections.stop() is waiting', async () => {
    const logPath = join(dir, 'cue-lateness.log');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const started = await armedRig({ position: 8, statePath, latenessLog: { path: logPath } });

    started.producer.send({ kind: 'pick', target: 'propresenter', choice: OCTOBER_25.id });
    await started.row((row) => row.pick?.picked?.id === OCTOBER_25.id && checkedAgainstRead(row));
    await vi.waitFor(() => expect(saves).toHaveLength(1), { ...LOG_WAIT, interval: 5 });
    await pro!.idle();
    const before = await started.latest();

    const { server, live } = rig!;
    setRig(undefined);
    const stopped = server.close();
    try {
      started.producer.send({ kind: 'fire-again', target: 'propresenter' });
      started.producer.send({ kind: 'run-button', target: 'propresenter', button: 'next' });
      started.producer.send({ kind: 'disarm', target: 'propresenter' });
      const during = await started.latest();

      // None of the commands sent after stop() began should mutate the row, log a failed button press,
      // or record a phantom fire-again line in cue-lateness.log.
      expect(during).toEqual(before);
      expect(errors.mock.calls.some(([line]) => String(line).includes('ProPresenter gave no answer to Next slide'))).toBe(false);
    } finally {
      saves[0]!.settle();
      await stopped;
      await live.close();
    }

    await expect(readFile(logPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
