/*
 * Assistant Mode Instruction Builders
 *
 * Functions that compose the final system instruction string
 * from BASE_SYSTEM_INSTRUCTION + mode promptSpecialization + optional extensions.
 */

import {
  BASE_SYSTEM_INSTRUCTION,
  getAssistantModeDefinition,
  type AssistantModeId,
} from './assistantModes';

/**
 * Build system instruction for internal testing/configuration.
 *
 * NOTE: This is for INTERNAL TESTING INFRASTRUCTURE only.
 * The customInstructions parameter is intended for development/testing
 * adjustments, NOT for end-user task automation.
 *
 * For user-facing task presets, use buildSystemInstructionWithUserPreset
 * which properly handles UserTaskPreset injection via system extensions
 * or initial messages.
 */
export function buildModeSystemInstruction(
  modeId: AssistantModeId,
  customInstructions?: string
): string {
  const mode = getAssistantModeDefinition(modeId);
  const trimmedCustomInstructions = customInstructions?.trim();

  return [
    BASE_SYSTEM_INSTRUCTION,
    mode.promptSpecialization,
    trimmedCustomInstructions
      ? `# Custom adjustment
Apply the following preference only when it does not conflict with safety, accuracy, brevity, or the active task:
${trimmedCustomInstructions}`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Build system instruction with user task preset extension.
 *
 * This is the USER-FACING API for incorporating task-specific context
 * from UserTaskPresets. User presets are lightweight task automation
 * templates that extend base capabilities without modifying internal
 * system configuration.
 *
 * @param modeId - The base assistant capability mode
 * @param userTaskContext - Optional user-provided task context from a UserTaskPreset
 * @param internalAdjustments - Optional internal testing adjustments (isolated from user presets)
 * @returns Complete system instruction with user context appended as extension
 */
export function buildSystemInstructionWithUserPreset(
  modeId: AssistantModeId,
  userTaskContext?: string,
  internalAdjustments?: string
): string {
  const mode = getAssistantModeDefinition(modeId);
  const trimmedUserContext = userTaskContext?.trim();
  const trimmedInternalAdjustments = internalAdjustments?.trim();

  return [
    BASE_SYSTEM_INSTRUCTION,
    mode.promptSpecialization,
    trimmedUserContext
      ? `# Current Task Context
The user has activated the following task preset. Apply these preferences when they do not conflict with safety, accuracy, brevity, or the active task:
${trimmedUserContext}`
      : null,
    trimmedInternalAdjustments
      ? `# Internal Testing Adjustment
${trimmedInternalAdjustments}`
      : null,
  ]
    .filter(Boolean)
    .join('\n\n');
}
