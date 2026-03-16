import * as FileSystem from 'expo-file-system/legacy';
import { Action, SaveFormat, manipulateAsync } from 'expo-image-manipulator';
import { Image } from 'react-native';
import {
  FunctionCall,
  FunctionResponse,
  LiveImageToolName,
  OrientationData,
} from '../utils/gemini/types';

// ── Constants ──────────────────────────────────────────────────────────────────

export const TOOL_EXECUTION_TIMEOUT_MS = 5000;
export const TOOL_USER_TURN_WINDOW_MS = 15000;
export const MAX_TOOL_FRAME_AGE_MS = 6000;
export const MAX_TOOL_CALLS_PER_USER_TURN = 2;
export const MAX_SAME_TOOL_CALLS_PER_TURN = 2;
export const MIN_CROP_DIMENSION_FRACTION = 0.08;
export const MIN_CROP_AREA_FRACTION = 0.02;
export const TOOL_RESULT_SIGNATURE_PREVIEW_LENGTH = 48;
export const ALLOWED_IMAGE_TOOLS = new Set<LiveImageToolName>([
  'crop_to_region',
  'zoom_center',
  'rotate_image',
  'enhance_readability',
]);

// ── Types ──────────────────────────────────────────────────────────────────────

export type CachedFrame = {
  id: string;
  base64: string;
  createdAt: number;
  orientation?: OrientationData;
  signature: string;
};

export type ToolExecutionSuccess = {
  ok: true;
  outputFrameId: string;
  transformedBase64: string;
  sourceFrameId: string;
  summary: Record<string, any>;
  approximation?: string;
};

export type ToolExecutionFailure = {
  ok: false;
  code: string;
  message: string;
  details?: Record<string, any>;
};

export type ToolExecutionResult = ToolExecutionSuccess | ToolExecutionFailure;

// ── Validation context ─────────────────────────────────────────────────────────

export type ValidateToolCallContext = {
  isToolBusy: boolean;
  isUserTurnActive: boolean;
  currentTurnId: number;
  lastUserTurnAt: number;
  toolCallsUsedThisTurn: number;
  sameCallAttemptsThisTurn: number;
  argsHash: string;
};

// ── Pure helper functions ──────────────────────────────────────────────────────

