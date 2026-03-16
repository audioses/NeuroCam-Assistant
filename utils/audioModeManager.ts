// utils/audioModeManager.ts
//
// Pure async utility functions for managing iOS/Android audio mode configuration.
// Extracted from hooks/useAudioStreamer.ts to keep the hook focused on playback logic.

import * as FileSystem from 'expo-file-system/legacy';
import { Audio, InterruptionModeAndroid, InterruptionModeIOS } from 'expo-av';
import { Buffer } from 'buffer';
import { addWavHeaderBuffer } from './wavUtils';
import { perfStart, perfEnd, isPerfEnabled } from './perf';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Configure iOS/Android audio session for speaker output with echo cancellation.
 *
 * iOS: keeps recording enabled so we don't fight the mic's PlayAndRecord session.
 * The mic (expo-audio-studio) already configures PlayAndRecord + VoiceChat + DefaultToSpeaker
 * which provides echo cancellation.
 *
 * Android: explicitly avoids in-ear route.
 */
export async function setSpeakerAudioMode(): Promise<void> {
  await Audio.setAudioModeAsync({
    allowsRecordingIOS: true,
    playsInSilentModeIOS: true,
    staysActiveInBackground: true,
    interruptionModeIOS: InterruptionModeIOS.DoNotMix,
    playThroughEarpieceAndroid: false,
    interruptionModeAndroid: InterruptionModeAndroid.DoNotMix,
    shouldDuckAndroid: false,
  });
}

/**
 * Reset iOS audio session to playback-only mode (no recording).
 * Must be called on disconnect so iOS switches from PlayAndRecord (earpiece/VoiceChat)
 * back to Playback, routing audio through the main bottom speaker.
 */
export async function resetToPlaybackAudioMode(): Promise<void> {
  try {
    await Audio.setAudioModeAsync({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: false,
      interruptionModeIOS: InterruptionModeIOS.DoNotMix,
      playThroughEarpieceAndroid: false,
      interruptionModeAndroid: InterruptionModeAndroid.DoNotMix,
      shouldDuckAndroid: false,
    });
  } catch (e) {
    console.warn('audioModeManager: resetToPlaybackAudioMode failed', e);
  }
}

/**
 * Pre-warm the iOS audio pipeline by playing a tiny silent WAV.
 * This forces CoreAudio to initialize codecs so subsequent Sound.createAsync
 * calls complete in ~50ms instead of ~2000ms.
 */
export async function preWarmAudioPipeline(
  sampleRate: number = 24000,
  numChannels: number = 1,
  bitsPerSample: number = 16,
): Promise<void> {
  const tWarm = isPerfEnabled ? perfStart('audio:prewarm') : 0;
  try {
    // 10ms of silence at 24kHz mono 16-bit = 480 bytes of zeroes
    const silencePcm = Buffer.alloc(480, 0);
    const wavBuf = addWavHeaderBuffer(silencePcm, sampleRate, numChannels, bitsPerSample);
    const finalB64 = wavBuf.toString('base64');
    const cacheDir = (FileSystem as any).cacheDirectory || '';
    const path = `${cacheDir}prewarm_${Date.now()}.wav`;
    await FileSystem.writeAsStringAsync(path, finalB64, { encoding: 'base64' });
    const { sound } = await Audio.Sound.createAsync(
      { uri: path },
      { shouldPlay: true, volume: 0 },
    );
    // Give iOS enough time to fully init the codec path
    await wait(150);
    try { await sound.stopAsync(); } catch (_) {}
    try { await sound.unloadAsync(); } catch (_) {}
    try { await FileSystem.deleteAsync(path, { idempotent: true }); } catch (_) {}
    if (isPerfEnabled) perfEnd('audio:prewarm', tWarm);
  } catch (e) {
    if (isPerfEnabled) perfEnd('audio:prewarm', tWarm, { error: 'yes' });
    console.warn('audioModeManager: prewarm failed (non-fatal)', e);
  }
}
