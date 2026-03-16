import { initializeApp } from 'firebase-admin/app';

// Initialize Firebase Admin SDK — required for getAuth().verifyIdToken() in token.ts.
// Safe to call at module level for onRequest functions (no analysis timeout issue).
initializeApp();

export { issueEphemeralToken } from './token';
