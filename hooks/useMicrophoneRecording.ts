import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef } from 'react';
import { useStreamMicrophone } from './useStreamMicrophone';

type UseMicrophoneRecordingOptions = {
  isActive: boolean;
  pushToTalkEnabled: boolean;
  isPushToTalkActive: boolean;
  onAudio: (base64Audio: string) => void;
  onAudioStreamEnd?: () => void;
  onStartRecording?: () => void;
  onStopRecording?: () => void;
};

type UseMicrophoneRecordingReturn = {
  isRecording: boolean;
  recordingModeRef: React.RefObject<'continuous' | 'ptt' | null>;
};

export function useMicrophoneRecording({
  isActive,
  pushToTalkEnabled,
  isPushToTalkActive,
  onAudio,
  onAudioStreamEnd,
  onStartRecording,
  onStopRecording,
}: UseMicrophoneRecordingOptions): UseMicrophoneRecordingReturn {
  const { startRecording, stopRecording, isRecording, prepare: prepareMicrophone } = useStreamMicrophone(onAudio);

  const recordingModeRef = useRef<'continuous' | 'ptt' | null>(null);
  const pttSessionActiveRef = useRef(false);
  const lastPushToTalkActiveRef = useRef<boolean>(false);
  const recorderTransitionIdRef = useRef(0);

  const startRecordingRef = useRef(startRecording);
  const stopRecordingRef = useRef(stopRecording);
  const onStartRecordingRef = useRef(onStartRecording);
  const onStopRecordingRef = useRef(onStopRecording);
  const onAudioStreamEndRef = useRef(onAudioStreamEnd);

  const logRecorderState = useCallback(
    (_label: string) => {
      void isActive;
      void isRecording;
      void pushToTalkEnabled;
    },
    [isActive, isRecording, pushToTalkEnabled]
  );

  useEffect(() => {
    startRecordingRef.current = startRecording;
    stopRecordingRef.current = stopRecording;
    onStartRecordingRef.current = onStartRecording;
    onStopRecordingRef.current = onStopRecording;
    onAudioStreamEndRef.current = onAudioStreamEnd;
  });

  // Pre-warm the microphone recording session as soon as the camera activates
  // so the first PTT press has no initialisation delay.
  useEffect(() => {
    if (isActive && pushToTalkEnabled) {
      void prepareMicrophone();
    }
  }, [isActive, pushToTalkEnabled, prepareMicrophone]);

  // Continuous recording effect
  useEffect(() => {
    logRecorderState('continuous-effect enter');

    if (pushToTalkEnabled) {
      if (recordingModeRef.current === 'continuous') {
        recorderTransitionIdRef.current += 1;
        recordingModeRef.current = null;
        void stopRecordingRef.current();
      }
      return;
    }

    if (recordingModeRef.current === 'ptt') {
      recorderTransitionIdRef.current += 1;
      recordingModeRef.current = null;
      pttSessionActiveRef.current = false;
      void stopRecordingRef.current().finally(() => {
        onStopRecordingRef.current?.();
        onAudioStreamEndRef.current?.();
      });
    }

    if (isPushToTalkActive) {
      if (recordingModeRef.current === 'continuous') {
        recorderTransitionIdRef.current += 1;
        recordingModeRef.current = null;
        void stopRecordingRef.current();
      }
      return;
    }

    if (isActive && recordingModeRef.current === null) {
      recorderTransitionIdRef.current += 1;
      recordingModeRef.current = 'continuous';
      console.log('🎤 [MIC]: Starting continuous mic recording (PTT off)');
      void startRecordingRef.current();
    } else if (!isActive && recordingModeRef.current === 'continuous') {
      recorderTransitionIdRef.current += 1;
      recordingModeRef.current = null;
      void stopRecordingRef.current();
    }
  }, [isActive, pushToTalkEnabled, isPushToTalkActive, logRecorderState]);

  // PTT recording effect
  useEffect(() => {
    logRecorderState('ptt-effect enter');

    if (!pushToTalkEnabled || !isActive) {
      if (recordingModeRef.current === 'ptt') {
        recorderTransitionIdRef.current += 1;
        recordingModeRef.current = null;
        pttSessionActiveRef.current = false;
        void stopRecordingRef.current().finally(() => {
          onStopRecordingRef.current?.();
          onAudioStreamEndRef.current?.();
        });
      }

      lastPushToTalkActiveRef.current = false;
      return;
    }

    const wasActive = lastPushToTalkActiveRef.current;
    const nowActive = isPushToTalkActive;
    if (wasActive === nowActive) {
      return;
    }

    lastPushToTalkActiveRef.current = nowActive;

    if (nowActive && recordingModeRef.current !== 'ptt') {
      recorderTransitionIdRef.current += 1;
      recordingModeRef.current = 'ptt';
      pttSessionActiveRef.current = true;

      startRecordingRef.current()
        .then(() => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        })
        .catch(() => {
          console.warn('VisionCameraStream: PTT failed to start recorder');
        });

      onStartRecordingRef.current?.();
    } else if (!nowActive && pttSessionActiveRef.current) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const wasPttRecording = recordingModeRef.current === 'ptt';
      recordingModeRef.current = null;
      pttSessionActiveRef.current = false;
      void (wasPttRecording ? stopRecordingRef.current() : Promise.resolve()).finally(() => {
        onStopRecordingRef.current?.();
        onAudioStreamEndRef.current?.();
      });
    }
  }, [pushToTalkEnabled, isPushToTalkActive, isActive, logRecorderState]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (recordingModeRef.current) {
        void stopRecordingRef.current();
        recordingModeRef.current = null;
        pttSessionActiveRef.current = false;
      }
    };
  }, []);

  return { isRecording, recordingModeRef };
}
