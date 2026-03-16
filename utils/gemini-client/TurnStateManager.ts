/**
 * TurnStateManager — manages user/model turn tracking, vision nudge rate-limiting,
 * and PTT (Push-to-Talk) state for the Gemini Live session.
 *
 * Extracted from GeminiClient to isolate turn-state concerns from WebSocket plumbing.
 */
import { perfLog, isPerfEnabled } from '../perf';

export interface CooldownOverrides {
  postSpokenDelayMs?: number;
  postSilentDelayMs?: number;
  minNudgeIntervalMs?: number;
  maxSilentBackoffMs?: number;
}

export class TurnStateManager {
  // ── User speech state ──────────────────────────────────────────────
  private _isUserSpeaking = false;
  private _isLocalUserSpeaking = false;
  private _isAwaitingPttTurnFinalization = false;
  private userSpeechReleaseTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly userSpeechReleaseGraceMs = 400;
  private pttReleaseHoldTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pttAudioStreamEndHoldMs = 700;
  private _pttAudioChunkCount = 0;

  // ── Model generation tracking ──────────────────────────────────────
  private _isModelGenerating = false;
  private _isToolExecutionActive = false;
  private generationCompleteLoggedAt = 0;

  // ── Vision nudge rate-limiting ─────────────────────────────────────
  private lastVisionNudgeAt = 0;
  private minVisionNudgeIntervalMs = 400;
  private lastModelTurnCompletedAt = 0;
  private minPostResponseVisionNudgeDelayMs = 400;
  private silentTurnNudgeDelayMs = 300;
  private _lastTurnWasSilent = false;
  private _consecutiveSilentTurns = 0;
  private _maxSilentBackoffMs = 1500;
  private _consecutiveEmptyTurns = 0;
  private static readonly EMPTY_TURN_ESCALATION_THRESHOLD = 5;

  // ── Nudge latency tracking ─────────────────────────────────────────
  private _lastNudgeSentAt = 0;
  private _firstAudioReceivedAt = 0;
  private _awaitingFirstAudio = false;

  private logDebug: (msg: string, ...args: any[]) => void;
  private logWarn: (msg: string, ...args: any[]) => void;

  constructor(
    logDebug: (msg: string, ...args: any[]) => void,
    logWarn: (msg: string, ...args: any[]) => void,
  ) {
    this.logDebug = logDebug;
    this.logWarn = logWarn;
  }

  // ── Internal helpers ───────────────────────────────────────────────

  private updateUserSpeakingState(nextIsSpeaking: boolean, source: string) {
    const prev = this._isUserSpeaking;
    this._isUserSpeaking = nextIsSpeaking;
    if (prev !== nextIsSpeaking) {
      this.logDebug(`🎤 [USER TURN STATE]: ${prev} -> ${nextIsSpeaking} (${source})`);
    }
  }

  private clearUserSpeechReleaseTimer() {
    if (this.userSpeechReleaseTimer) {
      clearTimeout(this.userSpeechReleaseTimer);
      this.userSpeechReleaseTimer = null;
    }
  }

  private clearPttReleaseHoldTimer() {
    if (this.pttReleaseHoldTimer) {
      clearTimeout(this.pttReleaseHoldTimer);
      this.pttReleaseHoldTimer = null;
    }
  }

  // ── User speech ────────────────────────────────────────────────────

  startPttReleaseHold(source: string, holdMs?: number) {
    this.clearPttReleaseHoldTimer();

    const effectiveHoldMs = holdMs ?? this.pttAudioStreamEndHoldMs;

    if (this._isAwaitingPttTurnFinalization) {
      this.logDebug(`🎤 [PTT HOLD]: refreshing release grace ${effectiveHoldMs}ms (${source})`);
    } else {
      this.logDebug(`🎤 [PTT HOLD]: blocking vision for ${effectiveHoldMs}ms (${source})`);
    }

    this._isAwaitingPttTurnFinalization = true;
    this.pttReleaseHoldTimer = setTimeout(() => {
      this.pttReleaseHoldTimer = null;

      if (this._isLocalUserSpeaking || this._isUserSpeaking) {
        this.logDebug(`🎤 [PTT HOLD]: release deferred because speech is still active (${source})`);
        return;
      }

      this._isAwaitingPttTurnFinalization = false;
      this.logDebug(`🎤 [PTT HOLD]: released (${source})`);
    }, effectiveHoldMs);
  }

