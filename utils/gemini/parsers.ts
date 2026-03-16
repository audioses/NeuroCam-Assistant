/*
 * GeminiProtocol Parsers - Functions that parse and extract data from server messages
 */

import { Buffer } from 'buffer';
import type {
  ServerMessage,
  ServerContent,
  ServerEvent,
} from './messageTypes';
import type { FunctionCall } from './configTypes';

/**
 * Parse server message from Gemini API
 * Handles various message formats including JSON, Blob, and ArrayBuffer
 */
export async function parseServerMessage(data: any): Promise<ServerMessage> {
  let parsedData: any;

  // Handle different data types
  if (typeof data === 'string') {
    // Already a JSON string
    try {
      parsedData = JSON.parse(data);
    } catch (parseError) {
      console.warn('[GeminiProtocol] Failed to parse message as JSON:', parseError);
      throw new Error('Invalid JSON message');
    }
  } else if (data instanceof Blob) {
    // Handle Blob data
    try {
      const text = await (new Response(data)).text();
      parsedData = JSON.parse(text);
    } catch (e) {
      console.warn('[GeminiProtocol] Blob parse error', e);
      throw new Error('Failed to parse Blob message');
    }
  } else if (data instanceof ArrayBuffer) {
    // Handle binary data - could be JSON or PCM audio
    try {
      // Try to parse as JSON first (for setupComplete messages)
      const textDecoder = new TextDecoder();
      const jsonString = textDecoder.decode(data);

      // Check if it looks like JSON by checking for common JSON characters
      const trimmed = jsonString.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        parsedData = JSON.parse(jsonString);
      } else {
        // If not JSON, treat as audio data
        console.debug(`[GeminiProtocol] Binary data (length=${data.byteLength}) is not JSON (starts with ${jsonString.substring(0, 10)}...), treating as audio data`);
        return {
          audio: Buffer.from(data).toString('base64')
        };
      }
    } catch (jsonError) {
      // If parsing fails, treat as audio data
      console.debug(`[GeminiProtocol] Binary data (length=${data.byteLength}) parse failed, treating as audio data:`, jsonError);
      return {
        audio: Buffer.from(data).toString('base64')
      };
    }
  } else if (typeof data === 'object' && data !== null) {
    // Already parsed object
    parsedData = data;
  } else {
    console.warn('[GeminiProtocol] Unhandled message type:', typeof data);
    throw new Error('Unsupported message type');
  }

  return processServerMessage(parsedData);
}

/**
 * Process parsed server message and normalize it
 */
export function processServerMessage(data: any): ServerMessage {
  const result: ServerMessage = {
    audio: data.audio,
    serverContent: data.serverContent,
  };

  if (data.toolCall?.functionCalls?.length) {
    result.toolCall = {
      functionCalls: data.toolCall.functionCalls,
    };
  }

  if (data.sessionResumptionUpdate) {
    result.sessionResumptionUpdate = data.sessionResumptionUpdate;
  }

  if (data.goAway) {
    result.goAway = data.goAway;
  }

  if (data.generationComplete === true) {
    result.generationComplete = true;
  }

  // Handle setup completion acknowledgment
  if (data.setupComplete !== undefined) {
    result.setupComplete = data.setupComplete;
    return result;
  }

  // Handle event messages (transcript events)
  if (data.event) {
    const event: ServerEvent = data.event;

    // Check for transcript events
    if (event.transcript) {
      result.transcript = {
        text: event.transcript.text,
        isFinal: event.transcript.is_final || false,
        type: 'model'
      };
    }

    // Check for turn completion
    if (event.turnComplete) {
      result.turnComplete = true;
    }

    return result;
  }

  // Check for serverContent structure (main response container)
  if (data.serverContent) {
    const serverContent: ServerContent = data.serverContent;

    // Handle direct inputTranscription (user's speech)
    if (serverContent.inputTranscription && serverContent.inputTranscription.text) {
      const transcriptText = serverContent.inputTranscription.text;
      const hasEndPunctuation = /[.?!,;]\s*$/.test(transcriptText);
      const isFinal = serverContent.inputTranscription.is_final !== undefined
        ? serverContent.inputTranscription.is_final
        : hasEndPunctuation;

      result.transcript = {
        text: transcriptText,
        isFinal,
        type: 'user'
      };
    }

    // Handle top-level outputTranscription (model's generated speech)
    if (serverContent.outputTranscription && serverContent.outputTranscription.text) {
      result.transcript = {
        text: serverContent.outputTranscription.text,
        isFinal: serverContent.outputTranscription.is_final || false,
        type: 'model'
      };
    }

    // Check for text responses or audio within modelTurn parts
    if (serverContent.modelTurn && serverContent.modelTurn.parts) {
      const functionCalls: FunctionCall[] = [];

      serverContent.modelTurn.parts.forEach((part: any) => {
        // Handle transcript events within serverContent parts
        if (part.transcript && part.transcript.text) {
          result.transcript = {
            text: part.transcript.text,
            isFinal: part.transcript.is_final || false,
            type: 'model'
          };
        }

        // Check for 'outputTranscription' (model's generated speech transcript)
        if (part.outputTranscription && part.outputTranscription.text) {
          result.transcript = {
            text: part.outputTranscription.text,
            isFinal: part.outputTranscription.is_final || false,
            type: 'model'
          };
        }

        // Handle text parts directly
        if (part.text) {
          result.transcript = {
            text: part.text,
            isFinal: false,
            type: 'model'
          };
        }

        // Handle inline audio data
        if (part.inlineData) {
          if (part.inlineData.mimeType && part.inlineData.data) {
            result.audio = part.inlineData.data;
            result.mimeType = part.inlineData.mimeType;
          }
        }

        if (part.functionCall?.name) {
          functionCalls.push({
            id: part.functionCall.id,
            name: part.functionCall.name,
            args: part.functionCall.args,
          });
        }
      });

      if (functionCalls.length > 0) {
        result.toolCall = {
          functionCalls,
        };
      }
    }

    // Check for interruptions
    if (serverContent.interrupted) {
      result.interrupted = true;
    }

    // Check for turn completion
    if (serverContent.turnComplete) {
      result.turnComplete = true;
    }

    if (serverContent.generationComplete === true) {
      result.generationComplete = true;
    }
  }

  // Handle errors if present in the message
  if (data.error) {
    result.error = data.error.message || 'Server error';
  }

  return result;
}

/**
 * Extract audio data from various message formats
 */
export function extractAudioData(message: ServerMessage): string | null {
  if (message.audio) {
    return message.audio;
  }

  // Check if audio is embedded in serverContent
  if (message.serverContent && message.serverContent.modelTurn) {
    const parts = message.serverContent.modelTurn.parts;
    if (parts) {
      for (const part of parts) {
        if (part.inlineData && part.inlineData.data) {
          return part.inlineData.data;
        }
      }
    }
  }

  return null;
}

/**
 * Extract transcript from server message
 */
export function extractTranscript(message: ServerMessage): ServerMessage['transcript'] | null {
  return message.transcript || null;
}
