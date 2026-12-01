import type { MemberRole } from "@selvanta/shared-types";

export const ROLE_PERMISSIONS: Record<MemberRole, readonly string[]> = {
  OWNER: [
    "store:read",
    "store:update",
    "store:publish",
    "store:billing",
    "team:manage",
    "catalog:manage",
    "inventory:manage",
    "orders:manage",
    "customers:read",
  ],
  ADMIN: [
    "store:read",
    "store:update",
    "store:publish",
    "team:manage",
    "catalog:manage",
    "inventory:manage",
    "orders:manage",
    "customers:read",
  ],
  MANAGER: ["store:read", "catalog:manage", "inventory:manage", "orders:manage", "customers:read"],
  STAFF: ["store:read", "orders:read", "catalog:read"],
};
