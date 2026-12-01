import { Prisma, type PrismaClient, type User } from "@prisma/client";
import type { AuthUser, AuthUserWithMemberships, PermissionSummary } from "@selvanta/shared-types";
import type { SyncUserProfileInput } from "@selvanta/validation";
import { getFirebaseAdminAuth } from "../../integrations/firebase/admin.js";
import type { VerifiedAuthIdentity } from "../../middleware/authenticate.js";
import { AppError } from "../../middleware/error-handler.js";
import { ROLE_PERMISSIONS } from "./permissions.js";

export function serializeUser(user: User): AuthUser {
  return {
    id: user.id,
    firebaseUid: user.firebaseUid,
    name: user.name,
    email: user.email,
    phone: user.phone,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export async function syncUserProfile(
  db: PrismaClient,
  auth: VerifiedAuthIdentity,
  input: SyncUserProfileInput,
): Promise<{ user: AuthUser; created: boolean }> {
  const normalizedEmail = auth.email?.trim().toLowerCase() ?? null;
  const resolvedName = input.name ?? auth.name ?? null;
  const resolvedPhone = input.phone ?? auth.phone ?? null;

  const existingByUid = await db.user.findUnique({
    where: { firebaseUid: auth.firebaseUid },
  });

  if (normalizedEmail) {
    const existingByEmail = await db.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (existingByEmail && existingByEmail.firebaseUid !== auth.firebaseUid) {
      throw new AppError(
        409,
        "EMAIL_ALREADY_IN_USE",
        "An account with this email address already exists.",
      );
    }
  }

  try {
    if (existingByUid) {
      const updated = await db.user.update({
        where: { id: existingByUid.id },
        data: {
          name: input.name !== undefined ? input.name : (existingByUid.name ?? auth.name ?? null),
          phone:
            input.phone !== undefined ? input.phone : (existingByUid.phone ?? auth.phone ?? null),
          email: normalizedEmail ?? existingByUid.email,
        },
      });
      return { user: serializeUser(updated), created: false };
    }

    const created = await db.user.create({
      data: {
        firebaseUid: auth.firebaseUid,
        name: resolvedName,
        email: normalizedEmail,
        phone: resolvedPhone,
      },
    });
    return { user: serializeUser(created), created: true };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(
        409,
        "DUPLICATE_ACCOUNT",
        "A user account with this identity or email already exists.",
      );
    }
    throw error;
  }
}

export async function getCurrentUserWithMemberships(
  db: PrismaClient,
  firebaseUid: string,
): Promise<AuthUserWithMemberships> {
  const user = await db.user.findUnique({
    where: { firebaseUid },
    include: {
      memberships: {
        include: {
          store: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!user) {
    throw new AppError(
      404,
      "USER_PROFILE_NOT_SYNCED",
      "User profile not found. Sync your profile via POST /api/v1/auth/profile first.",
    );
  }

  return {
    ...serializeUser(user),
    memberships: user.memberships.map((membership) => ({
      id: membership.id,
      storeId: membership.storeId,
      role: membership.role,
      storeName: membership.store.name,
      storeSlug: membership.store.slug,
    })),
  };
}

export async function getUserPermissions(
  db: PrismaClient,
  firebaseUid: string,
): Promise<PermissionSummary[]> {
  const user = await db.user.findUnique({
    where: { firebaseUid },
    include: {
      memberships: {
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!user) {
    throw new AppError(
      404,
      "USER_PROFILE_NOT_SYNCED",
      "User profile not found. Sync your profile via POST /api/v1/auth/profile first.",
    );
  }

  return user.memberships.map((membership) => ({
    storeId: membership.storeId,
    role: membership.role,
    permissions: [...ROLE_PERMISSIONS[membership.role]],
  }));
}

export async function revokeUserSession(firebaseUid: string): Promise<void> {
  const firebaseAuth = getFirebaseAdminAuth();
  if (firebaseAuth) {
    await firebaseAuth.revokeRefreshTokens(firebaseUid);
  }
}
