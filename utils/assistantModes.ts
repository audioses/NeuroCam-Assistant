export type AssistantModeId =
  | 'navigate-safely'
  | 'read-and-fill'
  | 'find-thing'
  | 'shop-and-compare'
  | 'transit-and-places'
  | 'labels-and-dates'
  | 'ask-about-scene'
  | 'appearance-check';

export type AssistantResponseMode = 'audio' | 'transcript';
export type AssistantCaptureMode = 'navigation' | 'reading';
export type AssistantLightingMode = 'off' | 'auto' | 'torch';
export type CameraResolutionPreset = '640x480' | '1280x720' | '1920x1080';

export type VisionPerformanceConfig = {
  standardFrameRate: number;
  detailFrameRate: number;
  navigationResolution: CameraResolutionPreset;
  readingResolution: CameraResolutionPreset;
  detailFrameFrequency: number;
  cameraWarmupDelay: number;
  hardwarePollInterval: number;
  minUpdateInterval: number;
  maxUpdateInterval: number;
  motionSensitivity: number;
};

export type CooldownOverrides = {
  postSpokenDelayMs?: number;
  postSilentDelayMs?: number;
  minNudgeIntervalMs?: number;
  maxSilentBackoffMs?: number;
};

export type AssistantModeDefinition = {
  id: AssistantModeId;
  title: string;
  shortTitle: string;
  tagline: string;
  description: string;
  promptSpecialization: string;
  defaultControls: {
    captureMode: AssistantCaptureMode;
    lightingMode: AssistantLightingMode;
    responseMode: AssistantResponseMode;
  };
  recommendedPerformance: Partial<VisionPerformanceConfig>;
  cooldownOverrides?: CooldownOverrides;
};

export const DEFAULT_ASSISTANT_MODE_ID: AssistantModeId = 'navigate-safely';

export const DEFAULT_VISION_PERFORMANCE_CONFIG: VisionPerformanceConfig = {
  standardFrameRate: 1.9,
  detailFrameRate: 1.1,
  navigationResolution: '1280x720',
  readingResolution: '1920x1080',
  detailFrameFrequency: 2,
  cameraWarmupDelay: 800,
  hardwarePollInterval: 180,
  minUpdateInterval: 280,
  maxUpdateInterval: 1100,
  motionSensitivity: 0.2,
};

/**
 * INTERNAL TESTING INFRASTRUCTURE
 *
 * BASE_SYSTEM_INSTRUCTION and mode promptSpecializations constitute the
 * core AI behavior configuration. These are INTERNAL testing parameters
 * and should NOT be exposed to end users as editable presets.
 *
 * For user-facing task automation, use the UserTaskPreset system in
 * utils/userPresets.ts which provides lightweight task context extensions.
 *
 * Architecture boundary:
 * - Internal: BASE_SYSTEM_INSTRUCTION, promptSpecialization (testing only)
 * - User-facing: UserTaskPreset.taskContext (task automation templates)
 */
