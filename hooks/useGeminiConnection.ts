import { useCallback, useEffect, useRef, useState } from 'react';
import { perfLog, isPerfEnabled } from '../utils/perf';
import GeminiClient, { ServerMessage } from '../utils/gemini-client/GeminiClient';
import { getEphemeralToken, invalidateTokenCache } from '../utils/tokenService';
import { HeartbeatManager } from '../utils/HeartbeatManager';
import { BASE_SYSTEM_INSTRUCTION } from '../utils/assistantModes';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface UseGeminiConnectionReturn {
  connect: (systemInstruction?: string) => Promise<void>;
  disconnect: () => void;
  isConnected: boolean;
  setIsConnected: (v: boolean) => void;
}

interface UseGeminiConnectionOpts {
  apiKey: string;
  /** Shared clientRef owned by the orchestrator */
  clientRef: React.MutableRefObject<GeminiClient | null>;
  heartbeatManagerRef: React.MutableRefObject<HeartbeatManager | null>;
  framesQueueRef: React.MutableRefObject<string[]>;
  handleServerMessage: (msg: ServerMessage) => void;
  /** Called during disconnect to run hook-level cleanup (audio reset, transcript clear, etc.) */
  onDisconnectCleanup: () => void;
}

export function useGeminiConnection(opts: UseGeminiConnectionOpts): UseGeminiConnectionReturn {
  const {
    apiKey,
    clientRef,
    heartbeatManagerRef,
    framesQueueRef,
    handleServerMessage,
    onDisconnectCleanup,
  } = opts;

  const heartbeatConfigRef = useRef<{
    minIntervalMs?: number;
    maxIntervalMs?: number;
    changeThreshold?: number;
  }>({});
  const [isConnected, setIsConnected] = useState(false);
  const messageUnsubscribeRef = useRef<(() => void) | null>(null);

  // Teardown on unmount
  useEffect(() => {
    return () => {
      try {
        if (messageUnsubscribeRef.current) {
          try { messageUnsubscribeRef.current(); } catch (_) { }
          messageUnsubscribeRef.current = null;
        }
        heartbeatManagerRef.current?.stop();
        heartbeatManagerRef.current = null;
        clientRef.current?.disconnect();
      } catch (_) {
        // ignore
      }
      clientRef.current = null;
    };
  }, [clientRef, heartbeatManagerRef]);

  const connect = useCallback(
    async (systemInstruction?: string) => {
      let credential = apiKey;
      const hasBackend = !!process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;

      if (hasBackend) {
        try {
          credential = await getEphemeralToken();
        } catch (err) {
          console.error('useGeminiConnection: failed to fetch ephemeral token, falling back to API key', err);
        }
      }

      if (!credential) {
        console.error('useGeminiConnection: missing credential (no API key and no token)');
        return Promise.reject(new Error('Missing API credential'));
      }

      if (!clientRef.current) {
        clientRef.current = new GeminiClient(credential);
      } else if (
        !clientRef.current.isConnected() &&
        clientRef.current.getConnectionState() !== 'connecting'
      ) {
        try {
          clientRef.current.disconnect();
        } catch (_) { }
        if (hasBackend) {
          invalidateTokenCache();
          try {
            credential = await getEphemeralToken();
          } catch (err) {
            console.error('useGeminiConnection: token refresh failed', err);
          }
        }
        clientRef.current = new GeminiClient(credential);
      }

      // Initialize HeartbeatManager
      if (!heartbeatManagerRef.current) {
        heartbeatManagerRef.current = new HeartbeatManager(
          clientRef.current,
          heartbeatConfigRef.current
        );
        heartbeatManagerRef.current.start();
      }

      try {
        if (!messageUnsubscribeRef.current) {
          messageUnsubscribeRef.current = clientRef.current.onMessage(handleServerMessage);
        }

        const maxConnectAttempts = 3;
        let lastConnectError: unknown = null;

        for (let attempt = 1; attempt <= maxConnectAttempts; attempt++) {
          try {
            await clientRef.current.connect();

            clientRef.current.sendSetup(systemInstruction || BASE_SYSTEM_INSTRUCTION);

            await new Promise<void>((resolve, reject) => {
              let timeoutId: ReturnType<typeof setTimeout> | undefined;

              const readyOff = clientRef.current?.onReady(() => {
                try { readyOff?.(); } catch (_) { }
                if (timeoutId) clearTimeout(timeoutId);
                resolve();
              });

              timeoutId = setTimeout(() => {
                console.error('useGeminiConnection: setupComplete wait timed out');
                try { readyOff && readyOff(); } catch (_) { }
                reject(new Error('useGeminiConnection: setupComplete not received within timeout'));
              }, 10000);
            });

            lastConnectError = null;
            break;
          } catch (attemptError) {
            lastConnectError = attemptError;
            console.warn(`useGeminiConnection: connect attempt ${attempt}/${maxConnectAttempts} failed`, attemptError);

            try { clientRef.current.disconnect(); } catch (_) { }

            if (attempt < maxConnectAttempts) {
              if (hasBackend) {
                invalidateTokenCache();
                try {
                  credential = await getEphemeralToken();
                  clientRef.current = new GeminiClient(credential);
                  messageUnsubscribeRef.current = clientRef.current.onMessage(handleServerMessage);
                } catch (tokenErr) {
                  console.error('useGeminiConnection: token refresh for retry failed', tokenErr);
                }
              }
              const retryDelayMs = Math.min(500 * Math.pow(2, attempt - 1), 2500);
              await wait(retryDelayMs);
            }
          }
        }

        if (lastConnectError) {
          throw lastConnectError;
        }

        if (isPerfEnabled) perfLog('hook:session_ready');
        setIsConnected(true);

        // Flush any frames that were queued while connecting
        try {
          if (framesQueueRef.current.length > 0 && clientRef.current?.isConnected()) {
            const queued = framesQueueRef.current.splice(0, framesQueueRef.current.length);
            for (const f of queued) {
              if (heartbeatManagerRef.current) {
                heartbeatManagerRef.current.queueFrame(f);
              } else {
                try { clientRef.current?.sendRealtimeInput(f); } catch (e) { console.warn('useGeminiConnection: failed to flush frame', e); }
              }
            }
          }
        } catch (e) {
          console.warn('useGeminiConnection: error flushing frame queue', e);
        }
      } catch (e) {
        console.error('useGeminiConnection: connect error', e);
        disconnect();
        return Promise.reject(e);
      }
    },
    [apiKey, clientRef, heartbeatManagerRef, framesQueueRef, handleServerMessage]
  );

  const disconnect = useCallback(() => {
    if (!clientRef.current) return;

    try {
      heartbeatManagerRef.current?.stop();
      heartbeatManagerRef.current = null;
    } catch (_) {}

    if (messageUnsubscribeRef.current) {
      try { messageUnsubscribeRef.current(); } catch (_) { }
      messageUnsubscribeRef.current = null;
    }
    try {
      clientRef.current.disconnect();
    } catch (_) { }
    clientRef.current = null;

    setIsConnected(false);
    onDisconnectCleanup();
  }, [clientRef, heartbeatManagerRef, onDisconnectCleanup]);

  return {
    connect,
    disconnect,
    isConnected,
    setIsConnected,
  };
}
