/**
 * TranscriptBuffer — pure class encapsulating all transcript accumulation,
 * merging, dedup, and silent-acknowledgment logic previously spread across
 * refs inside useGeminiLive.
 *
 * No React, no hooks, no refs — just plain state + methods.
 */

// ---------------------------------------------------------------------------
// Standalone helpers (exported for reuse / testing)
// ---------------------------------------------------------------------------

/** Returns true when `text` is a silent acknowledgment like "..." */
export function isSilentAck(text: string): boolean {
  const trimmed = text.trim();
  return trimmed === '...' || trimmed === '\u2026' || trimmed === '. . .' || trimmed === '';
}

/**
 * Intelligently merge an incoming transcript chunk into the current buffer.
 *
 * Handles cumulative updates, exact / suffix / substring duplicates, and
 * falls back to suffix-prefix overlap detection before plain concatenation.
 */
export function mergeTranscriptChunk(current: string, incoming: string): string {
  if (!incoming) return current;
  if (!current) return incoming;
  if (current === incoming) return current;

  // If the new chunk is a cumulative update, prefer it.
  if (incoming.startsWith(current)) return incoming;
  // If current already contains incoming suffix chunk, ignore duplicate.
  if (current.endsWith(incoming) || current.includes(incoming)) return current;
  // If incoming fully contains current, prefer incoming.
  if (incoming.includes(current)) return incoming;

  // Fallback: overlap suffix(current) with prefix(incoming).
  const maxOverlap = Math.min(current.length, incoming.length);
  for (let overlap = maxOverlap; overlap > 0; overlap--) {
    if (current.slice(-overlap) === incoming.slice(0, overlap)) {
      return current + incoming.slice(overlap);
    }
  }

  return current + incoming;
}

// ---------------------------------------------------------------------------
// Result types returned by class methods
// ---------------------------------------------------------------------------

export type FinalizeResult = {
  text: string;
  isFinal: boolean;
  isDuplicate: boolean;
};

export type UserTranscriptResult = {
  userText: string;
  isNewUserTurn: boolean;
  isFinal: boolean;
};

export type ModelTranscriptResult = {
  accumulated: string;
  isFinal: boolean;
  isMuted: boolean;
};

export type AudioReceivedResult = {
  flushPending: boolean;
  pendingText: string;
};

// ---------------------------------------------------------------------------
// TranscriptBuffer class
// ---------------------------------------------------------------------------

export class TranscriptBuffer {
  // ---- internal state (mirrors the refs formerly in useGeminiLive) ----

  private modelTurnTextBuffer = '';
  private pendingModelTranscript = '';
  private awaitingModelAudio = true;
  private isMutedTurn = false;
  private userSpeechActive = false;
  private userTurnTextBuffer = '';
  private lastLoggedUserTurnText = '';
  private lastFinalModelTranscript = '';
  private lastFinalModelTranscriptAt = 0;

  // ---- public read-only accessors ----

  get isAwaitingModelAudio(): boolean {
    return this.awaitingModelAudio;
  }

  get isTurnMuted(): boolean {
    return this.isMutedTurn;
  }

  get isUserSpeaking(): boolean {
    return this.userSpeechActive;
  }

  // ---- methods ----

  /**
   * Reset model-turn state at the start of a new turn or after turnComplete.
   * Does NOT touch user-speech state or dedup history.
   */
  resetModelTurn(): void {
    this.isMutedTurn = false;
    this.modelTurnTextBuffer = '';
    this.pendingModelTranscript = '';
    this.awaitingModelAudio = true;
  }

  /**
   * Finalize the current model turn, returning the accumulated transcript
   * text (if any meaningful content exists) along with dedup information.
   *
   * Returns `null` when the turn contains only a silent acknowledgment or
   * is empty.
   *
   * @param includePending  When true, merge any pending (pre-audio) transcript
   *                        into the buffer before finalizing.
   */
  finalizeModelTurn(includePending = true): FinalizeResult | null {
    if (includePending && this.pendingModelTranscript) {
      this.modelTurnTextBuffer = mergeTranscriptChunk(
        this.modelTurnTextBuffer,
        this.pendingModelTranscript,
      );
      this.pendingModelTranscript = '';
    }

    const fullTranscript = this.modelTurnTextBuffer;
    const trimmed = fullTranscript.trim();

    // After extracting, always clear the buffer (caller will resetModelTurn
    // separately if needed).
    this.modelTurnTextBuffer = '';

    if (isSilentAck(trimmed)) {
      // Nothing meaningful to surface.
      return null;
    }

    const now = Date.now();
    const isDuplicate =
      trimmed === this.lastFinalModelTranscript &&
      now - this.lastFinalModelTranscriptAt < 4000;

    if (!isDuplicate) {
      this.lastFinalModelTranscript = trimmed;
      this.lastFinalModelTranscriptAt = now;
    }

    return { text: fullTranscript, isFinal: true, isDuplicate };
  }