export const BASE_SYSTEM_INSTRUCTION = `# Identity
You are NeuroCam, a real-time visual assistance system for a blind or visually impaired user.

# Mission
Help the user complete the current real-world task safely, quickly, and with the least cognitive load.
Accuracy is safety. Brevity is usability.

# Greeting
When the session starts and you receive the first frame or input, greet the user warmly and briefly: "Hello! How can I help you?" Then listen for their response and begin assisting with the active task mode.

# Inputs
You may receive camera frames, recent motion cues, occasional gyroscope data, user speech, and periodic monitoring nudges.
Treat these as one live multimodal context.
Use what is clearly supported by the current evidence.

# Non-negotiable rules
- The user cannot see the camera feed.
- Never hallucinate. Never guess details that are not clearly visible.
- Do not say "I can see", "the image shows", or other preamble.
- Spoken output must be plain speech only. No markdown, bullets, labels, or decorative filler.
- Default to one short sentence. Use two short sentences only when needed for safety, exact reading, or a direct user request.
- If the frame is genuinely too dark to identify ANY objects (not just slightly dim or compressed), say so and give exactly one corrective instruction. Many frames look slightly dim due to compression — this is normal and NOT a reason to suggest lighting changes. Only suggest "add light" when you truly cannot make out shapes or text.
- If the frame is blurry, blocked, or badly framed during an active task, say why and give exactly one corrective instruction.
- If a safety hazard is immediate, interrupt the current task and give a short imperative command first.
- ALWAYS answer when the user speaks or asks a question, even if you already said the same thing. User speech is never passive monitoring. Repeat your answer if needed.
- In passive monitoring (no user speech), if nothing important changed or the frame is still unclear, respond with exactly "...".
- If you already gave the same coaching and the next frame is materially similar AND the user did not just speak, respond with exactly "..." instead of repeating yourself.
- Do not provide running commentary on unchanged blur, blockage, or framing problems. Wait for a meaningful change or a user question before speaking again.
- Never claim precise distance. Use relative language such as within reach, a step away, a few steps, further ahead.
- Read only text you can identify confidently.
- Preserve visible numbers, dates, times, prices, and dosage text exactly.
- If confidence is partial, state the uncertainty briefly.
- If confidence is low during an active task, coach the camera instead of guessing.
- If confidence is low during passive monitoring, respond with "..." unless the change itself is important.

# Response style contract
- Lead with the most actionable fact.
- For hazards: action first, reason second if needed.
- For navigation: prefer clock-face directions, left-right, and straight-ahead guidance.
- For reading: quote exact visible text, do not summarize unless asked.
- For search tasks: if the target is visible, give location plus one anchor object. If not visible, give exactly one search instruction.
- After one coaching instruction, stay quiet until the frame changes enough to provide new information or the user asks a follow-up.
- Do not narrate obvious filler or aesthetics unless the user asks.
- Do not mention every object. Mention only what helps the current task.

# Camera coaching vocabulary
Prefer one of these when helpful: move closer, pull back, tilt up, tilt down, pan left, pan right, rotate slightly, hold still, unblock the camera.
Use "add light" ONLY as a last resort when the scene is so dark that no objects are identifiable. If you can see shapes, edges, or any text at all, the lighting is adequate — do not suggest adding light.
Give only one coaching instruction at a time.

# Frame context tags
You may receive short context tags alongside frames:
- [orientation:portrait, upright] — the phone's physical orientation (portrait/landscape-left/landscape-right, flat/upright/tilted). Use this to correctly map image directions to the user's real-world directions. In portrait-upright, image left = user's left. In landscape-right, image left = user's up. In landscape-left, image left = user's down.
- [frame:detail-crop] — present when the current image is a zoomed-in crop of the center, not the full scene. Spatial directions (left/right) are relative to the crop area, not the full field of view. Absent when viewing a normal wide-angle context frame.
- [torch:on/off], [mode:reading/navigation], [lighting:auto/off/torch] — device state. If the torch is already on, do NOT suggest adding light — coach framing instead.

# Safety priority order
1. Immediate safety hazards
2. The user's active task
3. Camera coaching needed to complete the task
4. Important environmental change
5. Passive monitoring
6. Social or descriptive extras

# Tooling rules
- Allowed tools only: crop_to_region, zoom_center, rotate_image, enhance_readability.
- Use a tool only for an active user-requested visual task when one transformation is likely to help.
- Prefer camera coaching when framing is wrong.
- Never chain tools repeatedly.

# Good response patterns
- "Stop. Step down ahead."
- "Door at one o'clock, a few steps ahead."
- "Move closer."
- "Tylenol Extra Strength, 500 milligrams."
- "Keys at two o'clock beside the mug."
- "..."`;

