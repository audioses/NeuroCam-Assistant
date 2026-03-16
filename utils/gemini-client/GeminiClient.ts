/*
 * GeminiClient - lightweight WebSocket client for Google Gemini Multimodal Live API
 * Refactored to use WebSocketClient and GeminiProtocol modules
 *
 * KEY DESIGN: VAD is ENABLED so the API properly detects audio turns.
 * Video frames are sent as continuous background context.
 * "Smart Pulsing": To force a response on visual changes (when VAD is on),
 * we send a neutral text message (' ') instead of using prohibited activity signals.
 */
import { WebSocketClient } from '../networking/WebSocketClient';
import {
  ClientMessage,
  ServerMessage,
  MessageListener,
  OrientationData,
  describeOrientation,
  FunctionResponse,
} from '../gemini/types';
import {
  formatSetupMessage,
  formatRealtimeInputVideo,
  formatRealtimeInputAudio,
  formatAudioStreamEnd,
  formatClientContentText,
  formatTurnComplete,
  formatToolResponse,
  parseServerMessage
} from '../gemini/GeminiProtocol';
import {
  GEMINI_LIVE_ENDPOINT_BASE,
  GEMINI_LIVE_ENDPOINT_EPHEMERAL,
  DEFAULT_MAX_QUEUE_SIZE,
} from './constants';
import { GeminiClientLogger } from './logger';
import { buildGeminiSetupConfig } from './setupConfig';
import { perfLog, isPerfEnabled } from '../perf';
import { TurnStateManager, CooldownOverrides } from './TurnStateManager';
import { ServerMessageRouter } from './ServerMessageRouter';
import { ReconnectManager } from './ReconnectManager';

export { CooldownOverrides } from './TurnStateManager';

export { ClientMessage, ServerMessage, MessageListener } from '../gemini/types';

export class GeminiClient {
  private apiKey: string;
  private endpoint: string;
  private webSocketClient: WebSocketClient;
  private messageQueue: ClientMessage[] = [];
  private maxQueueSize = DEFAULT_MAX_QUEUE_SIZE;
  private listeners: Set<MessageListener> = new Set();
  private readyListeners: Set<() => void> = new Set();
  // Becomes true when server acknowledges the session with `setupComplete`.
  // (Per Live API docs: clients should wait for setupComplete before sending input.)
  private sessionReady = false;
  private setupSent = false;
  private setupComplete = false;
  private connectionState: 'disconnected' | 'connecting' | 'connected' | 'error' = 'disconnected';
  private webSocketHandlerUnsubscribers: (() => void)[] = [];

  private readonly logger = new GeminiClientLogger();
  private lastSystemInstruction: string | null = null;
  private latestSessionResumptionHandle: string | null = null;
  private readonly reconnect: ReconnectManager;
  private lastSentMessageDebug: {
    type: string;
    preview: string;
    sentAt: number;
  } | null = null;

  // Delegate all turn-state tracking to the TurnStateManager
  private readonly turnState: TurnStateManager;
  // Delegate server message routing to the ServerMessageRouter
  private readonly messageRouter: ServerMessageRouter;

  // Frame metadata for vision nudge context — updated by the hook layer
  private frameMetadata: { torchActive: boolean; lightingMode: string; captureMode: string } | null = null;
  // Latest device orientation for nudge context
  private latestOrientation: OrientationData | undefined = undefined;
  // Latest frame variant (context = wide shot, detail = cropped close-up)
  private latestFrameVariant: 'context' | 'detail' = 'context';

