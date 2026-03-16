import React from 'react';
import { Platform, Text, TouchableOpacity, View } from 'react-native';
import { styles } from '../../app/styles/sessionStyles';

interface HeroCardProps {
  connectionStatusText: string;
  isConnected: boolean;
  heroAccessibilityLabel: string;
  assistantModeShortTitle: string;
  captureModeLabel: string;
  outputModeLabel: string;
  lightAssistLabel: string;
  presetName: string | null;
  onSettingsPress: () => void;
  transcript: string;
  transcriptAccessibilityLabel: string | undefined;
  responseMode: 'audio' | 'transcript';
}

export default function HeroCard({
  connectionStatusText,
  isConnected,
  heroAccessibilityLabel,
  assistantModeShortTitle,
  captureModeLabel,
  outputModeLabel,
  lightAssistLabel,
  presetName,
  onSettingsPress,
  transcript,
  transcriptAccessibilityLabel,
  responseMode,
}: HeroCardProps) {
  return (
    <View style={styles.topColumn}>
      <View
        style={styles.heroCard}
        accessible
        accessibilityLabel={heroAccessibilityLabel}
        accessibilityHint="Shows the current session state, capture strategy, lighting mode, and frame pipeline."
      >
        <View style={styles.heroRow}>
          <View>
            <Text style={styles.heroEyebrow}>NeuroCam Live Vision</Text>
            <Text style={styles.heroTitle}>
              {connectionStatusText}
            </Text>
          </View>
          <View style={styles.heroActions}>
            <TouchableOpacity
              style={styles.settingsIconButton}
              onPress={onSettingsPress}
              accessibilityRole="button"
              accessibilityLabel="Customize settings"
            >
              <Text style={styles.settingsIconText}>⚙</Text>
            </TouchableOpacity>
            <View style={[styles.statusBadge, isConnected ? styles.statusBadgeOn : styles.statusBadgeOff]}>
              <Text style={styles.statusBadgeText}>{isConnected ? 'LIVE' : 'OFFLINE'}</Text>
            </View>
          </View>
        </View>

          <View style={styles.metricRow}>
            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>Assistant</Text>
              <Text style={styles.metricValue}>{assistantModeShortTitle}</Text>
            </View>
            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>Camera</Text>
              <Text style={styles.metricValue}>{captureModeLabel}</Text>
            </View>
            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>Output</Text>
              <Text style={styles.metricValue}>{outputModeLabel}</Text>
            </View>
          </View>

        <Text style={styles.pipelineText}>
          {presetName ? `Task preset: ${presetName}` : 'Task preset: General guidance'}
        </Text>
        <Text style={styles.pipelineSubtext}>Light assist: {lightAssistLabel}</Text>
      </View>

      {transcript ? (
        <View
          style={styles.transcriptCard}
          accessible
          accessibilityLabel={transcriptAccessibilityLabel}
          accessibilityHint="Most recent model response."
        >
          <Text style={styles.transcriptLabel}>
            {responseMode === 'audio' ? 'Latest spoken response' : 'Transcript output'}
          </Text>
          <Text
            style={styles.transcriptText}
            accessibilityLiveRegion={Platform.OS === 'android' ? 'assertive' : undefined}
            accessibilityRole={Platform.OS === 'android' ? 'alert' : undefined}
          >
            {transcript}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
