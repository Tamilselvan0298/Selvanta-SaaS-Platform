export type PlatformRole = "SUPER_ADMIN" | "MERCHANT" | "CUSTOMER";

export type MemberRole = "OWNER" | "ADMIN" | "MANAGER" | "STAFF";

export interface AuthUser {
  id: string;
  firebaseUid: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoreMembership {
  id: string;
  storeId: string;
  userId: string;
  role: MemberRole;
  createdAt: string;
}

export interface AuthUserWithMemberships extends AuthUser {
  memberships: Array<{
    id: string;
    storeId: string;
    role: MemberRole;
    storeName: string;
    storeSlug: string;
  }>;
}

export interface PermissionSummary {
  storeId: string;
  role: MemberRole;
  permissions: string[];
}