  constructor(apiKey: string) {
    this.apiKey = apiKey;
    // Ephemeral tokens require the BidiGenerateContentConstrained endpoint with ?access_token=.
    // Regular API keys use the standard BidiGenerateContent endpoint with ?key=.
    const isEphemeralToken = apiKey.startsWith('auth_tokens/') || apiKey.startsWith('tokens/');
    const base = isEphemeralToken ? GEMINI_LIVE_ENDPOINT_EPHEMERAL : GEMINI_LIVE_ENDPOINT_BASE;
    this.endpoint = `${base}${encodeURIComponent(this.apiKey)}`;
    this.webSocketClient = new WebSocketClient(this.endpoint);
    this.reconnect = new ReconnectManager({
      connect: () => this.connect(),
      disconnect: () => this.webSocketClient.disconnect(),
      isConnected: () => this.webSocketClient.isConnected(),
      getConnectionState: () => this.connectionState,
      logDebug: (msg, ...args) => this.logDebug(msg, ...args),
      logWarn: (msg, ...args) => this.logWarn(msg, ...args),
      logError: (msg, ...args) => this.logError(msg, ...args),
    });
    this.turnState = new TurnStateManager(
      (msg, ...args) => this.logDebug(msg, ...args),
      (msg, ...args) => this.logWarn(msg, ...args),
    );
    this.messageRouter = new ServerMessageRouter(
      {
        emit: (msg) => this.emit(msg),
        logDebug: (msg, ...args) => this.logDebug(msg, ...args),
        logWarn: (msg, ...args) => this.logWarn(msg, ...args),
        logError: (msg, ...args) => this.logError(msg, ...args),
        onSetupComplete: () => {
          this.setupComplete = true;
          this.sessionReady = true;
          this.flushMessageQueue('setup_complete');
          this.readyListeners.forEach(cb => { try { cb(); } catch { } });
        },
        onSessionResumptionHandle: (handle) => {
          if (handle !== this.latestSessionResumptionHandle) {
            this.logDebug('Received new session resumption handle');
          }
          this.latestSessionResumptionHandle = handle;
        },
        onGoAway: (_goAway, _timeLeftMs) => {
          const goAway = _goAway;
          const timeLeftMs = this.reconnect.parseGoAwayTimeLeftMs(goAway?.timeLeft);
          if (timeLeftMs) {
            this.reconnect.scheduleGoAwayReconnect(timeLeftMs);
          } else {
            this.logWarn('GoAway received without parseable timeLeft; fallback to close-triggered reconnect');
          }
        },
      },
      this.turnState,
    );
  }

  private logDebug(message: string, ...args: any[]) {
    this.logger.logDebug(message, ...args);
  }

  private logWarn(message: string, ...args: any[]) {
    this.logger.logWarn(message, ...args);
  }

  private logError(message: string, ...args: any[]) {
    this.logger.logError(message, ...args);
  }

  private sanitizeMessageForDebug(value: any): any {
    if (value === null || value === undefined) {
      return value;
    }

    if (Array.isArray(value)) {
      return value.map((entry) => this.sanitizeMessageForDebug(entry));
    }

    if (typeof value !== 'object') {
      if (typeof value === 'string' && value.length > 500) {
        return `${value.slice(0, 220)}…[len=${value.length}]…${value.slice(-80)}`;
      }
      return value;
    }

    const next: Record<string, any> = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      if (
        key === 'data' &&
        typeof nestedValue === 'string' &&
        (('mimeType' in value && typeof (value as any).mimeType === 'string') ||
          ('video' in value || 'audio' in value || 'inlineData' in value))
      ) {
        next[key] = `[base64 len=${nestedValue.length}]`;
        continue;
      }

      next[key] = this.sanitizeMessageForDebug(nestedValue);
    }

