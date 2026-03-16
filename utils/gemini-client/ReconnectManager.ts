/**
 * ReconnectManager - handles WebSocket reconnection logic and GoAway scheduling
 * for the Gemini Live API client.
 *
 * Extracted from GeminiClient to reduce its size and isolate retry/reconnect concerns.
 */
import {
  DEFAULT_MAX_CONNECTION_ATTEMPTS,
  DEFAULT_BASE_RECONNECT_DELAY_MS,
  DEFAULT_MAX_RECONNECT_DELAY_MS,
  DEFAULT_GO_AWAY_RECONNECT_SAFETY_MARGIN_MS,
} from './constants';

export interface ReconnectCallbacks {
  /** Initiate a new WebSocket connection. */
  connect: () => Promise<void>;
  /** Disconnect the current WebSocket. */
  disconnect: () => void;
  /** Whether the underlying WebSocket is currently open. */
  isConnected: () => boolean;
  /** Current high-level connection state. */
  getConnectionState: () => string;
  logDebug: (msg: string, ...args: any[]) => void;
  logWarn: (msg: string, ...args: any[]) => void;
  logError: (msg: string, ...args: any[]) => void;
}

export class ReconnectManager {
  private connectionAttempts = 0;
  private readonly maxConnectionAttempts: number;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;

  private goAwayReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly goAwayReconnectSafetyMarginMs: number;

  private readonly cb: ReconnectCallbacks;

  constructor(
    callbacks: ReconnectCallbacks,
    opts?: {
      maxConnectionAttempts?: number;
      baseReconnectDelayMs?: number;
      maxReconnectDelayMs?: number;
      goAwayReconnectSafetyMarginMs?: number;
    },
  ) {
    this.cb = callbacks;
    this.maxConnectionAttempts = opts?.maxConnectionAttempts ?? DEFAULT_MAX_CONNECTION_ATTEMPTS;
    this.baseReconnectDelayMs = opts?.baseReconnectDelayMs ?? DEFAULT_BASE_RECONNECT_DELAY_MS;
    this.maxReconnectDelayMs = opts?.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS;
    this.goAwayReconnectSafetyMarginMs =
      opts?.goAwayReconnectSafetyMarginMs ?? DEFAULT_GO_AWAY_RECONNECT_SAFETY_MARGIN_MS;
  }

  // ── Connection attempt tracking ──────────────────────────────────────

  /** Current number of consecutive connection attempts. */
  get attempts(): number {
    return this.connectionAttempts;
  }

  get maxAttempts(): number {
    return this.maxConnectionAttempts;
  }

  /** Increment and return current attempt count. Returns false if max reached. */
  incrementAttempt(): boolean {
    this.connectionAttempts++;
    return this.connectionAttempts <= this.maxConnectionAttempts;
  }

  resetAttempts() {
    this.connectionAttempts = 0;
  }

  // ── Reconnect timer ──────────────────────────────────────────────────

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  reconnectIfNeeded() {
    if (this.cb.isConnected() || this.cb.getConnectionState() === 'connecting') {
      return;
    }

    if (this.reconnectTimer) {
      return;
    }

    if (this.connectionAttempts >= this.maxConnectionAttempts) {
      this.cb.logError('Max reconnection attempts reached, not attempting reconnect');
      return;
    }

    const attempt = Math.max(this.connectionAttempts, 1);
    const baseDelay = Math.min(
      this.baseReconnectDelayMs * Math.pow(2, attempt - 1),
      this.maxReconnectDelayMs,
    );
    const jitter = Math.floor(Math.random() * 250);
    const delay = baseDelay + jitter;

    this.cb.logDebug(
      `Scheduling reconnect in ${delay}ms (attempt ${attempt}/${this.maxConnectionAttempts})`,
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.cb
        .connect()
        .then(() => {
          this.cb.logDebug('Reconnection successful');
        })
        .catch((error) => {
          this.cb.logError('Reconnection failed', error);
        });
    }, delay);
  }

  // ── GoAway handling ──────────────────────────────────────────────────

  clearGoAwayReconnectTimer() {
    if (this.goAwayReconnectTimer) {
      clearTimeout(this.goAwayReconnectTimer);
      this.goAwayReconnectTimer = null;
    }
  }

  /**
   * Parse the `timeLeft` value from a GoAway server message into milliseconds.
   * Handles numeric seconds, string durations ("30s", "30"), and protobuf
   * Duration objects ({seconds, nanos}).
   */
  parseGoAwayTimeLeftMs(timeLeft: any): number | null {
    if (timeLeft === undefined || timeLeft === null) {
      return null;
    }

    if (typeof timeLeft === 'number' && Number.isFinite(timeLeft) && timeLeft > 0) {
      // Live API duration fields are commonly seconds when represented numerically.
      return Math.floor(timeLeft * 1000);
    }

    if (typeof timeLeft === 'string') {
      const trimmed = timeLeft.trim();
      const secondsSuffix = trimmed.match(/^(-?\d+(?:\.\d+)?)s$/);
      if (secondsSuffix) {
        const seconds = Number(secondsSuffix[1]);
        return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds * 1000) : null;
      }

      const asNumber = Number(trimmed);
      if (Number.isFinite(asNumber) && asNumber > 0) {
        return Math.floor(asNumber * 1000);
      }

      return null;
    }

    if (typeof timeLeft === 'object') {
      const seconds = Number((timeLeft as any).seconds ?? 0);
      const nanos = Number((timeLeft as any).nanos ?? 0);

      if (!Number.isFinite(seconds) || !Number.isFinite(nanos)) {
        return null;
      }

      const ms = Math.floor(seconds * 1000 + nanos / 1_000_000);
      return ms > 0 ? ms : null;
    }

    return null;
  }

  /**
   * Schedule a proactive reconnect before the server terminates the session.
   * The reconnect fires `goAwayReconnectSafetyMarginMs` before the deadline.
   */
  scheduleGoAwayReconnect(timeLeftMs: number) {
    if (!Number.isFinite(timeLeftMs) || timeLeftMs <= 0) {
      return;
    }

    this.clearGoAwayReconnectTimer();

    const reconnectInMs = Math.max(
      250,
      Math.floor(timeLeftMs - this.goAwayReconnectSafetyMarginMs),
    );
    this.cb.logWarn(
      `GoAway received; proactive reconnect scheduled in ${reconnectInMs}ms (timeLeft=${timeLeftMs}ms)`,
    );

    this.goAwayReconnectTimer = setTimeout(() => {
      this.goAwayReconnectTimer = null;

      if (!this.cb.isConnected()) {
        return;
      }

      this.cb.logWarn('Executing proactive reconnect before GoAway termination');

      try {
        this.cb.disconnect();
      } catch (e) {
        this.cb.logWarn('Failed to rotate connection on GoAway', e);
      }

      this.cb
        .connect()
        .then(() => {
          this.cb.logDebug('GoAway reconnect rotation succeeded');
        })
        .catch((error) => {
          this.cb.logError('GoAway reconnect rotation failed', error);
        });
    }, reconnectInMs);
  }
}
