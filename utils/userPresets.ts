/**
 * User Presets System
 * 
 * This module manages USER-FACING task presets - lightweight shortcuts for
 * common task patterns. These are NOT system prompts and do NOT modify
 * internal testing configurations.
 * 
 * Architecture:
 * - User Presets: Task-specific context templates that extend base capabilities
 * - Internal Testing: System prompts, modality tuning (isolated in assistantModes.ts)
 * 
 * User presets can be injected either:
 * 1. As system prompt extensions (appended to base system instruction)
 * 2. As initial user messages (sent after connection establishment)
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { AssistantModeId } from './assistantModes';

export type PresetInjectionMethod = 'system_extension' | 'initial_message';

export type UserTaskPreset = {
  id: string;
  name: string;
  /** The base assistant mode this preset is for */
  assistantModeId: AssistantModeId;
  /** User-provided task-specific context/instructions */
  taskContext: string;
  /** How the task context should be injected into the conversation */
  injectionMethod: PresetInjectionMethod;
  createdAt: number;
  updatedAt: number;
};

export type UserPresetStorage = {
  version: 2;
  /** All user-created presets, organized by assistant mode */
  presetsByMode: Partial<Record<AssistantModeId, UserTaskPreset[]>>;
  /** Currently selected preset ID per mode */
  selectedPresetIdByMode: Partial<Record<AssistantModeId, string>>;
};

const USER_PRESET_STORAGE_FILENAME = 'user-presets-v2.json';

const getPresetStoragePath = (): string | null => {
  if (!FileSystem.documentDirectory) {
    return null;
  }
  return `${FileSystem.documentDirectory}${USER_PRESET_STORAGE_FILENAME}`;
};

export const DEFAULT_USER_PRESET_STORAGE: UserPresetStorage = {
  version: 2,
  presetsByMode: {},
  selectedPresetIdByMode: {},
};

export const createUserPresetId = (): string =>
  `usr-preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export const getSelectedUserPreset = (
  modeId: AssistantModeId,
  presetsByMode: Partial<Record<AssistantModeId, UserTaskPreset[]>>,
  selectedPresetIdByMode: Partial<Record<AssistantModeId, string>>
): UserTaskPreset | null => {
  const selectedId = selectedPresetIdByMode[modeId];
  if (!selectedId) {
    return null;
  }
  const modePresets = presetsByMode[modeId] ?? [];
  return modePresets.find((preset) => preset.id === selectedId) ?? null;
};

export const resolvePresetTaskContext = (
  modeId: AssistantModeId,
  presetsByMode: Partial<Record<AssistantModeId, UserTaskPreset[]>>,
  selectedPresetIdByMode: Partial<Record<AssistantModeId, string>>
): { context: string | null; injectionMethod: PresetInjectionMethod } => {
  const preset = getSelectedUserPreset(modeId, presetsByMode, selectedPresetIdByMode);
  if (!preset || !preset.taskContext.trim()) {
    return { context: null, injectionMethod: 'system_extension' };
  }
  return { context: preset.taskContext.trim(), injectionMethod: preset.injectionMethod };
};

export async function loadUserPresetStorage(): Promise<UserPresetStorage> {
  const storagePath = getPresetStoragePath();
  if (!storagePath) {
    return DEFAULT_USER_PRESET_STORAGE;
  }

  try {
    const fileInfo = await FileSystem.getInfoAsync(storagePath);
    if (!fileInfo.exists) {
      return DEFAULT_USER_PRESET_STORAGE;
    }

    const raw = await FileSystem.readAsStringAsync(storagePath);
    const parsed = JSON.parse(raw);

    if (!parsed || parsed.version !== 2) {
      // Migration from v1 not supported - v1 was internal testing format
      // User presets are a new concept starting at v2
      return DEFAULT_USER_PRESET_STORAGE;
    }

    return {
      version: 2,
      presetsByMode: parsed.presetsByMode ?? {},
      selectedPresetIdByMode: parsed.selectedPresetIdByMode ?? {},
    };
  } catch (error) {
    console.warn('Failed to load user preset storage', error);
    return DEFAULT_USER_PRESET_STORAGE;
  }
}

export async function saveUserPresetStorage(storage: UserPresetStorage): Promise<void> {
  const storagePath = getPresetStoragePath();
  if (!storagePath) {
    return;
  }

  try {
    await FileSystem.writeAsStringAsync(storagePath, JSON.stringify(storage));
  } catch (error) {
    console.warn('Failed to save user preset storage', error);
  }
}

/**
 * Factory for creating common preset templates
 */
export const PRESET_TEMPLATES: Record<string, { name: string; taskContext: string; injectionMethod: PresetInjectionMethod }> = {
  readBottleLabel: {
    name: 'Read Bottle Label',
    taskContext: 'Focus on reading the full text from medicine or supplement bottle labels. Read the product name, dosage, warnings, and expiration date exactly as shown.',
    injectionMethod: 'system_extension',
  },
  navigateDoorway: {
    name: 'Navigate Doorway',
    taskContext: 'Guide me through finding and walking through doorways safely. Tell me when I am approaching a door, whether it is open or closed, and which way the handle is.',
    injectionMethod: 'system_extension',
  },
  findKeys: {
    name: 'Find Keys',
    taskContext: 'Help me locate my keys. Look for keyrings, key fobs, or single keys on surfaces. Tell me exactly where they are using clock-face directions.',
    injectionMethod: 'system_extension',
  },
  readDocument: {
    name: 'Read Document',
    taskContext: 'Read this document aloud from top to bottom. Preserve all text exactly as written. Describe any signatures, checkboxes, or form fields you see.',
    injectionMethod: 'initial_message',
  },
  comparePrices: {
    name: 'Compare Prices',
    taskContext: 'Compare the prices of the items I show you. Tell me the price of each item and which one is cheaper.',
    injectionMethod: 'initial_message',
  },
};
