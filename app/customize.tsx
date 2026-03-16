import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  ASSISTANT_MODES,
  DEFAULT_ASSISTANT_MODE_ID,
  getAssistantModeDefinition,
  resolveVisionPerformanceConfig,
  type AssistantModeId,
  type VisionPerformanceConfig,
} from '../utils/assistantModes';
import { buildModeSystemInstruction } from '../utils/assistantModeInstructions';
import type { CaptureMode, LightingMode } from '../components/VisionCameraStream';
import {
  createUserPresetId,
  getSelectedUserPreset,
  loadUserPresetStorage,
  saveUserPresetStorage,
  type PresetInjectionMethod,
  type UserTaskPreset,
  PRESET_TEMPLATES,
} from '../utils/userPresets';
import { saveSessionConfig, loadSessionConfig } from '../utils/sessionConfig';
import { announceAccessibilityMessage } from '../utils/accessibilityUtils';
import { SettingsModal } from '../components/customize/SettingsModal';
import { PresetEditorModal } from '../components/customize/PresetEditorModal';
import { styles } from './styles/customizeStyles';

type NumericPerformanceKey =
  | 'standardFrameRate'
  | 'detailFrameRate'
  | 'detailFrameFrequency'
  | 'cameraWarmupDelay'
  | 'hardwarePollInterval'
  | 'minUpdateInterval'
  | 'maxUpdateInterval'
  | 'motionSensitivity';

