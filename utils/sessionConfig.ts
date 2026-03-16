import * as FileSystem from 'expo-file-system/legacy';
import type { AssistantModeId, VisionPerformanceConfig } from './assistantModes';
import type { CaptureMode, LightingMode } from '../components/VisionCameraStream';

const SESSION_CONFIG_FILENAME = 'session-config.json';

export type SessionConfig = {
  assistantModeId: AssistantModeId;
  captureMode: CaptureMode;
  lightingMode: LightingMode;
  responseMode: 'audio' | 'transcript';
  performanceOverrides: Partial<Record<AssistantModeId, Partial<VisionPerformanceConfig>>>;
  internalPromptOverride: string | null;
};

const DEFAULT_SESSION_CONFIG: SessionConfig = {
  assistantModeId: 'navigate-safely',
  captureMode: 'navigation',
  lightingMode: 'auto',
  responseMode: 'audio',
  performanceOverrides: {},
  internalPromptOverride: null,
};

const getFilePath = (): string | null => {
  if (!FileSystem.documentDirectory) return null;
  return `${FileSystem.documentDirectory}${SESSION_CONFIG_FILENAME}`;
};

export async function saveSessionConfig(config: Partial<SessionConfig>): Promise<void> {
  const path = getFilePath();
  if (!path) return;
  const existing = await loadSessionConfig();
  await FileSystem.writeAsStringAsync(path, JSON.stringify({ ...existing, ...config }));
}

export async function loadSessionConfig(): Promise<SessionConfig> {
  const path = getFilePath();
  if (!path) return DEFAULT_SESSION_CONFIG;
  try {
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return DEFAULT_SESSION_CONFIG;
    const raw = await FileSystem.readAsStringAsync(path);
    return { ...DEFAULT_SESSION_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SESSION_CONFIG;
  }
}
