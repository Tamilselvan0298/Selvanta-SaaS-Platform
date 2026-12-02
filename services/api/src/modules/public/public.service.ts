import type { PrismaClient } from "@prisma/client";
import type { Category, Product, PublicStoreSummary } from "@selvanta/shared-types";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/error-handler.js";
import { serializeCategory } from "../categories/categories.service.js";
import { getExpiredActiveReservedMap } from "../inventory/reservations.service.js";
import { serializeProduct } from "../products/products.service.js";
import { serializeStoreSettings } from "../stores/stores.service.js";
import { serializeStoreTheme } from "../themes/themes.service.js";

const PLATFORM_SUBDOMAIN_SUFFIXES = [".selvanta.in", ".selvanta.local", ".localhost"];

export function normalizeRequestHostname(rawHost: string | undefined): string {
  if (!rawHost) return "";
  const firstHost = rawHost.split(",")[0] ?? rawHost;
  const hostWithoutPort = firstHost.split(":")[0] ?? firstHost;
  return hostWithoutPort.trim().toLowerCase();
}

function extractPlatformSubdomainSlug(hostname: string): string | null {
  for (const suffix of PLATFORM_SUBDOMAIN_SUFFIXES) {
    if (hostname.endsWith(suffix)) {
      const prefix = hostname.slice(0, -suffix.length);
      if (prefix && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(prefix)) {
        return prefix;
      }
    }
  }
  return null;
}

/**
 * Resolves a published (`ACTIVE`) store strictly from the validated request hostname.
 * Never accepts arbitrary client-supplied store IDs.
 */
export async function resolvePublishedStoreByHostname(
  db: PrismaClient,
  rawHostname: string | undefined,
): Promise<{
  storeId: string;
  summary: PublicStoreSummary;
}> {
  const hostname = normalizeRequestHostname(rawHostname);
  if (!hostname) {
    throw new AppError(400, "MISSING_HOST", "Store hostname header is required.");
  }

  let store = null;

  // 1. Exact verified domain match in store_domains
  const domainRecord = await db.storeDomain.findFirst({
    where: { hostname, isVerified: true },
    include: {
      store: {
        include: {
          settings: true,
          theme: { include: { theme: true } },
        },
      },
    },
  });

  if (domainRecord?.store) {
    store = domainRecord.store;
  }

  // 2. Built-in platform subdomain lookup (<slug>.selvanta.in / <slug>.localhost)
  if (!store) {
    const slug = extractPlatformSubdomainSlug(hostname);
    if (slug) {
      store = await db.store.findUnique({
        where: { slug },
        include: {
          settings: true,
          theme: { include: { theme: true } },
        },
      });
    }
  }

  // 3. In local development only, bare localhost resolves the single published store if unambiguous
  if (
    !store &&
    env.NODE_ENV === "development" &&
    (hostname === "localhost" || hostname === "127.0.0.1")
  ) {
    const activeStores = await db.store.findMany({
      where: { status: "ACTIVE" },
      include: {
        settings: true,
        theme: { include: { theme: true } },
      },
      orderBy: { createdAt: "asc" },
      take: 2,
    });
    if (activeStores.length === 1 && activeStores[0]) {
      store = activeStores[0];
    }
  }

  if (!store || store.status !== "ACTIVE") {
    throw new AppError(404, "STORE_NOT_FOUND", "No published store found for this hostname.");
  }

  return {
    storeId: store.id,
    summary: {
      id: store.id,
      name: store.name,
      slug: store.slug,
      currency: store.currency,
      timezone: store.timezone,
      hostname,
      settings: store.settings ? serializeStoreSettings(store.settings) : null,
      theme: store.theme ? serializeStoreTheme(store.theme) : null,
    },
  };
}

export async function listPublicCategories(db: PrismaClient, storeId: string): Promise<Category[]> {
  const categories = await db.category.findMany({
    where: { storeId },
    include: {
      _count: {
        select: {
          products: {
            where: { status: "ACTIVE" },
          },
        },
      },
    },
    orderBy: { name: "asc" },
  });
  return categories.map(serializeCategory);
}

export interface PublicProductFilter {
  categorySlug?: string;
  query?: string;
  sort?: "newest" | "price_asc" | "price_desc";
}

export async function listPublicProducts(
  db: PrismaClient,
  storeId: string,
  filter: PublicProductFilter = {},
): Promise<Product[]> {
  const orderBy =
    filter.sort === "price_asc"
      ? ({ price: "asc" } as const)
      : filter.sort === "price_desc"
        ? ({ price: "desc" } as const)
        : ({ createdAt: "desc" } as const);

  const products = await db.product.findMany({
    where: {
      storeId,
      status: "ACTIVE",
      ...(filter.categorySlug
        ? { category: { slug: filter.categorySlug.trim().toLowerCase() } }
        : {}),
      ...(filter.query
        ? {
            OR: [
              { name: { contains: filter.query.trim(), mode: "insensitive" } },
              { description: { contains: filter.query.trim(), mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      category: true,
      images: { orderBy: { sortOrder: "asc" } },
      variants: {
        include: { inventory: true },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy,
  });

  const inventoryIds = products.flatMap((p) =>
    p.variants.map((v) => v.inventory?.id).filter((id): id is string => Boolean(id)),
  );
  const expiredReservedMap = await getExpiredActiveReservedMap(db, inventoryIds);

  return products.map((product) => serializeProduct(product, expiredReservedMap));
}

export async function getPublicProductBySlug(
  db: PrismaClient,
  storeId: string,
  slug: string,
): Promise<Product> {
  const product = await db.product.findFirst({
    where: {
      storeId,
      slug: slug.trim().toLowerCase(),
      status: "ACTIVE",
    },
    include: {
      category: true,
      images: { orderBy: { sortOrder: "asc" } },
      variants: {
        include: { inventory: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!product) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
  }

  const inventoryIds = product.variants
    .map((v) => v.inventory?.id)
    .filter((id): id is string => Boolean(id));
  const expiredReservedMap = await getExpiredActiveReservedMap(db, inventoryIds);

  return serializeProduct(product, expiredReservedMap);
}

export async function listDevPublishedStores(
  db: PrismaClient,
): Promise<Array<{ name: string; slug: string }>> {
  const stores = await db.store.findMany({
    where: { status: "ACTIVE" },
    select: { name: true, slug: true },
    orderBy: { createdAt: "asc" },
  });
  return stores;
}
