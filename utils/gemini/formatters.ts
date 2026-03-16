/*
 * GeminiProtocol Formatters - Functions that build client messages for the Gemini Live API
 */

import type {
  ClientMessage,
  RealtimeInputMessage,
  ClientContentMessage,
  SetupMessage,
} from './messageTypes';
import type { GeminiConfig, FunctionResponse } from './configTypes';

/**
 * Format setup message for Gemini API
 */
export function formatSetupMessage(config: GeminiConfig): ClientMessage {
  const model = config.model || 'models/gemini-2.5-flash-native-audio-preview-12-2025';
  const systemInstructions = config.systemInstructions || 'You are a helpful assistant. BE EXTREMELY STRICT: Only describe what you can clearly and unambiguously see. If the image is dark, blurry, or unclear, say "I cannot see clearly" or "The image is too dark to identify objects". NEVER guess, infer, or hallucinate objects that are not clearly visible. If you cannot confidently identify something, say "I cannot identify that clearly" rather than making assumptions.';
  const responseModalities = config.generationConfig?.responseModalities || ["AUDIO"];
  const { responseModalities: _responseModalities, ...otherGenerationConfig } = config.generationConfig || {};

  const setupMessage: SetupMessage = {
    model,
    systemInstruction: {
      parts: [{ text: systemInstructions }],
    },
    generationConfig: {
      responseModalities,
      ...otherGenerationConfig,
    },
  };

  // Add optional fields if provided
  if (config.inputAudioTranscription) {
    setupMessage.inputAudioTranscription = {};
  }

  // Add output audio transcription for getting text transcription of model's audio responses
  if (config.outputAudioTranscription) {
    setupMessage.outputAudioTranscription = {};
  }

  // Add proactive audio configuration
  if (config.proactivity) {
    setupMessage.proactivity = {
      proactiveAudio: config.proactivity.proactiveAudio || false
    };
  }

  if (config.realtimeInputConfig) {
    setupMessage.realtimeInputConfig = {
      automaticActivityDetection: {
        disabled: config.realtimeInputConfig.automaticActivityDetection?.disabled !== undefined
          ? config.realtimeInputConfig.automaticActivityDetection?.disabled
          : false,
        startOfSpeechSensitivity: config.realtimeInputConfig.automaticActivityDetection?.startOfSpeechSensitivity || "START_SENSITIVITY_LOW",
        endOfSpeechSensitivity: config.realtimeInputConfig.automaticActivityDetection?.endOfSpeechSensitivity || "END_SENSITIVITY_LOW",
        prefixPaddingMs: config.realtimeInputConfig.automaticActivityDetection?.prefixPaddingMs || 100,
        silenceDurationMs: config.realtimeInputConfig.automaticActivityDetection?.silenceDurationMs || 1000,
      }
    };

    if (config.realtimeInputConfig.activityHandling) {
      setupMessage.realtimeInputConfig.activityHandling = config.realtimeInputConfig.activityHandling;
    }

    if (config.realtimeInputConfig.turnCoverage) {
      setupMessage.realtimeInputConfig.turnCoverage = config.realtimeInputConfig.turnCoverage;
    }
  }

  if (config.contextWindowCompression) {
    setupMessage.contextWindowCompression = {
      ...(config.contextWindowCompression.triggerTokens !== undefined
        ? { triggerTokens: config.contextWindowCompression.triggerTokens }
        : {}),
      ...(config.contextWindowCompression.slidingWindow
        ? { slidingWindow: config.contextWindowCompression.slidingWindow }
        : {}),
    };
  }

  if (config.sessionResumption) {
    setupMessage.sessionResumption = {
      handle: config.sessionResumption.handle ?? null,
    };
  }

  if (config.tools?.length) {
    setupMessage.tools = config.tools;
  }

  return {
    setup: setupMessage
  };
}

export function formatToolResponse(functionResponses: FunctionResponse[]): ClientMessage {
  return {
    toolResponse: {
      functionResponses,
    },
  };
}

/**
 * Format realtime input message with text only
 * Used for sending text nudges when VAD is enabled (clientContent not allowed with VAD)
 */
export function formatRealtimeInputText(text: string): ClientMessage {
  const realtimeInput: RealtimeInputMessage = {
    text,
  };

  return {
    realtimeInput
  };
}

/**
 * Format realtime input message with video frame
 */
export function formatRealtimeInputVideo(
  base64Data: string,
  mimeType: string = 'image/jpeg',
): ClientMessage {
  const realtimeInput: RealtimeInputMessage = {
    video: {
      mimeType,
      data: base64Data,
    },
  };

  return {
    realtimeInput
  };
}

/**
 * Format realtime input message with audio chunk
 */
export function formatRealtimeInputAudio(base64Data: string, mimeType: string = 'audio/pcm;rate=16000'): ClientMessage {
  const realtimeInput: RealtimeInputMessage = {
    audio: {
      mimeType,
      data: base64Data,
    },
  };

  return {
    realtimeInput
  };
}

/**
 * Format audio stream end message
 */
export function formatAudioStreamEnd(): ClientMessage {
  const realtimeInput: RealtimeInputMessage = {
    audioStreamEnd: true
  };

  return {
    realtimeInput
  };
}

/**
 * Format client content message with text
 */
export function formatClientContentText(text: string, turnComplete: boolean = true): ClientMessage {
  const clientContent: ClientContentMessage = {
    turns: [
      {
        role: 'user',
        parts: [{ text }],
      },
    ],
    turnComplete,
  };

  return {
    clientContent
  };
}

/**
 * Format turn complete message
 */
export function formatTurnComplete(): ClientMessage {
  return {
    clientContent: {
      turnComplete: true,
    }
  };
}
