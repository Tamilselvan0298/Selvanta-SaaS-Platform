import type { PaiseAmount } from "./catalog.js";
import type { StoreStatus } from "./store.js";
import type { SubscriptionStatus } from "./subscription.js";

export interface AdminPlatformOverview {
  totalStores: number;
  activeStores: number;
  draftStores: number;
  suspendedStores: number;
  totalUsers: number;
  activeSubscriptions: number;
  totalOrders: number;
  gmvPaise: PaiseAmount;
  mrrPaise: PaiseAmount;
}

export interface AdminStoreRow {
  id: string;
  name: string;
  slug: string;
  status: StoreStatus;
  ownerName: string | null;
  ownerEmail: string | null;
  planCode: string | null;
  planName: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  productsCount: number;
  ordersCount: number;
  createdAt: string;
}

export type AdminAuditAction = "STORE_SUSPEND" | "STORE_REACTIVATE" | "STORE_STATUS_CHANGE";

export interface AdminAuditLogEntry {
  id: string;
  actorFirebaseUid: string;
  actorEmail: string;
  action: string;
  targetStoreId: string | null;
  previousState: Record<string, unknown>;
  newState: Record<string, unknown>;
  requestIp: string | null;
  createdAt: string;
}

export interface AdminAuditLogPage {
  items: AdminAuditLogEntry[];
  nextCursor: string | null;
  hasMore: boolean;
}
