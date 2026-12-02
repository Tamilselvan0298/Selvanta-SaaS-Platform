import type { PrismaClient } from "@prisma/client";
import { Router, type RequestHandler } from "express";
import type { RazorpayReconciliationDeps } from "../integrations/razorpay/index.js";
import {
  createMediaStorageAdapter,
  type MediaStorageAdapter,
} from "../integrations/storage/index.js";
import { createAdminRouter } from "./admin/admin.routes.js";
import { createAuthRouter } from "./auth/auth.routes.js";
import {
  createStorefrontRouter,
  type StorefrontPaymentDeps,
} from "./carts/storefront-cart.routes.js";
import {
  createInternalJobsRouter,
  type InternalJobsRouterOptions,
} from "./jobs/internal-jobs.routes.js";
import { createMediaRouter } from "./media/media.routes.js";
import type { RefundServiceDeps } from "./payments/refunds.service.js";
import { createWebhooksRouter } from "./payments/webhooks.routes.js";
import { createPublicRouter } from "./public/public.routes.js";
import { createStoresRouter } from "./stores/stores.routes.js";
import type { SubscriptionServiceDeps } from "./subscriptions/subscriptions.service.js";
import { createThemesRouter } from "./themes/themes.routes.js";

export interface V1RouterOptions {
  storefrontPaymentDeps?: StorefrontPaymentDeps;
  razorpayWebhookSecret?: string;
  uploadsRootDir?: string;
  mediaStorage?: MediaStorageAdapter;
  subscriptionDeps?: SubscriptionServiceDeps;
  refundDeps?: RefundServiceDeps;
  paymentModeOverrides?: { serverRazorpayKeyId?: string | null; nodeEnv?: string };
  platformAdminEmails?: string[];
  reconciliationDeps?: RazorpayReconciliationDeps;
  internalJobsOptions?: InternalJobsRouterOptions;
}

export function createV1Router(
  db: PrismaClient,
  authenticate: RequestHandler,
  options: V1RouterOptions = {},
): Router {
  const router = Router();
  const mediaStorage =
    options.mediaStorage ?? createMediaStorageAdapter({ uploadsRootDir: options.uploadsRootDir });

  router.use("/auth", createAuthRouter(db, authenticate));
  router.use(
    "/stores",
    createStoresRouter(db, authenticate, {
      uploadsRootDir: options.uploadsRootDir,
      mediaStorage,
      subscriptionDeps: options.subscriptionDeps,
      refundDeps: options.refundDeps,
      paymentModeOverrides: options.paymentModeOverrides,
    }),
  );
  router.use("/themes", createThemesRouter(db, authenticate));
  router.use("/public", createPublicRouter(db, options.subscriptionDeps));
  router.use("/storefront", createStorefrontRouter(db, options.storefrontPaymentDeps));
  router.use(
    "/webhooks",
    createWebhooksRouter(db, options.razorpayWebhookSecret, options.subscriptionDeps),
  );
  router.use(
    "/admin",
    createAdminRouter(db, authenticate, options.platformAdminEmails, options.reconciliationDeps),
  );
  router.use("/media", createMediaRouter(mediaStorage));
  router.use("/internal/jobs", createInternalJobsRouter(db, options.internalJobsOptions));

  return router;
}
