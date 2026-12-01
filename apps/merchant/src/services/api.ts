import { createApiClient } from "@selvanta/api-client";
import { getMerchantAuth } from "./firebase";

export const merchantApiClient = createApiClient({
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080",
  getAuthToken: async () => {
    const auth = getMerchantAuth();
    const user = auth?.currentUser;
    return user ? user.getIdToken() : null;
  },
});
