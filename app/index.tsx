import React from 'react';
import {
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { COLORS, RADII, SPACING } from '../utils/theme';

export default function HomeScreen() {
  const router = useRouter();

  const handleConnect = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push({ pathname: '/session', params: { autoConnect: 'true' } });
  };

  const handleCustomize = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/customize');
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.content}>
          {/* Hero Section */}
          <View style={styles.heroSection}>
            <View style={styles.logoContainer}>
              <View style={styles.logoBadge}>
                <Text style={styles.logoIcon}>👁</Text>
              </View>
            </View>
            <Text
              style={styles.appName}
              accessibilityRole="header"
            >
              NeuroCam
            </Text>
            <Text style={styles.tagline}>Your AI Vision Assistant</Text>
            <Text style={styles.description}>
              Real-time visual guidance powered by AI.{'\n'}
              Navigate, read, find, and explore with confidence.
            </Text>
          </View>

          {/* CTA Buttons */}
          <View style={styles.buttonSection}>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={handleConnect}
              accessibilityRole="button"
              accessibilityLabel="Connect Assistant"
              accessibilityHint="Starts a live AI session to help you with visual tasks."
              activeOpacity={0.85}
            >
              <Text style={styles.primaryButtonText}>Connect Assistant</Text>
              <Text style={styles.primaryButtonSubtext}>Start a live AI session</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={handleCustomize}
              accessibilityRole="button"
              accessibilityLabel="Customize Assistant"
              accessibilityHint="Configure modes, presets, and settings before connecting."
              activeOpacity={0.85}
            >
              <Text style={styles.secondaryButtonText}>Customize Assistant</Text>
              <Text style={styles.secondaryButtonSubtext}>Configure modes and settings</Text>
            </TouchableOpacity>
          </View>

          {/* Footer hint */}
          <Text style={styles.footerHint}>
            Tap Connect to start, or Customize to set up your preferences first.
          </Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  safeArea: {
    flex: 1,
  },
  content: {
    flex: 1,
    paddingHorizontal: SPACING.xxl,
    justifyContent: 'center',
  },
  heroSection: {
    alignItems: 'center',
    marginBottom: 48,
  },
  logoContainer: {
    marginBottom: SPACING.xl,
  },
  logoBadge: {
    width: 80,
    height: 80,
    borderRadius: 24,
    backgroundColor: 'rgba(37, 99, 235, 0.15)',
    borderWidth: 1,
    borderColor: COLORS.borderAccent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoIcon: {
    fontSize: 36,
  },
  appName: {
    color: COLORS.textPrimary,
    fontSize: 40,
    fontWeight: '800',
    letterSpacing: -0.5,
    marginBottom: SPACING.sm,
  },
  tagline: {
    color: COLORS.primaryLight,
    fontSize: 18,
    fontWeight: '600',
    marginBottom: SPACING.lg,
  },
  description: {
    color: COLORS.textTertiary,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  buttonSection: {
    gap: SPACING.lg,
    marginBottom: 32,
  },
  primaryButton: {
    backgroundColor: COLORS.primary,
    borderRadius: RADII.lg,
    paddingVertical: 22,
    paddingHorizontal: SPACING.xxl,
    alignItems: 'center',
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  primaryButtonText: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  primaryButtonSubtext: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 13,
    fontWeight: '500',
    marginTop: 4,
  },
  secondaryButton: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: RADII.lg,
    paddingVertical: 22,
    paddingHorizontal: SPACING.xxl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  secondaryButtonText: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  secondaryButtonSubtext: {
    color: COLORS.textTertiary,
    fontSize: 13,
    fontWeight: '500',
    marginTop: 4,
  },
  footerHint: {
    color: COLORS.textTertiary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
});
