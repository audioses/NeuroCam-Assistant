import * as FileSystem from 'expo-file-system/legacy';
import React, { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  Camera,
  useCameraDevice,
  useCameraFormat,
  useCameraPermission,
} from 'react-native-vision-camera';
import { useMicrophoneRecording } from '../hooks/useMicrophoneRecording';
import {
  DEFAULT_VISION_PERFORMANCE_CONFIG,
  type CameraResolutionPreset,
  type VisionPerformanceConfig,
} from '../utils/assistantModes';
import { type FrameProcessingPreset } from '../utils/frame-processing/config';
import { normalizeCapturedPhoto } from '../utils/frame-processing/normalizeCapturedPhoto';
import { perfEnd, perfStart } from '../utils/perf';
import { CameraOverlays } from './CameraOverlays';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type CaptureMode = 'navigation' | 'reading';
export type LightingMode = 'off' | 'auto' | 'torch';

export type VisionFramePayload = {
  base64Image: string;
  dispatchStrategy?: 'heartbeat' | 'direct';
  variant?: 'context' | 'detail';
};

export type VisionPipelineStatus = {
  captureMode: CaptureMode;
  lightingMode: LightingMode;
  torchActive: boolean;
  pipelineLabel: string;
  detailBoostActive: boolean;
  lastFrameVariant: 'context' | 'context+detail';
};

type VisionCameraStreamProps = {
  isActive: boolean;
  isSpeaking: boolean;
  onFrame: (payload: VisionFramePayload) => void;
  onAudio: (base64Audio: string) => void;
  onAudioStreamEnd?: () => void;
  pushToTalkEnabled?: boolean;
  isPushToTalkActive?: boolean;
  debugSampleWriteEnabled?: boolean;
  performanceConfig?: VisionPerformanceConfig;
  captureMode?: CaptureMode;
  lightingMode?: LightingMode;
  onVisionStatusChange?: (status: VisionPipelineStatus) => void;
  onStartRecording?: () => void;
  onStopRecording?: () => void;
};

const CAMERA_RESOLUTION_DIMENSIONS: Record<CameraResolutionPreset, { width: number; height: number }> = {
  '640x480': { width: 640, height: 480 },
  '1280x720': { width: 1280, height: 720 },
  '1920x1080': { width: 1920, height: 1080 },
};

const CAMERA_RESOLUTION_FALLBACK_ORDER: CameraResolutionPreset[] = [
  '1920x1080',
  '1280x720',
  '640x480',
];

const buildFormatPreferenceOrder = (preferredResolution: CameraResolutionPreset) => {
  const orderedResolutions = [
    preferredResolution,
    ...CAMERA_RESOLUTION_FALLBACK_ORDER.filter((resolution) => resolution !== preferredResolution),
  ];

  return [
    ...orderedResolutions.map((resolution) => ({
      photoResolution: CAMERA_RESOLUTION_DIMENSIONS[resolution],
    })),
    { fps: 30 },
  ];
};

