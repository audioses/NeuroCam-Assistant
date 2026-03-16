// hooks/useAudioStreamer.ts
import { useEffect, useRef } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import { Audio } from 'expo-av';
import { perfLog, perfStart, perfEnd, isPerfEnabled } from '../utils/perf';
import { setSpeakerAudioMode, resetToPlaybackAudioMode, preWarmAudioPipeline } from '../utils/audioModeManager';
import { createSoundFromChunks } from '../utils/audioBatchProcessor';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type UseAudioStreamerProps = {
  /**
   * Called once on mount so the parent can register a push-callback.
   * Parent pushes new chunks imperatively (no React state churn per chunk).
   */
  onRegisterChunkCallback: (cb: (chunk: string) => void) => void;
  onRegisterResetCallback?: (reset: () => Promise<void>) => void;
  onRegisterIsPlaybackActiveCallback?: (cb: () => boolean) => void;
  onRegisterResetAudioModeCallback?: (reset: () => Promise<void>) => void;
  onPlaybackFinished: () => void;
  sampleRate?: number;
  numChannels?: number;
  bitsPerSample?: number;
};

export default function useAudioStreamer({
  onRegisterChunkCallback,
  onRegisterResetCallback,
  onRegisterIsPlaybackActiveCallback,
  onRegisterResetAudioModeCallback,
  onPlaybackFinished,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16,
}: UseAudioStreamerProps) {
  const localQueueRef = useRef<string[]>([]);
  const playingRef = useRef(false);
  const processingRef = useRef(false);
  const mountedRef = useRef(true);
  const audioErrorCountRef = useRef(0);
  const tailFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSoundRef = useRef<Audio.Sound | null>(null);
  // Tracks when the current pending batch's first chunk arrived, for force-flush timeout
  const firstChunkAtRef = useRef(0);
  // Prefetch: pre-decoded sound ready to play as soon as current batch ends
  const preparedSoundRef = useRef<{ sound: Audio.Sound; tempFilePath: string } | null>(null);
  const preparingRef = useRef(false);

  // Minimum chunks before starting playback (avoids under-runs on fast streams).
  const MIN_BUFFER_THRESHOLD = 2;
  const TAIL_FLUSH_DELAY_MS = 140;
  // After this long waiting for a 2nd chunk, play whatever is in the queue to prevent
  // a single-chunk response from getting stuck and merging with the next turn's audio.
  const FORCE_FLUSH_AFTER_MS = 500;
  // Safety timeout: if playback doesn't finish within this window, force-recover.
  // This prevents the "audio stuck" deadlock when onPlaybackStatusUpdate never fires.
  const PLAYBACK_WATCHDOG_MS = 12000;
  const playbackWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Track whether initial audio mode has been set to avoid per-batch reconfiguration
  const audioModeInitializedRef = useRef(false);

  const clearTailFlushTimer = () => {
    if (tailFlushTimerRef.current) {
      clearTimeout(tailFlushTimerRef.current);
      tailFlushTimerRef.current = null;
    }
  };

  const clearPlaybackWatchdog = () => {
    if (playbackWatchdogRef.current) {
      clearTimeout(playbackWatchdogRef.current);
      playbackWatchdogRef.current = null;
    }
  };

  const scheduleTailFlush = () => {
    if (tailFlushTimerRef.current || !mountedRef.current) return;

    tailFlushTimerRef.current = setTimeout(() => {
      tailFlushTimerRef.current = null;
      processNextRef.current();
    }, TAIL_FLUSH_DELAY_MS);
  };

  // forward-declared ref so push callback can trigger processing safely
  const processNextRef = useRef<() => void>(() => {});

  const handleResetToPlaybackAudioMode = async () => {
    await resetToPlaybackAudioMode();
    audioModeInitializedRef.current = false;
  };

  const resetPlayback = async () => {
    clearTailFlushTimer();
    clearPlaybackWatchdog();
    const hadQueued = localQueueRef.current.length > 0;
    localQueueRef.current = [];

    const activeSound = activeSoundRef.current;
    activeSoundRef.current = null;

    // Discard any prefetched-but-not-yet-played sound
    const prepared = preparedSoundRef.current;
    preparedSoundRef.current = null;
    preparingRef.current = false;
    if (prepared) {
      try { prepared.sound.setOnPlaybackStatusUpdate(null); } catch (_) {}
      try { await prepared.sound.unloadAsync(); } catch (_) {}
      try { await FileSystem.deleteAsync(prepared.tempFilePath, { idempotent: true }); } catch (_) {}
    }

    if (activeSound) {
      try { activeSound.setOnPlaybackStatusUpdate(null); } catch (_) { }
      try { await activeSound.stopAsync(); } catch (_) { }
      try { await activeSound.unloadAsync(); } catch (_) { }
    }

    playingRef.current = false;
    processingRef.current = false;
    // NOTE: Do NOT reset audioModeInitializedRef here. The mic (expo-audio-studio)
    // configures the iOS session with PlayAndRecord+VoiceChat+DefaultToSpeaker which
    // provides echo cancellation. Calling expo-av's setAudioModeAsync again would
    // clobber the VoiceChat mode back to .default, breaking AEC.

    if (hadQueued || activeSound) {
      onPlaybackFinished();
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    // Set audio mode once on mount (before the mic starts).
    // Mark as initialized immediately so processNext never re-calls setAudioModeAsync,
    // which would clobber the mic's VoiceChat mode and break echo cancellation.
    audioModeInitializedRef.current = true;
    (async () => {
      try {
        await setSpeakerAudioMode();
      } catch (e) {
        // ignore setAudioMode errors
        console.warn('useAudioStreamer: setAudioModeAsync failed', e);
      }
      // Pre-warm iOS audio pipeline to eliminate ~2s cold-start on first playback
      await preWarmAudioPipeline(sampleRate, numChannels, bitsPerSample);
    })();

    // Register parent push callback once. New chunks are appended to local queue
    // and immediately kick processor without any React re-render.
    onRegisterChunkCallback((chunk: string) => {
      const wasEmpty = localQueueRef.current.length === 0;
      localQueueRef.current.push(chunk);

      if (wasEmpty) {
        firstChunkAtRef.current = Date.now();
        if (isPerfEnabled) perfLog('audio:first_chunk', `queueLen=1 chunkB64len=${chunk.length}`);
      } else if (isPerfEnabled && localQueueRef.current.length === MIN_BUFFER_THRESHOLD) {
        perfLog('audio:buffer_threshold_reached', `queueLen=${localQueueRef.current.length} waited=${(Date.now() - firstChunkAtRef.current).toFixed(0)}ms`);
      }

      // If we just crossed the startup threshold, cancel any pending tail flush timer
      // and process immediately.
      if (localQueueRef.current.length >= MIN_BUFFER_THRESHOLD) {
        clearTailFlushTimer();
      }

      processNextRef.current();
    });

    if (onRegisterResetCallback) {
      onRegisterResetCallback(resetPlayback);
    }

    if (onRegisterIsPlaybackActiveCallback) {
      onRegisterIsPlaybackActiveCallback(() => playingRef.current || processingRef.current);
    }

    if (onRegisterResetAudioModeCallback) {
      onRegisterResetAudioModeCallback(handleResetToPlaybackAudioMode);
    }

    return () => {
      mountedRef.current = false;
      clearPlaybackWatchdog();
      void resetPlayback();
    };
    // onRegisterChunkCallback is provided from stable ref wrapper in caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep processor callable from registered push callback
  useEffect(() => {
    processNextRef.current = processNext;
  });

  /**
   * Decode + write + createAsync for the next batch of queued chunks.
   * Returns null if there's nothing to prefetch or prefetch is already running.
   * The result is stored in preparedSoundRef for zero-gap pickup by finalizePlayback.
   */
  async function prefetchNextBatch(): Promise<void> {
    if (preparingRef.current) return;
    if (localQueueRef.current.length === 0) return;
    if (!mountedRef.current) return;

    // Only prefetch when we have enough chunks or the force-flush threshold is met
    if (localQueueRef.current.length < MIN_BUFFER_THRESHOLD) {
      const waitedMs = Date.now() - firstChunkAtRef.current;
      if (waitedMs < FORCE_FLUSH_AFTER_MS) return; // not ready yet
    }

    preparingRef.current = true;
    let prefetchPath: string | null = null;
    try {
      const take = localQueueRef.current.length;
      const chunks = localQueueRef.current.splice(0, take);
      firstChunkAtRef.current = 0;
      clearTailFlushTimer();

      if (isPerfEnabled) perfLog('audio:prefetch_start', `chunks=${chunks.length}`);

      const result = await createSoundFromChunks(chunks, sampleRate, numChannels, bitsPerSample, 'prefetch_');
      prefetchPath = result.uri;

      if (!mountedRef.current) {
        try { result.sound.setOnPlaybackStatusUpdate(null); } catch (_) {}
        try { await result.sound.unloadAsync(); } catch (_) {}
        try { await FileSystem.deleteAsync(result.uri, { idempotent: true }); } catch (_) {}
        preparingRef.current = false;
        return;
      }

      preparedSoundRef.current = { sound: result.sound, tempFilePath: result.uri };
      if (isPerfEnabled) perfLog('audio:prefetch_ready', `path=${result.uri}`);
    } catch (e) {
      console.warn('useAudioStreamer: prefetch failed, will fall back to normal processNext', e);
      if (prefetchPath) {
        try { await FileSystem.deleteAsync(prefetchPath, { idempotent: true }); } catch (_) {}
      }
    } finally {
      preparingRef.current = false;
    }
  }

  // core processor
  async function processNext() {
    if (!mountedRef.current) return;
    if (processingRef.current) return;
    if (playingRef.current) return;

    // --- Fast path: use a prefetched sound if available ---
    const prepared = preparedSoundRef.current;
    if (prepared) {
      preparedSoundRef.current = null;
      if (isPerfEnabled) perfLog('audio:processNext_prefetch_hit', '');
      await playPrepared(prepared.sound, prepared.tempFilePath);
      return;
    }

    // Safety check
    if (localQueueRef.current.length === 0) return;

    // BUFFERING LOGIC: wait for enough chunks to play smooth audio.
    // Exception: if a single chunk has been waiting too long (e.g. the entire response
    // was one chunk, or the API is slow to stream chunk 2), force-flush immediately to
    // prevent the stuck chunk from merging with the next turn's audio.
    if (localQueueRef.current.length < MIN_BUFFER_THRESHOLD) {
      const waitedMs = Date.now() - firstChunkAtRef.current;
      if (waitedMs < FORCE_FLUSH_AFTER_MS) {
        scheduleTailFlush();
        return;
      }
      // Waited too long for a 2nd chunk — play what we have now
      if (isPerfEnabled) perfLog('audio:force_flush', `queueLen=${localQueueRef.current.length} waitedMs=${waitedMs.toFixed(0)}`);
    }

    // GREEDY CONSUMPTION: take ALL available chunks and bundle into one file.
    const take = localQueueRef.current.length;
    const chunks = localQueueRef.current.splice(0, take);
    firstChunkAtRef.current = 0; // reset so force-flush timer doesn't fire for next batch
    clearTailFlushTimer();

    processingRef.current = true;
    playingRef.current = true;
    let tempFilePath: string | null = null;
    let activeSound: Audio.Sound | null = null;
    let finalized = false;

    const finalizePlayback = async (reason: 'finished' | 'error' | 'watchdog') => {
      if (finalized) return;
      finalized = true;
      clearPlaybackWatchdog();

      if (activeSound) {
        try { activeSound.setOnPlaybackStatusUpdate(null); } catch (_) {}
        try { await activeSound.unloadAsync(); } catch (_) {}
      }

      if (activeSoundRef.current === activeSound) {
        activeSoundRef.current = null;
      }

      if (tempFilePath) {
        try { await FileSystem.deleteAsync(tempFilePath, { idempotent: true }); } catch (_) {}
      }

      playingRef.current = false;
      processingRef.current = false;

      if (!mountedRef.current) {
        return;
      }

      if (reason === 'watchdog') {
        console.warn('useAudioStreamer: watchdog forced recovery from stuck playback');
      }

      // Check prefetched sound first for zero-gap continuation
      const nextPrepared = preparedSoundRef.current;
      if (nextPrepared) {
        preparedSoundRef.current = null;
        if (isPerfEnabled) perfLog('audio:finalize_prefetch_hit', `reason=${reason}`);
        void playPrepared(nextPrepared.sound, nextPrepared.tempFilePath);
        return;
      }

      if (localQueueRef.current.length > 0) {
        processNextRef.current();
        return;
      }

      onPlaybackFinished();
    };

    try {
      const batchStartAt = Date.now();
      if (isPerfEnabled) perfLog('audio:processNext_start', `chunks=${chunks.length} totalB64bytes=${chunks.reduce((s, c) => s + c.length, 0)}`);

      // Set audio mode only once per session, not per batch.
      // This avoids the expensive iOS audio session reconfiguration that causes
      // playback to silently fail or route to the earpiece.
      if (!audioModeInitializedRef.current) {
        const tAudioMode = isPerfEnabled ? perfStart('audio:setAudioMode') : 0;
        try {
          await setSpeakerAudioMode();
          audioModeInitializedRef.current = true;
          if (isPerfEnabled) perfEnd('audio:setAudioMode', tAudioMode);
        } catch (e) {
          if (isPerfEnabled) perfEnd('audio:setAudioMode', tAudioMode, { error: 'yes' });
          console.warn('useAudioStreamer: initial setAudioModeAsync failed, retrying', e);
          await wait(80);
          try {
            await setSpeakerAudioMode();
            audioModeInitializedRef.current = true;
          } catch (_) {
            // Proceed anyway — playback may still work
          }
        }
      }

      const result = await createSoundFromChunks(chunks, sampleRate, numChannels, bitsPerSample);
      tempFilePath = result.uri;
      const sound = result.sound;
      activeSound = sound;
      activeSoundRef.current = sound;

      // WATCHDOG: if playback doesn't finish within a reasonable time, force-recover.
      // Estimated duration = PCM bytes / (sampleRate * channels * bytesPerSample) * 1000
      const estimatedDurationMs = (result.pcmByteLength / (sampleRate * numChannels * (bitsPerSample / 8))) * 1000;
      const watchdogMs = Math.max(PLAYBACK_WATCHDOG_MS, estimatedDurationMs + 3000);
      playbackWatchdogRef.current = setTimeout(() => {
        playbackWatchdogRef.current = null;
        if (!finalized) {
          void finalizePlayback('watchdog');
        }
      }, watchdogMs);

      // Register callback BEFORE calling playAsync so didJustFinish is never missed.
      const onStatus = async (status: any) => {
        if (!status) return;
        if (status.error) {
          console.warn('useAudioStreamer: playback status error', status.error);
          audioErrorCountRef.current += 1;
          await finalizePlayback('error');
          return;
        }

        if (status.didJustFinish) {
          audioErrorCountRef.current = 0;
          await finalizePlayback('finished');
        }
      };

      sound.setOnPlaybackStatusUpdate(onStatus);
      try {
        const tPlay = isPerfEnabled ? perfStart('audio:playAsync') : 0;
        await sound.playAsync();
        if (isPerfEnabled) {
          perfEnd('audio:playAsync', tPlay);
          perfLog('audio:playback_started', `totalSetupMs=${(Date.now() - batchStartAt).toFixed(0)}ms estimatedDurationMs=${estimatedDurationMs.toFixed(0)}ms`);
        }
        // Start prefetching the next batch while this one plays
        void prefetchNextBatch();
      } catch (playError) {
        console.warn('useAudioStreamer: playAsync failed', playError);
        audioErrorCountRef.current += 1;
        await finalizePlayback('error');
      }
    } catch (e) {
      console.warn('useAudioStreamer: playback error', e);
      audioErrorCountRef.current += 1;
      clearPlaybackWatchdog();
      playingRef.current = false;
      processingRef.current = false;

      if (tempFilePath) {
        try {
          await FileSystem.deleteAsync(tempFilePath, { idempotent: true });
        } catch (_) {}
      }

      if (audioErrorCountRef.current >= 3) {
        console.warn('useAudioStreamer: repeated audio failures, pausing briefly');
        await wait(250);
      }

      if (localQueueRef.current.length > 0) {
        processNextRef.current();
      } else {
        onPlaybackFinished();
      }
    }
  }

  /**
   * Play a sound that was prepared by prefetchNextBatch.
   * Handles watchdog, status callback, and finalization.
   */
  async function playPrepared(sound: Audio.Sound, filePath: string): Promise<void> {
    processingRef.current = true;
    playingRef.current = true;
    activeSoundRef.current = sound;
    let finalized = false;

    const finalizePlayback = async (reason: 'finished' | 'error' | 'watchdog') => {
      if (finalized) return;
      finalized = true;
      clearPlaybackWatchdog();

      try { sound.setOnPlaybackStatusUpdate(null); } catch (_) {}
      try { await sound.unloadAsync(); } catch (_) {}
      if (activeSoundRef.current === sound) activeSoundRef.current = null;
      try { await FileSystem.deleteAsync(filePath, { idempotent: true }); } catch (_) {}

      playingRef.current = false;
      processingRef.current = false;

      if (!mountedRef.current) return;

      if (reason === 'watchdog') {
        console.warn('useAudioStreamer: watchdog forced recovery (prefetched sound)');
      }

      const nextPrepared = preparedSoundRef.current;
      if (nextPrepared) {
        preparedSoundRef.current = null;
        if (isPerfEnabled) perfLog('audio:finalize_prefetch_hit', `reason=${reason}`);
        void playPrepared(nextPrepared.sound, nextPrepared.tempFilePath);
        return;
      }

      if (localQueueRef.current.length > 0) {
        processNextRef.current();
        return;
      }

      onPlaybackFinished();
    };

    // We don't know the PCM size here, so use a generous fixed watchdog
    playbackWatchdogRef.current = setTimeout(() => {
      playbackWatchdogRef.current = null;
      if (!finalized) void finalizePlayback('watchdog');
    }, PLAYBACK_WATCHDOG_MS);

    const onStatus = async (status: any) => {
      if (!status) return;
      if (status.error) {
        console.warn('useAudioStreamer: prefetched playback status error', status.error);
        audioErrorCountRef.current += 1;
        await finalizePlayback('error');
        return;
      }
      if (status.didJustFinish) {
        audioErrorCountRef.current = 0;
        await finalizePlayback('finished');
      }
    };

    sound.setOnPlaybackStatusUpdate(onStatus);
    try {
      await sound.playAsync();
      if (isPerfEnabled) perfLog('audio:prefetch_playAsync', '');
      // Kick off prefetch for the batch after this one
      void prefetchNextBatch();
    } catch (playError) {
      console.warn('useAudioStreamer: prefetched playAsync failed', playError);
      audioErrorCountRef.current += 1;
      await finalizePlayback('error');
    }
  }

  // expose nothing; hook runs side-effectfully
}
