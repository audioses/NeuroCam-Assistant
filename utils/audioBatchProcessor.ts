// utils/audioBatchProcessor.ts
//
// Pure async logic for converting PCM base64 chunks into an expo-av Sound object.
// Extracted from hooks/useAudioStreamer.ts to keep the hook focused on queue/playback orchestration.

import * as FileSystem from 'expo-file-system/legacy';
import { Audio } from 'expo-av';
import { Buffer } from 'buffer';
import { addWavHeaderBuffer } from './wavUtils';
import { perfStart, perfEnd, isPerfEnabled } from './perf';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Retry wrapper for flaky I/O operations (file writes, Sound.createAsync).
 */
async function withRetry<T>(
  label: string,
  operation: () => Promise<T>,
  retries: number = 2,
  baseDelayMs: number = 120,
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === retries) {
        break;
      }

      const backoff = Math.min(baseDelayMs * Math.pow(2, attempt), 1000);
      console.warn(`audioBatchProcessor: ${label} failed (attempt ${attempt + 1}/${retries + 1}), retrying in ${backoff}ms`, error);
      await wait(backoff);
    }
  }

  throw lastError;
}

export type SoundResult = {
  sound: Audio.Sound;
  uri: string;
  /** PCM byte count before WAV encoding, useful for duration estimation */
  pcmByteLength: number;
};

/**
 * Take an array of base64-encoded PCM chunks, encode them into a single WAV file,
 * write to a temp file, and create an expo-av Sound object (not yet playing).
 *
 * @param chunks - Array of base64-encoded PCM audio data
 * @param sampleRate - Audio sample rate (default 24000)
 * @param numChannels - Number of audio channels (default 1)
 * @param bitsPerSample - Bits per sample (default 16)
 * @param perfPrefix - Optional prefix for perf log labels (e.g. 'prefetch_' vs '')
 * @returns Object with the Sound, temp file URI, and PCM byte length
 * @throws If file write or Sound creation fails after retries
 */
export async function createSoundFromChunks(
  chunks: string[],
  sampleRate: number = 24000,
  numChannels: number = 1,
  bitsPerSample: number = 16,
  perfPrefix: string = '',
): Promise<SoundResult> {
  // Decode each base64 chunk directly into Buffer — no intermediate base64 encode
  const tDecode = isPerfEnabled ? perfStart(`audio:${perfPrefix}decode+wav`) : 0;
  const pcmBuffers = chunks.map((b64) => Buffer.from(b64, 'base64'));
  const fullPcmBuf = Buffer.concat(pcmBuffers);
  const wavBuf = addWavHeaderBuffer(fullPcmBuf, sampleRate, numChannels, bitsPerSample);
  const wavB64 = wavBuf.toString('base64');
  if (isPerfEnabled) perfEnd(`audio:${perfPrefix}decode+wav`, tDecode, { pcmBytes: fullPcmBuf.length, ...(perfPrefix === '' ? { wavB64len: wavB64.length } : {}) });

  const cacheDir = (FileSystem as any).cacheDirectory || '';
  const path = `${cacheDir}stream_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.wav`;

  const tWrite = isPerfEnabled ? perfStart(`audio:${perfPrefix}fileWrite`) : 0;
  await withRetry('writeAsStringAsync', () => FileSystem.writeAsStringAsync(path, wavB64, { encoding: 'base64' }), 2, 120);
  if (isPerfEnabled) perfEnd(`audio:${perfPrefix}fileWrite`, tWrite, perfPrefix === '' ? { b64len: wavB64.length } : undefined);

  const tCreate = isPerfEnabled ? perfStart(`audio:${perfPrefix}Sound.createAsync`) : 0;
  const { sound } = await withRetry(
    'Audio.Sound.createAsync',
    () => Audio.Sound.createAsync({ uri: path }, { shouldPlay: false }),
    1,
    120,
  );
  if (isPerfEnabled) perfEnd(`audio:${perfPrefix}Sound.createAsync`, tCreate);

  return { sound, uri: path, pcmByteLength: fullPcmBuf.length };
}
