import { createApiClient } from "@selvanta/api-client";
import { getAdminAuth } from "./firebase";

export const adminApiClient = createApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080",
  getAuthToken: async () => {
    const auth = getAdminAuth();
    const user = auth?.currentUser;
    return user ? user.getIdToken() : null;
  },
});
