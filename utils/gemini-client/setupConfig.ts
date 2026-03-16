import { GeminiConfig, LIVE_IMAGE_TOOL_DECLARATIONS } from '../gemini/types';
import { DEFAULT_PREFERRED_MODEL } from './constants';

export interface BuildSetupConfigParams {
  apiKey: string;
  systemInstructions: string;
  latestSessionResumptionHandle: string | null;
}

export function buildGeminiSetupConfig({
  apiKey,
  systemInstructions,
  latestSessionResumptionHandle,
}: BuildSetupConfigParams): GeminiConfig {
  const config: GeminiConfig = {
    apiKey,
    model: DEFAULT_PREFERRED_MODEL,
    systemInstructions,
    generationConfig: {
      responseModalities: ['AUDIO'],
      // Maximum determinism for factual vision accuracy
      temperature: 0.1,
      // Tight probability mass - nearly eliminates hallucinated completions
      topP: 0.75,
      // Very limited token selection - strongest hallucination guard
      topK: 10,
      // Critical: tells the API to process frames at full resolution.
      // Without this, high-res JPEG frames get internally downsampled
      // regardless of what the client sends.
      mediaResolution: 'MEDIA_RESOLUTION_HIGH',
    },
    // Enable transcription for accessibility
    outputAudioTranscription: {},
    inputAudioTranscription: {},
    proactivity: {
      // Enable proactive spoken responses so visual context can trigger audio output
      // without requiring an explicit user text/audio turn each time.
      proactiveAudio: true,
    },
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false, // ENABLE VAD - critical for proper audio turn detection
        // HIGH start sensitivity: PTT sessions must be reliably detected even from
        // normal speaking volume. LOW was missing most PTT audio entirely.
        startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
        // LOW end sensitivity: do not cut off speech prematurely; audioStreamEnd is
        // the authoritative end-of-PTT signal so end sensitivity matters less here.
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: 100,
        silenceDurationMs: 1500, // Conservative turn-finalization to reduce fragmentation
      },
      // CRITICAL FIX: Allow user PTT speech to interrupt ongoing model generation.
      // With NO_INTERRUPTION, PTT audio queued during a vision-turn response was
      // being discarded after the model finished — user speech never processed.
      // START_OF_ACTIVITY_INTERRUPTS ensures the model immediately stops and listens
      // when the user presses PTT, which is intentional and safety-critical behaviour.
      activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
      turnCoverage: 'TURN_INCLUDES_ALL_INPUT', // Include video frames in audio-triggered turns
    },
    // Live API best-practice: enable sliding-window compression so very long
    // sessions do not terminate due to uncompressed context growth.
    contextWindowCompression: {
      slidingWindow: {},
    },
    // Live API best-practice: provide last resumable handle so the server can
    // continue the same session state across connection rotations.
    sessionResumption: {
      handle: latestSessionResumptionHandle ?? null,
    },
    tools: LIVE_IMAGE_TOOL_DECLARATIONS,
  };

  const compressionTriggerTokensRaw = Number(
    process.env.EXPO_PUBLIC_GEMINI_CONTEXT_COMPRESSION_TRIGGER_TOKENS ?? ''
  );

  if (Number.isFinite(compressionTriggerTokensRaw) && compressionTriggerTokensRaw > 0) {
    config.contextWindowCompression = {
      ...config.contextWindowCompression,
      triggerTokens: Math.floor(compressionTriggerTokensRaw),
    };
  }

  return config;
}
