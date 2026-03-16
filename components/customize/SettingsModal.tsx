import React from 'react';
import {
  Modal,
  SafeAreaView,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { CaptureMode, LightingMode } from '../VisionCameraStream';
import type { VisionPerformanceConfig } from '../../utils/assistantModes';
import { styles } from '../../app/styles/customizeStyles';

type NumericPerformanceKey =
  | 'standardFrameRate'
  | 'detailFrameRate'
  | 'detailFrameFrequency'
  | 'cameraWarmupDelay'
  | 'hardwarePollInterval'
  | 'minUpdateInterval'
  | 'maxUpdateInterval'
  | 'motionSensitivity';

type NumericTuningControl = {
  key: NumericPerformanceKey;
  label: string;
  step: number;
  min: number;
  max: number;
  precision: number;
  hint: string;
};

const NUMERIC_TUNING_CONTROLS: NumericTuningControl[] = [
  { key: 'standardFrameRate', label: 'Standard Frame Rate', step: 0.2, min: 0.6, max: 4, precision: 1, hint: 'Base capture rate for general scene navigation.' },
  { key: 'detailFrameRate', label: 'Detail Frame Rate', step: 0.1, min: 0.5, max: 2.5, precision: 1, hint: 'Capture rate for reading and inspection.' },
  { key: 'detailFrameFrequency', label: 'Detail Frame Frequency', step: 1, min: 1, max: 6, precision: 0, hint: 'Interval for sending high-resolution cropped frames.' },
  { key: 'motionSensitivity', label: 'Motion Sensitivity', step: 0.02, min: 0.1, max: 0.4, precision: 2, hint: 'Threshold of visual change required to trigger an update.' },
  { key: 'minUpdateInterval', label: 'Minimum Update Interval', step: 50, min: 150, max: 1000, precision: 0, hint: 'Shortest allowed time between proactive AI updates.' },
  { key: 'maxUpdateInterval', label: 'Maximum Update Interval', step: 100, min: 500, max: 4000, precision: 0, hint: 'Longest allowed time before forcing a context refresh.' },
  { key: 'cameraWarmupDelay', label: 'Camera Warmup Delay', step: 50, min: 300, max: 2000, precision: 0, hint: 'Time given for camera exposure and focus to stabilize.' },
  { key: 'hardwarePollInterval', label: 'Hardware Poll Interval', step: 20, min: 120, max: 500, precision: 0, hint: 'Frequency of hardware checks for frame capturing.' },
];

export type SettingsModalProps = {
  visible: boolean;
  onClose: () => void;
  captureMode: CaptureMode;
  lightingMode: LightingMode;
  responseMode: 'audio' | 'transcript';
  performanceConfig: VisionPerformanceConfig;
  onUpdateCaptureMode: (mode: CaptureMode) => void;
  onUpdateLightingMode: (mode: LightingMode) => void;
  onToggleResponseMode: () => void;
  onRestoreModeDefaults: () => void;
  onUpdatePerformanceNumber: (key: NumericPerformanceKey, delta: number, min: number, max: number, precision: number) => void;
  onOpenInternalConfig: () => void;
};

export function SettingsModal({
  visible,
  onClose,
  captureMode,
  lightingMode,
  responseMode,
  performanceConfig,
  onUpdateCaptureMode,
  onUpdateLightingMode,
  onToggleResponseMode,
  onRestoreModeDefaults,
  onUpdatePerformanceNumber,
  onOpenInternalConfig,
}: SettingsModalProps) {
  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <SafeAreaView style={styles.modalSafeArea}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} accessibilityRole="header">Settings</Text>
              <TouchableOpacity style={styles.modalCloseButton} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close settings">
                <Text style={styles.modalCloseButtonText}>Close</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalScrollContent}>
              {/* Behavior Settings */}
              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionTitle} accessibilityRole="header">Behavior Settings</Text>
                <View style={styles.segmentGroup}>
                  <Text style={styles.segmentLabel}>Capture Mode</Text>
                  <View style={styles.segmentRow}>
                    <TouchableOpacity style={[styles.segmentButton, captureMode === 'navigation' && styles.segmentButtonActive]} onPress={() => onUpdateCaptureMode('navigation')} accessibilityRole="radio" accessibilityState={{ selected: captureMode === 'navigation' }}>
                      <Text style={[styles.segmentButtonText, captureMode === 'navigation' && styles.segmentButtonTextActive]}>{captureMode === 'navigation' ? '✓ Move Around' : 'Move Around'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.segmentButton, captureMode === 'reading' && styles.segmentButtonActive]} onPress={() => onUpdateCaptureMode('reading')} accessibilityRole="radio" accessibilityState={{ selected: captureMode === 'reading' }}>
                      <Text style={[styles.segmentButtonText, captureMode === 'reading' && styles.segmentButtonTextActive]}>{captureMode === 'reading' ? '✓ Inspect Text' : 'Inspect Text'}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                <View style={styles.segmentGroup}>
                  <Text style={styles.segmentLabel}>Light Assist</Text>
                  <View style={styles.segmentRow}>
                    {(['off', 'auto', 'torch'] as const).map((mode) => (
                      <TouchableOpacity key={mode} style={[styles.segmentButton, lightingMode === mode && styles.segmentButtonActive]} onPress={() => onUpdateLightingMode(mode)} accessibilityRole="radio" accessibilityState={{ selected: lightingMode === mode }}>
                        <Text style={[styles.segmentButtonText, lightingMode === mode && styles.segmentButtonTextActive]}>
                          {lightingMode === mode ? '✓ ' : ''}{mode.charAt(0).toUpperCase() + mode.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
                <View style={styles.segmentGroup}>
                  <Text style={styles.segmentLabel}>Response Mode</Text>
                  <View style={styles.segmentRow}>
                    {(['audio', 'transcript'] as const).map((mode) => (
                      <TouchableOpacity key={mode} style={[styles.segmentButton, responseMode === mode && styles.segmentButtonActive]} onPress={() => { if (responseMode !== mode) onToggleResponseMode(); }} accessibilityRole="radio" accessibilityState={{ selected: responseMode === mode }}>
                        <Text style={[styles.segmentButtonText, responseMode === mode && styles.segmentButtonTextActive]}>
                          {responseMode === mode ? '✓ ' : ''}{mode.charAt(0).toUpperCase() + mode.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              </View>

              {/* Performance Tuning */}
              <View style={styles.settingsSection}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.settingsSectionTitle} accessibilityRole="header">Performance Tuning</Text>
                  <TouchableOpacity style={styles.tuningResetButton} onPress={onRestoreModeDefaults} accessibilityRole="button" accessibilityLabel="Restore mode defaults">
                    <Text style={styles.tuningResetButtonText}>Restore Defaults</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.numericControlsContainer}>
                  {NUMERIC_TUNING_CONTROLS.map((control) => (
                    <View key={control.key} style={styles.tuningRow}>
                      <View style={styles.tuningRowHeader}>
                        <Text style={styles.tuningRowLabel}>{control.label}</Text>
                        <View style={styles.tuningStepper}>
                          <TouchableOpacity style={styles.tuningStepperButton} onPress={() => onUpdatePerformanceNumber(control.key, -control.step, control.min, control.max, control.precision)} accessibilityRole="button" accessibilityLabel={`Decrease ${control.label}`}>
                            <Text style={styles.tuningStepperButtonText}>-</Text>
                          </TouchableOpacity>
                          <Text style={styles.tuningValue}>{(performanceConfig[control.key] as number).toFixed(control.precision)}</Text>
                          <TouchableOpacity style={styles.tuningStepperButton} onPress={() => onUpdatePerformanceNumber(control.key, control.step, control.min, control.max, control.precision)} accessibilityRole="button" accessibilityLabel={`Increase ${control.label}`}>
                            <Text style={styles.tuningStepperButtonText}>+</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                      <Text style={styles.tuningRowHint}>{control.hint}</Text>
                    </View>
                  ))}
                </View>
              </View>

              {/* Internal Testing */}
              <View style={[styles.settingsSection, styles.internalSection]}>
                <Text style={styles.settingsSectionTitle} accessibilityRole="header">Internal Testing</Text>
                <Text style={styles.sectionDescription}>Advanced system configuration for development and testing.</Text>
                <TouchableOpacity
                  style={styles.secondaryButton}
                  onPress={onOpenInternalConfig}
                  accessibilityRole="button"
                  accessibilityLabel="Edit internal prompt"
                >
                  <Text style={styles.secondaryButtonText}>Edit Internal Prompt</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