export const stableStringify = (value: unknown): string => {
  if (value === null || value === undefined) {
    return String(value);
  }

  if (typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );

  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(',')}}`;
};

export const createPayloadSignature = (payload: string): string => {
  const head = payload.slice(0, TOOL_RESULT_SIGNATURE_PREVIEW_LENGTH);
  const tail = payload.slice(-TOOL_RESULT_SIGNATURE_PREVIEW_LENGTH);
  return `${payload.length}:${head}:${tail}`;
};

export const getImageSize = (uri: string): Promise<{ width: number; height: number }> =>
  new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (error) => reject(error)
    );
  });

export const withTimeout = async <T,>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMessage: string
): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  return Promise.race([
    promise.finally(() => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }),
    new Promise<T>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(errorMessage)), timeoutMs);
    }),
  ]);
};

// ── buildToolFailureResponse ───────────────────────────────────────────────────

export const buildToolFailureResponse = (
  call: FunctionCall,
  failure: ToolExecutionFailure
): FunctionResponse => ({
  id: call.id,
  name: call.name,
  response: {
    ok: false,
    status: 'error',
    code: failure.code,
    message: failure.message,
    details: failure.details ?? null,
  },
});

// ── validateToolCall ───────────────────────────────────────────────────────────

/**
 * Validates whether a set of tool calls can proceed.
 * Returns `null` if valid, or a `ToolExecutionFailure` describing the rejection reason.
 */
export const validateToolCall = (
  functionCalls: FunctionCall[],
  ctx: ValidateToolCallContext
): ToolExecutionFailure | null => {
  if (ctx.isToolBusy) {
    return {
      ok: false,
      code: 'TOOL_BUSY',
      message: 'Another image tool request is already being processed.',
    };
  }

  if (functionCalls.length > 1) {
    return {
      ok: false,
      code: 'MULTI_TOOL_CALL_NOT_ALLOWED',
      message: 'Only one image tool call may be processed at a time.',
    };
  }

  const call = functionCalls[0];

  if (!ALLOWED_IMAGE_TOOLS.has(call.name as LiveImageToolName)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_TOOL',
      message: `Tool ${call.name} is not allowed in this client.`,
    };
  }

  if (ctx.isUserTurnActive) {
    return {
      ok: false,
      code: 'USER_TURN_ACTIVE',
      message: 'Tool execution is blocked while user speech or PTT handoff is active.',
    };
  }

  const currentTurnAgeMs = Date.now() - ctx.lastUserTurnAt;
  if (ctx.currentTurnId <= 0 || currentTurnAgeMs > TOOL_USER_TURN_WINDOW_MS) {
    return {
      ok: false,
      code: 'NO_ACTIVE_USER_TURN',
      message: 'Image tools are only available for a recent user-requested visual task.',
      details: {
        userTurnAgeMs: currentTurnAgeMs,
      },
    };
  }

  if (ctx.toolCallsUsedThisTurn >= MAX_TOOL_CALLS_PER_USER_TURN) {
    return {
      ok: false,
      code: 'TOOL_LIMIT_REACHED',
      message: 'Maximum image tool calls reached for this user turn.',
      details: {
        maxToolCallsPerUserTurn: MAX_TOOL_CALLS_PER_USER_TURN,
      },
    };
  }

  if (ctx.sameCallAttemptsThisTurn >= MAX_SAME_TOOL_CALLS_PER_TURN) {
    return {
      ok: false,
      code: 'RETRY_LIMIT_REACHED',
      message: 'Retry limit reached for the same image tool arguments in this user turn.',
      details: {
        maxAttempts: MAX_SAME_TOOL_CALLS_PER_TURN,
      },
    };
  }

  return null;
};

// ── executeImageTool ───────────────────────────────────────────────────────────

/**
 * Executes an image manipulation tool call against the provided cached frame.
 * Pure async function — no React hooks or refs.
 */
export const executeImageTool = async (
  call: FunctionCall,
  sourceFrame: CachedFrame
): Promise<ToolExecutionResult> => {
  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory) {
    return {
      ok: false,
      code: 'NO_CACHE_DIR',
      message: 'Cache directory is unavailable on this device.',
    };
  }

  const sourceUri = `${cacheDirectory}tool_source_${sourceFrame.id}.jpg`;
  let outputUri: string | null = null;

  try {
    const frameAgeMs = Date.now() - sourceFrame.createdAt;
    if (frameAgeMs > MAX_TOOL_FRAME_AGE_MS) {
      return {
        ok: false,
        code: 'STALE_FRAME',
        message: 'The latest cached frame is too old for safe tool execution.',
        details: {
          frameAgeMs,
          maxFrameAgeMs: MAX_TOOL_FRAME_AGE_MS,
        },
      };
    }

    await FileSystem.writeAsStringAsync(sourceUri, sourceFrame.base64, {
      encoding: FileSystem.EncodingType.Base64,
    });

    const { width, height } = await getImageSize(sourceUri);
    if (width <= 0 || height <= 0) {
      return {
        ok: false,
        code: 'INVALID_SOURCE_DIMENSIONS',
        message: 'Source frame dimensions could not be resolved.',
      };
    }

    let actions: Action[] = [];
    let summary: Record<string, any> = {};
    let approximation: string | undefined;

    switch (call.name as LiveImageToolName) {
      case 'crop_to_region': {
        const x = Number(call.args?.x);
        const y = Number(call.args?.y);
        const cropWidth = Number(call.args?.width);
        const cropHeight = Number(call.args?.height);

        const invalidArgs = [x, y, cropWidth, cropHeight].some(
          (value) => !Number.isFinite(value)
        );
        if (invalidArgs) {
          return {
            ok: false,
            code: 'INVALID_ARGS',
            message: 'crop_to_region requires finite numeric x, y, width, and height.',
          };
        }

        if (
          x < 0 ||
          y < 0 ||
          cropWidth <= 0 ||
          cropHeight <= 0 ||
          x + cropWidth > 1 ||
          y + cropHeight > 1
        ) {
          return {
            ok: false,
            code: 'OUT_OF_BOUNDS',
            message: 'crop_to_region arguments must remain within normalized 0..1 bounds.',
          };
        }

        if (
          cropWidth < MIN_CROP_DIMENSION_FRACTION ||
          cropHeight < MIN_CROP_DIMENSION_FRACTION ||
          cropWidth * cropHeight < MIN_CROP_AREA_FRACTION
        ) {
          return {
            ok: false,
            code: 'CROP_TOO_SMALL',
            message: 'crop_to_region requested an unrealistically tiny crop region.',
            details: {
              minDimensionFraction: MIN_CROP_DIMENSION_FRACTION,
              minAreaFraction: MIN_CROP_AREA_FRACTION,
            },
          };
        }

        const originX = Math.round(x * width);
        const originY = Math.round(y * height);
        const targetWidth = Math.max(1, Math.round(cropWidth * width));
        const targetHeight = Math.max(1, Math.round(cropHeight * height));

        actions = [
          {
            crop: {
              originX,
              originY,
              width: targetWidth,
              height: targetHeight,
            },
          },
        ];
        summary = {
          operation: 'crop',
          normalizedRegion: { x, y, width: cropWidth, height: cropHeight },
          pixelRegion: { originX, originY, width: targetWidth, height: targetHeight },
        };
        break;
      }

      case 'zoom_center': {
        const zoomFactor = Number(call.args?.zoomFactor);
        if (!Number.isFinite(zoomFactor) || zoomFactor <= 1 || zoomFactor > 3) {
          return {
            ok: false,
            code: 'INVALID_ARGS',
            message: 'zoom_center requires zoomFactor in the range (1, 3].',
          };
        }

        const cropWidth = Math.max(1, Math.round(width / zoomFactor));
        const cropHeight = Math.max(1, Math.round(height / zoomFactor));
        const originX = Math.max(0, Math.round((width - cropWidth) / 2));
        const originY = Math.max(0, Math.round((height - cropHeight) / 2));

        if (
          cropWidth / width < MIN_CROP_DIMENSION_FRACTION ||
          cropHeight / height < MIN_CROP_DIMENSION_FRACTION ||
          (cropWidth * cropHeight) / (width * height) < MIN_CROP_AREA_FRACTION
        ) {
          return {
            ok: false,
            code: 'ZOOM_TOO_STRONG',
            message: 'zoom_center would create an unrealistically tiny source crop.',
          };
        }

        actions = [
          {
            crop: {
              originX,
              originY,
              width: cropWidth,
              height: cropHeight,
            },
          },
          {
            resize: {
              width,
              height,
            },
          },
        ];
        summary = {
          operation: 'zoom_center',
          zoomFactor,
          sourceCrop: { originX, originY, width: cropWidth, height: cropHeight },
        };
        break;
      }

      case 'rotate_image': {
        const degrees = Number(call.args?.degrees);
        const allowedDegrees = new Set([-270, -180, -90, 90, 180, 270]);
        if (!Number.isFinite(degrees) || !allowedDegrees.has(degrees)) {
          return {
            ok: false,
            code: 'INVALID_ARGS',
            message:
              'rotate_image requires degrees to be one of -270, -180, -90, 90, 180, or 270.',
          };
        }

        actions = [{ rotate: degrees }];
        summary = {
          operation: 'rotate',
          degrees,
        };
        break;
      }

      case 'enhance_readability': {
        const preset =
          typeof call.args?.preset === 'string' &&
          ['document', 'label', 'screen', 'general'].includes(call.args.preset)
            ? call.args.preset
            : 'general';
        const rawUpscale = Number(call.args?.upscaleFactor);
        const defaultUpscale = preset === 'screen' ? 1.25 : preset === 'document' ? 1.8 : 1.6;
        const upscaleFactor = Number.isFinite(rawUpscale)
          ? Math.min(2.5, Math.max(1.1, rawUpscale))
          : defaultUpscale;

        actions = [
          {
            resize: {
              width: Math.max(1, Math.round(width * upscaleFactor)),
              height: Math.max(1, Math.round(height * upscaleFactor)),
            },
          },
        ];
        summary = {
          operation: 'enhance_readability',
          preset,
          upscaleFactor,
        };
        approximation =
          'enhance_readability was approximated with a high-quality upscale pass because Expo MVP tooling does not provide a true sharpening or contrast pipeline here.';
        break;
      }

      default:
        return {
          ok: false,
          code: 'UNSUPPORTED_TOOL',
          message: `Unsupported tool: ${call.name}`,
        };
    }

    const manipulated = await manipulateAsync(sourceUri, actions, {
      compress: 1,
      format: SaveFormat.JPEG,
      base64: true,
    });

    outputUri = manipulated.uri;

    if (!manipulated.base64 || manipulated.base64.length < 800) {
      return {
        ok: false,
        code: 'EMPTY_RESULT',
        message: 'Image transform completed but returned an unusable frame.',
      };
    }

    return {
      ok: true,
      outputFrameId: `tool-frame-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      transformedBase64: manipulated.base64,
      sourceFrameId: sourceFrame.id,
      summary: {
        ...summary,
        outputWidth: manipulated.width,
        outputHeight: manipulated.height,
      },
      approximation,
    };
  } catch (error) {
    return {
      ok: false,
      code: 'TRANSFORM_FAILED',
      message: error instanceof Error ? error.message : 'Tool execution failed.',
    };
  } finally {
    void FileSystem.deleteAsync(sourceUri, { idempotent: true }).catch(() => undefined);
    if (outputUri) {
      void FileSystem.deleteAsync(outputUri, { idempotent: true }).catch(() => undefined);
    }
  }
};