  markServerUserSpeakingActive(source: string) {
    this.clearUserSpeechReleaseTimer();
    this.clearPttReleaseHoldTimer();
    this._isAwaitingPttTurnFinalization = false;
    this.updateUserSpeakingState(true, source);
  }

  markServerUserSpeakingInactive(source: string, immediate = false) {
    if (!immediate && this._isLocalUserSpeaking) {
      this.logDebug(`🎤 [USER TURN HOLD]: keeping server speech active due local PTT lock (${source})`);
      return;
    }

    this.clearUserSpeechReleaseTimer();

    if (immediate) {
      if (this._isAwaitingPttTurnFinalization) {
        this.logDebug(`🎤 [PTT HOLD]: preserving active hold across immediate speech end (${source})`);
      } else {
        this.clearPttReleaseHoldTimer();
        this._isAwaitingPttTurnFinalization = false;
      }
      this.updateUserSpeakingState(false, source);
      return;
    }

    this.logDebug(`🕒 [USER TURN HOLD]: scheduling server speech release in ${this.userSpeechReleaseGraceMs}ms (${source})`);
    this.userSpeechReleaseTimer = setTimeout(() => {
      this.userSpeechReleaseTimer = null;

      if (this._isLocalUserSpeaking) {
        this.logDebug(`🎤 [USER TURN HOLD]: release deferred, local PTT lock still active (${source})`);
        return;
      }

      this.clearPttReleaseHoldTimer();
      this._isAwaitingPttTurnFinalization = false;
      this.updateUserSpeakingState(false, `${source}:grace_elapsed`);
    }, this.userSpeechReleaseGraceMs);
  }

  setLocalUserSpeaking(speaking: boolean) {
    this._isLocalUserSpeaking = speaking;
    this.logDebug(`Local user speaking state set to: ${speaking}`);

    if (speaking) {
      this.clearUserSpeechReleaseTimer();
      this.clearPttReleaseHoldTimer();
      this._isAwaitingPttTurnFinalization = false;
      this._pttAudioChunkCount = 0;
      return;
    }

    // Keep server-side speaking state authoritative; only clear explicit local lock.
    if (!speaking && this._isUserSpeaking) {
      this.logDebug('Local user speaking released, server VAD speaking state is still active');
      this.markServerUserSpeakingInactive('local_ptt_release_fallback');
      return;
    }

    // Start a short initial hold bridging recorder stop and audioStreamEnd.
    this.startPttReleaseHold('local_ptt_release_handoff', this.userSpeechReleaseGraceMs);
  }

  isUserTurnActive(): boolean {
    return this._isUserSpeaking || this._isLocalUserSpeaking || this._isAwaitingPttTurnFinalization;
  }

  // ── Model generation ───────────────────────────────────────────────

  setModelGenerating(generating: boolean) {
    this._isModelGenerating = generating;
  }

  handleGenerationComplete() {
    const wasGenerating = this._isModelGenerating;
    this._isModelGenerating = false;
    const now = Date.now();
    this.lastModelTurnCompletedAt = now;
    if (isPerfEnabled && this._lastNudgeSentAt > 0 && wasGenerating && now - this.generationCompleteLoggedAt > 50) {
      this.generationCompleteLoggedAt = now;
      const cooldownUsed = this._lastTurnWasSilent ? this.silentTurnNudgeDelayMs : this.minPostResponseVisionNudgeDelayMs;
      perfLog('generation_complete', `nudge→done=${(now - this._lastNudgeSentAt).toFixed(0)}ms firstAudio→done=${this._firstAudioReceivedAt > 0 ? (now - this._firstAudioReceivedAt).toFixed(0) + 'ms' : 'n/a'} cooldown=${cooldownUsed}ms silent=${this._lastTurnWasSilent}`);
    }
  }

  setToolExecutionActive(active: boolean) {
    this._isToolExecutionActive = active;
    this.logDebug(`Tool execution active state set to: ${active}`);
  }

  isGenerating(): boolean {
    return this._isModelGenerating || this._isToolExecutionActive;
  }

  // ── Silent / empty turn tracking ───────────────────────────────────