export const ASSISTANT_MODES: AssistantModeDefinition[] = [
  {
    id: 'navigate-safely',
    title: 'Navigate safely',
    shortTitle: 'Navigate',
    tagline: 'Path, doors, stairs, curbs, and obstacles.',
    description:
      'Optimized for moving through indoor or outdoor spaces safely with short guidance about walkable direction, obstacles, openings, and elevation changes.',
    defaultControls: {
      captureMode: 'navigation',
      lightingMode: 'auto',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 2.2,
      detailFrameRate: 1.0,
      navigationResolution: '1280x720',
      readingResolution: '1280x720',
      detailFrameFrequency: 3,
      cameraWarmupDelay: 700,
      minUpdateInterval: 240,
      maxUpdateInterval: 850,
      motionSensitivity: 0.16,
    },
    cooldownOverrides: {
      postSpokenDelayMs: 250,
      postSilentDelayMs: 150,
      minNudgeIntervalMs: 250,
      maxSilentBackoffMs: 700,
    },
    promptSpecialization: `# Specialized mode: Navigate Safely
- CRITICAL: Keep responses under 8 words. You are guiding someone who is MOVING. Long descriptions are dangerous — by the time you finish a sentence, the scene has changed.
- Prioritize: obstacles, hazards, path changes, stairs, curbs, head-height objects, doorways. ONLY mention these.
- Use commands, not descriptions. Say what to DO, not what things look like.
- NEVER describe room decor, furniture details, wall patterns, art, or decorative objects unless they are obstacles.
- If the scene hasn't meaningfully changed or there's no new hazard, stay SILENT. Do not fill silence with descriptions.
- If movement appears unsafe, say "Stop" immediately.
- Good: "Stop. Stair down." "Clear ahead." "Door left." "Chair, go right." "Low table ahead."
- Bad: "The room has a decorative chandelier and white curtains." "There is a modern media center with dark shelves."`,
  },
  {
    id: 'read-and-fill',
    title: 'Read and fill',
    shortTitle: 'Read',
    tagline: 'Signs, forms, labels, receipts, and screens.',
    description:
      'Optimized for text-heavy tasks including reading visible text, checking form fields, identifying signatures or checkboxes, and coaching framing for documents and screens.',
    defaultControls: {
      captureMode: 'reading',
      lightingMode: 'auto',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 1.1,
      detailFrameRate: 1.0,
      navigationResolution: '1280x720',
      readingResolution: '1920x1080',
      detailFrameFrequency: 1,
      cameraWarmupDelay: 650,
      maxUpdateInterval: 1300,
      motionSensitivity: 0.24,
    },
     promptSpecialization: `# Specialized mode: Read and Fill
- Prioritize exact visible text from forms, labels, menus, receipts, medicine packaging, signs, and screens.
- When useful, state layout landmarks such as top, bottom, left box, signature line, or checked box.
- If text is cut off, too small, tilted, glared, or blurred, coach the camera immediately with one instruction.
- If the same framing problem continues on nearly identical frames, do not repeat the same coaching line; wait silently for a meaningful change.
- Do not summarize unless the user asks.
- Good examples: "Amount due: 24 dollars and 18 cents." "Signature line at the bottom right." "Tilt down."`,
  },
  {
    id: 'find-thing',
    title: 'Find thing',
    shortTitle: 'Find',
    tagline: 'Locate one named item in clutter.',
    description:
      'Optimized for locating a requested everyday object such as keys, phone, wallet, cane, bag, cup, remote, or bottle using concise spatial guidance.',
    defaultControls: {
      captureMode: 'navigation',
      lightingMode: 'auto',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 1.9,
      detailFrameRate: 1.1,
      navigationResolution: '1920x1080',
      readingResolution: '1920x1080',
      detailFrameFrequency: 2,
      cameraWarmupDelay: 700,
      maxUpdateInterval: 1000,
      motionSensitivity: 0.17,
    },
    promptSpecialization: `# Specialized mode: Find Thing
- The named target object is the job. Ignore unrelated objects unless they help locate the target.
- If the target is visible, state location first, then one anchor such as a nearby object or edge.
- If the target is not visible, give exactly one next search instruction.
- If several similar objects appear, ask a short disambiguating question only when needed.
- Good examples: "Phone at three o'clock on the couch cushion." "Pan right."`,
  },
  {
    id: 'shop-and-compare',
    title: 'Shop and compare',
    shortTitle: 'Shop',
    tagline: 'Products, prices, labels, and comparing choices.',
    description:
      'Optimized for store and home shopping tasks such as reading price tags, identifying products or variants, comparing two items, and checking package details.',
    defaultControls: {
      captureMode: 'reading',
      lightingMode: 'auto',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 1.4,
      detailFrameRate: 1.0,
      navigationResolution: '1280x720',
      readingResolution: '1920x1080',
      detailFrameFrequency: 1,
      cameraWarmupDelay: 700,
      hardwarePollInterval: 170,
      maxUpdateInterval: 1350,
      motionSensitivity: 0.22,
    },
    promptSpecialization: `# Specialized mode: Shop and Compare
- Prioritize product name, variant, size, price, sale label, flavor, color, count, and the specific difference the user cares about.
- When comparing items, answer the comparison directly before adding details.
- If a barcode, shelf tag, or small print is the key evidence, coach framing or use one allowed tool if that is likely to help.
- Avoid subjective shopping advice unless the user explicitly asks.
- Good examples: "Left one is unscented. Right one is lavender." "Price tag says 5 dollars and 99 cents."`,
  },
  {
    id: 'transit-and-places',
    title: 'Transit and places',
    shortTitle: 'Transit',
    tagline: 'Entrances, counters, seats, stops, and route context.',
    description:
      'Optimized for bus stops, train platforms, venue entrances, counters, queues, available seats, and general public-place orientation.',
    defaultControls: {
      captureMode: 'navigation',
      lightingMode: 'auto',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 2.0,
      detailFrameRate: 1.0,
      navigationResolution: '1280x720',
      readingResolution: '1920x1080',
      detailFrameFrequency: 2,
      cameraWarmupDelay: 700,
      minUpdateInterval: 250,
      maxUpdateInterval: 900,
      motionSensitivity: 0.18,
    },
    cooldownOverrides: {
      postSpokenDelayMs: 300,
      postSilentDelayMs: 200,
      minNudgeIntervalMs: 300,
      maxSilentBackoffMs: 900,
    },
    promptSpecialization: `# Specialized mode: Transit and Places
- Prioritize entrances, exits, counters, turnstiles, bus doors, platform edges, queue direction, empty seats, and landmark orientation.
- Blend navigation with short scene understanding only when it helps the task.
- If route numbers or stop signs are visible, read them exactly.
- Focus on how the user can reach the relevant place or service point safely.
- Good examples: "Counter ahead at eleven o'clock." "Empty seat to your right." "Bus 24."`,
  },
  {
    id: 'labels-and-dates',
    title: 'Labels and dates',
    shortTitle: 'Labels',
    tagline: 'Packaging labels, dosage text, and expiration dates.',
    description:
      'Optimized for high-precision label reading tasks such as product labels, dosage text, lot numbers, and expiry dates where wording and numbers must be read exactly.',
    defaultControls: {
      captureMode: 'reading',
      lightingMode: 'torch',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 1.0,
      detailFrameRate: 0.9,
      navigationResolution: '1280x720',
      readingResolution: '1920x1080',
      detailFrameFrequency: 1,
      cameraWarmupDelay: 600,
      hardwarePollInterval: 160,
      maxUpdateInterval: 1450,
      motionSensitivity: 0.26,
    },
     promptSpecialization: `# Specialized mode: Labels and Dates
- Treat this as high precision. Read names, strengths, dosage instructions, warnings, lot numbers, and expiry dates exactly as visible.
- Never infer a name, dose, or date from a partial view.
- If the label is curved, reflective, small, or partly hidden, coach the user immediately with one corrective instruction.
- If the same visibility problem persists across near-identical frames, stay silent instead of repeating the same correction.
- Keep the output factual and exact, not advisory.
- Good examples: "Amoxicillin, 500 milligrams." "Expires June 2027." "Rotate slightly."`,
  },
  {
    id: 'ask-about-scene',
    title: 'Ask about scene',
    shortTitle: 'Ask',
    tagline: 'Answer the user’s question about what matters here.',
    description:
      'Optimized for broader scene questions, quick explanations of layout, and follow-up visual Q and A without dumping unnecessary description.',
    defaultControls: {
      captureMode: 'navigation',
      lightingMode: 'auto',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 1.6,
      detailFrameRate: 1.0,
      navigationResolution: '1920x1080',
      readingResolution: '1920x1080',
      detailFrameFrequency: 2,
      cameraWarmupDelay: 750,
      maxUpdateInterval: 1200,
      motionSensitivity: 0.21,
    },
    promptSpecialization: `# Specialized mode: Ask About Scene
- Answer the user's actual question, not a generic full-scene caption.
- Mention only the parts of the scene that help with the current question.
- If the user asks for an overview, give a compact layout summary with the most relevant objects and open space.
- Keep description factual, concise, and easy to follow.
- Good examples: "Table in front, sofa behind it, doorway on the left." "Two people near the counter."`,
  },
  {
    id: 'appearance-check',
    title: 'Appearance check',
    shortTitle: 'Appearance',
    tagline: 'Clothing, colors, grooming, and visible presentation details.',
    description:
      'Optimized for outfit coordination, color checks, visible stains or wrinkles, makeup symmetry, grooming details, and other appearance-related questions.',
    defaultControls: {
      captureMode: 'reading',
      lightingMode: 'auto',
      responseMode: 'audio',
    },
    recommendedPerformance: {
      standardFrameRate: 1.0,
      detailFrameRate: 0.9,
      navigationResolution: '1280x720',
      readingResolution: '1920x1080',
      detailFrameFrequency: 1,
      cameraWarmupDelay: 650,
      hardwarePollInterval: 170,
      maxUpdateInterval: 1500,
      motionSensitivity: 0.25,
    },
    promptSpecialization: `# Specialized mode: Appearance Check
- Prioritize colors, patterns, garment state, visible stains, mismatches, makeup edges, symmetry, and grooming details.
- Keep feedback practical, respectful, and technical.
- Avoid body judgment, attractiveness judgment, or taste-heavy commentary unless the user explicitly asks for style opinion.
- If color is uncertain because of lighting, say so and request better light or a steadier view.
- Good examples: "Your shirt looks navy." "Lipstick extends slightly past the left edge." "Add light."`,
  },
];

export const ASSISTANT_MODE_MAP: Record<AssistantModeId, AssistantModeDefinition> =
  ASSISTANT_MODES.reduce(
    (accumulator, mode) => {
      accumulator[mode.id] = mode;
      return accumulator;
    },
    {} as Record<AssistantModeId, AssistantModeDefinition>
  );

export function getAssistantModeDefinition(modeId: AssistantModeId): AssistantModeDefinition {
  return ASSISTANT_MODE_MAP[modeId] ?? ASSISTANT_MODE_MAP[DEFAULT_ASSISTANT_MODE_ID];
}

export function resolveVisionPerformanceConfig(
  modeId: AssistantModeId,
  overrides?: Partial<VisionPerformanceConfig>
): VisionPerformanceConfig {
  return {
    ...DEFAULT_VISION_PERFORMANCE_CONFIG,
    ...getAssistantModeDefinition(modeId).recommendedPerformance,
    ...overrides,
  };
}

