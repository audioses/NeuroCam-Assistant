const GEMINI_LIVE_ENDPOINT_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent';
// Direct API key via ?key= param
export const GEMINI_LIVE_ENDPOINT_BASE = `${GEMINI_LIVE_ENDPOINT_URL}?key=`;
// Ephemeral token: must use BidiGenerateContentConstrained endpoint with ?access_token=
export const GEMINI_LIVE_ENDPOINT_EPHEMERAL = `${GEMINI_LIVE_ENDPOINT_URL}Constrained?access_token=`;

export const DEFAULT_MAX_QUEUE_SIZE = 30;
export const DEFAULT_MAX_CONNECTION_ATTEMPTS = 6;
export const DEFAULT_BASE_RECONNECT_DELAY_MS = 600;
export const DEFAULT_MAX_RECONNECT_DELAY_MS = 10000;

export const DEFAULT_PREFERRED_MODEL = 'models/gemini-2.5-flash-native-audio-preview-12-2025';
export const DEFAULT_GO_AWAY_RECONNECT_SAFETY_MARGIN_MS = 2000;

