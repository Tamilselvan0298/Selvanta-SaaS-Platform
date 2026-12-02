import type { PrismaClient } from "@prisma/client";
import { Router, type RequestHandler } from "express";
import { createAdminRouter } from "./admin/admin.routes.js";
import { createAuthRouter } from "./auth/auth.routes.js";
import {
  createStorefrontRouter,
  type StorefrontPaymentDeps,
} from "./carts/storefront-cart.routes.js";
import { createWebhooksRouter } from "./payments/webhooks.routes.js";
import { createPublicRouter } from "./public/public.routes.js";
import { createStoresRouter } from "./stores/stores.routes.js";
import type { SubscriptionServiceDeps } from "./subscriptions/subscriptions.service.js";
import { createThemesRouter } from "./themes/themes.routes.js";

export interface V1RouterOptions {
  storefrontPaymentDeps?: StorefrontPaymentDeps;
  razorpayWebhookSecret?: string;
  uploadsRootDir?: string;
  subscriptionDeps?: SubscriptionServiceDeps;
  platformAdminEmails?: string[];
}

export function createV1Router(
  db: PrismaClient,
  authenticate: RequestHandler,
  options: V1RouterOptions = {},
): Router {
  const router = Router();

  router.use("/auth", createAuthRouter(db, authenticate));
  router.use(
    "/stores",
    createStoresRouter(db, authenticate, {
      uploadsRootDir: options.uploadsRootDir,
      subscriptionDeps: options.subscriptionDeps,
    }),
  );
  router.use("/themes", createThemesRouter(db, authenticate));
  router.use("/public", createPublicRouter(db, options.subscriptionDeps));
  router.use("/storefront", createStorefrontRouter(db, options.storefrontPaymentDeps));
  router.use("/webhooks", createWebhooksRouter(db, options.razorpayWebhookSecret));
  router.use("/admin", createAdminRouter(db, authenticate, options.platformAdminEmails));

  return router;
}
