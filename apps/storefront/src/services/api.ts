import { createApiClient } from "@selvanta/api-client";

export function getStorefrontApiClient() {
  return createApiClient({
    baseUrl: process.env.API_BASE_URL ?? "http://localhost:8080",
  });
}
