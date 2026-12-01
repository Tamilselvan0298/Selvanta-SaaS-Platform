import type { AuthUserWithMemberships } from "@selvanta/shared-types";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from "firebase/auth";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { merchantApiClient } from "../services/api";
import { getMerchantAuth, isFirebaseClientConfigured } from "../services/firebase";

export interface RegisterCredentials {
  name: string;
  email: string;
  phone?: string;
  password: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

interface AuthContextValue {
  firebaseConfigured: boolean;
  firebaseUser: FirebaseUser | null;
  profile: AuthUserWithMemberships | null;
  loading: boolean;
  syncError: string | null;
  login: (credentials: LoginCredentials) => Promise<void>;
  register: (credentials: RegisterCredentials) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const firebaseConfigured = isFirebaseClientConfigured();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<AuthUserWithMemberships | null>(null);
  const [loading, setLoading] = useState<boolean>(firebaseConfigured);
  const [syncError, setSyncError] = useState<string | null>(null);

  const loadSyncedProfile = useCallback(async (user: FirebaseUser) => {
    setSyncError(null);
    try {
      const response = await merchantApiClient.getCurrentUser();
      setProfile(response.data);
    } catch {
      // If the Firebase user has not yet been synced to PostgreSQL, sync now and re-fetch.
      try {
        await merchantApiClient.syncUserProfile({
          name: user.displayName ?? undefined,
          phone: user.phoneNumber ?? undefined,
        });
        const synced = await merchantApiClient.getCurrentUser();
        setProfile(synced.data);
      } catch (err) {
        setProfile(null);
        setSyncError(
          err instanceof Error
            ? err.message
            : "Unable to synchronize your profile with the SELVANTA API.",
        );
      }
    }
  }, []);

  useEffect(() => {
    const auth = getMerchantAuth();
    if (!auth) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadSyncedProfile(user);
      } else {
        setProfile(null);
        setSyncError(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [loadSyncedProfile]);

  const login = useCallback(
    async ({ email, password }: LoginCredentials) => {
      const auth = getMerchantAuth();
      if (!auth) {
        throw new Error(
          "Firebase Authentication is not configured. Add VITE_FIREBASE_* values to apps/merchant/.env.local.",
        );
      }
      const credential = await signInWithEmailAndPassword(auth, email, password);
      await loadSyncedProfile(credential.user);
    },
    [loadSyncedProfile],
  );

  const register = useCallback(async ({ name, email, phone, password }: RegisterCredentials) => {
    const auth = getMerchantAuth();
    if (!auth) {
      throw new Error(
        "Firebase Authentication is not configured. Add VITE_FIREBASE_* values to apps/merchant/.env.local.",
      );
    }
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    if (name.trim()) {
      await updateProfile(credential.user, { displayName: name.trim() });
    }
    // Force token refresh so updated displayName is present, then sync to PostgreSQL.
    await credential.user.getIdToken(true);
    await merchantApiClient.syncUserProfile({
      name: name.trim(),
      phone: phone?.trim() || undefined,
    });
    const synced = await merchantApiClient.getCurrentUser();
    setProfile(synced.data);
  }, []);

  const logout = useCallback(async () => {
    const auth = getMerchantAuth();
    try {
      await merchantApiClient.logout();
    } catch {
      // Proceed with local Firebase sign-out even if API logout fails.
    }
    if (auth) {
      await signOut(auth);
    }
    setProfile(null);
    setFirebaseUser(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (firebaseUser) {
      await loadSyncedProfile(firebaseUser);
    }
  }, [firebaseUser, loadSyncedProfile]);

  const value = useMemo<AuthContextValue>(
    () => ({
      firebaseConfigured,
      firebaseUser,
      profile,
      loading,
      syncError,
      login,
      register,
      logout,
      refreshProfile,
    }),
    [
      firebaseConfigured,
      firebaseUser,
      profile,
      loading,
      syncError,
      login,
      register,
      logout,
      refreshProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
