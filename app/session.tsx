import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  SafeAreaView,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { DeviceMotion } from 'expo-sensors';
import VisionCameraStream, {
  type CaptureMode,
  type LightingMode,
  type VisionFramePayload,
  type VisionPipelineStatus,
} from '../components/VisionCameraStream';
import useGeminiLiveHook from '../hooks/useGeminiLive';
import {
  ASSISTANT_MODES,
  DEFAULT_ASSISTANT_MODE_ID,
  getAssistantModeDefinition,
  resolveVisionPerformanceConfig,
  type AssistantModeId,
  type VisionPerformanceConfig,
} from '../utils/assistantModes';
import { buildSystemInstructionWithUserPreset } from '../utils/assistantModeInstructions';
import {
  announceAccessibilityMessage,
  announceTranscriptChange,
} from '../utils/accessibilityUtils';
import * as Haptics from 'expo-haptics';
import {
  getSelectedUserPreset,
  loadUserPresetStorage,
  type UserTaskPreset,
} from '../utils/userPresets';
import { loadSessionConfig } from '../utils/sessionConfig';
import HeroCard from '../components/session/HeroCard';
import SessionControls from '../components/session/SessionControls';
import { styles } from './styles/sessionStyles';


export default function SessionScreen() {
  const router = useRouter();
  const { autoConnect } = useLocalSearchParams<{ autoConnect?: string }>();
  const {
    connect,
    disconnect,
    updateHeartbeatConfig,
    sendFrame,
    sendAudio,
    sendText,
    sendAudioStreamEnd,
    forceReply,
    setLocalUserSpeaking,
    applyCooldownOverrides,
    setFrameMetadata,
    isConnected,
    isSpeaking,
    transcript,
    isTranscriptFinal,
    responseMode,
    setResponseMode,
  } = useGeminiLiveHook();

  const [connecting, setConnecting] = useState(false);
  const wasConnectedRef = useRef(false);
  const deviceMotionRef = useRef<{ beta: number; gamma: number; alpha: number } | null>(null);
  const deviceMotionSubRef = useRef<any>(null);
  const [pushToTalkEnabled, setPushToTalkEnabled] = useState(true);
  const [isPushToTalkActive, setIsPushToTalkActive] = useState(false);
  const pttActivateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenReaderActiveRef = useRef(false);
  const [captureMode, setCaptureMode] = useState<CaptureMode>('navigation');
  const [lightingMode, setLightingMode] = useState<LightingMode>('auto');
  const [, setVisionStatus] = useState<VisionPipelineStatus | null>(null);
  const [assistantModeId, setAssistantModeId] = useState<AssistantModeId>(DEFAULT_ASSISTANT_MODE_ID);

  const [internalPromptOverride, setInternalPromptOverride] = useState<string | null>(null);
  const [modePerformanceOverrides, setModePerformanceOverrides] = useState<
    Partial<Record<AssistantModeId, Partial<VisionPerformanceConfig>>>
  >({});

  const [userPresets, setUserPresets] = useState<
    Partial<Record<AssistantModeId, UserTaskPreset[]>>
  >({});
  const [selectedUserPresetIdByMode, setSelectedUserPresetIdByMode] = useState<
    Partial<Record<AssistantModeId, string>>
  >({});
  const hasLoadedStorageRef = useRef(false);

  const activeAssistantMode = getAssistantModeDefinition(assistantModeId);
  const selectedUserPreset = getSelectedUserPreset(
    assistantModeId,
    userPresets,
    selectedUserPresetIdByMode
  );
  const performanceConfig = resolveVisionPerformanceConfig(
    assistantModeId,
    modePerformanceOverrides[assistantModeId]
  );

  const effectiveSystemPrompt = buildSystemInstructionWithUserPreset(
    assistantModeId,
    selectedUserPreset?.taskContext ?? undefined,
    internalPromptOverride ?? undefined
  );

  const connectionStatusText = connecting ? 'Connecting' : isConnected ? 'Connected' : 'Disconnected';
  const captureModeLabel =
    captureMode === 'reading' ? 'Inspect Text & Details' : 'Move Around';
  const outputModeLabel = responseMode === 'audio' ? 'Audio' : 'Transcript';
  const lightAssistLabel =
    lightingMode === 'torch'
      ? 'Torch on'
      : lightingMode === 'off'
        ? 'Off'
        : 'Auto';

  const heroAccessibilityLabel = [
    'NeuroCam live status.',
    `Session ${connectionStatusText}.`,
    `Assistant mode ${activeAssistantMode.title}.`,
    `Camera mode ${captureModeLabel}.`,
    `Response mode ${outputModeLabel}.`,
    `Light assist ${lightAssistLabel}.`,
    selectedUserPreset ? `Active task preset: ${selectedUserPreset.name}` : 'No task preset active',
  ].join(' ');

  const transcriptAccessibilityLabel = transcript
    ? `${responseMode === 'audio' ? 'Latest spoken response.' : 'Transcript output.'} ${transcript}`
    : undefined;

  const pushToTalkAccessibilityLabel = isPushToTalkActive
    ? 'Recording. Release to send speech'
    : 'Hold to speak';

  const pushToTalkAccessibilityHint =
    'Press and hold while speaking. Release to send your speech.';

  // Load session config and user presets on mount, auto-connect if requested
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const [storage, config] = await Promise.all([
        loadUserPresetStorage(),
        loadSessionConfig(),
      ]);
      if (cancelled) return;

      setUserPresets(storage.presetsByMode ?? {});
      setSelectedUserPresetIdByMode(storage.selectedPresetIdByMode ?? {});
      setAssistantModeId(config.assistantModeId);
      setCaptureMode(config.captureMode);
      setLightingMode(config.lightingMode);
      setResponseMode(config.responseMode);
      setModePerformanceOverrides(config.performanceOverrides);
      setInternalPromptOverride(config.internalPromptOverride);
      hasLoadedStorageRef.current = true;

      // Auto-connect when navigated from Connect Assistant or Start Session
      if (autoConnect === 'true' && !cancelled) {
        const modeId = config.assistantModeId;
        const modeDefinition = getAssistantModeDefinition(modeId);
        const selectedPreset = getSelectedUserPreset(
          modeId,
          storage.presetsByMode ?? {},
          storage.selectedPresetIdByMode ?? {}
        );
        const systemPrompt = buildSystemInstructionWithUserPreset(
          modeId,
          selectedPreset?.taskContext ?? undefined,
          config.internalPromptOverride ?? undefined
        );

        setConnecting(true);
        announceAccessibilityMessage('Connecting to NeuroCam.');
        try {
          await connect(systemPrompt);
          applyCooldownOverrides(modeDefinition.cooldownOverrides);
          if (selectedPreset?.injectionMethod === 'initial_message') {
            sendText(selectedPreset.taskContext);
          }
          announceAccessibilityMessage('Session connected.');
        } catch {
          announceAccessibilityMessage('Connection failed.');
        } finally {
          if (!cancelled) setConnecting(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update heartbeat config when performance config changes
  useEffect(() => {
    updateHeartbeatConfig({
      minIntervalMs: performanceConfig.minUpdateInterval,
      maxIntervalMs: performanceConfig.maxUpdateInterval,
      changeThreshold: performanceConfig.motionSensitivity,
    });
  }, [performanceConfig, updateHeartbeatConfig]);

  // Sync frame metadata to client so vision nudges include device state context
  useEffect(() => {
    const torchActive =
      lightingMode === 'torch' || (lightingMode === 'auto' && captureMode === 'reading');
    setFrameMetadata({ torchActive, lightingMode, captureMode });
  }, [captureMode, lightingMode, setFrameMetadata]);

  const handleToggle = async () => {
    if (isConnected) {
      disconnect();
      announceAccessibilityMessage('Session disconnected.');
      return;
    }

    setConnecting(true);
    announceAccessibilityMessage('Connecting to NeuroCam.');
    try {
      await connect(effectiveSystemPrompt);
      applyCooldownOverrides(activeAssistantMode.cooldownOverrides);
      // Send initial user message if preset uses that injection method
      if (selectedUserPreset?.injectionMethod === 'initial_message') {
        sendText(selectedUserPreset.taskContext);
      }
      announceAccessibilityMessage(
        selectedUserPreset
          ? `Session connected with ${selectedUserPreset.name} preset.`
          : 'Session connected.'
      );
    } catch (e) {
      console.warn('Failed to connect', e);
      announceAccessibilityMessage('Connection failed.');
    } finally {
      setConnecting(false);
    }
  };

  // Navigate back to the main menu whenever the session drops (manual or unexpected).
  // wasConnectedRef guards against navigating on initial mount before any connection.
  useEffect(() => {
    if (isConnected) {
      wasConnectedRef.current = true;
    } else if (wasConnectedRef.current) {
      wasConnectedRef.current = false;
      router.replace('/');
    }
  }, [isConnected, router]);

  useEffect(() => {
    AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      screenReaderActiveRef.current = enabled;
    });
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (enabled) => {
      screenReaderActiveRef.current = enabled;
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    DeviceMotion.setUpdateInterval(200);
    if (isConnected) {
      deviceMotionSubRef.current = DeviceMotion.addListener((data) => {
        if (data.rotation) {
          // rotation gives Euler angles: beta (x-axis), gamma (y-axis), alpha (z-axis)
          // beta: -π to π (tilt front/back), gamma: -π/2 to π/2 (tilt left/right)
          deviceMotionRef.current = {
            beta: data.rotation.beta,
            gamma: data.rotation.gamma,
            alpha: data.rotation.alpha,
          };
        }
      });
    }

    return () => {
      try {
        if (deviceMotionSubRef.current) {
          deviceMotionSubRef.current.remove();
          deviceMotionSubRef.current = null;
        }
      } catch {}
    };
  }, [isConnected]);

  useEffect(() => {
    if (responseMode === 'transcript' && transcript && isTranscriptFinal) {
      announceTranscriptChange(transcript, isTranscriptFinal);
    }
  }, [responseMode, transcript, isTranscriptFinal]);

  const updateAssistantMode = async (modeId: AssistantModeId) => {
    if (connecting || modeId === assistantModeId) {
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    const nextMode = getAssistantModeDefinition(modeId);

    setAssistantModeId(modeId);
    setCaptureMode(nextMode.defaultControls.captureMode);
    setLightingMode(nextMode.defaultControls.lightingMode);
    setResponseMode(nextMode.defaultControls.responseMode);
    applyCooldownOverrides(nextMode.cooldownOverrides);

    // Build prompt for new mode (with any selected preset for that mode)
    const newModePreset = getSelectedUserPreset(modeId, userPresets, selectedUserPresetIdByMode);
    const newPrompt = buildSystemInstructionWithUserPreset(
      modeId,
      newModePreset?.taskContext ?? undefined,
      internalPromptOverride ?? undefined
    );

    if (!isConnected) {
      announceAccessibilityMessage(`${nextMode.title} selected.`);
      return;
    }

    setConnecting(true);
    announceAccessibilityMessage(`${nextMode.title} selected. Reconnecting.`);
    try {
      disconnect();
      await connect(newPrompt);
      if (newModePreset?.injectionMethod === 'initial_message') {
        sendText(newModePreset.taskContext);
      }
      announceAccessibilityMessage(`${nextMode.title} mode active.`);
    } catch {
      announceAccessibilityMessage(`${nextMode.title} selected, but reconnect failed.`);
    } finally {
      setConnecting(false);
    }
  };

  const navigateToCustomize = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push('/customize');
  };

  const togglePushToTalk = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const nextEnabled = !pushToTalkEnabled;
    setPushToTalkEnabled(nextEnabled);
    announceAccessibilityMessage(
      nextEnabled ? 'Push to talk enabled.' : 'Push to talk disabled.'
    );

    if (!nextEnabled) {
      setIsPushToTalkActive(false);
      setLocalUserSpeaking(false);
    }
  };

  // When a screen reader is active, double-tap produces a very brief onPressIn+onPressOut
  // which would accidentally hijack the audio session. Apply a hold threshold only in that
  // case; normal users get zero delay.
  const PTT_SCREEN_READER_THRESHOLD_MS = 120;

  const handlePushToTalkPressIn = () => {
    if (pttActivateTimerRef.current) return;
    if (screenReaderActiveRef.current) {
      pttActivateTimerRef.current = setTimeout(() => {
        pttActivateTimerRef.current = null;
        setIsPushToTalkActive(true);
        announceAccessibilityMessage('Recording started.');
      }, PTT_SCREEN_READER_THRESHOLD_MS);
    } else {
      setIsPushToTalkActive(true);
    }
  };

  const handlePushToTalkPressOut = () => {
    if (pttActivateTimerRef.current) {
      // Released before screen-reader threshold — was a double-tap, not a real hold
      clearTimeout(pttActivateTimerRef.current);
      pttActivateTimerRef.current = null;
      return;
    }
    setIsPushToTalkActive(false);
    announceAccessibilityMessage('Recording stopped. Sending your speech.');
  };

  useEffect(() => {
    if (!isConnected) {
      setIsPushToTalkActive(false);
      setLocalUserSpeaking(false);
    }
  }, [isConnected, setLocalUserSpeaking]);

  return (
    <View style={styles.container}>
      <VisionCameraStream
        isActive={isConnected}
        isSpeaking={isSpeaking}
        performanceConfig={performanceConfig}
        captureMode={captureMode}
        lightingMode={lightingMode}
        onVisionStatusChange={setVisionStatus}
        onFrame={(frame: VisionFramePayload) => {
          const m = deviceMotionRef.current;
          const orientation = m
            ? { beta: m.beta, gamma: m.gamma, alpha: m.alpha }
            : undefined;
          sendFrame(frame.base64Image, orientation, {
            dispatchStrategy: frame.dispatchStrategy,
            variant: frame.variant,
          });
        }}
        onAudio={sendAudio}
        onAudioStreamEnd={sendAudioStreamEnd}
        pushToTalkEnabled={pushToTalkEnabled}
        isPushToTalkActive={isPushToTalkActive}
        onStartRecording={() => setLocalUserSpeaking(true)}
        onStopRecording={() => setLocalUserSpeaking(false)}
      />

      <SafeAreaView style={styles.overlay} pointerEvents="box-none">
        <HeroCard
          connectionStatusText={connectionStatusText}
          isConnected={isConnected}
          heroAccessibilityLabel={heroAccessibilityLabel}
          assistantModeShortTitle={activeAssistantMode.shortTitle}
          captureModeLabel={captureModeLabel}
          outputModeLabel={outputModeLabel}
          lightAssistLabel={lightAssistLabel}
          presetName={selectedUserPreset?.name ?? null}
          onSettingsPress={navigateToCustomize}
          transcript={transcript}
          transcriptAccessibilityLabel={transcriptAccessibilityLabel}
          responseMode={responseMode}
        />

        <View style={styles.bottomColumn}>
          {/* Compact Mode Selector */}
          <View style={styles.modePillContainer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.modePillScroll}
            >
              {ASSISTANT_MODES.map((mode) => {
                const selected = mode.id === assistantModeId;
                return (
                  <TouchableOpacity
                    key={mode.id}
                    style={[styles.modePill, selected && styles.modePillActive]}
                    onPress={() => { void updateAssistantMode(mode.id); }}
                    disabled={connecting}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, disabled: connecting }}
                    accessibilityLabel={mode.title}
                  >
                    <Text style={[styles.modePillText, selected && styles.modePillTextActive]}>
                      {mode.shortTitle}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {/* Session Controls */}
          <SessionControls
            isConnected={isConnected}
            connecting={connecting}
            pushToTalkEnabled={pushToTalkEnabled}
            isPushToTalkActive={isPushToTalkActive}
            onForceReply={forceReply}
            onTogglePushToTalk={togglePushToTalk}
            onPushToTalkPressIn={isConnected && pushToTalkEnabled ? handlePushToTalkPressIn : undefined}
            onPushToTalkPressOut={isConnected && pushToTalkEnabled ? handlePushToTalkPressOut : undefined}
            onToggleConnection={handleToggle}
            pushToTalkAccessibilityLabel={pushToTalkAccessibilityLabel}
            pushToTalkAccessibilityHint={pushToTalkAccessibilityHint}
          />
        </View>
      </SafeAreaView>

    </View>
  );
}
