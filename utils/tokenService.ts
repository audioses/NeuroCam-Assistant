/**
 * tokenService — fetches short-lived Gemini ephemeral tokens from the backend.
 *
 * Flow:
 *   1. Sign in anonymously with Firebase Auth (in-memory, no native modules needed)
 *   2. Get the Firebase ID token explicitly
 *   3. POST to the Cloud Function with Authorization: Bearer <id-token>
 *   4. Cache the returned ephemeral token until it expires, then auto-refresh
 */

import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  initializeAuth,
  inMemoryPersistence,
  signInAnonymously,
  Auth,
} from 'firebase/auth';

// ─── Firebase config ─────────────────────────────────────────────────────────
const FIREBASE_CONFIG = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY!,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN!,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID!,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID!,
};

const FUNCTIONS_REGION = 'europe-west1';

// 2nd gen Cloud Functions URL format
const FUNCTION_URL = `https://${FUNCTIONS_REGION}-${FIREBASE_CONFIG.projectId}.cloudfunctions.net/issueEphemeralToken`;

// ─── Singleton Firebase Auth instance ────────────────────────────────────────
let _app: FirebaseApp;
let _auth: Auth;

function getAuthInstance(): Auth {
  if (!_auth) {
    _app = getApps().length === 0 ? initializeApp(FIREBASE_CONFIG) : getApps()[0];
    _auth = initializeAuth(_app, { persistence: inMemoryPersistence });
  }
  return _auth;
}

// ─── Token cache ─────────────────────────────────────────────────────────────
interface CachedToken {
  token: string;
  expiresAt: number;
}

let _cache: CachedToken | null = null;
const REFRESH_BUFFER_MS = 2 * 60 * 1000;

function isCacheValid(): boolean {
  if (!_cache) return false;
  return Date.now() < _cache.expiresAt - REFRESH_BUFFER_MS;
}

// ─── Auth: sign in once per session ──────────────────────────────────────────
let _authPromise: Promise<void> | null = null;

async function ensureSignedIn(): Promise<void> {
  const auth = getAuthInstance();
  if (auth.currentUser) return;

  if (!_authPromise) {
    _authPromise = signInAnonymously(auth)
      .then(() => { _authPromise = null; })
      .catch((err) => { _authPromise = null; throw err; });
  }
  return _authPromise;
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function getEphemeralToken(): Promise<string> {
  if (isCacheValid()) return _cache!.token;

  await ensureSignedIn();

  const auth = getAuthInstance();
  const idToken = await auth.currentUser!.getIdToken();

  const response = await fetch(FUNCTION_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Token endpoint error ${response.status}: ${body}`);
  }

  const { token, expiresAt } = await response.json() as { token: string; expiresAt: string };

  // Diagnostic: log token prefix so we can verify URL param detection (tokens/ → access_token=)
  console.log('[tokenService] token prefix:', token?.slice(0, 30), '| isEphemeral:', token?.startsWith('auth_tokens/') || token?.startsWith('tokens/'));

  _cache = { token, expiresAt: new Date(expiresAt).getTime() };
  return token;
}

export function invalidateTokenCache(): void {
  _cache = null;
}
