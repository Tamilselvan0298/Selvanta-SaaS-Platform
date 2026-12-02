import {
  Prisma,
  type PrismaClient,
  type Store as PrismaStore,
  type StoreSettings as PrismaStoreSettings,
} from "@prisma/client";
import type {
  MemberRole,
  Store,
  StoreSettings,
  StoreThemeConfig,
  StoreWithRole,
} from "@selvanta/shared-types";
import type {
  CreateStoreInput,
  UpdateStoreInput,
  UpdateStoreSettingsInput,
  UpdateStoreThemeInput,
} from "@selvanta/validation";
import { AppError } from "../../middleware/error-handler.js";
import { DEFAULT_THEME_CODE, serializeStoreTheme } from "../themes/themes.service.js";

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
  // Enforce subscription plan store limits (Starter: 1, Growth: 3, Scale: 6)
  const existingOwnedStores = await db.store.findMany({
    where: { ownerId: ownerUserId },
    include: { subscription: { include: { plan: true } } },
  });

  if (existingOwnedStores.length > 0) {
    const activeSubs = existingOwnedStores
      .map((s) => s.subscription)
      .filter((sub): sub is NonNullable<typeof sub> => Boolean(sub));
    const maxAllowedStores =
      activeSubs.length > 0 ? Math.max(...activeSubs.map((sub) => sub.plan.maxStores)) : 1;

    if (existingOwnedStores.length >= maxAllowedStores) {
      throw new AppError(
        403,
        "PLAN_STORE_LIMIT_REACHED",
        `Your current plan allows up to ${maxAllowedStores} ${maxAllowedStores === 1 ? "store" : "stores"}. Upgrade to Growth (up to 3 stores) or Scale (up to 6 stores) to create more stores.`,
      );
    }
  }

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

      const defaultTheme = await tx.theme.findFirst({
        where: { isActive: true },
        orderBy: [{ code: "asc" }],
      });
      const preferredTheme =
        (await tx.theme.findUnique({ where: { code: DEFAULT_THEME_CODE } })) ?? defaultTheme;

      if (preferredTheme) {
        await tx.storeTheme.create({
          data: {
            storeId: store.id,
            themeId: preferredTheme.id,
            heroTitle: store.name,
            heroSubtitle: "Shop authentic products crafted with care and delivered across India.",
            heroCtaText: "Shop Collection",
          },
        });
      }

      await tx.storeDomain.create({
        data: {
          storeId: store.id,
          hostname: `${store.slug.toLowerCase()}.selvanta.in`,
          isPrimary: true,
          isVerified: true,
        },
      });

      await tx.paymentAccount.createMany({
        data: [
          { storeId: store.id, provider: "COD", isEnabled: true, mode: "live" },
          { storeId: store.id, provider: "RAZORPAY", isEnabled: false, mode: "test" },
        ],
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
  const existing = await db.store.findUnique({
    where: { id: authorizedStoreId },
    select: { id: true, status: true },
  });
  if (!existing) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
  }
  if (existing.status === "SUSPENDED") {
    throw new AppError(
      403,
      "STORE_SUSPENDED",
      "Suspended stores cannot be modified. Contact SELVANTA support.",
    );
  }

  const updated = await db.store.update({
    where: { id: authorizedStoreId },
    data: {
      ...(input.businessName !== undefined ? { businessName: input.businessName } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.businessCategory !== undefined ? { businessCategory: input.businessCategory } : {}),
      ...(input.contactEmail !== undefined ? { contactEmail: input.contactEmail } : {}),
      ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
      ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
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

export async function getAuthorizedStoreTheme(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<StoreThemeConfig> {
  const existing = await db.storeTheme.findUnique({
    where: { storeId: authorizedStoreId },
    include: { theme: true },
  });

  if (existing) {
    return serializeStoreTheme(existing);
  }

  const [store, defaultTheme] = await Promise.all([
    db.store.findUnique({ where: { id: authorizedStoreId } }),
    db.theme.findUnique({ where: { code: DEFAULT_THEME_CODE } }),
  ]);

  if (!store) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
  }
  if (!defaultTheme) {
    throw new AppError(500, "DEFAULT_THEME_MISSING", "No active default theme is configured.");
  }

  const created = await db.storeTheme.upsert({
    where: { storeId: authorizedStoreId },
    update: {},
    create: {
      storeId: authorizedStoreId,
      themeId: defaultTheme.id,
      heroTitle: store.name,
      heroSubtitle: "Shop authentic products crafted with care and delivered across India.",
      heroCtaText: "Shop Collection",
    },
    include: { theme: true },
  });

  return serializeStoreTheme(created);
}

export async function updateAuthorizedStoreTheme(
  db: PrismaClient,
  authorizedStoreId: string,
  input: UpdateStoreThemeInput,
): Promise<StoreThemeConfig> {
  let themeId: string | undefined;
  if (input.themeCode !== undefined) {
    const theme = await db.theme.findFirst({
      where: { code: input.themeCode, isActive: true },
    });
    if (!theme) {
      throw new AppError(400, "INVALID_THEME", `Theme "${input.themeCode}" is not available.`);
    }
    themeId = theme.id;
  }

  const store = await db.store.findUnique({ where: { id: authorizedStoreId } });
  if (!store) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
  }

  const defaultTheme = themeId
    ? null
    : await db.theme.findUnique({ where: { code: DEFAULT_THEME_CODE } });

  const createThemeId = themeId ?? defaultTheme?.id;
  if (!createThemeId) {
    throw new AppError(500, "DEFAULT_THEME_MISSING", "No active default theme is configured.");
  }

  const updated = await db.storeTheme.upsert({
    where: { storeId: authorizedStoreId },
    update: {
      ...(themeId !== undefined ? { themeId } : {}),
      ...(input.heroTitle !== undefined ? { heroTitle: input.heroTitle } : {}),
      ...(input.heroSubtitle !== undefined ? { heroSubtitle: input.heroSubtitle } : {}),
      ...(input.heroCtaText !== undefined ? { heroCtaText: input.heroCtaText } : {}),
      ...(input.heroBannerUrl !== undefined ? { heroBannerUrl: input.heroBannerUrl } : {}),
      ...(input.announcementText !== undefined ? { announcementText: input.announcementText } : {}),
    },
    create: {
      storeId: authorizedStoreId,
      themeId: createThemeId,
      heroTitle: input.heroTitle ?? store.name,
      heroSubtitle:
        input.heroSubtitle ??
        "Shop authentic products crafted with care and delivered across India.",
      heroCtaText: input.heroCtaText ?? "Shop Collection",
      heroBannerUrl: input.heroBannerUrl ?? null,
      announcementText: input.announcementText ?? null,
    },
    include: { theme: true },
  });

  return serializeStoreTheme(updated);
}

export async function publishAuthorizedStore(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<Store> {
  const store = await db.store.findUnique({ where: { id: authorizedStoreId } });
  if (!store) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
  }
  if (store.status === "SUSPENDED") {
    throw new AppError(
      403,
      "STORE_SUSPENDED",
      "Suspended stores cannot be published. Contact SELVANTA support.",
    );
  }

  // Ensure settings and theme rows exist before publishing.
  await getAuthorizedStoreSettings(db, authorizedStoreId);
  await getAuthorizedStoreTheme(db, authorizedStoreId);

  const published = await db.store.update({
    where: { id: authorizedStoreId },
    data: { status: "ACTIVE" },
  });

  return serializeStore(published);
}

export async function unpublishAuthorizedStore(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<Store> {
  const store = await db.store.findUnique({ where: { id: authorizedStoreId } });
  if (!store) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store not found.");
  }
  if (store.status === "SUSPENDED") {
    throw new AppError(403, "STORE_SUSPENDED", "Suspended stores cannot change status.");
  }

  const updated = await db.store.update({
    where: { id: authorizedStoreId },
    data: { status: "DRAFT" },
  });

  return serializeStore(updated);
}