  markLastTurnSilent(silent: boolean) {
    this._lastTurnWasSilent = silent;
    if (silent) {
      this._consecutiveSilentTurns++;
    } else {
      this._consecutiveSilentTurns = 0;
      this._consecutiveEmptyTurns = 0;
    }
  }

  markTurnEmpty(isEmpty: boolean) {
    if (isEmpty) {
      this._consecutiveEmptyTurns++;
    } else {
      this._consecutiveEmptyTurns = 0;
    }
  }

  get shouldEscalateNudge(): boolean {
    return this._consecutiveEmptyTurns >= TurnStateManager.EMPTY_TURN_ESCALATION_THRESHOLD;
  }

  // ── Vision nudge guards ────────────────────────────────────────────

  /**
   * Check whether a vision nudge is allowed to fire right now.
   * Returns true if all guards pass, false if blocked.
   */
  canFireVisionNudge(force?: boolean, hasVisualChange?: boolean): boolean {
    if (this._isUserSpeaking || this._isLocalUserSpeaking || this._isAwaitingPttTurnFinalization) {
      this.logDebug(`⛔ [VISION BLOCKED]: User speech/PTT turn active (server=${this._isUserSpeaking}, local=${this._isLocalUserSpeaking}, pttHold=${this._isAwaitingPttTurnFinalization})`);
      if (isPerfEnabled) perfLog('triggerVisionTurn:BLOCKED', `reason=user_speech server=${this._isUserSpeaking} local=${this._isLocalUserSpeaking} pttHold=${this._isAwaitingPttTurnFinalization}`);
      return false;
    }

    if (this._isModelGenerating || this._isToolExecutionActive) {
      this.logDebug('Model generating, deferring force reply');
      if (isPerfEnabled) perfLog('triggerVisionTurn:BLOCKED', `reason=model_generating tool=${this._isToolExecutionActive}`);
      return false;
    }

    const now = Date.now();

    // Scene cuts or significant visual changes — reset silent backoff
    if (force || hasVisualChange) {
      this._consecutiveSilentTurns = 0;
    }

    if (!force) {
      const effectiveCooldownMs = this._lastTurnWasSilent
        ? Math.min(
            this.silentTurnNudgeDelayMs * Math.pow(1.5, Math.min(this._consecutiveSilentTurns, 4)),
            this._maxSilentBackoffMs,
          )
        : this.minPostResponseVisionNudgeDelayMs;
      const postResponseCooldownRemaining = effectiveCooldownMs - (now - this.lastModelTurnCompletedAt);
      if (postResponseCooldownRemaining > 0) {
        this.logDebug('Skipping vision turn: post-response cooldown active');
        if (isPerfEnabled) perfLog('triggerVisionTurn:BLOCKED', `reason=post_response_cooldown remaining=${postResponseCooldownRemaining.toFixed(0)}ms silent=${this._lastTurnWasSilent}`);
        return false;
      }
    }

    const nudgeCooldownRemaining = this.minVisionNudgeIntervalMs - (now - this.lastVisionNudgeAt);
    if (nudgeCooldownRemaining > 0) {
      this.logDebug('Skipping vision turn: nudge cooldown active');
      if (isPerfEnabled) perfLog('triggerVisionTurn:BLOCKED', `reason=nudge_cooldown remaining=${nudgeCooldownRemaining.toFixed(0)}ms`);
      return false;
    }

    return true;
  }

  recordNudgeFired() {
    this.lastVisionNudgeAt = Date.now();
    this._isModelGenerating = true;
  }

  // ── Nudge latency ──────────────────────────────────────────────────

  recordNudgeSent() {
    this._lastNudgeSentAt = Date.now();
    this._firstAudioReceivedAt = 0;
    this._awaitingFirstAudio = true;
    this._lastTurnWasSilent = true;
    if (isPerfEnabled) perfLog('nudge:sent');
  }

  onFirstAudioReceived(chunkB64Length: number) {
    if (!this._awaitingFirstAudio) return;
    if (isPerfEnabled) {
      const latency = Date.now() - this._lastNudgeSentAt;
      perfLog('first_audio_chunk_received', `nudge→audio=${latency}ms chunkB64len=${chunkB64Length}`);
    }
    this._awaitingFirstAudio = false;
    this._firstAudioReceivedAt = Date.now();
    this._lastTurnWasSilent = false;
    this._consecutiveSilentTurns = 0;
  }

