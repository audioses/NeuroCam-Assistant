import { useCallback, useRef } from 'react';
import { perfLog, isPerfEnabled } from '../utils/perf';
import type { ServerMessage } from '../utils/gemini-client/GeminiClient';
import type { FunctionCall } from '../utils/gemini/types';
import type { TranscriptBuffer } from './transcriptBuffer';
import type GeminiClient from '../utils/gemini-client/GeminiClient';

// ── Constants ────────────────────────────────────────────────────────────────
export const SESSION_RESUMPTION_LOG_COOLDOWN_MS = 15000;
export const GO_AWAY_LOG_COOLDOWN_MS = 10000;
export const ENABLE_VERBOSE_TRANSCRIPT_CHUNK_LOGS =
  __DEV__ && process.env.EXPO_PUBLIC_VERBOSE_TRANSCRIPT_LOGS === 'true';

// ── Types ────────────────────────────────────────────────────────────────────

export interface ServerMessageHandlerDeps {
  transcriptRef: React.MutableRefObject<TranscriptBuffer>;
  audioQueueRef: React.MutableRefObject<string[]>;
  onNewAudioChunkRef: React.MutableRefObject<((chunk: string) => void) | null>;
  resetAudioPlaybackRef: React.MutableRefObject<(() => Promise<void>) | null>;
  responseModeRef: React.MutableRefObject<'audio' | 'transcript'>;
  clientRef: React.MutableRefObject<GeminiClient | null>;
  modelTurnIdRef: React.MutableRefObject<number>;
  playbackTurnIdRef: React.MutableRefObject<number>;
  isPlaybackActiveRef: React.MutableRefObject<(() => boolean) | null>;
  handleToolCalls: (functionCalls: FunctionCall[]) => void;
  beginNewUserTurn: () => void;
  lastUserTurnAtRef: React.MutableRefObject<number>;
  setIsConnected: (v: boolean) => void;
  setIsSpeaking: (v: boolean) => void;
  setTranscript: (v: string) => void;
  setIsTranscriptFinal: (v: boolean) => void;
  setAccumulatedTranscript: (v: string) => void;
}

/**
 * Extracts the `handleServerMessage` logic from useGeminiLive into a
 * dedicated hook so the main hook stays small.
 */
