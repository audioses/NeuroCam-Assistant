import { Platform, AccessibilityInfo } from 'react-native';

export function announceAccessibilityMessage(
  message: string,
  options: { queue?: boolean } = {}
): void {
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return;
  }

  if (Platform.OS === 'ios' && options.queue) {
    AccessibilityInfo.announceForAccessibilityWithOptions(trimmedMessage, { queue: true });
    return;
  }

  AccessibilityInfo.announceForAccessibility(trimmedMessage);
}

/**
 * Announces transcript changes using platform-specific accessibility methods
 * @param transcript The transcript text to announce
 * @param isFinal Whether this is the final transcript (for iOS queuing)
 */
export function announceTranscriptChange(transcript: string, isFinal: boolean = false): void {
  const trimmedTranscript = transcript.trim();
  if (!trimmedTranscript) {
    return;
  }

  announceAccessibilityMessage(trimmedTranscript, { queue: isFinal });
}

/**
 * Checks if screen reader is enabled
 * @returns Promise<boolean> indicating if screen reader is enabled
 */
export async function isScreenReaderEnabled(): Promise<boolean> {
  return await AccessibilityInfo.isScreenReaderEnabled();
}
