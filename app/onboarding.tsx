import React, { useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  setOnboardingCompleted,
  setPreferredLanguage,
} from '../utils/onboardingStorage';
import { COLORS, RADII, SPACING } from '../utils/theme';

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'tr', label: 'Turkce' },
  { code: 'es', label: 'Espanol' },
  { code: 'fr', label: 'Francais' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ar', label: 'العربية' },
] as const;

const FEATURES = [
  {
    icon: '🔗',
    title: 'Connect',
    description: 'Tap Connect Assistant to start. Tell NeuroCam what you need help with.',
  },
  {
    icon: '⚙',
    title: 'Customize',
    description: 'Choose a specific mode and tweak settings for your task.',
  },
  {
    icon: '🎤',
    title: 'Speak',
    description: 'Hold the speak button to talk. NeuroCam responds with audio guidance.',
  },
] as const;

export default function OnboardingScreen() {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(0);
  const [selectedLanguage, setSelectedLanguage] = useState('en');

  const totalSteps = 3;

  const handleNext = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (currentStep < totalSteps - 1) {
      setCurrentStep(currentStep + 1);
    }
  };

  const handleGetStarted = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    await setPreferredLanguage(selectedLanguage);
    await setOnboardingCompleted();
    router.replace('/');
  };

  const handleSelectLanguage = (code: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedLanguage(code);
  };

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        {/* Progress indicator */}
        <View style={styles.progressContainer}>
          {Array.from({ length: totalSteps }).map((_, i) => (
            <View
              key={i}
              style={[styles.progressDot, i === currentStep && styles.progressDotActive, i < currentStep && styles.progressDotCompleted]}
            />
          ))}
        </View>

        <View style={styles.stepContent}>
          <Text style={styles.stepIndicator} accessibilityLabel={`Step ${currentStep + 1} of ${totalSteps}`}>
            {currentStep + 1} / {totalSteps}
          </Text>

          {currentStep === 0 && (
            <View style={styles.welcomeStep}>
              <View style={styles.welcomeIconContainer}>
                <Text style={styles.welcomeIcon}>👁</Text>
              </View>
              <Text style={styles.stepTitle} accessibilityRole="header">
                Welcome to NeuroCam
              </Text>
              <Text style={styles.stepSubtitle}>
                Your personal AI vision assistant
              </Text>
              <Text style={styles.stepDescription}>
                NeuroCam uses your camera and AI to help you navigate, read text, find objects,
                shop, and much more — all in real time.
              </Text>
            </View>
          )}

          {currentStep === 1 && (
            <View style={styles.languageStep}>
              <Text style={styles.stepTitle} accessibilityRole="header">
                Choose your language
              </Text>
              <Text style={styles.stepDescription}>
                Select your preferred language for the assistant.
              </Text>
              <View style={styles.languageGrid}>
                {LANGUAGES.map((lang) => {
                  const isSelected = selectedLanguage === lang.code;
                  return (
                    <TouchableOpacity
                      key={lang.code}
                      style={[styles.languageOption, isSelected && styles.languageOptionActive]}
                      onPress={() => handleSelectLanguage(lang.code)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: isSelected }}
                      accessibilityLabel={lang.label}
                    >
                      <Text style={[styles.languageText, isSelected && styles.languageTextActive]}>
                        {lang.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {currentStep === 2 && (
            <ScrollView style={styles.guideStep} contentContainerStyle={styles.guideStepContent}>
              <Text style={styles.stepTitle} accessibilityRole="header">
                How it works
              </Text>
              <Text style={styles.stepDescription}>
                Three simple ways to use NeuroCam.
              </Text>
              <View style={styles.featureList}>
                {FEATURES.map((feature, i) => (
                  <View key={i} style={styles.featureCard}>
                    <View style={styles.featureIconContainer}>
                      <Text style={styles.featureIcon}>{feature.icon}</Text>
                    </View>
                    <View style={styles.featureTextContainer}>
                      <Text style={styles.featureTitle}>{feature.title}</Text>
                      <Text style={styles.featureDescription}>{feature.description}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </ScrollView>
          )}
        </View>

        {/* Bottom button */}
        <View style={styles.bottomActions}>
          {currentStep < totalSteps - 1 ? (
            <TouchableOpacity
              style={styles.nextButton}
              onPress={handleNext}
              accessibilityRole="button"
              accessibilityLabel={`Next step, ${currentStep + 2} of ${totalSteps}`}
            >
              <Text style={styles.nextButtonText}>Next</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.getStartedButton}
              onPress={handleGetStarted}
              accessibilityRole="button"
              accessibilityLabel="Get started with NeuroCam"
            >
              <Text style={styles.getStartedButtonText}>Get Started</Text>
            </TouchableOpacity>
          )}

          {currentStep > 0 && (
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setCurrentStep(currentStep - 1);
              }}
              accessibilityRole="button"
              accessibilityLabel="Go back"
            >
              <Text style={styles.backButtonText}>Back</Text>
            </TouchableOpacity>
          )}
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
    paddingHorizontal: SPACING.xxl,
  },
  progressContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.md,
  },
  progressDot: {
    width: 32,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  progressDotActive: {
    backgroundColor: COLORS.primary,
    width: 48,
  },
  progressDotCompleted: {
    backgroundColor: COLORS.primaryLight,
  },
  stepContent: {
    flex: 1,
    justifyContent: 'center',
  },
  stepIndicator: {
    color: COLORS.textTertiary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: SPACING.lg,
  },
  stepTitle: {
    color: COLORS.textPrimary,
    fontSize: 32,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: SPACING.md,
    letterSpacing: -0.3,
  },
  stepSubtitle: {
    color: COLORS.primaryLight,
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: SPACING.xl,
  },
  stepDescription: {
    color: COLORS.textTertiary,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    paddingHorizontal: SPACING.lg,
  },
  // Welcome step
  welcomeStep: {
    alignItems: 'center',
  },
  welcomeIconContainer: {
    width: 88,
    height: 88,
    borderRadius: 28,
    backgroundColor: 'rgba(37, 99, 235, 0.15)',
    borderWidth: 1,
    borderColor: COLORS.borderAccent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.xxl,
  },
  welcomeIcon: {
    fontSize: 40,
  },
  // Language step
  languageStep: {
    alignItems: 'center',
  },
  languageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.md,
    marginTop: SPACING.xxl,
    paddingHorizontal: SPACING.lg,
  },
  languageOption: {
    width: '44%',
    paddingVertical: 18,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADII.md,
    backgroundColor: COLORS.surfaceSubtle,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
  },
  languageOptionActive: {
    backgroundColor: 'rgba(37, 99, 235, 0.18)',
    borderColor: COLORS.primary,
  },
  languageText: {
    color: COLORS.textSecondary,
    fontSize: 16,
    fontWeight: '700',
  },
  languageTextActive: {
    color: COLORS.textPrimary,
  },
  // Guide step
  guideStep: {
    flex: 1,
  },
  guideStepContent: {
    paddingBottom: SPACING.xl,
  },
  featureList: {
    gap: SPACING.lg,
    marginTop: SPACING.xxl,
  },
  featureCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADII.lg,
    padding: SPACING.lg,
    gap: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  featureIconContainer: {
    width: 48,
    height: 48,
    borderRadius: RADII.sm,
    backgroundColor: 'rgba(37, 99, 235, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureIcon: {
    fontSize: 22,
  },
  featureTextContainer: {
    flex: 1,
    gap: 4,
  },
  featureTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  featureDescription: {
    color: COLORS.textTertiary,
    fontSize: 14,
    lineHeight: 20,
  },
  // Bottom actions
  bottomActions: {
    paddingBottom: SPACING.xxl,
    gap: SPACING.md,
  },
  nextButton: {
    backgroundColor: COLORS.primary,
    borderRadius: RADII.lg,
    paddingVertical: 18,
    alignItems: 'center',
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  nextButtonText: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '800',
  },
  getStartedButton: {
    backgroundColor: COLORS.primary,
    borderRadius: RADII.lg,
    paddingVertical: 20,
    alignItems: 'center',
    shadowColor: COLORS.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
  },
  getStartedButtonText: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  backButton: {
    paddingVertical: 14,
    alignItems: 'center',
  },
  backButtonText: {
    color: COLORS.textSecondary,
    fontSize: 15,
    fontWeight: '600',
  },
});
