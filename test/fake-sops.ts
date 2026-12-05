import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// A fake sops, first on a command's PATH, so no test runs the real one, decrypts the secrets repo or asks for a key.
// Each run appends one line to the record: the folder it ran in, then its arguments, each on its own line after a tab.
// exec-env <file> <command> treats <file> as the decrypted dotenv text: it exports each NAME=value line of it, a fixed
// environment, and runs <command> through sh, as sops exec-env does. encrypt copies its stdin to the path --output names,
// from the folder it ran in, so a test reads the text it was given there.
const FAKE_SOPS = `#!/bin/bash
{ printf '%s' "$PWD"; for ARG in "$@"; do printf '\\t%s' "$ARG"; done; printf '\\n'; } >> "$FAKE_SOPS_RECORD"
case "$1" in
  exec-env)
    while IFS= read -r LINE || [[ -n "$LINE" ]]; do
      if [[ "$LINE" == *=* ]]; then export "$LINE"; fi
    done < "$2"
    exec /bin/sh -c "$3" ;;
  encrypt)
    shift
    while [[ $# -gt 0 ]]; do
      if [[ "$1" == "--output" ]]; then OUTPUT="$2"; shift; fi
      shift
    done
    cat > "$OUTPUT" ;;
  *)
    echo "fake sops: no $1" >&2
    exit 2 ;;
esac
`;

export type FakeSops = {
  // The folder holding the fake, to put first on PATH.
  bin: string;
  // Each run's folder and arguments, in order.
  runs: () => Promise<{ cwd: string; args: string[] }[]>;
  // FAKE_SOPS_RECORD, for the command's environment.
  env: NodeJS.ProcessEnv;
};

// The fake in a folder of its own under `folder`.
export async function fakeSops(folder: string): Promise<FakeSops> {
  const bin = join(folder, 'sops-bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'sops'), FAKE_SOPS);
  await chmod(join(bin, 'sops'), 0o755);
  const record = join(folder, 'sops-record');
  await writeFile(record, '');
  return {
    bin,
    env: { FAKE_SOPS_RECORD: record },
    runs: async () =>
      (await readFile(record, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [cwd, ...args] = line.split('\t');
          return { cwd: cwd!, args };
        }),
  };
}
