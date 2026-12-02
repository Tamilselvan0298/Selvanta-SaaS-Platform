import type { PrismaClient } from "@prisma/client";
import {
  createPublicSubscriptionCheckoutSchema,
  uuidSchema,
  verifySubscriptionPaymentSchema,
  type CreatePublicSubscriptionCheckoutInput,
  type VerifySubscriptionPaymentInput,
} from "@selvanta/validation";
import { Router, type Request } from "express";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/error-handler.js";
import { validateBody } from "../../middleware/validate.js";
import { getPublicPaymentMethods } from "../payments/payments.service.js";
import {
  createPublicSubscriptionCheckout,
  listActivePlans,
  verifyAndProvisionSubscriptionCheckout,
  type SubscriptionServiceDeps,
} from "../subscriptions/subscriptions.service.js";
import {
  getPublicProductBySlug,
  listDevPublishedStores,
  listPublicCategories,
  listPublicProducts,
  resolvePublishedStoreByHostname,
} from "./public.service.js";

export function getStorefrontHostHeader(req: Request): string | undefined {
  const forwarded = req.headers["x-forwarded-host"];
  if (typeof forwarded === "string" && forwarded.trim().length > 0) {
    return forwarded;
  }
  return req.headers.host;
}

export function createPublicRouter(
  db: PrismaClient,
  subscriptionDeps: SubscriptionServiceDeps = {},
): Router {
  const router = Router();

  // Public SaaS subscription plans & self-serve client onboarding checkout
  router.get("/plans", async (_req, res, next) => {
    try {
      const plans = await listActivePlans(db);
      res.status(200).json({ success: true, data: plans });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/subscriptions/checkout",
    validateBody(createPublicSubscriptionCheckoutSchema),
    async (req, res, next) => {
      try {
        const session = await createPublicSubscriptionCheckout(
          db,
          req.body as CreatePublicSubscriptionCheckoutInput,
          subscriptionDeps,
        );
        res.status(201).json({ success: true, data: session });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/subscriptions/checkout/:checkoutId/verify",
    validateBody(verifySubscriptionPaymentSchema),
    async (req, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.checkoutId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_CHECKOUT_ID", "Checkout ID must be a valid UUID.");
        }
        const result = await verifyAndProvisionSubscriptionCheckout(
          db,
          parsedId.data,
          req.body as VerifySubscriptionPaymentInput,
          subscriptionDeps,
        );
        res.status(200).json({ success: true, data: result });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/store", async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      res.status(200).json({ success: true, data: resolved.summary });
    } catch (error) {
      next(error);
    }
  });

  router.get("/store-config", async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      res.status(200).json({ success: true, data: resolved.summary });
    } catch (error) {
      next(error);
    }
  });

  router.get("/payment-methods", async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const methods = await getPublicPaymentMethods(db, resolved.storeId);
      res.status(200).json({ success: true, data: methods });
    } catch (error) {
      next(error);
    }
  });

  router.get("/categories", async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const categories = await listPublicCategories(db, resolved.storeId);
      res.status(200).json({ success: true, data: categories });
    } catch (error) {
      next(error);
    }
  });

  router.get("/products", async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const categorySlug = typeof req.query.category === "string" ? req.query.category : undefined;
      const query = typeof req.query.q === "string" ? req.query.q : undefined;
      const sortParam = req.query.sort;
      const sort =
        sortParam === "price_asc" || sortParam === "price_desc" || sortParam === "newest"
          ? sortParam
          : "newest";

      const products = await listPublicProducts(db, resolved.storeId, {
        categorySlug,
        query,
        sort,
      });
      res.status(200).json({ success: true, data: products });
    } catch (error) {
      next(error);
    }
  });

  router.get("/products/:slug", async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const product = await getPublicProductBySlug(db, resolved.storeId, req.params.slug ?? "");
      res.status(200).json({ success: true, data: product });
    } catch (error) {
      next(error);
    }
  });

  // Development-only directory so bare localhost:3001 can display links to local published stores
  router.get("/dev-stores", async (_req, res, next) => {
    try {
      if (env.NODE_ENV !== "development") {
        res.status(404).json({
          success: false,
          error: { code: "NOT_FOUND", message: "Not available outside development." },
        });
        return;
      }
      const stores = await listDevPublishedStores(db);
      res.status(200).json({ success: true, data: stores });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
