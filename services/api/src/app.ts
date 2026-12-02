import type { PrismaClient } from "@prisma/client";
import { API_PREFIX, PLATFORM_NAME } from "@selvanta/configuration";
import type { HealthCheckResponse } from "@selvanta/shared-types";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { createTenantAwareCorsOptions, type TenantCorsOptions } from "./config/cors.js";
import { env, isDatabaseConfigured, isFirebaseAuthConfigured } from "./config/env.js";
import { logger } from "./config/logger.js";
import { prisma } from "./config/prisma.js";
import { resolveUploadsRootDir } from "./integrations/storage/local-storage.js";
import { createAuthenticateMiddleware, type TokenVerifier } from "./middleware/authenticate.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFoundHandler } from "./middleware/not-found.js";
import {
  createRateLimiter,
  InMemoryRateLimitStore,
  type RateLimitStore,
} from "./middleware/rate-limit.js";
import { createV1Router, type V1RouterOptions } from "./modules/index.js";
import type { RawBodyRequest } from "./modules/payments/webhooks.routes.js";

export interface CreateAppOptions {
  db?: PrismaClient;
  verifyIdToken?: TokenVerifier;
  enableRateLimit?: boolean;
  failClosedRateLimit?: boolean;
  trustProxyHops?: number;
  rateLimitStore?: RateLimitStore;
  corsOptions?: TenantCorsOptions;
  isDraining?: () => boolean;
  paymentOptions?: V1RouterOptions;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const db = options.db ?? prisma;
  const authenticate = createAuthenticateMiddleware(options.verifyIdToken);
  const shouldRateLimit = options.enableRateLimit ?? env.NODE_ENV !== "test";
  const failClosedRateLimit = options.failClosedRateLimit ?? env.NODE_ENV === "production";
  const isDraining = options.isDraining ?? (() => false);

  // Safe trust proxy configuration: defaults to 0 locally so arbitrary X-Forwarded-For headers
  // are never trusted. Never use `trust proxy = true`. Set TRUST_PROXY_HOPS=1 for Cloud Run ingress.
  const trustProxyHops = options.trustProxyHops ?? env.TRUST_PROXY_HOPS;
  app.set("trust proxy", trustProxyHops);

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors(createTenantAwareCorsOptions(db, options.corsOptions)));
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    }),
  );

  if (env.NODE_ENV !== "test") {
    app.use(pinoHttp({ logger }));
  }

  const rateLimitStore = shouldRateLimit
    ? (options.rateLimitStore ?? new InMemoryRateLimitStore())
    : options.rateLimitStore;

  // Liveness endpoint: fast process-alive probe (zero DB dependency)
  app.get("/health", (_req, res) => {
    const payload: HealthCheckResponse = {
      status: "ok",
      service: `${PLATFORM_NAME.toLowerCase()}-api`,
      version: "0.1.0",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      database: isDatabaseConfigured() ? "configured" : "unconfigured",
      firebaseAuth: isFirebaseAuthConfigured() ? "configured" : "unconfigured",
    };
    res.status(200).json(payload);
  });

  // Readiness endpoint: verifies DB connectivity, rate-limit store health, and non-draining state
  app.get("/ready", async (_req, res) => {
    if (isDraining()) {
      res.status(503).json({
        status: "draining",
        service: `${PLATFORM_NAME.toLowerCase()}-api`,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    let dbHealthy = false;
    try {
      await db.$queryRaw`SELECT 1`;
      dbHealthy = true;
    } catch {
      dbHealthy = false;
    }

    let rateLimitHealthy = true;
    if (rateLimitStore?.healthCheck) {
      try {
        rateLimitHealthy = await rateLimitStore.healthCheck();
      } catch {
        rateLimitHealthy = false;
      }
    }

    const ready = dbHealthy && rateLimitHealthy;
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      service: `${PLATFORM_NAME.toLowerCase()}-api`,
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      checks: {
        database: dbHealthy ? "ok" : "error",
        rateLimitStore: rateLimitHealthy ? "ok" : "error",
      },
    });
  });

  if (shouldRateLimit && rateLimitStore) {
    // Stricter route-specific rate limiters for sensitive / high-cost / financial endpoints
    app.use(
      `${API_PREFIX}/auth`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 30,
        keyPrefix: "auth",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/public/subscriptions`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 15,
        keyPrefix: "pub-sub",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/storefront/checkout`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 30,
        keyPrefix: "sf-checkout",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/storefront/payments`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 30,
        keyPrefix: "sf-pay",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/storefront/contact`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 10,
        keyPrefix: "sf-contact",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/stores/:id/orders/:orderId/refunds`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 30,
        keyPrefix: "refunds",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/stores/:id/uploads`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 40,
        keyPrefix: "uploads",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/webhooks`,
      createRateLimiter({
        windowMs: 60 * 1000,
        maxRequests: 120,
        keyPrefix: "webhooks",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
    app.use(
      `${API_PREFIX}/internal/jobs`,
      createRateLimiter({
        windowMs: 60 * 1000,
        maxRequests: 60,
        keyPrefix: "internal-jobs",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );

    // Baseline API rate limiter
    app.use(
      API_PREFIX,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 300,
        keyPrefix: "api",
        store: rateLimitStore,
        failClosed: failClosedRateLimit,
      }),
    );
  }

  // Retain local static /uploads serving in development/test only (production uses private GCS via /api/v1/media)
  if (env.NODE_ENV !== "production") {
    const uploadsRoot = resolveUploadsRootDir(options.paymentOptions?.uploadsRootDir);
    app.use(
      "/uploads",
      (_req, res, next) => {
        res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
        res.setHeader("X-Content-Type-Options", "nosniff");
        next();
      },
      express.static(uploadsRoot, {
        immutable: true,
        maxAge: "365d",
        fallthrough: true,
      }),
    );
  }

  app.use(API_PREFIX, createV1Router(db, authenticate, options.paymentOptions));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
