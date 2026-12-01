import { Prisma, type PrismaClient, type Store as PrismaStore } from "@prisma/client";
import type { MemberRole, Store, StoreWithRole } from "@selvanta/shared-types";
import type { CreateStoreInput, UpdateStoreInput } from "@selvanta/validation";
import { AppError } from "../../middleware/error-handler.js";

export function serializeStore(store: PrismaStore): Store {
  return {
    id: store.id,
    ownerId: store.ownerId,
    businessName: store.businessName,
    name: store.name,
    slug: store.slug,
    businessCategory: store.businessCategory,
    contactEmail: store.contactEmail,
    contactPhone: store.contactPhone,
    logoUrl: store.logoUrl,
    status: store.status,
    currency: store.currency,
    timezone: store.timezone,
    createdAt: store.createdAt.toISOString(),
    updatedAt: store.updatedAt.toISOString(),
  };
}

/**
 * Atomically creates a store owned by the verified PostgreSQL user and assigns
 * them an OWNER membership in `store_members`.
 */
export async function createStoreForOwner(
  db: PrismaClient,
  ownerUserId: string,
  input: CreateStoreInput,
): Promise<StoreWithRole> {
  try {
    const result = await db.$transaction(async (tx) => {
      const store = await tx.store.create({
        data: {
          ownerId: ownerUserId,
          businessName: input.businessName ?? null,
          name: input.name,
          slug: input.slug,
          businessCategory: input.businessCategory ?? null,
          contactEmail: input.contactEmail ?? null,
          contactPhone: input.contactPhone ?? null,
          logoUrl: input.logoUrl ?? null,
          currency: input.currency,
          timezone: input.timezone,
          status: "DRAFT",
        },
      });

      const membership = await tx.storeMember.create({
        data: {
          storeId: store.id,
          userId: ownerUserId,
          role: "OWNER",
        },
      });

      return { store, role: membership.role };
    });

    return {
      ...serializeStore(result.store),
      role: result.role,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(
        409,
        "STORE_SLUG_TAKEN",
        "A store with this slug already exists. Choose a different slug.",
      );
    }
    throw error;
  }
}

/**
 * Lists only stores where the verified user has an active `store_members` record.
 */
export async function listAccessibleStores(
  db: PrismaClient,
  userId: string,
): Promise<StoreWithRole[]> {
  const memberships = await db.storeMember.findMany({
    where: { userId },
    include: { store: true },
    orderBy: { createdAt: "asc" },
  });

  return memberships.map((membership) => ({
    ...serializeStore(membership.store),
    role: membership.role,
  }));
}

export async function getAuthorizedStore(
  db: PrismaClient,
  authorizedStoreId: string,
  role: MemberRole,
): Promise<StoreWithRole> {
  const store = await db.store.findUnique({
    where: { id: authorizedStoreId },
  });

  if (!store) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
  }

  return {
    ...serializeStore(store),
    role,
  };
}

export async function updateAuthorizedStore(
  db: PrismaClient,
  authorizedStoreId: string,
  input: UpdateStoreInput,
): Promise<Store> {
  const updated = await db.store.update({
    where: { id: authorizedStoreId },
    data: {
      ...(input.businessName !== undefined ? { businessName: input.businessName } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.businessCategory !== undefined ? { businessCategory: input.businessCategory } : {}),
      ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
      ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
      ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
  });

  return serializeStore(updated);
}
