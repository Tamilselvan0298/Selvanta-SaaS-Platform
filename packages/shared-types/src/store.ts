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
  storeId: string;
  supportEmail: string | null;
  supportPhone: string | null;
  logoUrl: string | null;
  businessCategory: string | null;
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
