import 'react-native-url-polyfill/auto';
import { useEffect, useRef } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Buffer } from 'buffer';
import { isOnboardingCompleted } from '../utils/onboardingStorage';
import { COLORS } from '../utils/theme';

global.Buffer = global.Buffer || Buffer;

// Module-level flag survives component remounts within the same JS session
let onboardingCheckDone = false;

export default function RootLayout() {
  const router = useRouter();
  const hasRedirectedRef = useRef(false);

  useEffect(() => {
    if (onboardingCheckDone) return;
    onboardingCheckDone = true;

    const timeout = setTimeout(() => {
      // File-system hung — treat as not completed and go to onboarding
      if (!hasRedirectedRef.current) {
        hasRedirectedRef.current = true;
        router.replace('/onboarding');
      }
    }, 3000);

    void isOnboardingCompleted()
      .then((done) => {
        clearTimeout(timeout);
        if (!done && !hasRedirectedRef.current) {
          hasRedirectedRef.current = true;
          router.replace('/onboarding');
        }
      })
      .catch(() => {
        clearTimeout(timeout);
        if (!hasRedirectedRef.current) {
          hasRedirectedRef.current = true;
          router.replace('/onboarding');
        }
      });

    return () => clearTimeout(timeout);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        contentStyle: { backgroundColor: COLORS.background },
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="session" />
      <Stack.Screen
        name="customize"
        options={{
          headerShown: true,
          headerTitle: 'Customize Assistant',
          headerStyle: { backgroundColor: COLORS.background },
          headerTintColor: COLORS.textPrimary,
          headerTitleStyle: { fontWeight: '700' },
        }}
      />
      <Stack.Screen
        name="onboarding"
        options={{
          gestureEnabled: false,
          animation: 'fade',
        }}
      />
    </Stack>
  );
}
