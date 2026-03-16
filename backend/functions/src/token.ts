import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { GoogleGenAI } from '@google/genai';
import { getAuth } from 'firebase-admin/auth';

const geminiApiKey = defineSecret('GEMINI_API_KEY');

/**
 * issueEphemeralToken — HTTP POST endpoint
 *
 * Accepts: Authorization: Bearer <firebase-id-token>
 * Returns: { token: string, expiresAt: string }
 *
 * Uses onRequest instead of onCall to avoid React Native SDK compatibility
 * issues with automatic auth token attachment in httpsCallable.
 */
export const issueEphemeralToken = onRequest(
  {
    secrets: [geminiApiKey],
    region: 'europe-west1',
    cors: true,
    // Allow unauthenticated HTTP access at the Cloud Run level.
    // Application-level auth is handled inside the function via Firebase ID token verification.
    invoker: 'public',
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    // Verify Firebase Auth ID token
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization header' });
      return;
    }

    const idToken = authHeader.slice(7);
    try {
      await getAuth().verifyIdToken(idToken);
    } catch (err) {
      console.error('verifyIdToken failed:', err);
      res.status(401).json({ error: 'Invalid or expired Firebase token', detail: String(err) });
      return;
    }

    // Issue Gemini ephemeral token
    const client = new GoogleGenAI({ apiKey: geminiApiKey.value() });

    const now = new Date();
    const expireTime = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(now.getTime() + 60 * 1000).toISOString();

    // No liveConnectConstraints — the client's setup message controls the full
    // session config (system instructions, tools, proactivity, VAD, etc.).
    // Per API docs: when bidiGenerateContentSetup is not present in the token,
    // the effective setup is taken from the Live API connection.
    const authToken = await client.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        httpOptions: { apiVersion: 'v1alpha' },
      },
    });

    res.json({ token: authToken.name, expiresAt: expireTime });
  }
);
