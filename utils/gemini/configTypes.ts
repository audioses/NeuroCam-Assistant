/*
 * Gemini API Config Types - Configuration, tool declarations, and orientation utilities
 */

/**
 * Activity handling options
 */
export type ActivityHandling =
  | 'ACTIVITY_HANDLING_UNSPECIFIED'
  | 'START_OF_ACTIVITY_INTERRUPTS'
  | 'NO_INTERRUPTION';

/**
 * Turn coverage options
 */
export type TurnCoverage =
  | 'TURN_COVERAGE_UNSPECIFIED'
  | 'TURN_INCLUDES_ONLY_ACTIVITY'
  | 'TURN_INCLUDES_ALL_INPUT';

/**
 * Context window compression settings for long-running Live API sessions
 */
export interface ContextWindowCompressionConfig {
  slidingWindow?: {
    [key: string]: any;
  };
  triggerTokens?: number;
}

/**
 * Session resumption settings for reconnecting while preserving server context
 */
export interface SessionResumptionConfig {
  handle?: string | null;
}

export type LiveImageToolName =
  | 'crop_to_region'
  | 'zoom_center'
  | 'rotate_image'
  | 'enhance_readability';

export interface ToolSchema {
  type: 'object';
  properties: Record<string, any>;
  required?: string[];
}

export interface FunctionDeclaration {
  name: LiveImageToolName;
  description: string;
  parameters: ToolSchema;
}

export interface ToolDeclaration {
  functionDeclarations: FunctionDeclaration[];
}

export interface CropToRegionArgs {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ZoomCenterArgs {
  zoomFactor: number;
}

export interface RotateImageArgs {
  degrees: number;
}

export interface EnhanceReadabilityArgs {
  preset?: 'document' | 'label' | 'screen' | 'general';
  upscaleFactor?: number;
}

export type LiveImageToolArgs =
  | CropToRegionArgs
  | ZoomCenterArgs
  | RotateImageArgs
  | EnhanceReadabilityArgs;

export interface FunctionCall {
  id?: string;
  name: string;
  args?: Record<string, any>;
}

export interface FunctionResponse {
  id?: string;
  name: string;
  response: Record<string, any>;
}

export interface ToolResponseMessage {
  functionResponses: FunctionResponse[];
}

export const LIVE_IMAGE_TOOL_DECLARATIONS: ToolDeclaration[] = [
  {
    functionDeclarations: [
      {
        name: 'crop_to_region',
        description:
          'Crop the latest camera frame to a normalized region when the target is visible but too small or off-center. Use only for an active user-requested visual task.',
        parameters: {
          type: 'object',
          properties: {
            x: {
              type: 'number',
              description: 'Normalized left coordinate from 0 to 1.',
            },
            y: {
              type: 'number',
              description: 'Normalized top coordinate from 0 to 1.',
            },
            width: {
              type: 'number',
              description: 'Normalized crop width from 0 to 1.',
            },
            height: {
              type: 'number',
              description: 'Normalized crop height from 0 to 1.',
            },
          },
          required: ['x', 'y', 'width', 'height'],
        },
      },
      {
        name: 'zoom_center',
        description:
          'Zoom into the center of the latest camera frame by cropping centrally and resizing back up. Use only when the relevant target is already near the center.',
        parameters: {
          type: 'object',
          properties: {
            zoomFactor: {
              type: 'number',
              description: 'Central zoom factor. Recommended range: 1.1 to 3.0.',
            },
          },
          required: ['zoomFactor'],
        },
      },
      {
        name: 'rotate_image',
        description:
          'Rotate the latest camera frame in 90-degree increments when phone orientation prevents reading or identification.',
        parameters: {
          type: 'object',
          properties: {
            degrees: {
              type: 'number',
              description: 'Rotation angle. Must be one of -270, -180, -90, 90, 180, or 270.',
            },
          },
          required: ['degrees'],
        },
      },
      {
        name: 'enhance_readability',
        description:
          'Apply a lightweight readability aid to the latest camera frame for text or labels when visibility is insufficient. This MVP approximates enhancement with a safe upscale pass rather than true sharpening.',
        parameters: {
          type: 'object',
          properties: {
            preset: {
              type: 'string',
              description: 'Optional context hint: document, label, screen, or general.',
            },
            upscaleFactor: {
              type: 'number',
              description: 'Optional upscale factor. Recommended range: 1.2 to 2.5.',
            },
          },
          required: [],
        },
      },
    ],
  },
];

/**
 * Gemini configuration interface
 */
export type MediaResolution =
  | 'MEDIA_RESOLUTION_UNSPECIFIED'
  | 'MEDIA_RESOLUTION_LOW'
  | 'MEDIA_RESOLUTION_MEDIUM'
  | 'MEDIA_RESOLUTION_HIGH';

export interface GeminiConfig {
  apiKey: string;
  model?: string;
  systemInstructions?: string;
  tools?: ToolDeclaration[];
  generationConfig?: {
    responseModalities?: string[];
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
    proactiveAudio?: boolean;
  };
  realtimeInputConfig?: {
    automaticActivityDetection?: {
      disabled?: boolean;
      startOfSpeechSensitivity?: string;
      endOfSpeechSensitivity?: string;
      prefixPaddingMs?: number;
      silenceDurationMs?: number;
    };
    activityHandling?: ActivityHandling;
    turnCoverage?: TurnCoverage;
  };
  thinkingConfig?: {
    thinkingBudget?: number;
    includeThoughts?: boolean;
  };
  contextWindowCompression?: ContextWindowCompressionConfig;
  sessionResumption?: SessionResumptionConfig;
}

/**
 * Device orientation from DeviceMotion sensor (Euler angles in radians).
 * beta: tilt front-to-back (-pi to pi; ~0 = flat, ~pi/2 = upright portrait)
 * gamma: tilt left-to-right (-pi/2 to pi/2; ~+/-pi/2 = landscape)
 * alpha: compass heading (0 to 2pi)
 */
export interface OrientationData {
  beta: number;
  gamma: number;
  alpha: number;
}

/**
 * Convert device orientation angles to a human-readable description for the model.
 */
export function describeOrientation(o: OrientationData): string {
  const betaDeg = (o.beta * 180) / Math.PI;
  const gammaDeg = (o.gamma * 180) / Math.PI;

  // Determine phone posture from beta (front-back tilt)
  let posture: string;
  const absBeta = Math.abs(betaDeg);
  if (absBeta < 20) {
    posture = 'flat/face-up';
  } else if (absBeta > 160) {
    posture = 'flat/face-down';
  } else if (absBeta >= 60 && absBeta <= 120) {
    posture = 'upright';
  } else if (absBeta < 60) {
    posture = 'tilted-back';
  } else {
    posture = 'tilted-forward';
  }

  // Determine portrait vs landscape from gamma (left-right tilt)
  let rotation: string;
  const absGamma = Math.abs(gammaDeg);
  if (absGamma < 30) {
    rotation = 'portrait';
  } else if (absGamma > 60) {
    rotation = gammaDeg > 0 ? 'landscape-right' : 'landscape-left';
  } else {
    rotation = gammaDeg > 0 ? 'tilted-right' : 'tilted-left';
  }

  return `${rotation}, ${posture}`;
}