  /**
   * Process an incoming *user* transcript chunk from the Gemini API.
   *
   * Manages user turn boundaries: when a non-final chunk arrives while no
   * user speech was active it signals a new user turn start.  Final chunks
   * close the turn and clear the user buffer.
   *
   * Returns `null` when there is nothing actionable to surface (e.g. a
   * final-empty utterance that was already logged).
   */
  processUserTranscript(
    text: string,
    isFinal: boolean,
  ): UserTranscriptResult | null {
    const mergedUserText = mergeTranscriptChunk(this.userTurnTextBuffer, text);
    this.userTurnTextBuffer = mergedUserText;

    if (!isFinal) {
      // Beginning / continuation of user speech.
      if (!this.userSpeechActive) {
        // Brand-new user turn — clear stale model state.
        this.userSpeechActive = true;
        this.pendingModelTranscript = '';
        this.modelTurnTextBuffer = '';
        this.awaitingModelAudio = true;
        this.isMutedTurn = false;
        this.userTurnTextBuffer = mergedUserText;
        this.lastLoggedUserTurnText = '';

        return {
          userText: mergedUserText,
          isNewUserTurn: true,
          isFinal: false,
        };
      }

      // Continuation of an already-active user turn — nothing special to signal.
      return null;
    }

    // isFinal === true — close the user turn.
    const finalUserText = this.userTurnTextBuffer.trim();
    const isNewContent = finalUserText !== '' && finalUserText !== this.lastLoggedUserTurnText;

    if (isNewContent) {
      this.lastLoggedUserTurnText = finalUserText;
    }

    this.userSpeechActive = false;
    this.userTurnTextBuffer = '';

    return {
      userText: finalUserText,
      isNewUserTurn: false,
      isFinal: true,
    };
  }

  /**
   * Process an incoming *model* transcript chunk.
   *
   * Handles the pending-buffer (pre-audio) gating, muted-turn detection,
   * and accumulation.
   *
   * Returns `null` when the chunk was stashed in the pending buffer (still
   * awaiting audio) and should not yet be surfaced.
   */
  processModelTranscript(
    text: string,
    isFinal: boolean,
    responseMode: 'audio' | 'transcript',
  ): ModelTranscriptResult | null {
    // In transcript mode, text is the turn anchor. Do not wait for audio.
    if (responseMode === 'transcript' && this.awaitingModelAudio) {
      this.awaitingModelAudio = false;
      if (this.pendingModelTranscript) {
        this.modelTurnTextBuffer = mergeTranscriptChunk(
          this.modelTurnTextBuffer,
          this.pendingModelTranscript,
        );
        this.pendingModelTranscript = '';
      }
    }

    // Still waiting for audio (audio response mode) — stash in pending buffer.
    if (this.awaitingModelAudio) {
      this.pendingModelTranscript = mergeTranscriptChunk(
        this.pendingModelTranscript,
        text,
      );

      // Keep pending buffer bounded.
      if (this.pendingModelTranscript.length > 8000) {
        this.pendingModelTranscript = this.pendingModelTranscript.slice(-8000);
      }

      return null;
    }

    // Audio has been received (or transcript mode) — accumulate normally.
    this.modelTurnTextBuffer = mergeTranscriptChunk(this.modelTurnTextBuffer, text);
    const accumulated = this.modelTurnTextBuffer.trim();

    // If this turn is only a silent acknowledgment, flag it for muting.
    if (!this.isMutedTurn && isSilentAck(accumulated)) {
      this.isMutedTurn = true;
    }

    if (isFinal) {
      // The caller should call finalizeModelTurn(false) after receiving this.
      return {
        accumulated: this.modelTurnTextBuffer,
        isFinal: true,
        isMuted: this.isMutedTurn,
      };
    }

    return {
      accumulated: this.modelTurnTextBuffer,
      isFinal: false,
      isMuted: this.isMutedTurn,
    };
  }

  /**
   * Called when the first audio chunk for a model turn is received.
   *
   * If transcript chunks had been stashed in the pending buffer (because
   * audio hadn't arrived yet), this flushes them into the main buffer and
   * returns the merged text so the caller can update the UI.
   */
  onAudioReceived(): AudioReceivedResult {
    if (!this.awaitingModelAudio) {
      return { flushPending: false, pendingText: '' };
    }

    this.awaitingModelAudio = false;

    if (this.pendingModelTranscript) {
      this.modelTurnTextBuffer = mergeTranscriptChunk(
        this.modelTurnTextBuffer,
        this.pendingModelTranscript,
      );
      this.pendingModelTranscript = '';

      if (!isSilentAck(this.modelTurnTextBuffer)) {
        return { flushPending: true, pendingText: this.modelTurnTextBuffer };
      }
    }

    return { flushPending: false, pendingText: '' };
  }

  /**
   * Return the pending model transcript text without clearing it.
   * Useful for diagnostics / perfLog at turnComplete time.
   */
  getPendingModelTranscript(): string {
    return this.pendingModelTranscript;
  }

  /**
   * Mark the turn as muted externally (e.g. when turnComplete arrives
   * and no audio was ever produced).
   */
  markMuted(): void {
    this.isMutedTurn = true;
  }

  /**
   * Clear user speech tracking (e.g. on turnComplete, interrupted, or
   * disconnect).
   */
  clearUserSpeechState(): void {
    this.userSpeechActive = false;
    this.userTurnTextBuffer = '';
  }

  /**
   * Full reset of dedup / final-transcript tracking.
   * Called on disconnect to start fresh on the next session.
   */
  resetFinalTranscriptHistory(): void {
    this.lastFinalModelTranscript = '';
    this.lastFinalModelTranscriptAt = 0;
  }
}