export default function VisionCameraStream({
  isActive,
  isSpeaking,
  onFrame,
  onAudio,
  onAudioStreamEnd,
  pushToTalkEnabled = true,
  isPushToTalkActive = false,
  debugSampleWriteEnabled = false,
  performanceConfig = DEFAULT_VISION_PERFORMANCE_CONFIG,
  captureMode = 'navigation',
  lightingMode = 'auto',
  onVisionStatusChange,
  onStartRecording,
  onStopRecording,
}: VisionCameraStreamProps) {
  const cameraRef = useRef<Camera>(null);
  const { hasPermission, requestPermission } = useCameraPermission();
  const { isRecording } = useMicrophoneRecording({
    isActive,
    pushToTalkEnabled,
    isPushToTalkActive,
    onAudio,
    onAudioStreamEnd,
    onStartRecording,
    onStopRecording,
  });
  const captureIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isCapturingRef = useRef(false);
  const lastSentRef = useRef<number>(0);
  const sampleSavedRef = useRef(false);
  const device = useCameraDevice('back');
  const requestedTorchActive =
    lightingMode === 'torch' || (lightingMode === 'auto' && captureMode === 'reading');
  const torchActive = isActive && requestedTorchActive;
  const preferredResolution =
    captureMode === 'reading'
      ? performanceConfig.readingResolution
      : performanceConfig.navigationResolution;
  const format = useCameraFormat(
    device,
    buildFormatPreferenceOrder(preferredResolution)
  );

  const captureFailureCountRef = useRef(0);
  const capturePauseUntilRef = useRef(0);
  const captureRecoveryUntilRef = useRef(0);
  const successfulCaptureCountRef = useRef(0);
  const captureFrameCounterRef = useRef(0);
  const isPushToTalkActiveRef = useRef(isPushToTalkActive);
  const onVisionStatusChangeRef = useRef(onVisionStatusChange);
  const captureModeRef = useRef(captureMode);
  const lightingModeRef = useRef(lightingMode);
  const torchActiveRef = useRef(torchActive);
  const performanceConfigRef = useRef(performanceConfig);

  useEffect(() => {
    onVisionStatusChangeRef.current = onVisionStatusChange;
    isPushToTalkActiveRef.current = isPushToTalkActive;
    captureModeRef.current = captureMode;
    lightingModeRef.current = lightingMode;
    torchActiveRef.current = torchActive;
    performanceConfigRef.current = performanceConfig;
  });

  useEffect(() => {
      onVisionStatusChangeRef.current?.({
        captureMode,
        lightingMode,
        torchActive,
        pipelineLabel:
          captureMode === 'reading'
            ? `Reading detail mode · ${performanceConfig.detailFrameRate.toFixed(1)} FPS · ${performanceConfig.readingResolution}`
            : `Navigation guide mode · ${performanceConfig.standardFrameRate.toFixed(1)} FPS · ${performanceConfig.navigationResolution}`,
        detailBoostActive: captureMode === 'reading',
        lastFrameVariant: 'context',
      });
  }, [
    captureMode,
    lightingMode,
    torchActive,
    performanceConfig.detailFrameRate,
    performanceConfig.readingResolution,
    performanceConfig.standardFrameRate,
    performanceConfig.navigationResolution,
  ]);

  useEffect(() => {
    if (!hasPermission) {
      requestPermission();
    }
  }, [hasPermission, requestPermission]);

  const SEND_INTERVAL_MS = Math.max(
    180,
    Math.round(
      1000 /
        Math.max(0.5, captureMode === 'reading' ? performanceConfig.detailFrameRate : performanceConfig.standardFrameRate)
    )
  );
  const WARMUP_MS = performanceConfig.cameraWarmupDelay;
  const CAPTURE_POLL_INTERVAL_MS = performanceConfig.hardwarePollInterval;
  const MAX_CAPTURE_RETRIES = 1;
  const CAPTURE_ERROR_BACKOFF_MS = 2500;
  const CANNOT_RECORD_RECOVERY_MS = 8000;
  const DETAIL_FRAME_EVERY_N = Math.max(1, Math.round(performanceConfig.detailFrameFrequency));
  const DEBUG_SAMPLE_WRITE_ENABLED =
    __DEV__ && debugSampleWriteEnabled && process.env.EXPO_PUBLIC_SAVE_DEBUG_FRAME === 'true';

  const withRetry = async <T,>(
    label: string,
    operation: () => Promise<T>,
    retries = MAX_CAPTURE_RETRIES,
    baseDelayMs = 100
  ): Promise<T> => {
    let lastError: unknown;

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        if (attempt === retries) {
          break;
        }

        const delay = Math.min(baseDelayMs * Math.pow(2, attempt), 800);
        console.warn(
          `VisionCameraStream: ${label} failed (attempt ${attempt + 1}/${retries + 1}), retrying in ${delay}ms`,
          error
        );
        await wait(delay);
      }
    }

    throw lastError;
  };

  const emitVisionStatus = useCallback(
    (detailBoostActive: boolean, lastFrameVariant: 'context' | 'context+detail') => {
      onVisionStatusChangeRef.current?.({
        captureMode: captureModeRef.current,
        lightingMode: lightingModeRef.current,
        torchActive: torchActiveRef.current,
        pipelineLabel:
          captureModeRef.current === 'reading'
            ? `Reading detail mode · ${performanceConfigRef.current.detailFrameRate.toFixed(1)} FPS · ${performanceConfigRef.current.readingResolution}`
            : `Navigation guide mode · ${performanceConfigRef.current.standardFrameRate.toFixed(1)} FPS · ${performanceConfigRef.current.navigationResolution}`,
        detailBoostActive,
        lastFrameVariant,
      });
    },
    []
  );

  const captureFrame = useCallback(async () => {
    if (!cameraRef.current || isCapturingRef.current || !isActive) {
      return;
    }

    if (isPushToTalkActiveRef.current) {
      return;
    }

    const now = Date.now();
    if (now - lastSentRef.current < SEND_INTERVAL_MS) return;
    if (now < capturePauseUntilRef.current) return;

    isCapturingRef.current = true;
    let photoPath: string | null = null;

    try {
      const inCannotRecordRecovery = now < captureRecoveryUntilRef.current;
      const frameIndex = ++captureFrameCounterRef.current;
      const readingModeActive = captureModeRef.current === 'reading';
      const shouldCaptureDetailFrame =
        !inCannotRecordRecovery && readingModeActive && frameIndex % DETAIL_FRAME_EVERY_N === 0;
      const frameProcessingPreset: FrameProcessingPreset = inCannotRecordRecovery
        ? 'recovery'
        : readingModeActive
          ? 'reading'
          : shouldCaptureDetailFrame
            ? 'navigationDetail'
            : 'navigation';

      const t0 = perfStart('takePhoto');
      const photo = await withRetry('takePhoto', () =>
        cameraRef.current!.takePhoto({
          flash: 'off',
          enableShutterSound: false,
        })
      );
      perfEnd('takePhoto', t0);

      if (!photo || !photo.path) return;
      photoPath = photo.path;

      const t1 = perfStart('normalizeCapturedPhoto');
      const normalizedFrame = await withRetry(
        'normalizeCapturedPhoto',
        () => normalizeCapturedPhoto(photo.path, frameProcessingPreset),
        1,
        120
      );
      perfEnd('normalizeCapturedPhoto', t1, { preset: frameProcessingPreset, b64len: normalizedFrame.base64.length, w: normalizedFrame.width, h: normalizedFrame.height });
      const base64Image = normalizedFrame.base64;

      if (DEBUG_SAMPLE_WRITE_ENABLED && !sampleSavedRef.current) {
        try {
          const path = FileSystem.cacheDirectory + 'neurocam_sample.jpg';
          await FileSystem.writeAsStringAsync(path, base64Image, {
            encoding: FileSystem.EncodingType.Base64,
          });
          sampleSavedRef.current = true;
        } catch (err) {
          console.warn('VisionCameraStream: Failed to save sample frame', err);
        }
      }

      onFrame({
        base64Image,
        dispatchStrategy: 'heartbeat',
        variant: 'context',
      });

      if (shouldCaptureDetailFrame) {
        const detailFrame = await withRetry(
          'normalizeCapturedPhoto(detail)',
          () => normalizeCapturedPhoto(photo.path, 'readingDetail'),
          1,
          120
        );

        onFrame({
          base64Image: detailFrame.base64,
          dispatchStrategy: 'direct',
          variant: 'detail',
        });
      }

      emitVisionStatus(shouldCaptureDetailFrame, shouldCaptureDetailFrame ? 'context+detail' : 'context');
      lastSentRef.current = Date.now();
      captureFailureCountRef.current = 0;
      successfulCaptureCountRef.current += 1;

      if (
        captureRecoveryUntilRef.current > 0 &&
        Date.now() >= captureRecoveryUntilRef.current &&
        successfulCaptureCountRef.current >= 8
      ) {
        captureRecoveryUntilRef.current = 0;
      }
    } catch (error) {
      captureFailureCountRef.current += 1;
      console.warn('VisionCameraStream: Failed to capture/photo processing', error);

      const errorText = error instanceof Error ? error.message : String(error);
      const isCannotRecordError =
        errorText.includes('Code=-11803') ||
        errorText.includes('Cannot Record') ||
        errorText.includes('AVFoundationErrorDomain');

      if (isCannotRecordError) {
        captureRecoveryUntilRef.current = Date.now() + CANNOT_RECORD_RECOVERY_MS;
        capturePauseUntilRef.current = Math.max(
          capturePauseUntilRef.current,
          Date.now() + CAPTURE_ERROR_BACKOFF_MS
        );
        successfulCaptureCountRef.current = 0;
      }

      if (captureFailureCountRef.current >= 3) {
        capturePauseUntilRef.current = Date.now() + CAPTURE_ERROR_BACKOFF_MS;
        console.warn(
          `VisionCameraStream: repeated capture failures (${captureFailureCountRef.current}), pausing capture for ${CAPTURE_ERROR_BACKOFF_MS}ms`
        );
        captureFailureCountRef.current = 0;
      }
    } finally {
      isCapturingRef.current = false;

      if (photoPath) {
        void FileSystem.deleteAsync(photoPath, { idempotent: true }).catch(() => undefined);
      }
    }
  }, [DEBUG_SAMPLE_WRITE_ENABLED, DETAIL_FRAME_EVERY_N, SEND_INTERVAL_MS, emitVisionStatus, isActive, onFrame]);

  useEffect(() => {
    if (!(isActive && device)) return;

    let mounted = true;
    const warmupTimer = setTimeout(() => {
      if (!mounted) return;
      captureFrame();
      captureIntervalRef.current = setInterval(() => {
        captureFrame();
      }, CAPTURE_POLL_INTERVAL_MS);
    }, WARMUP_MS);

    return () => {
      mounted = false;
      clearTimeout(warmupTimer);
      if (captureIntervalRef.current) {
        clearInterval(captureIntervalRef.current);
        captureIntervalRef.current = null;
      }
    };
  }, [CAPTURE_POLL_INTERVAL_MS, WARMUP_MS, captureFrame, device, isActive]);

  if (!hasPermission) {
    return (
      <View
        style={styles.center}
        accessible
        accessibilityLabel="Camera permission is required for NeuroCam live vision."
      >
        <Text style={styles.infoText}>Camera permission required</Text>
        <TouchableOpacity
          style={styles.button}
          onPress={requestPermission}
          accessibilityRole="button"
          accessibilityLabel="Request camera permission"
          accessibilityHint="Opens the permission prompt so NeuroCam can access the camera."
        >
          <Text style={styles.buttonText}>Request Permissions</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!device) {
    return (
      <View
        style={styles.center}
        accessible
        accessibilityLabel="No camera device is available on this device."
      >
        <Text style={styles.infoText}>No camera device available</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Camera
        ref={cameraRef}
        style={styles.camera}
        device={device}
        format={format}
        isActive={isActive}
      torch={torchActive ? 'on' : 'off'}
      photo={isActive}
      video={false}
      audio={false}
      accessible={false}
      />
      <CameraOverlays
        isActive={isActive}
        isRecording={isRecording}
        isSpeaking={isSpeaking}
        torchActive={torchActive}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  camera: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#030712',
    paddingHorizontal: 24,
  },
  infoText: {
    color: '#fff',
    fontSize: 16,
    textAlign: 'center',
  },
  button: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    marginTop: 12,
  },
  buttonText: {
    color: '#fff',
    fontWeight: '600',
  },
});
