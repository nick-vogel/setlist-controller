import { open } from 'node:fs/promises';

// A WAV file's header, read for the clip that plays it: Live records a clip's file length in sample frames and its
// sample rate, and a clip for a file Live has never seen needs both.

export type WavHeader = { sampleRate: number; frames: number };

// Reads the header of the WAV at `path`. A WAV is a RIFF file of type WAVE: after its 12-byte RIFF header come its
// chunks, each a 4-byte id, a little-endian 4-byte size and a body of that size padded to an even length. The walk
// reads only each chunk's header and the fmt chunk's body, never the audio: the fmt chunk gives the sample rate and the
// block align, the bytes of one frame, and the data chunk's size over the block align is the frames. A data chunk whose
// size runs past the end of the file, as an interrupted copy leaves one, holds only the bytes the file has. Other chunks,
// such as the LIST chunk pad packs carry, are stepped over. The format code is not checked, so a 24-bit or float WAV
// reads as a 16-bit one does. Throws on a file that is not a RIFF WAVE with both chunks.
export async function readWavHeader(path: string): Promise<WavHeader> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const read = async (position: number, length: number) => {
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await file.read(bytes, 0, length, position);
      return bytes.subarray(0, bytesRead);
    };
    const riff = await read(0, 12);
    if (riff.length < 12 || riff.toString('latin1', 0, 4) !== 'RIFF' || riff.toString('latin1', 8, 12) !== 'WAVE') {
      throw new Error('it is not a RIFF WAVE file');
    }
    let format: { sampleRate: number; blockAlign: number } | undefined;
    let dataSize: number | undefined;
    for (let position = 12; position + 8 <= size && (format === undefined || dataSize === undefined); ) {
      const header = await read(position, 8);
      const length = header.readUInt32LE(4);
      const id = header.toString('latin1', 0, 4);
      if (id === 'fmt ') {
        const body = await read(position + 8, 16);
        if (body.length < 16) throw new Error('its fmt chunk is cut short');
        format = { sampleRate: body.readUInt32LE(4), blockAlign: body.readUInt16LE(12) };
      } else if (id === 'data') {
        dataSize = Math.min(length, size - position - 8);
      }
      position += 8 + length + (length % 2);
    }
    if (format === undefined) throw new Error('it has no fmt chunk');
    if (dataSize === undefined) throw new Error('it has no data chunk');
    if (format.sampleRate === 0 || format.blockAlign === 0) throw new Error('its fmt chunk gives no sample rate or frame size');
    return { sampleRate: format.sampleRate, frames: Math.floor(dataSize / format.blockAlign) };
  } finally {
    await file.close();
  }
}

// Audio as the spoken cues mix it: one channel of 16-bit samples at a sample rate.
export type Pcm = { sampleRate: number; samples: Int16Array };

// The audio of a 16-bit mono PCM WAV, such as `say --data-format=LEI16@48000` and
// `afconvert -d LEI16@48000 -c 1` write. Its chunks are walked as readWavHeader walks them, so the JUNK and FLLR
// chunks those tools add are stepped over. Throws on any other format.
export function readPcm(bytes: Buffer): Pcm {
  if (bytes.length < 12 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('it is not a RIFF WAVE file');
  }
  let sampleRate: number | undefined;
  for (let position = 12; position + 8 <= bytes.length; ) {
    const id = bytes.toString('latin1', position, position + 4);
    const length = bytes.readUInt32LE(position + 4);
    const body = position + 8;
    if (id === 'fmt ') {
      const format = bytes.readUInt16LE(body);
      const channels = bytes.readUInt16LE(body + 2);
      const bits = bytes.readUInt16LE(body + 14);
      if (format !== 1 || channels !== 1 || bits !== 16) throw new Error('it is not 16-bit mono PCM');
      sampleRate = bytes.readUInt32LE(body + 4);
    } else if (id === 'data') {
      if (sampleRate === undefined) throw new Error('its data chunk comes before its fmt chunk');
      const end = Math.min(body + length, bytes.length);
      const samples = new Int16Array(Math.floor((end - body) / 2));
      for (let index = 0; index < samples.length; index++) samples[index] = bytes.readInt16LE(body + index * 2);
      return { sampleRate, samples };
    }
    position = body + length + (length % 2);
  }
  throw new Error(sampleRate === undefined ? 'it has no fmt chunk' : 'it has no data chunk');
}

// A 16-bit mono PCM WAV of the audio: the 12-byte RIFF header, a 16-byte fmt chunk and the data chunk.
export function pcmWav({ sampleRate, samples }: Pcm): Buffer {
  const data = samples.length * 2;
  const bytes = Buffer.alloc(44 + data);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(36 + data, 4);
  bytes.write('WAVE', 8, 'latin1');
  bytes.write('fmt ', 12, 'latin1');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'latin1');
  bytes.writeUInt32LE(data, 40);
  samples.forEach((sample, index) => bytes.writeInt16LE(sample, 44 + index * 2));
  return bytes;
}