  get isAwaitingFirstAudio(): boolean {
    return this._awaitingFirstAudio;
  }

  getNudgeLatencyMs(): number {
    if (this._lastNudgeSentAt <= 0) return -1;
    return Date.now() - this._lastNudgeSentAt;
  }

  getFirstAudioLatencyMs(): number {
    if (this._firstAudioReceivedAt <= 0 || this._lastNudgeSentAt <= 0) return -1;
    return this._firstAudioReceivedAt - this._lastNudgeSentAt;
  }

  // ── PTT audio chunk tracking ───────────────────────────────────────

  incrementPttAudioChunk() {
    this._pttAudioChunkCount++;
  }

  resetAndGetPttAudioChunkCount(): number {
    const count = this._pttAudioChunkCount;
    this._pttAudioChunkCount = 0;
    return count;
  }

  get pttAudioStreamEndHoldMsValue(): number {
    return this.pttAudioStreamEndHoldMs;
  }

  /** Whether the local user is currently speaking (PTT lock). */
  get isLocalUserSpeaking(): boolean {
    return this._isLocalUserSpeaking;
  }

  /** Whether the server reported user speaking via VAD. */
  get isUserSpeaking(): boolean {
    return this._isUserSpeaking;
  }

  /** Whether waiting for PTT turn finalization. */
  get isAwaitingPttTurnFinalization(): boolean {
    return this._isAwaitingPttTurnFinalization;
  }

  /** Whether the model is currently generating. */
  get isModelGenerating(): boolean {
    return this._isModelGenerating;
  }

  /** Whether a tool execution is active. */
  get isToolExecutionActive(): boolean {
    return this._isToolExecutionActive;
  }

  /** Whether the last turn was silent. */
  get lastTurnWasSilent(): boolean {
    return this._lastTurnWasSilent;
  }

  /** Number of consecutive silent turns. */
  get consecutiveSilentTurns(): number {
    return this._consecutiveSilentTurns;
  }

  /** Number of consecutive empty turns. */
  get consecutiveEmptyTurns(): number {
    return this._consecutiveEmptyTurns;
  }

  // ── Cooldown config ────────────────────────────────────────────────

  applyCooldownOverrides(overrides?: CooldownOverrides) {
    this.minPostResponseVisionNudgeDelayMs = overrides?.postSpokenDelayMs ?? 400;
    this.silentTurnNudgeDelayMs = overrides?.postSilentDelayMs ?? 300;
    this.minVisionNudgeIntervalMs = overrides?.minNudgeIntervalMs ?? 400;
    this._maxSilentBackoffMs = overrides?.maxSilentBackoffMs ?? 1500;
    this._consecutiveSilentTurns = 0;
    this._consecutiveEmptyTurns = 0;
  }

  // ── Session lifecycle ──────────────────────────────────────────────

  /** Full reset — used when session ends or is torn down. */
  resetAll() {
    this.clearUserSpeechReleaseTimer();
    this.clearPttReleaseHoldTimer();
    this._isUserSpeaking = false;
    this._isLocalUserSpeaking = false;
    this._isAwaitingPttTurnFinalization = false;
    this._isModelGenerating = false;
    this._isToolExecutionActive = false;
    this._pttAudioChunkCount = 0;
    this._lastNudgeSentAt = 0;
    this._firstAudioReceivedAt = 0;
    this._awaitingFirstAudio = false;
    this._lastTurnWasSilent = false;
    this._consecutiveSilentTurns = 0;
    this._consecutiveEmptyTurns = 0;
    this.lastVisionNudgeAt = 0;
    this.lastModelTurnCompletedAt = 0;
    this.generationCompleteLoggedAt = 0;
  }

  /** Partial reset on disconnect — preserves cooldown config but clears turn state. */
  resetOnDisconnect() {
    this.clearUserSpeechReleaseTimer();
    this.clearPttReleaseHoldTimer();
    this._isUserSpeaking = false;
    this._isLocalUserSpeaking = false;
    this._isAwaitingPttTurnFinalization = false;
    this._isModelGenerating = false;
    this._isToolExecutionActive = false;
    this.logDebug('🔄 [STATE RESET]: Turn state flags cleared on disconnect');
  }
}
