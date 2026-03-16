/*
 * Gemini API Message Types - Client and server message interfaces
 */

import type {
  ToolDeclaration,
  ToolResponseMessage,
  FunctionCall,
  MediaResolution,
  ActivityHandling,
  TurnCoverage,
} from './configTypes';

/**
 * Client message interface for sending data to Gemini API
 */
export interface ClientMessage {
  setup?: any;
  realtimeInput?: any;
  clientContent?: any;
  toolResponse?: ToolResponseMessage;
  [key: string]: any;
}

/**
 * Server message interface for receiving data from Gemini API
 */
export interface ServerMessage {
  // server can respond with various fields; we pick out audio and serverContent
  audio?: string; // base64-encoded PCM or WAV chunk
  serverContent?: any;
  toolCall?: ToolCallMessage;
  transcript?: {
    text: string;
    isFinal: boolean;
    type: 'user' | 'model';
  };
  turnComplete?: boolean;
  interrupted?: boolean;
  error?: string;
  [key: string]: any;
}

/**
 * Realtime input message interface
 */
export interface RealtimeInputMessage {
  video?: {
    mimeType: string;
    data: string; // base64 encoded
  };
  audio?: {
    mimeType: string;
    data: string; // base64 encoded
  };
  text?: string; // text context (e.g., gyroscope orientation data)
  activityStart?: {};
  activityEnd?: {};
  audioStreamEnd?: boolean;
}

/**
 * Setup message interface
 */
export interface SetupMessage {
  model: string;
  systemInstruction: {
    parts: Array<{
      text: string;
    }>;
  };
  generationConfig: {
    responseModalities: string[];
    temperature?: number;
    topP?: number;
    topK?: number;
    presencePenalty?: number;
    frequencyPenalty?: number;
    mediaResolution?: MediaResolution;
    [key: string]: any;
  };
  inputAudioTranscription?: {};
  outputAudioTranscription?: {};
  proactivity?: {
    proactiveAudio: boolean;
  };
  realtimeInputConfig?: {
    automaticActivityDetection: {
      disabled: boolean;
      startOfSpeechSensitivity: string;
      endOfSpeechSensitivity: string;
      prefixPaddingMs: number;
      silenceDurationMs: number;
    };
    activityHandling?: ActivityHandling;
    turnCoverage?: TurnCoverage;
  };
  thinkingConfig?: {
    thinkingBudget?: number;
    includeThoughts?: boolean;
  };
  tools?: ToolDeclaration[];
  contextWindowCompression?: import('./configTypes').ContextWindowCompressionConfig;
  sessionResumption?: import('./configTypes').SessionResumptionConfig;
}

/**
 * Client content message interface
 */
export interface ClientContentMessage {
  turns?: Array<{
    role: string;
    parts: Array<{
      text: string;
    }>;
  }>;
  turnComplete?: boolean;
}

/**
 * Tool call message from server
 */
export interface ToolCallMessage {
  functionCalls: FunctionCall[];
}

/**
 * Message listener type for handling server messages
 */
export type MessageListener = (msg: ServerMessage) => void;

/**
 * WebSocket connection state type
 */
export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

/**
 * Server content structure
 */
export interface ServerContent {
  inputTranscription?: {
    text: string;
    is_final?: boolean;
  };
  outputTranscription?: {
    text: string;
    is_final?: boolean;
  };
  modelTurn?: {
    parts?: Array<{
      text?: string;
      thought?: boolean;
      functionCall?: FunctionCall;
      transcript?: {
        text: string;
        is_final?: boolean;
      };
      outputTranscription?: {
        text: string;
        is_final?: boolean;
      };
      inlineData?: {
        mimeType: string;
        data: string; // base64 encoded
      };
    }>;
  };
  interrupted?: boolean;
  turnComplete?: boolean;
  generationComplete?: boolean;
}

export interface SessionResumptionUpdate {
  resumable?: boolean;
  newHandle?: string;
}

export interface GoAway {
  timeLeft?: string | number | { seconds?: string | number; nanos?: string | number };
}

/**
 * Server event structure
 */
export interface ServerEvent {
  transcript?: {
    text: string;
    is_final?: boolean;
  };
  turnComplete?: boolean;
}
