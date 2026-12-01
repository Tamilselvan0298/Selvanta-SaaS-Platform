import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";

let firebaseApp: FirebaseApp | null = null;

/**
 * Initializes Firebase Client SDK strictly for Super-Admin Authentication.
 * Platform-admin privileges are always verified server-side against PostgreSQL.
 */
export function getAdminAuth(): Auth | null {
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
