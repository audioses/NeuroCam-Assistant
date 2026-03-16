/*
 * WebSocketClient - Generic WebSocket client implementation
 */

export type WebSocketMessageHandler = (data: any) => void;
export type WebSocketErrorHandler = (error: any) => void;
export type WebSocketCloseHandler = (code: number, reason: string) => void;
export type WebSocketOpenHandler = () => void;

/**
 * Generic WebSocket client class
 */
export class WebSocketClient {
  private url: string;
  private protocols?: string | string[];
  private ws: WebSocket | null = null;
  private messageHandlers: Set<WebSocketMessageHandler> = new Set();
  private errorHandlers: Set<WebSocketErrorHandler> = new Set();
  private closeHandlers: Set<WebSocketCloseHandler> = new Set();
  private openHandlers: Set<WebSocketOpenHandler> = new Set();
  private connectionState: 'disconnected' | 'connecting' | 'connected' | 'error' = 'disconnected';
  private connectionAttempts = 0;
  private maxConnectionAttempts = 3;
  private reconnectTimeout?: ReturnType<typeof setTimeout>;
  private manualDisconnect = false;
  // Auto-reconnect is disabled by default. The higher-level GeminiClient
  // owns reconnection logic to avoid conflicting reconnect races.
  private autoReconnect = false;
  private readonly baseReconnectDelayMs = 750;
  private readonly maxReconnectDelayMs = 15000;

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
  }

  // Logging helpers to keep consistent prefixes and avoid huge payload prints
  private maskUrl(url: string) {
    try {
      const u = new URL(url);
      if (u.searchParams.has('key')) {
        u.searchParams.set('key', '***');
      }
      if (u.searchParams.has('access_token')) {
        u.searchParams.set('access_token', '***');
      }
      return u.toString();
    } catch (e) {
      return url;
    }
  }

  private logInfo(...args: any[]) {
    // Use console.info to allow filtering; prefix to identify source
    // console.info('[WebSocketClient]', ...args);
  }

  private logDebug(...args: any[]) {
    // console.debug('[WebSocketClient]', ...args);
  }

  private logWarn(...args: any[]) {
    console.warn('[WebSocketClient]', ...args);
  }

  private logError(...args: any[]) {
    console.error('[WebSocketClient]', ...args);
  }

  /**
   * Connect to WebSocket server
   */
  connect(timeoutMs = 10000): Promise<void> {
    return new Promise((resolve, reject) => {
      this.manualDisconnect = false;

      if (this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = undefined;
      }

      // Check if already connected or connecting
      if (this.ws) {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.logInfo('Already connected, reusing existing connection');
          return resolve();
        } else if (this.ws.readyState === WebSocket.CONNECTING) {
          this.logInfo('Connection in progress, waiting for completion');
          return resolve();
        }
        // Clean up stale connection
        try {
          this.logWarn('Found stale WebSocket instance, closing gently');
          this.ws?.close();
        } catch (e) {
          this.logWarn('Error closing stale websocket', e);
        }
        this.ws = null;
      }

      // Track connection attempt
      this.connectionAttempts++;
      if (this.connectionAttempts > this.maxConnectionAttempts) {
        this.logError(`Max connection attempts (${this.maxConnectionAttempts}) reached`);
        return reject(new Error('Max connection attempts reached'));
      }

      this.logInfo(`Connecting to ${this.maskUrl(this.url)} (attempt ${this.connectionAttempts}/${this.maxConnectionAttempts})`);
      this.connectionState = 'connecting';

      try {
        this.ws = new WebSocket(this.url, this.protocols);
        this.logDebug('WebSocket created, waiting for handshake...');
      } catch (err) {
        this.logError('Failed to construct WebSocket', err);
        this.connectionState = 'error';
        return reject(err);
      }

      const ws = this.ws;
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | null = null;

      const clearHandshakeTimeout = () => {
        if (timeout) {
          clearTimeout(timeout);
          timeout = null;
        }
      };

      const detachSocketListeners = () => {
        if (!ws) return;
        ws.removeEventListener('open', onOpen as any);
        ws.removeEventListener('message', onMessage as any);
        ws.removeEventListener('error', onError as any);
        ws.removeEventListener('close', onClose as any);
      };

      const settleResolve = () => {
        if (settled) return;
        settled = true;
        // Keep runtime listeners attached after handshake so incoming
        // server messages (including setupComplete) continue to flow.
        clearHandshakeTimeout();
        try {
          ws?.removeEventListener('open', onOpen as any);
        } catch (_) {}
        resolve();
      };

      const settleReject = (error: Error) => {
        if (settled) return;
        settled = true;
        clearHandshakeTimeout();
        detachSocketListeners();
        reject(error);
      };

      const onOpen = () => {
        this.logDebug('WebSocket onOpen event received');
        
        // Verify the WebSocket is actually in OPEN state
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          this.logWarn('WebSocket onOpen fired but readyState is not OPEN - handshake may have failed');
          return;
        }

        this.logInfo('WebSocket handshake completed successfully');
        this.connectionState = 'connected';
        this.connectionAttempts = 0; // Reset on successful connection
        this.logDebug('WebSocket verified and ready for messages');
        
        // Notify open handlers
        for (const handler of Array.from(this.openHandlers)) {
          try {
            handler();
          } catch (err) {
            this.logError('Open handler error', err);
          }
        }

        settleResolve();
      };

      const onMessage = async (ev: any) => {
        try {
          let data: any;

          // Handle different WebSocket message formats (no logging - too noisy)
          if (typeof ev.data === 'string') {
            data = ev.data;
          } else if (ev.nativeEvent && typeof ev.nativeEvent.data === 'string') {
            data = ev.nativeEvent.data;
          } else if (ev.data instanceof Blob) {
            try {
              data = await (new Response(ev.data)).text();
            } catch (e) {
              this.logWarn('Failed to read Blob websocket payload', e);
              return;
            }
          } else if (ev.data instanceof ArrayBuffer) {
            data = ev.data;
          } else if (typeof ev.data === 'object' && ev.data !== null) {
            if (Object.keys(ev.data).length > 0) {
              data = ev.data;
            } else {
              return;
            }
          } else {
            return;
          }

          // Notify message handlers
          for (const handler of Array.from(this.messageHandlers)) {
            try {
              handler(data);
            } catch (err) {
              this.logError('Message handler error', err);
            }
          }
        } catch (e) {
          this.logWarn('Unexpected message processing error', e);
        }
      };

      const onError = (ev: any) => {
        this.logError('WebSocket error', ev?.message || ev);
        this.connectionState = 'error';
        
        // Notify error handlers
        for (const handler of Array.from(this.errorHandlers)) {
          try {
            handler(ev);
          } catch (err) {
            this.logError('Error handler error', err);
          }
        }

        if (!settled) {
          const errMsg = ev?.message || 'WebSocket error before connection established';
          settleReject(new Error(String(errMsg)));
        }
      };

      const onClose = (ev: any) => {
        this.logInfo('WebSocket closed', ev?.code, ev?.reason);
        this.connectionState = 'disconnected';
        if (this.ws === ws) {
          this.ws = null;
        }

        // Clean up all listeners associated with the closed socket instance.
        detachSocketListeners();

        if (!settled) {
          settleReject(new Error(`WebSocket closed before ready (code=${ev?.code ?? 'unknown'}, reason=${ev?.reason ?? 'unknown'})`));
        }
        
        // Notify close handlers
        for (const handler of Array.from(this.closeHandlers)) {
          try {
            handler(ev?.code || 1000, ev?.reason || 'Unknown reason');
          } catch (err) {
            this.logError('Close handler error', err);
          }
        }
        
        // Attempt reconnection if needed (skip after explicit manual disconnect)
        if (!this.manualDisconnect) {
          this.scheduleReconnect(ev?.code);
        }
      };

      ws.addEventListener('open', onOpen as any);
      ws.addEventListener('message', onMessage as any);
      ws.addEventListener('error', onError as any);
      ws.addEventListener('close', onClose as any);

      // Safety timeout
      timeout = setTimeout(() => {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          this.logError('Connection timeout - WebSocket handshake did not complete');
          try {
            ws?.close();
          } catch (_) {}
          this.connectionState = 'error';
          settleReject(new Error('WebSocket connection timeout'));
        }
      }, timeoutMs);
    });
  }

  /**
   * Schedule reconnection attempt
   */
  private scheduleReconnect(closeCode?: number) {
    if (!this.autoReconnect) {
      return;
    }

    if ([1002, 1003, 1007, 1008].includes(closeCode || 0)) {
      this.logWarn(`Skipping reconnect for non-retryable close code: ${closeCode}`);
      return;
    }

    if (this.connectionAttempts >= this.maxConnectionAttempts) {
      this.logWarn('Max reconnection attempts reached, not scheduling reconnect');
      return;
    }

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }

    // Exponential backoff with jitter to reduce reconnect synchronization.
    const attempt = Math.max(this.connectionAttempts, 1);
    const baseDelay = Math.min(this.baseReconnectDelayMs * Math.pow(2, attempt - 1), this.maxReconnectDelayMs);
    const jitter = Math.floor(Math.random() * 300);
    const delay = baseDelay + jitter;
    this.logInfo(`Scheduling reconnection in ${delay}ms`);

    this.reconnectTimeout = setTimeout(() => {
      this.logInfo('Attempting reconnection...');
      this.connect().catch(err => {
        this.logError('Reconnection failed:', err);
      });
    }, delay);
  }

  /**
   * Disconnect from WebSocket server
   */
  disconnect() {
    this.logInfo('Disconnecting WebSocket...');
    this.manualDisconnect = true;
    
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = undefined;
    }
    
    if (!this.ws) {
      this.logDebug('No active WebSocket to disconnect');
      return;
    }
    
    try {
      // Only close if not already closing or closed
      if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close(1000, 'Normal closure');
        this.logInfo('WebSocket closed normally');
      }
    } catch (e) {
      this.logWarn('Error closing websocket', e);
    } finally {
      this.ws = null;
      this.connectionState = 'disconnected';
      this.connectionAttempts = 0;
      this.logDebug('Connection state reset');
    }
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.connectionState === 'connected' && !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  /**
   * Get current connection state
   */
  getConnectionState(): string {
    return this.connectionState;
  }

  /**
   * Send data through WebSocket
   */
  send(data: string | ArrayBuffer | Blob) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.logWarn('Send skipped: socket is not OPEN');
      return false;
    }
    
    try {
      // Silent send - no logging for performance
      this.ws.send(data);
      return true;
    } catch (e) {
      this.logError('Failed to send message', e);
      this.connectionState = 'error';

      for (const handler of Array.from(this.errorHandlers)) {
        try {
          handler(e);
        } catch (err) {
          this.logError('Error handler error after send failure', err);
        }
      }

      if (!this.manualDisconnect && this.autoReconnect) {
        this.scheduleReconnect();
      }
      return false;
    }
  }

  /**
   * Add message handler
   */
  onMessage(handler: WebSocketMessageHandler) {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  /**
   * Add error handler
   */
  onError(handler: WebSocketErrorHandler) {
    this.errorHandlers.add(handler);
    return () => this.errorHandlers.delete(handler);
  }

  /**
   * Add close handler
   */
  onClose(handler: WebSocketCloseHandler) {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  /**
   * Add open handler
   */
  onOpen(handler: WebSocketOpenHandler) {
    this.openHandlers.add(handler);
    return () => this.openHandlers.delete(handler);
  }

  /**
   * Reset connection attempts counter
   */
  resetConnectionAttempts() {
    this.connectionAttempts = 0;
  }

  /**
   * Set maximum connection attempts
   */
  setMaxConnectionAttempts(max: number) {
    this.maxConnectionAttempts = max;
  }
}