export function useServerMessageHandler(deps: ServerMessageHandlerDeps) {
  const {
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
    setIsConnected,
    setIsSpeaking,
    setTranscript,
    setIsTranscriptFinal,
    setAccumulatedTranscript,
  } = deps;

  // Session-resumption refs (scoped to this handler)
  const lastSessionResumptionHandleRef = useRef('');
  const lastSessionResumptionLogAtRef = useRef(0);
  const lastGoAwayLogAtRef = useRef(0);

  const handleServerMessage = useCallback((msg: ServerMessage) => {
    // ── Session resumption updates ─────────────────────────────────
    if ((msg as any).sessionResumptionUpdate) {
      const update = (msg as any).sessionResumptionUpdate;
      const newHandle = typeof update?.newHandle === 'string' ? update.newHandle : '';

      if (update?.resumable && newHandle) {
        const now = Date.now();
        const handleChanged = newHandle !== lastSessionResumptionHandleRef.current;
        lastSessionResumptionHandleRef.current = newHandle;

        if (
          handleChanged &&
          now - lastSessionResumptionLogAtRef.current >= SESSION_RESUMPTION_LOG_COOLDOWN_MS
        ) {
          lastSessionResumptionLogAtRef.current = now;
          console.log('🔁 [SESSION RESUMPTION]: Handle rotated (continuity active)');
        }
      }
    }

    // ── GoAway ──────────────────────────────────────────────────────
    if ((msg as any).goAway) {
      const goAway = (msg as any).goAway;
      const now = Date.now();
      if (now - lastGoAwayLogAtRef.current >= GO_AWAY_LOG_COOLDOWN_MS) {
        lastGoAwayLogAtRef.current = now;
        console.warn('⏳ [GO_AWAY]: Connection rotation incoming', goAway?.timeLeft);
      }
    }

    // ── Generation complete ────────────────────────────────────────
    if ((msg as any).generationComplete === true) {
      setIsSpeaking(false);
    }

    // ── Tool calls ─────────────────────────────────────────────────
    if (msg.toolCall?.functionCalls?.length) {
      void handleToolCalls(msg.toolCall.functionCalls);
    }

    // ── Audio ──────────────────────────────────────────────────────
    if (msg?.audio) {
      if (!transcriptRef.current.isTurnMuted && responseModeRef.current === 'audio') {
        if (transcriptRef.current.isAwaitingModelAudio) {
          if (isPerfEnabled) perfLog('hook:first_audio_received', `chunkLen=${(msg.audio as string).length}`);

          // Barge-in: if audio from a previous turn is still playing, interrupt it
          const currentTurnId = modelTurnIdRef.current;
          if (playbackTurnIdRef.current !== currentTurnId && isPlaybackActiveRef.current?.()) {
            if (isPerfEnabled) perfLog('hook:barge_in', `oldTurn=${playbackTurnIdRef.current} newTurn=${currentTurnId}`);
            audioQueueRef.current = [];
            void resetAudioPlaybackRef.current?.();
          }
          playbackTurnIdRef.current = currentTurnId;

          const audioResult = transcriptRef.current.onAudioReceived();
          if (audioResult.flushPending) {
            setAccumulatedTranscript(audioResult.pendingText);
            setIsTranscriptFinal(false);
          }
        }

        const chunk = msg.audio as string;
        audioQueueRef.current.push(chunk);
        onNewAudioChunkRef.current?.(chunk);
        setIsSpeaking(true);
      }
    }

    // ── Transcript ─────────────────────────────────────────────────
    if (msg?.transcript) {
      const newText = typeof msg.transcript.text === 'string' ? msg.transcript.text : '';
      const isFinal = msg.transcript.isFinal || false;
      const transcriptType = msg.transcript.type || 'unknown';

      if (transcriptType === 'user') {
        const userResult = transcriptRef.current.processUserTranscript(newText, isFinal);

        if (userResult?.isNewUserTurn) {
          beginNewUserTurn();
          setAccumulatedTranscript('');
        }

        if (isFinal) {
          lastUserTurnAtRef.current = Date.now();
          if (userResult && userResult.userText) {
            console.log(`📢 [USER SAID]: "${userResult.userText}" (final)`);
          } else if (userResult && !userResult.userText) {
            console.log('📢 [USER SAID]: "" (final-empty)');
          }
        }
      } else if (transcriptType === 'model') {
        if (ENABLE_VERBOSE_TRANSCRIPT_CHUNK_LOGS) {
          console.log(`🤖 [MODEL CHUNK]: "${newText}"${isFinal ? ' (final)' : ''}`);
        }

        const modelResult = transcriptRef.current.processModelTranscript(
          newText,
          isFinal,
          responseModeRef.current
        );

        if (!modelResult) {
          // Stashed in pending buffer, awaiting audio
          return;
        }

        // If muted, clear audio queue
        if (modelResult.isMuted) {
          audioQueueRef.current = [];
        }

        if (!isFinal) {
          setAccumulatedTranscript(modelResult.accumulated);
          setIsTranscriptFinal(false);
        } else {
          const finalResult = transcriptRef.current.finalizeModelTurn(false);
          if (finalResult && !finalResult.isDuplicate) {
            setTranscript(finalResult.text);
            setIsTranscriptFinal(true);
            if (__DEV__) {
              console.log(`🤖 [MODEL FINAL]: "${finalResult.text.trim()}"`);
            }
          }
          setAccumulatedTranscript('');
        }
      }
    }

    // ── Turn complete ──────────────────────────────────────────────
    if (msg?.turnComplete) {
      setIsSpeaking(false);
      transcriptRef.current.clearUserSpeechState();

      // Detect turns that produced no audio (silent from user's perspective).
      if (!transcriptRef.current.isTurnMuted && transcriptRef.current.isAwaitingModelAudio) {
        transcriptRef.current.markMuted();
        if (isPerfEnabled) {
          const pendingText = transcriptRef.current.getPendingModelTranscript().trim();
          perfLog('hook:no_audio_turn', `text="${pendingText.slice(0, 40)}"`);
        }
      }

      // Notify GeminiClient whether this turn was silent so it can apply the
      // shorter post-response cooldown and fire the next nudge faster.
      clientRef.current?.markLastTurnSilent(transcriptRef.current.isTurnMuted);

      // Track completely empty turns (no text, no audio) for escalation nudge.
      const pendingText = transcriptRef.current.getPendingModelTranscript().trim();
      const isEmptyTurn = transcriptRef.current.isTurnMuted && pendingText === '';
      clientRef.current?.markTurnEmpty(isEmptyTurn);

      if (isPerfEnabled && transcriptRef.current.isTurnMuted) {
        perfLog('hook:turn_was_silent', `applying short cooldown for next nudge${isEmptyTurn ? ' (empty)' : ''}`);
      }

      // Announce any buffered text before reset (prevents transcript loss).
      const finalResult = transcriptRef.current.finalizeModelTurn(true);
      if (finalResult && !finalResult.isDuplicate) {
        setTranscript(finalResult.text);
        setIsTranscriptFinal(true);
        if (__DEV__) {
          console.log(`🤖 [MODEL FINAL]: "${finalResult.text.trim()}"`);
        }
      }
      setAccumulatedTranscript('');

      transcriptRef.current.resetModelTurn();
      modelTurnIdRef.current += 1;
    }

    // ── Interruption ───────────────────────────────────────────────
    if (msg?.interrupted) {
      console.log('⚠️ [INTERRUPTED]');
      setIsSpeaking(false);
      audioQueueRef.current = [];
      void resetAudioPlaybackRef.current?.();
      transcriptRef.current.clearUserSpeechState();

      // Preserve spoken content gathered so far instead of clearing it blindly.
      const finalResult = transcriptRef.current.finalizeModelTurn(true);
      if (finalResult && !finalResult.isDuplicate) {
        setTranscript(finalResult.text);
        setIsTranscriptFinal(true);
        if (__DEV__) {
          console.log(`🤖 [MODEL FINAL]: "${finalResult.text.trim()}"`);
        }
      }

      // Keep current transcript visible; clear only in-flight partial accumulator.
      setAccumulatedTranscript('');
      transcriptRef.current.resetModelTurn();
      modelTurnIdRef.current += 1;
    }

    // ── Error ──────────────────────────────────────────────────────
    if (msg?.error) {
      console.error('❌ [GEMINI ERROR]:', msg.error);

      const errorText = typeof msg.error === 'string' ? msg.error : String(msg.error);
      if (errorText.includes('WebSocket closed') || errorText.includes('WebSocket error')) {
        setIsConnected(false);
        setIsSpeaking(false);
      }
    }
  }, [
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
    setIsConnected,
    setIsSpeaking,
    setTranscript,
    setIsTranscriptFinal,
    setAccumulatedTranscript,
  ]);

  return handleServerMessage;
}
