import { StringDecoder } from 'node:string_decoder';

// Every line the server writes to stdout and stderr opens with the local time it was written, ISO 8601 to the
// millisecond with the offset, such as 2026-12-01T09:14:03.512-05:00 (setlist-controller#46). Under launchd those are
// server.log and server.error.log, and the service scorecard places each event in a service by its time. A native
// library that writes to the file descriptor itself, as the MIDI library's own warnings do, passes by process.stdout
// and process.stderr, so its lines carry no time; the server's own line about the same problem does.

// The local time, ISO 8601 to the millisecond with the offset. toISOString gives UTC only.
export function logTime(date: Date): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const offsetMinutes = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(offsetMinutes / 60))}:${pad(offsetMinutes % 60)}`
  );
}

// Opens each line a write starts with the time of that write. A write can end mid-line, so the next write goes on with
// that line and adds no time to it. Bytes go through one decoder per stream, so a character split across two writes
// stays whole, and the stamped text goes on as UTF-8.
function stampWrites(stream: NodeJS.WriteStream, now: () => Date): void {
  const write = stream.write.bind(stream) as (chunk: string, ...rest: unknown[]) => boolean;
  const decoder = new StringDecoder('utf8');
  let atLineStart = true;
  stream.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    // A string is text whatever encoding the write names, apart from the encodings that spell out bytes.
    const encoding = typeof rest[0] === 'string' ? (rest.shift() as BufferEncoding) : undefined;
    const spelled = encoding === 'hex' || encoding === 'base64' || encoding === 'base64url';
    const text = typeof chunk === 'string' && !spelled ? chunk : decoder.write(typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk);
    const stamp = `${logTime(now())} `;
    let stamped = '';
    for (const piece of text.split(/(?<=\n)/)) {
      if (piece === '') continue;
      if (atLineStart) stamped += stamp;
      stamped += piece;
      atLineStart = piece.endsWith('\n');
    }
    return write(stamped, 'utf8', ...rest);
  }) as typeof stream.write;
}

// Stamps the process's stdout and stderr. Node prints a crash straight to the file descriptor, past process.stderr, so
// the server prints it itself, through the stamps, and exits 1, the code Node gives a crash. A top-level throw in
// main.ts reaches Node as a rejection, so the line names neither origin.
export function stampOutput(now: () => Date = () => new Date()): void {
  stampWrites(process.stdout, now);
  stampWrites(process.stderr, now);
  process.on('uncaughtException', (error) => {
    console.error('Setlist server: crashed', error);
    process.exit(1);
  });
}
