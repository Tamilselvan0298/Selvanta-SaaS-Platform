export type StoreStatus = "DRAFT" | "ACTIVE" | "SUSPENDED";

export interface Store {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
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

export interface PublicStoreSummary {
  id: string;
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  hostname: string;
}