export default function CustomizeScreen() {
  const router = useRouter();

  const [assistantModeId, setAssistantModeId] = useState<AssistantModeId>(DEFAULT_ASSISTANT_MODE_ID);
  const [captureMode, setCaptureMode] = useState<CaptureMode>('navigation');
  const [lightingMode, setLightingMode] = useState<LightingMode>('auto');
  const [responseMode, setResponseMode] = useState<'audio' | 'transcript'>('audio');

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

  const [isUserPresetEditorVisible, setIsUserPresetEditorVisible] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetContext, setNewPresetContext] = useState('');
  const [newPresetInjectionMethod, setNewPresetInjectionMethod] = useState<PresetInjectionMethod>('system_extension');

  const [isSettingsVisible, setIsSettingsVisible] = useState(false);
  const [isInternalConfigVisible, setIsInternalConfigVisible] = useState(false);
  const [internalPromptDraft, setInternalPromptDraft] = useState('');

  const hasLoadedStorageRef = useRef(false);

  const activeAssistantMode = getAssistantModeDefinition(assistantModeId);
  const selectedUserPreset = getSelectedUserPreset(assistantModeId, userPresets, selectedUserPresetIdByMode);
  const modePresets = userPresets[assistantModeId] ?? [];
  const performanceConfig = resolveVisionPerformanceConfig(assistantModeId, modePerformanceOverrides[assistantModeId]);
  const baseModeSystemPrompt = buildModeSystemInstruction(assistantModeId);

  // Load from storage on mount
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
    })();
    return () => { cancelled = true; };
  }, []);

  // Persist user presets
  useEffect(() => {
    if (!hasLoadedStorageRef.current) return;
    void saveUserPresetStorage({
      version: 2,
      presetsByMode: userPresets,
      selectedPresetIdByMode: selectedUserPresetIdByMode,
    });
  }, [userPresets, selectedUserPresetIdByMode]);

  // Persist session config
  useEffect(() => {
    if (!hasLoadedStorageRef.current) return;
    void saveSessionConfig({
      assistantModeId,
      captureMode,
      lightingMode,
      responseMode,
      performanceOverrides: modePerformanceOverrides,
      internalPromptOverride,
    });
  }, [assistantModeId, captureMode, lightingMode, responseMode, modePerformanceOverrides, internalPromptOverride]);

  const updateAssistantMode = (modeId: AssistantModeId) => {
    if (modeId === assistantModeId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const nextMode = getAssistantModeDefinition(modeId);
    setAssistantModeId(modeId);
    setCaptureMode(nextMode.defaultControls.captureMode);
    setLightingMode(nextMode.defaultControls.lightingMode);
    setResponseMode(nextMode.defaultControls.responseMode);
    announceAccessibilityMessage(`${nextMode.title} selected.`);
  };

  const updateCaptureMode = (mode: CaptureMode) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCaptureMode(mode);
    if (mode === 'navigation' && lightingMode === 'torch') setLightingMode('auto');
  };

  const updateLightingMode = (mode: LightingMode) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setLightingMode(mode);
  };

  const toggleResponseMode = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setResponseMode(responseMode === 'audio' ? 'transcript' : 'audio');
  };

  const selectUserPreset = (presetId: string) => {
    setSelectedUserPresetIdByMode((current) => ({ ...current, [assistantModeId]: presetId }));
  };

  const clearUserPresetSelection = () => {
    setSelectedUserPresetIdByMode((current) => {
      const { [assistantModeId]: _, ...rest } = current;
      return rest;
    });
  };

  const saveNewUserPreset = () => {
    const name = newPresetName.trim() || `Task ${modePresets.length + 1}`;
    const context = newPresetContext.trim();
    if (!context) {
      announceAccessibilityMessage('Please enter task instructions.');
      return;
    }
    const preset: UserTaskPreset = {
      id: createUserPresetId(),
      name,
      assistantModeId,
      taskContext: context,
      injectionMethod: newPresetInjectionMethod,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setUserPresets((current) => ({ ...current, [assistantModeId]: [preset, ...(current[assistantModeId] ?? [])] }));
    setSelectedUserPresetIdByMode((current) => ({ ...current, [assistantModeId]: preset.id }));
    setNewPresetName('');
    setNewPresetContext('');
    setIsUserPresetEditorVisible(false);
    announceAccessibilityMessage(`${name} task preset saved.`);
  };

  const deleteUserPreset = (presetId: string) => {
    setUserPresets((current) => ({
      ...current,
      [assistantModeId]: (current[assistantModeId] ?? []).filter((p) => p.id !== presetId),
    }));
    if (selectedUserPreset?.id === presetId) clearUserPresetSelection();
  };

  const applyTemplate = (templateKey: keyof typeof PRESET_TEMPLATES) => {
    const template = PRESET_TEMPLATES[templateKey];
    if (!template) return;
    setNewPresetName(template.name);
    setNewPresetContext(template.taskContext);
    setNewPresetInjectionMethod(template.injectionMethod);
  };

  const restoreModeDefaults = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const defaults = getAssistantModeDefinition(assistantModeId);
    setCaptureMode(defaults.defaultControls.captureMode);
    setLightingMode(defaults.defaultControls.lightingMode);
    setResponseMode(defaults.defaultControls.responseMode);
    setModePerformanceOverrides((o) => { const { [assistantModeId]: _, ...rest } = o; return rest; });
    announceAccessibilityMessage(`${defaults.title} defaults restored.`);
  };

  const updatePerformanceNumber = (key: NumericPerformanceKey, delta: number, min: number, max: number, precision: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setModePerformanceOverrides((currentOverrides) => {
      const currentModeOverrides = currentOverrides[assistantModeId] ?? {};
      const currentValue = performanceConfig[key] as number;
      const nextValue = Math.min(max, Math.max(min, currentValue + delta));
      return { ...currentOverrides, [assistantModeId]: { ...currentModeOverrides, [key]: Number(nextValue.toFixed(precision)) } };
    });
  };

  const handleStartSession = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push({ pathname: '/session', params: { autoConnect: 'true' } });
  };

  const handleOpenInternalConfig = () => {
    setInternalPromptDraft(internalPromptOverride ?? baseModeSystemPrompt);
    setIsSettingsVisible(false);
    setTimeout(() => setIsInternalConfigVisible(true), 180);
  };

  const captureModeLabel = captureMode === 'reading' ? 'Inspect Text & Details' : 'Move Around';
  const lightAssistLabel = lightingMode === 'torch' ? 'Torch on' : lightingMode === 'off' ? 'Off' : 'Auto';
  const outputModeLabel = responseMode === 'audio' ? 'Audio' : 'Transcript';

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>

        {/* Assistant Mode Selection */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Assistant Mode</Text>
          <View style={styles.modeGrid}>
            {ASSISTANT_MODES.map((mode) => {
              const selected = mode.id === assistantModeId;
              return (
                <TouchableOpacity
                  key={mode.id}
                  style={[styles.modeCard, selected && styles.modeCardActive]}
                  onPress={() => updateAssistantMode(mode.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={mode.title}
                  accessibilityHint={mode.description}
                >
                  <Text style={[styles.modeCardTitle, selected && styles.modeCardTitleActive]}>
                    {mode.shortTitle}
                  </Text>
                  <Text style={[styles.modeCardTagline, selected && styles.modeCardTaglineActive]} numberOfLines={2}>
                    {mode.tagline}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.modeGuideCard} accessible accessibilityLabel={`Mode guide. ${activeAssistantMode.description}`}>
            <Text style={styles.modeGuideTitle}>Mode guide</Text>
            <Text style={styles.modeGuideText}>{activeAssistantMode.description}</Text>
          </View>
        </View>

        {/* Task Preset Selection */}
        <View style={styles.presetSection}>
          <View style={styles.presetHeader}>
            <Text style={styles.sectionLabel}>Task Preset</Text>
            <TouchableOpacity onPress={() => { setNewPresetName(''); setNewPresetContext(''); setNewPresetInjectionMethod('system_extension'); setIsUserPresetEditorVisible(true); }} accessibilityRole="button" accessibilityLabel="Create new task preset">
              <Text style={styles.addPresetText}>+ New</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.presetPicker}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetPickerContent} accessibilityRole="radiogroup">
              <TouchableOpacity
                style={[styles.presetOption, !selectedUserPreset && styles.presetOptionActive]}
                onPress={clearUserPresetSelection}
                accessibilityRole="radio"
                accessibilityState={{ selected: !selectedUserPreset }}
              >
                <Text style={[styles.presetOptionText, !selectedUserPreset && styles.presetOptionTextActive]}>General</Text>
              </TouchableOpacity>
              {modePresets.map((preset) => {
                const isSelected = selectedUserPreset?.id === preset.id;
                return (
                  <TouchableOpacity
                    key={preset.id}
                    style={[styles.presetOption, isSelected && styles.presetOptionActive]}
                    onPress={() => selectUserPreset(preset.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Text style={[styles.presetOptionText, isSelected && styles.presetOptionTextActive]}>{preset.name}</Text>
                    {isSelected && (
                      <TouchableOpacity style={styles.deletePresetIcon} onPress={() => deleteUserPreset(preset.id)} accessibilityRole="button" accessibilityLabel={`Delete ${preset.name}`}>
                        <Text style={styles.deletePresetIconText}>×</Text>
                      </TouchableOpacity>
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
          <Text style={styles.presetDescription}>
            {selectedUserPreset ? selectedUserPreset.taskContext : 'No specific task instructions active. Using general guidance.'}
          </Text>
        </View>

        {/* Current Settings Summary */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Current Settings</Text>
          <View style={styles.settingSummaryRow}>
            <View style={styles.settingSummaryItem}>
              <Text style={styles.settingSummaryLabel}>Camera</Text>
              <Text style={styles.settingSummaryValue}>{captureModeLabel}</Text>
            </View>
            <View style={styles.settingSummaryItem}>
              <Text style={styles.settingSummaryLabel}>Light</Text>
              <Text style={styles.settingSummaryValue}>{lightAssistLabel}</Text>
            </View>
            <View style={styles.settingSummaryItem}>
              <Text style={styles.settingSummaryLabel}>Output</Text>
              <Text style={styles.settingSummaryValue}>{outputModeLabel}</Text>
            </View>
          </View>
          <TouchableOpacity
            style={styles.tuneButton}
            onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); setIsSettingsVisible(true); }}
            accessibilityRole="button"
            accessibilityLabel="Open detailed settings"
          >
            <Text style={styles.tuneButtonText}>Tune Settings</Text>
          </TouchableOpacity>
        </View>

        {/* Start Session Button */}
        <TouchableOpacity
          style={styles.startButton}
          onPress={handleStartSession}
          accessibilityRole="button"
          accessibilityLabel="Start session with current settings"
        >
          <Text style={styles.startButtonText}>Start Session</Text>
          <Text style={styles.startButtonSubtext}>Connect with {activeAssistantMode.shortTitle} mode</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Settings Modal */}
      <SettingsModal
        visible={isSettingsVisible}
        onClose={() => setIsSettingsVisible(false)}
        captureMode={captureMode}
        lightingMode={lightingMode}
        responseMode={responseMode}
        performanceConfig={performanceConfig}
        onUpdateCaptureMode={updateCaptureMode}
        onUpdateLightingMode={updateLightingMode}
        onToggleResponseMode={toggleResponseMode}
        onRestoreModeDefaults={restoreModeDefaults}
        onUpdatePerformanceNumber={updatePerformanceNumber}
        onOpenInternalConfig={handleOpenInternalConfig}
      />

      {/* User Preset Editor Modal */}
      <PresetEditorModal
        visible={isUserPresetEditorVisible}
        onClose={() => setIsUserPresetEditorVisible(false)}
        presetName={newPresetName}
        onPresetNameChange={setNewPresetName}
        presetContext={newPresetContext}
        onPresetContextChange={setNewPresetContext}
        injectionMethod={newPresetInjectionMethod}
        onInjectionMethodChange={setNewPresetInjectionMethod}
        onApplyTemplate={applyTemplate}
        onSave={saveNewUserPreset}
      />

      {/* Internal Config Modal */}
      <Modal animationType="slide" transparent visible={isInternalConfigVisible} onRequestClose={() => setIsInternalConfigVisible(false)}>
        <View style={styles.modalBackdrop}>
          <SafeAreaView style={styles.modalSafeArea}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle} accessibilityRole="header">Internal System Config</Text>
                <TouchableOpacity style={styles.modalCloseButton} onPress={() => setIsInternalConfigVisible(false)} accessibilityRole="button" accessibilityLabel="Close internal config">
                  <Text style={styles.modalCloseButtonText}>Close</Text>
                </TouchableOpacity>
              </View>
              <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalScrollContent}>
                <View style={[styles.settingsSection, styles.internalSection]}>
                  <Text style={styles.settingsSectionTitle}>System Prompt Override</Text>
                  <Text style={styles.sectionDescription}>FOR TESTING ONLY. Overrides the base system prompt.</Text>
                  <TextInput value={internalPromptDraft} onChangeText={setInternalPromptDraft} multiline textAlignVertical="top" autoCapitalize="none" autoCorrect={false} style={styles.promptInput} accessibilityLabel="Internal system prompt override" placeholder="Enter override text..." placeholderTextColor="rgba(191, 219, 254, 0.45)" />
                  <View style={styles.modalActionRow}>
                    <TouchableOpacity style={styles.secondaryButton} onPress={() => { setInternalPromptDraft(''); setInternalPromptOverride(null); setIsInternalConfigVisible(false); }} accessibilityRole="button" accessibilityLabel="Clear override">
                      <Text style={styles.secondaryButtonText}>Clear Override</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.primaryButton} onPress={() => { setInternalPromptOverride(internalPromptDraft.trim() || null); setIsInternalConfigVisible(false); }} accessibilityRole="button" accessibilityLabel="Apply internal config">
                      <Text style={styles.primaryButtonText}>Apply</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </ScrollView>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
    </View>
  );
}
