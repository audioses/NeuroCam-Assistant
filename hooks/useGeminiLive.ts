import { useCallback, useEffect, useRef, useState } from 'react';
import { BASE_SYSTEM_INSTRUCTION } from '../utils/assistantModes';
import type GeminiClient from '../utils/gemini-client/GeminiClient';
import type { HeartbeatManager } from '../utils/HeartbeatManager';
import type { FunctionCall, OrientationData } from '../utils/gemini/types';
import useAudioStreamer from './useAudioStreamer';
import {
  CachedFrame,
  createPayloadSignature,
  executeImageTool,
  validateToolCall,
  buildToolFailureResponse,
  stableStringify,
  withTimeout,
  TOOL_EXECUTION_TIMEOUT_MS,
  ValidateToolCallContext,
} from './imageToolExecutor';
import { TranscriptBuffer } from './transcriptBuffer';
import { useServerMessageHandler } from './useServerMessageHandler';
import { useGeminiConnection } from './useGeminiConnection';

type ResponseMode = 'audio' | 'transcript';

type UseGeminiLiveReturn = {
  connect: (systemInstruction?: string) => Promise<void>;
  disconnect: () => void;
  updateHeartbeatConfig: (options: {
    minIntervalMs?: number;
    maxIntervalMs?: number;
    changeThreshold?: number;
  }) => void;
  sendFrame: (
    base64Image: string,
    orientation?: { beta: number; gamma: number; alpha: number },
    options?: { dispatchStrategy?: 'heartbeat' | 'direct'; variant?: 'context' | 'detail' }
  ) => void;
  sendAudio: (base64Audio: string) => void;
  sendText: (text: string) => void;
  sendAudioStreamEnd: () => void;
  sendTurnComplete: () => void;
  forceReply: () => void;
  setLocalUserSpeaking: (speaking: boolean) => void;
  applyCooldownOverrides: (overrides?: { postSpokenDelayMs?: number; postSilentDelayMs?: number; minNudgeIntervalMs?: number }) => void;
  setFrameMetadata: (metadata: { torchActive: boolean; lightingMode: string; captureMode: string }) => void;
  isConnected: boolean;
  isSpeaking: boolean;
  transcript: string;
  isTranscriptFinal: boolean;
  accumulatedTranscript: string;
  clearTranscript: () => void;
  responseMode: ResponseMode;
  setResponseMode: (mode: ResponseMode) => void;
};

export const DEFAULT_SYSTEM_INSTRUCTION = BASE_SYSTEM_INSTRUCTION;

