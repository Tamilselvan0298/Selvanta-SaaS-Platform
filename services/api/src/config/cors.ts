import type { PrismaClient } from "@prisma/client";
import type { CorsOptions } from "cors";
import { env } from "./env.js";

export interface TenantCorsOptions {
  nodeEnv?: string;
  staticAllowedOrigins?: string[];
  domainCacheTtlMs?: number;
}

interface CachedDomainCheck {
  allowed: boolean;
  expiresAt: number;
}

const LOCALHOST_TENANT_ORIGIN_PATTERN = /^http:\/\/[a-z0-9-]+\.localhost(?::\d+)?$/i;
const MAX_DOMAIN_CACHE_ENTRIES = 2_000;

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function buildStaticAllowedOrigins(extraOriginsRaw?: string): Set<string> {
  const origins = new Set<string>();
  const candidates = [
    env.APP_URL,
    env.MERCHANT_APP_URL,
    env.ADMIN_APP_URL,
    env.STOREFRONT_URL,
    ...(extraOriginsRaw ?? env.CORS_ALLOWED_ORIGINS ?? "").split(","),
  ];
  for (const item of candidates) {
    const normalized = normalizeOrigin(item);
    if (normalized) {
      origins.add(normalized);
    }
  }
  return origins;
}

/**
 * Creates a tenant-aware CORS configuration:
 * 1. Allows configured Merchant, Admin, Marketing, and Storefront origins.
 * 2. In development/test, allows `http://<slug>.localhost:<port>`.
 * 3. Validates storefront custom domains strictly over `https://` against verified `store_domains`
 *    belonging to ACTIVE stores (cached briefly with bounded capacity).
 * 4. Never reflects arbitrary origins, unverified domains, or suspended store domains.
 */
export function createTenantAwareCorsOptions(
  db: PrismaClient,
  options: TenantCorsOptions = {},
): CorsOptions {
  const nodeEnv = options.nodeEnv ?? env.NODE_ENV;
  const isLocalEnv = nodeEnv === "development" || nodeEnv === "test";
  const cacheTtlMs = Math.max(1_000, options.domainCacheTtlMs ?? 60_000);

  const staticAllowed = options.staticAllowedOrigins
    ? new Set(
        options.staticAllowedOrigins.map(normalizeOrigin).filter((v): v is string => Boolean(v)),
      )
    : buildStaticAllowedOrigins();

  const domainCache = new Map<string, CachedDomainCheck>();

  async function isApprovedStoreDomainOrigin(origin: string): Promise<boolean> {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return false;
    }

    // Custom storefront domains in staging/production MUST use HTTPS on default port
    if (parsed.protocol !== "https:") {
      return false;
    }
    if (parsed.port && parsed.port !== "443") {
      return false;
    }

    const hostname = parsed.hostname.toLowerCase();
    const now = Date.now();
    const cached = domainCache.get(hostname);
    if (cached && cached.expiresAt > now) {
      return cached.allowed;
    }

    let allowed = false;
    try {
      const domain = await db.storeDomain.findFirst({
        where: {
          hostname,
          isVerified: true,
          store: {
            status: "ACTIVE",
          },
        },
        select: { id: true },
      });
      allowed = Boolean(domain);
    } catch {
      allowed = false;
    }

    if (domainCache.size >= MAX_DOMAIN_CACHE_ENTRIES) {
      const oldest = domainCache.keys().next().value;
      if (oldest !== undefined) {
        domainCache.delete(oldest);
      }
    }
    domainCache.set(hostname, { allowed, expiresAt: now + cacheTtlMs });
    return allowed;
  }

  return {
    credentials: true,
    origin: (origin, callback) => {
      // Non-browser / same-origin server-to-server requests (webhooks, health, Next.js server proxy)
      if (!origin) {
        callback(null, true);
        return;
      }

      const normalized = normalizeOrigin(origin);
      if (!normalized) {
        callback(null, false);
        return;
      }

      if (staticAllowed.has(normalized)) {
        callback(null, true);
        return;
      }

      if (isLocalEnv && LOCALHOST_TENANT_ORIGIN_PATTERN.test(normalized)) {
        callback(null, true);
        return;
      }

      void isApprovedStoreDomainOrigin(normalized)
        .then((approved) => callback(null, approved))
        .catch(() => callback(null, false));
    },
  };
}
