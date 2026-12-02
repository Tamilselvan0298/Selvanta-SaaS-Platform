import {
  Prisma,
  type PrismaClient,
  type Store as PrismaStore,
  type StoreSettings as PrismaStoreSettings,
} from "@prisma/client";
import type { MemberRole, Store, StoreSettings, StoreWithRole } from "@selvanta/shared-types";
import type {
  CreateStoreInput,
  UpdateStoreInput,
  UpdateStoreSettingsInput,
} from "@selvanta/validation";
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

export function serializeStoreSettings(settings: PrismaStoreSettings): StoreSettings {
  return {
    id: settings.id,
    storeId: settings.storeId,
    legalBusinessName: settings.legalBusinessName,
    businessCategory: settings.businessCategory,
    storeDescription: settings.storeDescription,
    gstin: settings.gstin,
    supportEmail: settings.supportEmail,
    supportPhone: settings.supportPhone,
    whatsappNumber: settings.whatsappNumber,
    addressLine1: settings.addressLine1,
    addressLine2: settings.addressLine2,
    city: settings.city,
    state: settings.state,
    postalCode: settings.postalCode,
    country: settings.country,
    logoUrl: settings.logoUrl,
    faviconUrl: settings.faviconUrl,
    primaryColor: settings.primaryColor,
    accentColor: settings.accentColor,
    instagramUrl: settings.instagramUrl,
    facebookUrl: settings.facebookUrl,
    youtubeUrl: settings.youtubeUrl,
    createdAt: settings.createdAt.toISOString(),
    updatedAt: settings.updatedAt.toISOString(),
  };
}

/**
 * Atomically creates a store owned by the verified PostgreSQL user, assigns
 * them an OWNER membership in `store_members`, and initializes `store_settings`.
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

      await tx.storeSettings.create({
        data: {
          storeId: store.id,
          legalBusinessName: input.businessName ?? null,
          businessCategory: input.businessCategory ?? null,
          supportEmail: input.contactEmail ?? null,
          supportPhone: input.contactPhone ?? null,
          logoUrl: input.logoUrl ?? null,
          country: "IN",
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

/**
 * Reads `store_settings` scoped strictly to the server-verified `authorizedStoreId`.
 * Initializes default settings from the store record if not yet created.
 */
export async function getAuthorizedStoreSettings(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<StoreSettings> {
  const existing = await db.storeSettings.findUnique({
    where: { storeId: authorizedStoreId },
  });

  if (existing) {
    return serializeStoreSettings(existing);
  }

  const store = await db.store.findUnique({
    where: { id: authorizedStoreId },
  });

  if (!store) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
  }

  const initialized = await db.storeSettings.upsert({
    where: { storeId: authorizedStoreId },
    update: {},
    create: {
      storeId: authorizedStoreId,
      legalBusinessName: store.businessName,
      businessCategory: store.businessCategory,
      supportEmail: store.contactEmail,
      supportPhone: store.contactPhone,
      logoUrl: store.logoUrl,
      country: "IN",
    },
  });

  return serializeStoreSettings(initialized);
}

/**
 * Atomically updates `store_settings` for `authorizedStoreId` and dual-syncs
 * summary fields back onto `stores` to preserve backward compatibility.
 */
export async function updateAuthorizedStoreSettings(
  db: PrismaClient,
  authorizedStoreId: string,
  input: UpdateStoreSettingsInput,
): Promise<StoreSettings> {
  const settingsData = {
    ...(input.legalBusinessName !== undefined
      ? { legalBusinessName: input.legalBusinessName }
      : {}),
    ...(input.businessCategory !== undefined ? { businessCategory: input.businessCategory } : {}),
    ...(input.storeDescription !== undefined ? { storeDescription: input.storeDescription } : {}),
    ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
    ...(input.supportEmail !== undefined ? { supportEmail: input.supportEmail } : {}),
    ...(input.supportPhone !== undefined ? { supportPhone: input.supportPhone } : {}),
    ...(input.whatsappNumber !== undefined ? { whatsappNumber: input.whatsappNumber } : {}),
    ...(input.addressLine1 !== undefined ? { addressLine1: input.addressLine1 } : {}),
    ...(input.addressLine2 !== undefined ? { addressLine2: input.addressLine2 } : {}),
    ...(input.city !== undefined ? { city: input.city } : {}),
    ...(input.state !== undefined ? { state: input.state } : {}),
    ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
    ...(input.country !== undefined ? { country: input.country } : {}),
    ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
    ...(input.faviconUrl !== undefined ? { faviconUrl: input.faviconUrl } : {}),
    ...(input.primaryColor !== undefined ? { primaryColor: input.primaryColor } : {}),
    ...(input.accentColor !== undefined ? { accentColor: input.accentColor } : {}),
    ...(input.instagramUrl !== undefined ? { instagramUrl: input.instagramUrl } : {}),
    ...(input.facebookUrl !== undefined ? { facebookUrl: input.facebookUrl } : {}),
    ...(input.youtubeUrl !== undefined ? { youtubeUrl: input.youtubeUrl } : {}),
  };

  const storeSyncData = {
    ...(input.legalBusinessName !== undefined ? { businessName: input.legalBusinessName } : {}),
    ...(input.businessCategory !== undefined ? { businessCategory: input.businessCategory } : {}),
    ...(input.supportEmail !== undefined ? { contactEmail: input.supportEmail } : {}),
    ...(input.supportPhone !== undefined ? { contactPhone: input.supportPhone } : {}),
    ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
  };

  const updatedSettings = await db.$transaction(async (tx) => {
    const store = await tx.store.findUnique({
      where: { id: authorizedStoreId },
    });

    if (!store) {
      throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
    }

    const settings = await tx.storeSettings.upsert({
      where: { storeId: authorizedStoreId },
      update: settingsData,
      create: {
        storeId: authorizedStoreId,
        legalBusinessName: store.businessName,
        businessCategory: store.businessCategory,
        supportEmail: store.contactEmail,
        supportPhone: store.contactPhone,
        logoUrl: store.logoUrl,
        country: "IN",
        ...settingsData,
      },
    });

    if (Object.keys(storeSyncData).length > 0) {
      await tx.store.update({
        where: { id: authorizedStoreId },
        data: storeSyncData,
      });
    }

    return settings;
  });

  return serializeStoreSettings(updatedSettings);
}