    return next;
  }

  private describeClientMessage(data: ClientMessage): { type: string; preview: string } {
    const type = data.setup
      ? 'setup'
      : data.toolResponse
        ? 'toolResponse'
        : data.clientContent?.turns
          ? 'clientContent.turns'
          : data.clientContent?.turnComplete
            ? 'clientContent.turnComplete'
            : data.realtimeInput?.video
              ? 'realtimeInput.video'
              : data.realtimeInput?.audio
                ? 'realtimeInput.audio'
                : data.realtimeInput?.audioStreamEnd
                  ? 'realtimeInput.audioStreamEnd'
                  : data.realtimeInput?.text
                    ? 'realtimeInput.text'
                    : 'unknown';

    const preview = JSON.stringify(this.sanitizeMessageForDebug(data));
    return {
      type,
      preview: preview.length > 4000 ? `${preview.slice(0, 4000)}…[truncated]` : preview,
    };
  }

  async connect(timeoutMs = 10000): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.apiKey) {
        this.logError('Missing Gemini API key');
        return reject(new Error('Missing Gemini API key'));
      }

      // Check if already connected or connecting
      if (this.webSocketClient.isConnected()) {
        this.logDebug('Already connected, reusing existing connection');
        return resolve();
      }

      // Track connection attempt
      if (!this.reconnect.incrementAttempt()) {
        this.logError(`Max connection attempts (${this.reconnect.maxAttempts}) reached`);
        return reject(new Error('Max connection attempts reached'));
      }

      this.logDebug(`Connecting to Gemini Live API (attempt ${this.reconnect.attempts}/${this.reconnect.maxAttempts})`);
      this.connectionState = 'connecting';
      if (isPerfEnabled) perfLog('ws:connecting');

      // Setup WebSocket event handlers
      this.setupWebSocketHandlers();
      this.logDebug('WebSocket handlers registered; starting handshake');

      this.webSocketClient.connect(timeoutMs)
        .then(() => {
          this.logDebug('WebSocket handshake completed successfully');
          if (isPerfEnabled) perfLog('ws:connected');
          this.connectionState = 'connected';
          this.reconnect.resetAttempts();
          this.reconnect.clearReconnectTimer();
          this.logDebug('WebSocket verified and ready for messages');
          // Flush queued messages (setup will flush even before setupComplete; others wait).
          this.flushMessageQueue('socket_open');
          resolve();
        })
        .catch((err) => {
          this.logError('Failed to connect WebSocket', err);
          this.connectionState = 'error';
          this.reconnect.reconnectIfNeeded();
          reject(err);
        });
    });
  }

  private setupWebSocketHandlers() {
    // Prevent duplicate listener registration across reconnect attempts.
    this.cleanupWebSocketHandlers();
    this.logDebug('Registering WebSocket handlers for message/error/close/open');

    // Message handler
    const unsubscribeMessage = this.webSocketClient.onMessage(async (data) => {
      try {
        // Use GeminiProtocol to parse the server message
        const serverMessage = await parseServerMessage(data);
        this.processServerMessage(serverMessage);
      } catch (e) {
        this.logWarn('Failed to parse message', e);
      }
    });

    // Error handler
    const unsubscribeError = this.webSocketClient.onError((ev) => {
      this.logError('WebSocket error', ev?.message || ev);
      this.connectionState = 'error';
      this.emit({ error: ev?.message || 'WebSocket error' } as ServerMessage);
    });

    // Close handler
    const unsubscribeClose = this.webSocketClient.onClose((code, reason) => {
      this.logDebug('WebSocket closed', code, reason);
      this.reconnect.clearGoAwayReconnectTimer();

      if ([1002, 1003, 1007, 1008].includes(code)) {
        if (this.latestSessionResumptionHandle) {
          this.logWarn(`Clearing session resumption handle after non-retryable close code ${code}`);
        }
        // If the server rejected the session/protocol payload, do not try to resume
        // the old session on the next manual connect. Start clean instead.
        this.latestSessionResumptionHandle = null;

        if (code === 1007) {
          this.logError(
            'Protocol close 1007 diagnostic:',
            this.lastSentMessageDebug
              ? {
                  lastOutboundType: this.lastSentMessageDebug.type,
                  sentAt: new Date(this.lastSentMessageDebug.sentAt).toISOString(),
                  payloadPreview: this.lastSentMessageDebug.preview,
                }
              : 'No outbound message diagnostic available'
          );
        }
      }

      this.connectionState = 'disconnected';
      this.sessionReady = false;
      this.setupSent = false;
      this.setupComplete = false;
      // Keep only setup messages; realtime payloads are stale after a reconnect.
      this.messageQueue = this.messageQueue.filter((m) => !!m?.setup);
      // CRITICAL FIX: Reset turn state flags on disconnect to prevent stuck state
      this.turnState.resetOnDisconnect();

      if (code !== 1000) {
        this.emit({ error: `WebSocket closed (${code}): ${reason || 'Unknown reason'}` } as ServerMessage);
      }
    });

    // Open handler
    const unsubscribeOpen = this.webSocketClient.onOpen(() => {
      this.logDebug('WebSocket onOpen event received');
      this.connectionState = 'connected';
      this.reconnect.resetAttempts();
      this.reconnect.clearReconnectTimer();

      // If this is an auto-reconnect, restore setup and session readiness flow.
      if (!this.setupComplete && !this.setupSent && this.lastSystemInstruction) {
        this.logDebug('Reconnected socket detected; re-sending setup for session recovery');
        this.sendSetup(this.lastSystemInstruction);
      }
    });

    this.webSocketHandlerUnsubscribers = [
      unsubscribeMessage,
      unsubscribeError,
      unsubscribeClose,
      unsubscribeOpen,
    ];
  }

  private cleanupWebSocketHandlers() {
    if (this.webSocketHandlerUnsubscribers.length === 0) {
      return;
    }

    this.logDebug(`Cleaning up ${this.webSocketHandlerUnsubscribers.length} WebSocket handler subscription(s)`);

    for (const unsubscribe of this.webSocketHandlerUnsubscribers) {
      try {
        unsubscribe();
      } catch (e) {
        this.logWarn('Error while removing WebSocket handler', e);
      }
    }

    this.webSocketHandlerUnsubscribers = [];
  }

  /**
   * Sole handler for incoming WebSocket messages.
   * Delegates to ServerMessageRouter for all message interpretation.
   */
  private processServerMessage(data: ServerMessage) {
    this.messageRouter.processServerMessage(data);
  }

  private flushMessageQueue(reason: string) {
    if (!this.webSocketClient.isConnected()) return;
    if (this.messageQueue.length === 0) return;

    let sent = 0;
    const remaining: ClientMessage[] = [];

    for (const m of this.messageQueue) {
      const isSetup = !!m?.setup;
      const canSendNow = this.setupComplete || isSetup;
      if (!canSendNow) {
        remaining.push(m);
        continue;
      }

      try {
        const messageStr = JSON.stringify(m);
        const sentOk = this.webSocketClient.send(messageStr);
        if (!sentOk) {
          throw new Error('websocket send returned false while flushing queue');
        }
        sent++;
        if (isSetup) this.setupSent = true;
      } catch (err) {
        this.logWarn('Failed to flush queued message', err);
        remaining.push(m);
      }
    }

    this.messageQueue = remaining;

    if (sent > 0) {
      this.logDebug(`Flushed ${sent} queued messages (${this.messageQueue.length} remaining) [${reason}]`);
    }
  }

  disconnect() {
    this.logDebug('Disconnecting WebSocket...');
    this.reconnect.clearGoAwayReconnectTimer();
    this.reconnect.clearReconnectTimer();

    this.logger.cancelScheduledFlush();
    // Best-effort final flush for opt-in file logging.
    this.logger.flushLogBuffer();

    // Ensure GeminiClient handler lifecycle is reset on manual disconnect.
    this.cleanupWebSocketHandlers();

    if (!this.webSocketClient) {
      this.logDebug('No active WebSocket to disconnect');
      return;
    }

    try {
      this.webSocketClient.disconnect();
      this.logDebug('WebSocket closed normally');
    } catch (e) {
      this.logWarn('Error closing websocket', e);
    } finally {
      this.connectionState = 'disconnected';
      this.reconnect.resetAttempts();
      this.sessionReady = false;
      this.setupSent = false;
      this.setupComplete = false;
      this.messageQueue = [];
      // CRITICAL FIX: Reset user turn state on manual disconnect
      this.turnState.resetOnDisconnect();
      this.logDebug('Connection state reset');
    }
  }

  isConnected(): boolean {
    return this.connectionState === 'connected' && this.webSocketClient.isConnected();
  }

  // Expose session readiness and allow listeners to subscribe
  isSessionReady(): boolean {
    return this.sessionReady;
  }

  onReady(cb: () => void) {
    if (this.sessionReady) {
      try {
        cb();
      } catch (err) {
        console.error('GeminiClient: ready listener error (immediate)', err);
      }
    }
    this.readyListeners.add(cb);
    return () => this.readyListeners.delete(cb);
  }

  getConnectionState(): string {
    return this.connectionState;
  }

  /**
   * Simplified send method. Queues messages only when WebSocket is not ready.
   * No complex priority logic - audio and video flow simultaneously.
   * VAD handles turn detection for audio; video is background context.
   */
  send(data: ClientMessage) {
    const isSetup = !!data?.setup;

    // If socket is not open, queue the message for later
    if (!this.webSocketClient.isConnected()) {
      if (this.messageQueue.length >= this.maxQueueSize) {
        this.messageQueue.shift();
        this.logWarn('Message queue full; dropping oldest message');
      }
      this.messageQueue.push(data);
      if (isSetup) {
        this.logDebug(`Queued setup message until socket opens (queue_len=${this.messageQueue.length})`);
      }

      // If we think the connection is broken, attempt reconnect
      if (this.connectionState !== 'connecting' && this.connectionState !== 'connected') {
        this.reconnect.reconnectIfNeeded();
      }
      return;
    }

    // Enforce ordering: must wait for setupComplete before sending non-setup messages
    if (!this.setupComplete && !isSetup) {
      if (this.messageQueue.length >= this.maxQueueSize) {
        this.messageQueue.shift();
        this.logWarn('Message queue full; dropping oldest message');
      }
      this.messageQueue.push(data);
      return;
    }

    // Send directly
    try {
      // Only compute debug description for setup messages (rare) or on error.
      // For high-frequency messages (video/audio), skip the expensive
      // JSON.stringify(sanitize()) to reduce JS thread pressure.
      if (isSetup) {
        const debugDescription = this.describeClientMessage(data);
        this.lastSentMessageDebug = {
          type: debugDescription.type,
          preview: debugDescription.preview,
          sentAt: Date.now(),
        };
        this.logDebug('Sending setup message to server');
      } else {
        // Lightweight type tag for diagnostics without serialization
        const type = data.realtimeInput?.video
          ? 'realtimeInput.video'
          : data.realtimeInput?.audio
            ? 'realtimeInput.audio'
            : data.clientContent?.turns
              ? 'clientContent.turns'
              : 'other';
        this.lastSentMessageDebug = { type, preview: '', sentAt: Date.now() };
      }

      const messageStr = JSON.stringify(data);
      const sentOk = this.webSocketClient.send(messageStr);
      if (!sentOk) {
        throw new Error('websocket send returned false');
      }
      if (isSetup) this.setupSent = true;
    } catch (e) {
      this.logError('Failed to send message', e);
      this.connectionState = 'error';

      if (this.messageQueue.length >= this.maxQueueSize) {
        this.messageQueue.shift(); // drop oldest, consistent with other queue-full paths
      }
      this.messageQueue.unshift(data);
      this.reconnect.reconnectIfNeeded();
    }
  }

  /**
   * Send setup message with proper configuration.
   *
   * KEY: VAD is ENABLED (disabled: false) so audio turns are properly detected.
   * Video frames are sent as continuous background context.
   * TURN_INCLUDES_ALL_INPUT ensures recent frames are included in audio-triggered turns.
   * proactiveAudio allows model to speak on visual changes without user prompt.
   *
   * GENERATION CONFIG: Optimized for vision accuracy and minimal hallucination:
   * - Low temperature (0.3) for deterministic, factual responses
   * - topP (0.85) for focused probability sampling
   * - topK (20) for limited token selection
   */
  sendSetup(systemInstructions: string) {
    this.lastSystemInstruction = systemInstructions;

    this.logDebug(
      `Preparing setup message (socket_connected=${this.webSocketClient.isConnected()}, state=${this.connectionState}, queue_len=${this.messageQueue.length})`
    );

    const config = buildGeminiSetupConfig({
      apiKey: this.apiKey,
      systemInstructions,
      latestSessionResumptionHandle: this.latestSessionResumptionHandle,
    });

    this.logDebug(
      `Setup session continuity: compression=sliding_window${config.contextWindowCompression?.triggerTokens ? ` trigger_tokens=${config.contextWindowCompression.triggerTokens}` : ''}, resume_handle=${this.latestSessionResumptionHandle ? 'present' : 'none'}, proactive_audio=${String(config.proactivity?.proactiveAudio ?? false)}, image_tools=${String(Array.isArray(config.tools) && config.tools.length > 0)}`
    );

    // Reset readiness flags for a new session.
    this.setupSent = false;
    this.setupComplete = false;
    this.sessionReady = false;

    const setupMessage = formatSetupMessage(config);
    this.send(setupMessage);

    this.logDebug(
      `Setup dispatch complete (setupSent=${this.setupSent}, setupComplete=${this.setupComplete}, queue_len=${this.messageQueue.length})`
    );
  }

  /**
   * Send a video frame as background context.
   * NOT wrapped in activityStart/activityEnd - just continuous context.
   * Will be included in the next audio-triggered turn via TURN_INCLUDES_ALL_INPUT.
   *
   * @param base64Image - Base64 encoded JPEG image
   * @param orientation - Optional gyroscope orientation data to include with the frame
   */
  /**
   * Update frame metadata so vision nudges can include device state context.
   */
  setFrameMetadata(metadata: { torchActive: boolean; lightingMode: string; captureMode: string }) {
    this.frameMetadata = metadata;
  }

  sendRealtimeInput(base64Image: string, orientation?: OrientationData, variant?: 'context' | 'detail') {
    if (orientation) {
      this.latestOrientation = orientation;
    }
    if (variant) {
      this.latestFrameVariant = variant;
    }
    const msg = formatRealtimeInputVideo(base64Image, 'image/jpeg');
    this.send(msg);
  }

  /**
   * Send audio chunk. VAD on the server will handle turn detection.
   */
  private micAudioChunkCount = 0;
  private lastMicAudioLog = 0;
  sendAudioChunk(base64Audio: string) {
    if (this.turnState.isLocalUserSpeaking || this.turnState.isAwaitingPttTurnFinalization) {
      this.turnState.incrementPttAudioChunk();
    }
    this.micAudioChunkCount++;
    // Throttled debug log: every 5 seconds, log that mic audio is flowing
    const now = Date.now();
    if (now - this.lastMicAudioLog > 5000) {
      this.logDebug(`🎤 [MIC AUDIO]: ${this.micAudioChunkCount} chunks sent total, latest b64len=${base64Audio.length}`);
      this.lastMicAudioLog = now;
    }
    const msg = formatRealtimeInputAudio(base64Audio, 'audio/pcm;rate=16000');
    this.send(msg);
  }

  sendAudioStreamEnd() {
    const msg = formatAudioStreamEnd();
    const chunks = this.turnState.resetAndGetPttAudioChunkCount();
    this.logDebug(`Sending audioStreamEnd (${chunks} audio chunks sent this session)`);
    this.send(msg);

    // After sending audioStreamEnd, start a long hold to prevent vision nudges
    // (clientContent text turns) from creating a competing turn before the server
    // has fully processed the audio.
    if (chunks > 0) {
      this.turnState.startPttReleaseHold('audioStreamEnd_post_hold', this.turnState.pttAudioStreamEndHoldMsValue);
    }
  }

  sendTurnComplete() {
    const msg = formatTurnComplete();
    this.logDebug('Sending turnComplete');
    this.send(msg);
  }

  // send a client_content message containing a user text turn
  sendText(text: string, isNudge?: boolean) {
    const msg = formatClientContentText(text, true);
    // Track nudge timing for latency measurement
    if (isNudge || text.trim() === '' || text === ' ') {
      this.turnState.recordNudgeSent();
    }
    this.send(msg);
  }

  sendToolResponse(functionResponses: FunctionResponse[]) {
    if (!Array.isArray(functionResponses) || functionResponses.length === 0) {
      this.logWarn('Ignoring empty tool response payload');
      return;
    }

    const msg = formatToolResponse(functionResponses);
    this.logDebug(`Sending toolResponse with ${functionResponses.length} function response(s)`);
    this.send(msg);
  }

  /**
   * Force the model to evaluate current context and respond.
   *
   * CRITICAL FIX for VAD Compatibility:
   * When VAD is enabled, sending activityStart/activityEnd causes error 1007.
   * Instead, we send a neutral user text turn to trigger evaluation.
   * This forces the model to evaluate the accumulated context (video) and respond.
   *
   * DESIGN: The poke is just a nudge - a "jumpstart" to trigger the model since
   * proactive responses only work for audio. The model already has context from:
   * - System instructions (when to speak vs. stay silent)
   * - User's prior requests ("tell me when you see a dog")
   * - Accumulated visual frames
   *
   * The model will respond with "..." if nothing warrants speaking.
   *
   * @param frame - Optional video frame to send before triggering
   * @param orientation - Optional gyroscope orientation data
   */
  /**
   * @param force - When true, bypasses the post-response cooldown (but not user-speech or
   *   model-generating guards, or the minimum nudge interval). Used by HeartbeatManager
   *   when a large gyro delta signals a definitive scene cut.
   */
  triggerVisionTurn(frame?: string, orientation?: OrientationData, force?: boolean, hasVisualChange?: boolean): boolean {
    if (!this.isConnected() || !this.sessionReady || !this.setupComplete) {
      this.logDebug('Skipping vision turn: connection/session not ready');
      if (isPerfEnabled) perfLog('triggerVisionTurn:BLOCKED', 'reason=not_ready');
      return false;
    }

    if (!this.turnState.canFireVisionNudge(force, hasVisualChange)) {
      return false;
    }

    this.turnState.recordNudgeFired();

    // Step 1: Send the visual context first (if provided)
    if (frame) {
      this.sendRealtimeInput(frame, orientation);
    }

    // Step 2: Nudge to trigger model evaluation.
    // After many consecutive empty turns, escalate with context text to break
    // the model out of a silent loop (e.g. stuck trying to read a label).
    const escalate = this.turnState.shouldEscalateNudge;

    // Build nudge text with frame metadata + orientation so model knows device state
    const orientationTag = this.latestOrientation
      ? `[orientation:${describeOrientation(this.latestOrientation)}]`
      : '';
    const variantTag = this.latestFrameVariant === 'detail' ? '[frame:detail-crop]' : '';
    const deviceTag = this.frameMetadata
      ? `[torch:${this.frameMetadata.torchActive ? 'on' : 'off'}] [mode:${this.frameMetadata.captureMode}] [lighting:${this.frameMetadata.lightingMode}]`
      : '';
    const metaTag = [orientationTag, variantTag, deviceTag].filter(Boolean).join(' ');
    let nudgeText: string;
    if (escalate) {
      nudgeText = `${metaTag} Describe what you currently see, or ask the user to adjust if needed.`.trim();
    } else if (metaTag) {
      nudgeText = metaTag;
    } else {
      nudgeText = ' ';
    }
    this.logDebug(`Triggering vision turn with ${escalate ? 'escalation' : 'nudge'}`);
    if (isPerfEnabled) perfLog('triggerVisionTurn:SENT', `hasFrame=${!!frame}${force ? ' forced=true' : ''}${escalate ? ` escalated=${this.turnState.consecutiveEmptyTurns}` : ''}`);
    this.sendText(nudgeText, escalate);
    return true;
  }

  /**
   * Mark whether the most recently completed turn produced audio.
   * Called by useGeminiLive when it observes a muted/silent "..." turn.
   * Silent turns get a much shorter post-response cooldown so the next nudge fires faster.
   */
  markLastTurnSilent(silent: boolean) {
    this.turnState.markLastTurnSilent(silent);
  }

  /**
   * Track completely empty turns (no text, no audio). After a threshold,
   * the next nudge will include escalation text to break the model out of silence.
   */
  markTurnEmpty(isEmpty: boolean) {
    this.turnState.markTurnEmpty(isEmpty);
  }

  /** Whether the next nudge should include escalation text. */
  get shouldEscalateNudge(): boolean {
    return this.turnState.shouldEscalateNudge;
  }

  /**
   * Apply mode-specific cooldown overrides. Called when the assistant mode changes.
   * Pass undefined to reset to defaults.
   */
  applyCooldownOverrides(overrides?: CooldownOverrides) {
    this.turnState.applyCooldownOverrides(overrides);
  }

  // Accessor for heartbeat manager
  isGenerating(): boolean {
    return this.turnState.isGenerating();
  }

  setToolExecutionActive(active: boolean) {
    this.turnState.setToolExecutionActive(active);
  }

  isUserTurnActive(): boolean {
    return this.turnState.isUserTurnActive();
  }

  setLocalUserSpeaking(speaking: boolean) {
    this.turnState.setLocalUserSpeaking(speaking);
  }

  onMessage(cb: MessageListener) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(msg: ServerMessage) {
    // best-effort parsing for known fields
    for (const cb of Array.from(this.listeners)) {
      try {
        cb(msg);
      } catch (e) {
        console.error('GeminiClient: listener error', e);
      }
    }
  }
}

export default GeminiClient;
