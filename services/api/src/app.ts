import type { PrismaClient } from "@prisma/client";
import { API_PREFIX, PLATFORM_NAME } from "@selvanta/configuration";
import type { HealthCheckResponse } from "@selvanta/shared-types";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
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
  trustProxyHops?: number;
  rateLimitStore?: RateLimitStore;
  paymentOptions?: V1RouterOptions;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const db = options.db ?? prisma;
  const authenticate = createAuthenticateMiddleware(options.verifyIdToken);
  const shouldRateLimit = options.enableRateLimit ?? env.NODE_ENV !== "test";
  // Safe trust proxy configuration: defaults to 0 locally so arbitrary X-Forwarded-For headers
  // are never trusted. Never use `trust proxy = true`. Set TRUST_PROXY_HOPS=1 ONLY after
  // verifying single-hop Cloud Run ingress in production.
  const trustProxyHops = options.trustProxyHops ?? env.TRUST_PROXY_HOPS;
  app.set("trust proxy", trustProxyHops);

  const allowedOrigins = new Set([
    env.APP_URL,
    env.MERCHANT_APP_URL,
    env.ADMIN_APP_URL,
    env.STOREFRONT_URL,
  ]);

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        if (
          env.NODE_ENV !== "production" &&
          /^http:\/\/[a-z0-9-]+\.localhost(?::\d+)?$/.test(origin)
        ) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    }),
  );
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

  if (shouldRateLimit) {
    const rateLimitStore = options.rateLimitStore ?? new InMemoryRateLimitStore();

    // Stricter route-specific rate limiters for sensitive / high-cost endpoints
    app.use(
      `${API_PREFIX}/auth`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 30,
        keyPrefix: "auth",
        store: rateLimitStore,
      }),
    );
    app.use(
      `${API_PREFIX}/public/subscriptions`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 15,
        keyPrefix: "pub-sub",
        store: rateLimitStore,
      }),
    );
    app.use(
      `${API_PREFIX}/storefront/checkout`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 30,
        keyPrefix: "sf-checkout",
        store: rateLimitStore,
      }),
    );
    app.use(
      `${API_PREFIX}/storefront/payments`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 30,
        keyPrefix: "sf-pay",
        store: rateLimitStore,
      }),
    );
    app.use(
      `${API_PREFIX}/storefront/contact`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 10,
        keyPrefix: "sf-contact",
        store: rateLimitStore,
      }),
    );
    app.use(
      `${API_PREFIX}/stores/:id/uploads`,
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        maxRequests: 40,
        keyPrefix: "uploads",
        store: rateLimitStore,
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
      }),
    );
  }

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

  app.use(API_PREFIX, createV1Router(db, authenticate, options.paymentOptions));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