export function useGeminiLive(apiKey?: string): UseGeminiLiveReturn {
  const key = apiKey || process.env.EXPO_PUBLIC_GEMINI_API_KEY || '';

  // ── Shared refs (owned here, passed to sub-hooks) ────────────────
  const clientRef = useRef<GeminiClient | null>(null);
  const heartbeatManagerRef = useRef<HeartbeatManager | null>(null);
  const framesQueueRef = useRef<string[]>([]);

  // ── Local UI state ───────────────────────────────────────────────
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [isTranscriptFinal, setIsTranscriptFinal] = useState(false);
  const [accumulatedTranscript, setAccumulatedTranscript] = useState('');
  const [responseMode, setResponseModeState] = useState<ResponseMode>('audio');
  const responseModeRef = useRef<ResponseMode>('audio');

  // ── Audio refs ───────────────────────────────────────────────────
  const audioQueueRef = useRef<string[]>([]);
  const onNewAudioChunkRef = useRef<((chunk: string) => void) | null>(null);
  const resetAudioPlaybackRef = useRef<(() => Promise<void>) | null>(null);
  const resetAudioModeRef = useRef<(() => Promise<void>) | null>(null);
  const isPlaybackActiveRef = useRef<(() => boolean) | null>(null);

  // ── Transcript buffer ────────────────────────────────────────────
  const transcriptRef = useRef(new TranscriptBuffer());
  const modelTurnIdRef = useRef(0);
  const playbackTurnIdRef = useRef(0);

  // ── Tool-call tracking refs ──────────────────────────────────────
  const latestFrameRef = useRef<CachedFrame | null>(null);
  const frameIdCounterRef = useRef(0);
  const currentUserTurnIdRef = useRef(0);
  const lastUserTurnAtRef = useRef(0);
  const toolCallsPerTurnRef = useRef(new Map<number, number>());
  const toolArgsAttemptsPerTurnRef = useRef(new Map<string, number>());
  const lastToolResultSignaturePerTurnRef = useRef(new Map<number, string>());
  const activeToolExecutionRef = useRef(false);

  // ── Transcript helpers ───────────────────────────────────────────
  const clearTranscript = useCallback(() => {
    setTranscript('');
    setAccumulatedTranscript('');
    setIsTranscriptFinal(false);
  }, []);

  // ── beginNewUserTurn ─────────────────────────────────────────────
  const beginNewUserTurn = useCallback(() => {
    currentUserTurnIdRef.current += 1;
    lastUserTurnAtRef.current = Date.now();
    toolCallsPerTurnRef.current.delete(currentUserTurnIdRef.current - 1);
    lastToolResultSignaturePerTurnRef.current.delete(currentUserTurnIdRef.current - 1);

    for (const k of Array.from(toolArgsAttemptsPerTurnRef.current.keys())) {
      if (!k.startsWith(`${currentUserTurnIdRef.current}:`)) {
        toolArgsAttemptsPerTurnRef.current.delete(k);
      }
    }
  }, []);

  // ── handleToolCalls ──────────────────────────────────────────────
  const handleToolCalls = useCallback(
    async (functionCalls: FunctionCall[]) => {
      const client = clientRef.current;
      if (!client || functionCalls.length === 0) return;

      const call = functionCalls[0];
      const currentTurnId = currentUserTurnIdRef.current;
      const argsHash = stableStringify(call.args ?? {});
      const retryKey = `${currentTurnId}:${call.name}:${argsHash}`;
      const usedCount = toolCallsPerTurnRef.current.get(currentTurnId) ?? 0;
      const sameCallAttempts = toolArgsAttemptsPerTurnRef.current.get(retryKey) ?? 0;

      const ctx: ValidateToolCallContext = {
        isToolBusy: activeToolExecutionRef.current,
        isUserTurnActive: client.isUserTurnActive(),
        currentTurnId,
        lastUserTurnAt: lastUserTurnAtRef.current,
        toolCallsUsedThisTurn: usedCount,
        sameCallAttemptsThisTurn: sameCallAttempts,
        argsHash,
      };

      const rejection = validateToolCall(functionCalls, ctx);
      if (rejection) {
        client.sendToolResponse(
          functionCalls.map((fc) => buildToolFailureResponse(fc, rejection))
        );
        return;
      }

      activeToolExecutionRef.current = true;
      client.setToolExecutionActive(true);
      toolCallsPerTurnRef.current.set(currentTurnId, usedCount + 1);
      toolArgsAttemptsPerTurnRef.current.set(retryKey, sameCallAttempts + 1);

      try {
        const sourceFrame = latestFrameRef.current;
        if (!sourceFrame) {
          client.sendToolResponse([
            buildToolFailureResponse(call, {
              ok: false,
              code: 'NO_FRAME',
              message: 'No cached camera frame is available for tool execution.',
            }),
          ]);
          return;
        }

        const result = await withTimeout(
          executeImageTool(call, sourceFrame),
          TOOL_EXECUTION_TIMEOUT_MS,
          'Tool execution timed out.'
        );

        if (!result.ok) {
          client.sendToolResponse([buildToolFailureResponse(call, result)]);
          return;
        }

        const resultSignature = createPayloadSignature(result.transformedBase64);
        const sourceFrameSignature = latestFrameRef.current?.signature;
        const lastResultSignature = lastToolResultSignaturePerTurnRef.current.get(currentTurnId);

        if (sourceFrameSignature && sourceFrameSignature === resultSignature) {
          client.sendToolResponse([
            buildToolFailureResponse(call, {
              ok: false,
              code: 'NO_MEANINGFUL_CHANGE',
              message: 'Tool output was too similar to the source frame to resend.',
            }),
          ]);
          return;
        }

        if (lastResultSignature && lastResultSignature === resultSignature) {
          client.sendToolResponse([
            buildToolFailureResponse(call, {
              ok: false,
              code: 'DUPLICATE_RESULT',
              message: 'Tool result was too similar to the previous transformed frame.',
            }),
          ]);
          return;
        }

        lastToolResultSignaturePerTurnRef.current.set(currentTurnId, resultSignature);
        client.sendRealtimeInput(result.transformedBase64, latestFrameRef.current?.orientation);
        client.sendToolResponse([
          {
            id: call.id,
            name: call.name,
            response: {
              ok: true,
              status: 'success',
              sourceFrameId: result.sourceFrameId,
              outputFrameId: result.outputFrameId,
              deliveredVia: 'realtimeInput',
              summary: result.summary,
              approximation: result.approximation ?? null,
            },
          },
        ]);
      } catch (error) {
        client.sendToolResponse([
          buildToolFailureResponse(call, {
            ok: false,
            code: 'TIMEOUT',
            message: error instanceof Error ? error.message : 'Tool execution timed out.',
          }),
        ]);
      } finally {
        activeToolExecutionRef.current = false;
        client.setToolExecutionActive(false);
      }
    },
    []
  );

  // Ref-based bridge for setIsConnected: the server message handler is created
  // before the connection hook, so we use a ref that gets patched once the
  // connection hook provides its setter.
  const setIsConnectedRef = useRef<(v: boolean) => void>(() => {});
  const stableSetIsConnected = useCallback((v: boolean) => {
    setIsConnectedRef.current(v);
  }, []);

  // ── Server message handler (extracted hook) ──────────────────────
  const handleServerMessage = useServerMessageHandler({
    transcriptRef,
    audioQueueRef,
    onNewAudioChunkRef,
    resetAudioPlaybackRef,
    responseModeRef,
    clientRef,
    modelTurnIdRef,
    playbackTurnIdRef,
    isPlaybackActiveRef,
    handleToolCalls,
    beginNewUserTurn,
    lastUserTurnAtRef,
    setIsConnected: stableSetIsConnected,
    setIsSpeaking,
    setTranscript,
    setIsTranscriptFinal,
    setAccumulatedTranscript,
  });

  // ── Disconnect cleanup callback ──────────────────────────────────
  const onDisconnectCleanup = useCallback(() => {
    transcriptRef.current.resetModelTurn();
    modelTurnIdRef.current += 1;
    transcriptRef.current.clearUserSpeechState();
    transcriptRef.current.resetFinalTranscriptHistory();
    latestFrameRef.current = null;
    activeToolExecutionRef.current = false;
    audioQueueRef.current = [];
    void resetAudioPlaybackRef.current?.();
    void resetAudioModeRef.current?.();
    setIsSpeaking(false);
    clearTranscript();
  }, [clearTranscript]);

  // ── Connection (extracted hook) ──────────────────────────────────
  const connection = useGeminiConnection({
    apiKey: key,
    clientRef,
    heartbeatManagerRef,
    framesQueueRef,
    handleServerMessage,
    onDisconnectCleanup,
  });

  // Patch the ref bridge now that connection.setIsConnected is available.
  setIsConnectedRef.current = connection.setIsConnected;

  // ── Response mode sync ───────────────────────────────────────────
  const setResponseMode = useCallback((mode: ResponseMode) => {
    setResponseModeState(mode);
  }, []);

  useEffect(() => {
    responseModeRef.current = responseMode;
    if (responseMode === 'transcript') {
      audioQueueRef.current = [];
      setIsSpeaking(false);
      void resetAudioPlaybackRef.current?.();
    }
  }, [responseMode]);

  // ── Wire audio streamer ──────────────────────────────────────────
  useAudioStreamer({
    onRegisterChunkCallback: (cb) => { onNewAudioChunkRef.current = cb; },
    onRegisterResetCallback: (reset) => { resetAudioPlaybackRef.current = reset; },
    onRegisterIsPlaybackActiveCallback: (cb) => { isPlaybackActiveRef.current = cb; },
    onRegisterResetAudioModeCallback: (reset) => { resetAudioModeRef.current = reset; },
    onPlaybackFinished: () => {
      if (audioQueueRef.current.length === 0) {
        setIsSpeaking(false);
      }
    },
  });

  // ── Public API methods ───────────────────────────────────────────
  const updateHeartbeatConfig = useCallback(
    (options: { minIntervalMs?: number; maxIntervalMs?: number; changeThreshold?: number }) => {
      heartbeatManagerRef.current?.updateConfig(options);
    },
    []
  );

  const sendFrame = useCallback((
    base64Image: string,
    orientation?: { beta: number; gamma: number; alpha: number },
    options?: { dispatchStrategy?: 'heartbeat' | 'direct'; variant?: 'context' | 'detail' }
  ) => {
    if (!base64Image || typeof base64Image !== 'string') {
      console.warn('useGeminiLive: invalid frame payload');
      return;
    }

    const orientationData: OrientationData | undefined = orientation
      ? { beta: orientation.beta, gamma: orientation.gamma, alpha: orientation.alpha }
      : undefined;

    latestFrameRef.current = {
      id: `camera-frame-${++frameIdCounterRef.current}`,
      base64: base64Image,
      createdAt: Date.now(),
      orientation: orientationData,
      signature: createPayloadSignature(base64Image),
    };

    if (!clientRef.current || !clientRef.current.isConnected()) {
      if (framesQueueRef.current.length >= 5) framesQueueRef.current.shift();
      framesQueueRef.current.push(base64Image);
      return;
    }

    try {
      if (!base64Image.startsWith('/9j/')) {
        console.warn('useGeminiLive: frame does not look like JPEG (/9j/ header missing)');
      }
      if (base64Image.length < 1000) {
        console.warn('useGeminiLive: frame too small, skipping send length=', base64Image.length);
        return;
      }

      if (options?.dispatchStrategy === 'direct') {
        clientRef.current.sendRealtimeInput(base64Image, orientationData, options?.variant);
        return;
      }

      if (heartbeatManagerRef.current) {
        heartbeatManagerRef.current.queueFrame(base64Image, orientationData);
      } else {
        clientRef.current.sendRealtimeInput(base64Image, orientationData, options?.variant);
      }
    } catch (e) {
      console.error('useGeminiLive: failed to send frame', e);
    }
  }, []);

  const sendAudio = useCallback((base64Audio: string) => {
    if (!clientRef.current?.isConnected()) return;
    try {
      clientRef.current.sendAudioChunk(base64Audio);
    } catch (e) {
      console.error('useGeminiLive: failed to send audio', e);
    }
  }, []);

  const sendText = useCallback((text: string) => {
    if (!clientRef.current) {
      console.warn('useGeminiLive: sendText called before connect');
      return;
    }
    if (!clientRef.current.isConnected()) {
      console.warn('useGeminiLive: sendText called but WebSocket is not ready');
      return;
    }
    try {
      clientRef.current.sendText(text);
    } catch (e) {
      console.error('useGeminiLive: failed to send text', e);
    }
  }, []);

  const setFrameMetadata = useCallback((metadata: { torchActive: boolean; lightingMode: string; captureMode: string }) => {
    clientRef.current?.setFrameMetadata(metadata);
  }, []);

  const sendAudioStreamEnd = useCallback(() => {
    if (!clientRef.current?.isConnected()) return;
    try {
      clientRef.current.sendAudioStreamEnd();
    } catch (e) {
      console.error('useGeminiLive: failed to send audioStreamEnd', e);
    }
  }, []);

  const sendTurnComplete = useCallback(() => {
    if (!clientRef.current?.isConnected()) return;
    try {
      clientRef.current.sendTurnComplete();
    } catch (e) {
      console.error('useGeminiLive: failed to send turnComplete', e);
    }
  }, []);

  const forceReply = useCallback(() => {
    if (!clientRef.current?.isConnected()) return;
    try {
      clientRef.current.triggerVisionTurn();
    } catch (e) {
      console.error('useGeminiLive: failed to force reply', e);
    }
  }, []);

  const setLocalUserSpeaking = useCallback((speaking: boolean) => {
    if (!clientRef.current) return;
    try {
      clientRef.current.setLocalUserSpeaking(speaking);
    } catch (e) {
      console.error('useGeminiLive: failed to set local user speaking', e);
    }
  }, []);

  const applyCooldownOverrides = (overrides?: { postSpokenDelayMs?: number; postSilentDelayMs?: number; minNudgeIntervalMs?: number }) => {
    clientRef.current?.applyCooldownOverrides(overrides);
  };

  return {
    connect: connection.connect,
    disconnect: connection.disconnect,
    updateHeartbeatConfig,
    sendFrame,
    sendAudio,
    sendText,
    sendAudioStreamEnd,
    sendTurnComplete,
    forceReply,
    setLocalUserSpeaking,
    applyCooldownOverrides,
    setFrameMetadata,
    isConnected: connection.isConnected,
    isSpeaking,
    transcript,
    isTranscriptFinal,
    accumulatedTranscript,
    clearTranscript,
    responseMode,
    setResponseMode,
  };
}

export default useGeminiLive;
