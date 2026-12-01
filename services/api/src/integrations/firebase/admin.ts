import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { env, isFirebaseAuthConfigured } from "../../config/env.js";

let cachedApp: App | null = null;

/**
 * Initializes Firebase Admin SDK strictly for Firebase Authentication token verification.
 * Firestore is intentionally not used anywhere in SELVANTA; PostgreSQL is the system of record.
 */
export function getFirebaseAdminAuth(): Auth | null {
  if (!isFirebaseAuthConfigured()) {
    return null;
  }

  if (!cachedApp) {
    const existing = getApps();
    if (existing.length > 0 && existing[0]) {
      cachedApp = existing[0];
    } else {
      cachedApp = initializeApp({
        credential: cert({
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
        }),
      });
    }
  }

  return getAuth(cachedApp);
}
