import * as FileSystem from 'expo-file-system/legacy';

const ONBOARDING_FILENAME = 'onboarding-prefs.json';

type OnboardingPrefs = {
  completed: boolean;
  language: string;
};

const getFilePath = (): string | null => {
  if (!FileSystem.documentDirectory) return null;
  return `${FileSystem.documentDirectory}${ONBOARDING_FILENAME}`;
};

const DEFAULT_PREFS: OnboardingPrefs = { completed: false, language: 'en' };

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

async function readPrefs(): Promise<OnboardingPrefs> {
  console.log('[onboardingStorage] readPrefs() start');
  const path = getFilePath();
  console.log('[onboardingStorage] file path:', path);
  if (!path) {
    console.log('[onboardingStorage] no documentDirectory, returning defaults');
    return DEFAULT_PREFS;
  }
  try {
    console.log('[onboardingStorage] calling getInfoAsync...');
    const info = await withTimeout(FileSystem.getInfoAsync(path), 2000, { exists: false, isDirectory: false, uri: path });
    console.log('[onboardingStorage] getInfoAsync result:', JSON.stringify(info));
    if (!info.exists) return DEFAULT_PREFS;
    console.log('[onboardingStorage] calling readAsStringAsync...');
    const raw = await withTimeout(FileSystem.readAsStringAsync(path), 2000, '');
    console.log('[onboardingStorage] readAsStringAsync result:', raw);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch (err) {
    console.log('[onboardingStorage] readPrefs error:', err);
    return DEFAULT_PREFS;
  }
}

async function writePrefs(prefs: Partial<OnboardingPrefs>): Promise<void> {
  const path = getFilePath();
  if (!path) return;
  const current = await readPrefs();
  await FileSystem.writeAsStringAsync(path, JSON.stringify({ ...current, ...prefs }));
}

export async function isOnboardingCompleted(): Promise<boolean> {
  const prefs = await readPrefs();
  return prefs.completed;
}

export async function setOnboardingCompleted(): Promise<void> {
  await writePrefs({ completed: true });
}

export async function setPreferredLanguage(lang: string): Promise<void> {
  await writePrefs({ language: lang });
}
