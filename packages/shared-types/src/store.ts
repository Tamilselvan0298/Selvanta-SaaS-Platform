export type StoreStatus = "DRAFT" | "ACTIVE" | "SUSPENDED";

export interface Store {
  id: string;
  ownerId: string;
  businessName: string | null;
  name: string;
  slug: string;
  businessCategory: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  logoUrl: string | null;
  status: StoreStatus;
  currency: string;
  timezone: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoreSettings {
  id: string;
  storeId: string;
  legalBusinessName: string | null;
  businessCategory: string | null;
  storeDescription: string | null;
  gstin: string | null;
  supportEmail: string | null;
  supportPhone: string | null;
  whatsappNumber: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  instagramUrl: string | null;
  facebookUrl: string | null;
  youtubeUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateStoreSettingsPayload {
  legalBusinessName?: string | null;
  businessCategory?: string | null;
  storeDescription?: string | null;
  gstin?: string | null;
  supportEmail?: string | null;
  supportPhone?: string | null;
  whatsappNumber?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string;
  logoUrl?: string | null;
  faviconUrl?: string | null;
  primaryColor?: string | null;
  accentColor?: string | null;
  instagramUrl?: string | null;
  facebookUrl?: string | null;
  youtubeUrl?: string | null;
}

export interface StoreWithRole extends Store {
  role: "OWNER" | "ADMIN" | "MANAGER" | "STAFF";
}

export interface PublicStoreSummary {
  id: string;
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  hostname: string;
}
