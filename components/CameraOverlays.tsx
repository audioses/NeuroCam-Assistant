import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

type CameraOverlaysProps = {
  isActive: boolean;
  isRecording: boolean;
  isSpeaking: boolean;
  torchActive: boolean;
};

export function CameraOverlays({ isActive, isRecording, isSpeaking, torchActive }: CameraOverlaysProps) {
  return (
    <>
      {!isActive && (
        <View
          style={styles.inactiveOverlay}
          accessible
          accessibilityLabel="Session disconnected. Camera and torch are off."
        >
          <Text style={styles.inactiveOverlayText}>Session disconnected · Camera off</Text>
        </View>
      )}
      {isRecording && (
        <View
          style={styles.recordingIndicator}
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          accessibilityLabel="Recording is active."
        >
          <Text style={styles.recordingText}>REC</Text>
        </View>
      )}
      {isSpeaking && (
        <View
          style={styles.speakingIndicator}
          accessible
          accessibilityLiveRegion="polite"
          accessibilityLabel="NeuroCam is speaking."
        >
          <Text style={styles.speakingText}>AI speaking</Text>
        </View>
      )}
      {torchActive && (
        <View
          style={styles.torchIndicator}
          accessible
          accessibilityLabel="Torch assist is active."
        >
          <Text style={styles.torchText}>Torch assist</Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  recordingIndicator: {
    position: 'absolute',
    top: 20,
    right: 20,
    backgroundColor: 'rgba(220, 38, 38, 0.92)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  recordingText: {
    color: '#fff',
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  speakingIndicator: {
    position: 'absolute',
    top: 20,
    left: 20,
    backgroundColor: 'rgba(52, 199, 89, 0.92)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  speakingText: {
    color: '#fff',
    fontWeight: '700',
  },
  torchIndicator: {
    position: 'absolute',
    bottom: 24,
    left: 20,
    backgroundColor: 'rgba(245, 158, 11, 0.92)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  torchText: {
    color: '#111827',
    fontWeight: '800',
  },
  inactiveOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(2, 6, 23, 0.75)',
    paddingHorizontal: 24,
  },
  inactiveOverlayText: {
    color: '#DBEAFE',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
});
