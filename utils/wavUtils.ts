// utils/wavUtils.ts
import { Buffer } from 'buffer';

// Create a WAV header for PCM data and return it as a base64 string.
function getWavHeader(
  dataLength: number,
  sampleRate: number,
  numChannels: number,
  bitsPerSample: number
): string {
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);

  let offset = 0;
  function writeString(s: string) {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset++, s.charCodeAt(i));
    }
  }

  writeString('RIFF'); // ChunkID
  view.setUint32(offset, 36 + dataLength, true); // ChunkSize
  offset += 4;
  writeString('WAVE'); // Format
  writeString('fmt '); // Subchunk1ID
  view.setUint32(offset, 16, true); // Subchunk1Size (PCM)
  offset += 4;
  view.setUint16(offset, 1, true); // AudioFormat = 1 (PCM)
  offset += 2;
  view.setUint16(offset, numChannels, true); // NumChannels
  offset += 2;
  view.setUint32(offset, sampleRate, true); // SampleRate
  offset += 4;
  view.setUint32(offset, byteRate, true); // ByteRate
  offset += 4;
  view.setUint16(offset, blockAlign, true); // BlockAlign
  offset += 2;
  view.setUint16(offset, bitsPerSample, true); // BitsPerSample
  offset += 2;
  writeString('data'); // Subchunk2ID
  view.setUint32(offset, dataLength, true); // Subchunk2Size
  offset += 4;

  // Convert header buffer to base64
  const u8 = new Uint8Array(header);
  return Buffer.from(u8).toString('base64');
}

/**
 * Prefix raw PCM16 base64 with a valid WAV header and return full WAV base64.
 */
export function addWavHeader(
  pcmBase64: string,
  sampleRate: number,
  numChannels: number,
  bitsPerSample: number
): string {
  const pcmBuffer = Buffer.from(pcmBase64, 'base64');
  const wavHeaderBase64 = getWavHeader(pcmBuffer.length, sampleRate, numChannels, bitsPerSample);
  const wavHeaderBuffer = Buffer.from(wavHeaderBase64, 'base64');
  return Buffer.concat([wavHeaderBuffer, pcmBuffer]).toString('base64');
}

/**
 * Build a WAV Buffer directly from a PCM Buffer — no base64 round-trips.
 * Prefer this over addWavHeader when you already have Buffer objects.
 */
export function addWavHeaderBuffer(
  pcmBuffer: Buffer,
  sampleRate: number,
  numChannels: number,
  bitsPerSample: number
): Buffer {
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);           // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

