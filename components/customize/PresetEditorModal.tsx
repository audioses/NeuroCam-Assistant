import React from 'react';
import {
  Modal,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { PRESET_TEMPLATES, type PresetInjectionMethod } from '../../utils/userPresets';
import { styles } from '../../app/styles/customizeStyles';

export type PresetEditorModalProps = {
  visible: boolean;
  onClose: () => void;
  presetName: string;
  onPresetNameChange: (name: string) => void;
  presetContext: string;
  onPresetContextChange: (context: string) => void;
  injectionMethod: PresetInjectionMethod;
  onInjectionMethodChange: (method: PresetInjectionMethod) => void;
  onApplyTemplate: (templateKey: keyof typeof PRESET_TEMPLATES) => void;
  onSave: () => void;
};

export function PresetEditorModal({
  visible,
  onClose,
  presetName,
  onPresetNameChange,
  presetContext,
  onPresetContextChange,
  injectionMethod,
  onInjectionMethodChange,
  onApplyTemplate,
  onSave,
}: PresetEditorModalProps) {
  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <SafeAreaView style={styles.modalSafeArea}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} accessibilityRole="header">New Task Preset</Text>
              <TouchableOpacity style={styles.modalCloseButton} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close preset editor">
                <Text style={styles.modalCloseButtonText}>Close</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalScrollContent}>
              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionTitle}>Quick Templates</Text>
                <View style={styles.templateGrid}>
                  {Object.entries(PRESET_TEMPLATES).map(([key, template]) => (
                    <TouchableOpacity key={key} style={styles.templateChip} onPress={() => onApplyTemplate(key as keyof typeof PRESET_TEMPLATES)} accessibilityRole="button" accessibilityLabel={`Apply template: ${template.name}`}>
                      <Text style={styles.templateChipText}>{template.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionTitle}>Preset Details</Text>
                <TextInput value={presetName} onChangeText={onPresetNameChange} autoCapitalize="words" autoCorrect={false} style={styles.presetNameInput} accessibilityLabel="Preset name" placeholder="Name this preset" placeholderTextColor="rgba(191, 219, 254, 0.45)" />
                <TextInput value={presetContext} onChangeText={onPresetContextChange} multiline textAlignVertical="top" autoCapitalize="none" autoCorrect={false} style={styles.promptInput} accessibilityLabel="Task instructions" placeholder="Enter specific instructions for this task..." placeholderTextColor="rgba(191, 219, 254, 0.45)" />
                <Text style={styles.segmentLabel}>How to apply this preset</Text>
                <View style={styles.segmentRow}>
                  <TouchableOpacity style={[styles.segmentButton, injectionMethod === 'system_extension' && styles.segmentButtonActive]} onPress={() => onInjectionMethodChange('system_extension')} accessibilityRole="radio" accessibilityState={{ selected: injectionMethod === 'system_extension' }}>
                    <Text style={[styles.segmentButtonText, injectionMethod === 'system_extension' && styles.segmentButtonTextActive]}>{injectionMethod === 'system_extension' ? '✓ ' : ''}Extend System</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.segmentButton, injectionMethod === 'initial_message' && styles.segmentButtonActive]} onPress={() => onInjectionMethodChange('initial_message')} accessibilityRole="radio" accessibilityState={{ selected: injectionMethod === 'initial_message' }}>
                    <Text style={[styles.segmentButtonText, injectionMethod === 'initial_message' && styles.segmentButtonTextActive]}>{injectionMethod === 'initial_message' ? '✓ ' : ''}Initial Message</Text>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity style={styles.primaryButton} onPress={onSave} accessibilityRole="button" accessibilityLabel="Save task preset">
                  <Text style={styles.primaryButtonText}>Save Task Preset</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
