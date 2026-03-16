import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { styles } from '../../app/styles/sessionStyles';

interface SessionControlsProps {
  isConnected: boolean;
  connecting: boolean;
  pushToTalkEnabled: boolean;
  isPushToTalkActive: boolean;
  onForceReply: () => void;
  onTogglePushToTalk: () => void;
  onPushToTalkPressIn: (() => void) | undefined;
  onPushToTalkPressOut: (() => void) | undefined;
  onToggleConnection: () => void;
  pushToTalkAccessibilityLabel: string;
  pushToTalkAccessibilityHint: string;
}

export default function SessionControls({
  isConnected,
  connecting,
  pushToTalkEnabled,
  isPushToTalkActive,
  onForceReply,
  onTogglePushToTalk,
  onPushToTalkPressIn,
  onPushToTalkPressOut,
  onToggleConnection,
  pushToTalkAccessibilityLabel,
  pushToTalkAccessibilityHint,
}: SessionControlsProps) {
  return (
    <View style={styles.sessionControls}>
      {/* Interaction Row */}
      <View style={styles.interactionRow}>
        <TouchableOpacity
          style={styles.forceReplyButton}
          onPress={onForceReply}
          disabled={!isConnected}
          accessibilityRole="button"
          accessibilityLabel="Force reply"
          accessibilityState={{ disabled: !isConnected }}
        >
          <Text style={styles.forceReplyButtonText}>Force Reply</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.pttToggle,
            pushToTalkEnabled ? styles.pttToggleActive : styles.pttToggleInactive
          ]}
          onPress={onTogglePushToTalk}
          disabled={!isConnected}
          accessibilityRole="switch"
          accessibilityLabel="Push to talk"
          accessibilityState={{ checked: pushToTalkEnabled, disabled: !isConnected }}
        >
          <Text style={styles.pttToggleText}>
            {pushToTalkEnabled ? 'PTT On' : 'PTT Off'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Hold to Speak */}
      <TouchableOpacity
        style={[
          styles.pttHoldButton,
          isPushToTalkActive && styles.pttHoldButtonActive,
          (!isConnected || !pushToTalkEnabled) && styles.pttHoldButtonDisabled,
        ]}
        onPressIn={onPushToTalkPressIn}
        onPressOut={onPushToTalkPressOut}
        delayLongPress={0}
        disabled={!isConnected || !pushToTalkEnabled}
        accessibilityRole="button"
        accessibilityLabel={pushToTalkAccessibilityLabel}
        accessibilityHint={pushToTalkAccessibilityHint}
        accessibilityState={{
          busy: isPushToTalkActive,
          disabled: !isConnected || !pushToTalkEnabled,
        }}
      >
        <View style={styles.pttHoldContent}>
          <Text style={styles.pttHoldText}>
            {isPushToTalkActive ? 'Listening...' : 'Hold to Speak'}
          </Text>
          <Text style={styles.pttHoldHint}>
            Camera pauses while you talk
          </Text>
        </View>
      </TouchableOpacity>

      {/* Connect/Disconnect */}
      <TouchableOpacity
        style={[styles.connectButton, isConnected && styles.connectButtonActive]}
        onPress={onToggleConnection}
        disabled={connecting}
        accessibilityRole="button"
        accessibilityLabel={isConnected ? 'Disconnect session' : 'Connect session'}
      >
        <Text style={styles.connectButtonText}>
          {connecting ? 'Connecting...' : isConnected ? 'Disconnect Session' : 'Start Live Session'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}
