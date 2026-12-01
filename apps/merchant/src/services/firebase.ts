import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";

let firebaseApp: FirebaseApp | null = null;

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    import.meta.env.VITE_FIREBASE_API_KEY &&
      import.meta.env.VITE_FIREBASE_AUTH_DOMAIN &&
      import.meta.env.VITE_FIREBASE_PROJECT_ID &&
      import.meta.env.VITE_FIREBASE_APP_ID,
  );
}

/**
 * Initializes Firebase Client SDK strictly for Merchant Authentication.
 * Firestore is intentionally excluded; all store data is served by @selvanta/api (PostgreSQL).
 */
export function getMerchantAuth(): Auth | null {
  if (!isFirebaseClientConfigured()) {
    return null;
  }

  if (!firebaseApp) {
    const existing = getApps();
    firebaseApp =
      existing.length > 0 && existing[0]
        ? existing[0]
        : initializeApp({
            apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
            authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
            projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
            appId: import.meta.env.VITE_FIREBASE_APP_ID,
          });
  }

  return getAuth(firebaseApp);
}
