/**
 * ServerMessageRouter — routes parsed server messages to the appropriate
 * handlers: turn-state updates, event emissions, and session lifecycle callbacks.
 *
 * Extracted from GeminiClient.processServerMessage to separate message
 * interpretation from WebSocket plumbing.
 */
import { ServerMessage } from '../gemini/types';
import { perfLog, isPerfEnabled } from '../perf';
import { TurnStateManager } from './TurnStateManager';

export interface ServerMessageRouterCallbacks {
  emit: (msg: ServerMessage) => void;
  logDebug: (msg: string, ...args: any[]) => void;
  logWarn: (msg: string, ...args: any[]) => void;
  logError: (msg: string, ...args: any[]) => void;
  onSetupComplete: () => void;
  onSessionResumptionHandle: (handle: string) => void;
  onGoAway: (goAway: any, timeLeftMs: number | null) => void;
}

export class ServerMessageRouter {
  private readonly callbacks: ServerMessageRouterCallbacks;
  private readonly turnState: TurnStateManager;

  constructor(callbacks: ServerMessageRouterCallbacks, turnState: TurnStateManager) {
    this.callbacks = callbacks;
    this.turnState = turnState;
  }

  /**
   * Sole handler for incoming WebSocket messages.
   */
  processServerMessage(data: ServerMessage) {
    let hasHandledPart = false;

    // 1. Session Setup
    if (data.setupComplete !== undefined) {
      this.callbacks.logDebug('Received setupComplete.', data.setupComplete);
      if (isPerfEnabled) perfLog('ws:setupComplete');
      this.callbacks.onSetupComplete();
      return;
    }

    // 2. Error Handling
    if (data.error) {
      this.callbacks.logError('Server error:', data.error);
      this.callbacks.emit({ ...data, error: typeof data.error === 'string' ? data.error : (data.error as any).message });
      return;
    }

    // 3. Session continuity events
    if ((data as any).sessionResumptionUpdate) {
      hasHandledPart = true;

      const update = (data as any).sessionResumptionUpdate;
      if (update?.resumable === true && typeof update.newHandle === 'string' && update.newHandle.trim().length > 0) {
        const nextHandle = update.newHandle.trim();
        this.callbacks.onSessionResumptionHandle(nextHandle);
      }

      this.callbacks.emit({ ...data, sessionResumptionUpdate: update } as ServerMessage);
    }

    if ((data as any).goAway) {
      hasHandledPart = true;

      const goAway = (data as any).goAway;
      this.callbacks.onGoAway(goAway, null);

      this.callbacks.emit({ ...data, goAway } as ServerMessage);
    }

    if ((data as any).generationComplete === true) {
      hasHandledPart = true;
      this.turnState.handleGenerationComplete();
      this.callbacks.emit({ ...data, generationComplete: true } as ServerMessage);
    }

    if (data.toolCall?.functionCalls?.length) {
      hasHandledPart = true;
      this.turnState.setModelGenerating(true);
      this.callbacks.emit({ ...data, toolCall: data.toolCall });
    }

    // 4. Model Events (Turn Complete, Transcripts)
    if (data.event) {
      hasHandledPart = true;
      if (data.event.transcript) {
        this.callbacks.emit({
          ...data,
          transcript: { text: data.event.transcript.text, isFinal: !!data.event.transcript.is_final, type: 'model' }
        });
      }
      if (data.event.turnComplete) {
        this.callbacks.logDebug('Turn complete.');
        this.turnState.markServerUserSpeakingInactive('event.turnComplete', true);
        this.callbacks.emit({ ...data, turnComplete: true });
      }
    }

    // 5. Server Content (Main Response)
    if (data.serverContent) {
      const content = data.serverContent;

      // User speech transcription
      if (content.inputTranscription) {
        hasHandledPart = true;
        const inputText = typeof content.inputTranscription.text === 'string'
          ? content.inputTranscription.text
          : '';
        const inputIsFinal = content.inputTranscription.is_final === true;

        // Treat any non-final input transcription event as active user speech,
        // even if text is temporarily empty.
        const speechSource = `serverContent.inputTranscription(is_final=${String(content.inputTranscription.is_final)})`;
        if (inputIsFinal) {
          this.turnState.markServerUserSpeakingInactive(speechSource);
        } else {
          this.turnState.markServerUserSpeakingActive(speechSource);
        }

        // Always emit user transcript events (including empty text chunks) so
        // downstream turn-consolidation logic can observe boundaries reliably.
        this.callbacks.emit({
          ...data,
          transcript: { text: inputText, isFinal: inputIsFinal, type: 'user' }
        });
      }

      // Model speech transcription (top-level)
      if (content.outputTranscription?.text) {
        hasHandledPart = true;
        this.callbacks.emit({
          ...data,
          transcript: { text: content.outputTranscription.text, isFinal: !!content.outputTranscription.is_final, type: 'model' }
        });
      }

      // Model turn parts (text, audio, thought)
      if (content.modelTurn?.parts) {
        // Mark model as generating when we receive modelTurn content
        // This prevents vision turns from interrupting VAD-triggered responses
        if (!this.turnState.isModelGenerating) {
          this.turnState.setModelGenerating(true);
        }

        content.modelTurn.parts.forEach((part: any) => {
          hasHandledPart = true;

          // Ignore explicit thought property
          if (part.thought) {
            this.callbacks.logDebug('Skipping thought part.');
            return;
          }

          // Transcripts inside parts
          if (part.transcript?.text) {
            this.callbacks.emit({
              ...data,
              transcript: { text: part.transcript.text, isFinal: !!part.transcript.is_final, type: 'model' }
            });
          }
          if (part.outputTranscription?.text) {
            this.callbacks.emit({
              ...data,
              transcript: { text: part.outputTranscription.text, isFinal: !!part.outputTranscription.is_final, type: 'model' }
            });
          }

          // Raw text
          if (part.text) {
            this.callbacks.emit({
              ...data,
              transcript: { text: part.text, isFinal: false, type: 'model' }
            });
          }

          // Audio data - emit directly without buffering
          if (part.inlineData?.data) {
            if (this.turnState.isAwaitingFirstAudio) {
              this.turnState.onFirstAudioReceived(part.inlineData.data.length);
            }
            this.callbacks.emit({ ...data, audio: part.inlineData.data, mimeType: part.inlineData.mimeType });
          }
        });
      }

      // Turn management
      if (content.interrupted) {
        hasHandledPart = true;
        this.turnState.markServerUserSpeakingInactive('serverContent.interrupted', true);
        this.callbacks.emit({ ...data, interrupted: true });
        this.turnState.handleGenerationComplete();
      }
      if (content.turnComplete) {
        hasHandledPart = true;
        this.turnState.markServerUserSpeakingInactive('serverContent.turnComplete', true);
        this.callbacks.emit({ ...data, turnComplete: true });
        this.turnState.handleGenerationComplete();
      }

      // Handle explicit generationComplete if present (some messages have it)
      if (content.generationComplete) {
        hasHandledPart = true;
        this.turnState.handleGenerationComplete();
        this.callbacks.emit({ ...data, generationComplete: true } as ServerMessage);
      }
    }

    // 6. Fallback for unhandled messages
    if (!hasHandledPart) {
      this.callbacks.emit(data);
    }
  }
}
