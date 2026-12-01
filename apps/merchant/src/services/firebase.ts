import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";

let firebaseApp: FirebaseApp | null = null;

/**
 * Initializes Firebase Client SDK strictly for Merchant Authentication.
 * Firestore is intentionally excluded; all store data is served by @selvanta/api (PostgreSQL).
 */
export function getMerchantAuth(): Auth | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID;

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  if (!firebaseApp) {
    const existing = getApps();
    firebaseApp =
      existing.length > 0 && existing[0]
        ? existing[0]
        : initializeApp({ apiKey, authDomain, projectId, appId });
  }

  return getAuth(firebaseApp);
}
