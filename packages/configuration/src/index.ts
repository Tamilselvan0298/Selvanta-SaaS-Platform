export const PLATFORM_NAME = "SELVANTA";
export const API_PREFIX = "/api/v1";
export const DEFAULT_CURRENCY = "INR";
export const DEFAULT_TIMEZONE = "Asia/Kolkata";
export const OFFICIAL_LOGO_REFERENCE_PATH = "assets/brand/selvanta-official-reference.webp";

export const DEFAULT_DEV_PORTS = {
  marketing: 3000,
  storefront: 3001,
  merchant: 5173,
  admin: 5174,
  api: 8080,
} as const;

export const SUBSCRIPTION_TIERS_INR = [
  { id: "starter", name: "Starter", monthlyPriceInr: 199 },
  { id: "growth", name: "Growth", monthlyPriceInr: 499 },
  { id: "scale", name: "Scale", monthlyPriceInr: 799 },
] as const;
