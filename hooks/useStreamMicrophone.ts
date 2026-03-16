import { useCallback, useEffect, useRef, useState } from 'react';
import { Buffer } from 'buffer';
import { useAudioRecorder } from '@siteed/expo-audio-studio';

type AudioChunkCallback = (base64: string) => void;

export function useStreamMicrophone(onAudioChunk: AudioChunkCallback) {
  const [isRecording, setIsRecording] = useState(false);
  const isProcessingRef = useRef(false);
  const isRecordingActiveRef = useRef(false);
  const isStoppingRef = useRef(false);
  const isPreparedRef = useRef(false);
  const preparingRef = useRef<Promise<void> | null>(null);
  const sessionIdRef = useRef(0);
  const chunkCountRef = useRef(0);
  const STOP_DRAIN_MS = 180;
  
  const {
    prepareRecording,
    startRecording,
    stopRecording,
    isRecording: hookIsRecording,
    isPaused,
    durationMs,
  } = useAudioRecorder({
    // Disable verbose library logging
    logger: undefined,
  });

  const prepareIfNeededRef = useRef<() => Promise<void>>(async () => {});

  const prepareIfNeeded = useCallback(async () => {
    if (isPreparedRef.current) return;
    if (preparingRef.current) {
      // console.log('useStreamMicrophone: prepareIfNeeded awaiting in-flight preparation');
      await preparingRef.current;
      return;
    }

    preparingRef.current = (async () => {
      try {
        // console.log('useStreamMicrophone: prepareIfNeeded starting lazy prepare');
        // IMPORTANT: prepare lazily (on-demand), not at app mount.
        // Preparing too early can switch iOS audio session routing before connect.
        await prepareRecording({
          sampleRate: 16000,
          channels: 1,
          encoding: 'pcm_16bit',
          interval: 250,
          enableProcessing: false,
          ios: {
            audioSession: {
              category: 'PlayAndRecord',
              mode: 'VoiceChat',
              categoryOptions: ['DefaultToSpeaker', 'AllowBluetooth', 'AllowBluetoothA2DP'],
            },
          },
          onAudioStream: async (event) => {
            if (isProcessingRef.current || !isRecordingActiveRef.current) return;
            isProcessingRef.current = true;

            try {
              // event.data is base64 string on native (pcm_16bit), Float32Array on web
              const data = event.data;
              if (typeof data === 'string' && data.length > 0) {
                chunkCountRef.current += 1;
                onAudioChunk(data);
              } else if (data instanceof Float32Array && data.length > 0) {
                const pcmBuffer = Buffer.from(data.buffer);
                const base64Audio = pcmBuffer.toString('base64');
                if (base64Audio.length > 0) {
                  chunkCountRef.current += 1;
                  onAudioChunk(base64Audio);
                }
              }
            } catch (e) {
              console.error('useStreamMicrophone: Could not process prepared audio chunk', e);
            } finally {
              isProcessingRef.current = false;
            }
          },
          onRecordingInterrupted: (event) => {
            // console.log(`Recording interrupted: ${event.reason}`);
          },
          autoResumeAfterInterruption: true,
        });

        isPreparedRef.current = true;
        // console.log('useStreamMicrophone: Recording prepared (lazy)');
      } catch (error) {
        console.error('Failed to prepare recording:', error);
        throw error;
      } finally {
        preparingRef.current = null;
      }
    })();

    await preparingRef.current;
  }, [prepareRecording, onAudioChunk]);

  // Keep the ref up-to-date so stop() can call it without stale closure issues
  prepareIfNeededRef.current = prepareIfNeeded;

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isRecordingActiveRef.current = false;
      stopRecording().catch(() => {});
    };
  }, [stopRecording]);

  const start = useCallback(async () => {
    const nextSessionId = sessionIdRef.current + 1;
    // console.log(
    //   `useStreamMicrophone: startRecording called next_session=${nextSessionId} prepared=${isPreparedRef.current} active=${isRecordingActiveRef.current} processing=${isProcessingRef.current}`
    // );
    
    // Prevent multiple concurrent starts, including the short stop-drain window.
    if (isRecordingActiveRef.current || isStoppingRef.current) {
      // console.log(
      //   `useStreamMicrophone: already recording or stopping active=${isRecordingActiveRef.current} stopping=${isStoppingRef.current}`
      // );
      return;
    }

    try {
      await prepareIfNeeded();
      sessionIdRef.current = nextSessionId;
      chunkCountRef.current = 0;
      isRecordingActiveRef.current = true;
      // console.log(`useStreamMicrophone: invoking startRecording session=${sessionIdRef.current}`);
      
      await startRecording({
        sampleRate: 16000,
        channels: 1,
        encoding: 'pcm_16bit',
        interval: 200, // Send audio chunks every 200ms for responsive PTT
        // NOTE: enableProcessing:true is REQUIRED for onAudioStream callbacks to fire.
        // Without it the library runs recording silently (file-only mode) and never
        // calls onAudioStream, producing 0 audio chunks. With encoding:'pcm_16bit',
        // event.data returns base64 raw PCM16 samples — no WAV header in stream chunks.
        enableProcessing: true,
        ios: {
          audioSession: {
            category: 'PlayAndRecord',
            mode: 'VoiceChat',
            categoryOptions: ['DefaultToSpeaker', 'AllowBluetooth', 'AllowBluetoothA2DP'],
          },
        },

        onAudioStream: async (event) => {
          if (isProcessingRef.current || !isRecordingActiveRef.current) return;
          isProcessingRef.current = true;

          try {
            // event.data is base64 string on native (pcm_16bit), Float32Array on web
            const data = event.data;
            if (typeof data === 'string' && data.length > 0) {
              chunkCountRef.current += 1;
              onAudioChunk(data);
            } else if (data instanceof Float32Array && data.length > 0) {
              const base64Audio = Buffer.from(data.buffer).toString('base64');
              if (base64Audio.length > 0) {
                chunkCountRef.current += 1;
                onAudioChunk(base64Audio);
              }
            }
          } catch (e) {
            console.error('useStreamMicrophone: Could not process audio chunk', e);
          } finally {
            isProcessingRef.current = false;
          }
        },

        onRecordingInterrupted: (event) => {
          // console.log(`Recording interrupted: ${event.reason}`);
        },

        autoResumeAfterInterruption: true,
      });
      
      setIsRecording(true);
      // console.log(`useStreamMicrophone: recording started session=${sessionIdRef.current}`);
      
    } catch (err) {
      console.error(`Failed to start recording session=${nextSessionId}`, err);
      isRecordingActiveRef.current = false;
      setIsRecording(false);
    }
  }, [startRecording, onAudioChunk, prepareIfNeeded]);

  const stop = useCallback(async () => {
    // console.log(
    //   `useStreamMicrophone: stopRecording called session=${sessionIdRef.current} chunk_count=${chunkCountRef.current} active=${isRecordingActiveRef.current} stopping=${isStoppingRef.current}`
    // );

    if (isStoppingRef.current) {
      // console.log(`useStreamMicrophone: stopRecording ignored; stop already in progress session=${sessionIdRef.current}`);
      return;
    }

    isStoppingRef.current = true;
    setIsRecording(false);
    
    try {
      // Keep the stream marked active until native stop completes so any final
      // onAudioStream callbacks emitted during shutdown are not discarded.
      await stopRecording();
      // console.log(`useStreamMicrophone: native stop complete session=${sessionIdRef.current} chunk_count=${chunkCountRef.current}`);

      // Small drain window for late callbacks that can still arrive immediately
      // after stopRecording resolves on iOS.
      await new Promise((resolve) => setTimeout(resolve, STOP_DRAIN_MS));
      // console.log(`useStreamMicrophone: drain window complete session=${sessionIdRef.current} final_chunk_count=${chunkCountRef.current}`);
    } catch (error) {
      const msg = (error as any)?.message || '';
      // Ignore common errors that indicate recording is already stopped or not active
      if (!msg.includes('Recorder does not exist') &&
          !msg.includes('Failed to stop recording') &&
          !msg.includes('no recording in progress')) {
        console.error('Error stopping recording', error);
      }
    } finally {
      isRecordingActiveRef.current = false;
      isStoppingRef.current = false;
      // Reset prepared state so the next prepareIfNeeded() call re-initialises
      // the native recorder. Without this, isPreparedRef stays true but the
      // underlying recorder has been torn down, causing latency on subsequent presses.
      isPreparedRef.current = false;
      // Re-warm immediately in the background so the next PTT press is instant.
      void prepareIfNeededRef.current();
    }
  }, [stopRecording]);

  return {
    isRecording: isRecording || hookIsRecording,
    isPaused,
    durationMs,
    startRecording: start,
    stopRecording: stop,
    prepare: prepareIfNeeded,
  };
}
