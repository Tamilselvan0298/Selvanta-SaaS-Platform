import type { PrismaClient } from "@prisma/client";
import {
  createCategorySchema,
  createProductSchema,
  createStoreSchema,
  createStoreUpgradeCheckoutSchema,
  initiatePaymentRefundSchema,
  updateCategorySchema,
  updateOrderStatusSchema,
  updateProductSchema,
  updateStorePaymentMethodsSchema,
  updateStoreSchema,
  updateStoreSettingsSchema,
  updateStoreThemeSchema,
  uuidSchema,
  verifySubscriptionPaymentSchema,
  type CreateCategoryInput,
  type CreateProductInput,
  type CreateStoreInput,
  type CreateStoreUpgradeCheckoutInput,
  type InitiatePaymentRefundInput,
  type UpdateCategoryInput,
  type UpdateOrderStatusInput,
  type UpdateProductInput,
  type UpdateStoreInput,
  type UpdateStorePaymentMethodsInput,
  type UpdateStoreSettingsInput,
  type UpdateStoreThemeInput,
  type VerifySubscriptionPaymentInput,
} from "@selvanta/validation";
import express, { Router, type RequestHandler } from "express";
import { env } from "../../config/env.js";
import {
  createMediaStorageAdapter,
  MAX_IMAGE_UPLOAD_BYTES,
  sanitizeUploadPurpose,
  type MediaStorageAdapter,
} from "../../integrations/storage/index.js";
import { AppError } from "../../middleware/error-handler.js";
import {
  createRequireDbUser,
  createRequireStoreRole,
  type TenantRequest,
} from "../../middleware/tenant.js";
import { validateBody } from "../../middleware/validate.js";
import {
  createStoreCategory,
  deleteStoreCategory,
  listStoreCategories,
  updateStoreCategory,
} from "../categories/categories.service.js";
import {
  getStoreOrder,
  listStoreOrders,
  updateStoreOrderStatus,
} from "../orders/orders.service.js";
import { getStorePaymentMethods, updateStorePaymentMethods } from "../payments/payments.service.js";
import {
  initiateStorePaymentRefund,
  listStoreOrderRefunds,
  type RefundServiceDeps,
} from "../payments/refunds.service.js";
import {
  createStoreSubscriptionUpgradeCheckout,
  getStoreSubscriptionSummary,
  verifyStoreSubscriptionUpgrade,
  type SubscriptionServiceDeps,
} from "../subscriptions/subscriptions.service.js";
import {
  archiveStoreProduct,
  createStoreProduct,
  getStoreProduct,
  listStoreProducts,
  updateStoreProduct,
} from "../products/products.service.js";
import {
  createStoreForOwner,
  getAuthorizedStore,
  getAuthorizedStoreSettings,
  getAuthorizedStoreTheme,
  listAccessibleStores,
  publishAuthorizedStore,
  unpublishAuthorizedStore,
  updateAuthorizedStore,
  updateAuthorizedStoreSettings,
  updateAuthorizedStoreTheme,
} from "./stores.service.js";

export interface StoresRouterOptions {
  uploadsRootDir?: string;
  mediaStorage?: MediaStorageAdapter;
  subscriptionDeps?: SubscriptionServiceDeps;
  refundDeps?: RefundServiceDeps;
  paymentModeOverrides?: { serverRazorpayKeyId?: string | null; nodeEnv?: string };
}

export function createStoresRouter(
  db: PrismaClient,
  authenticate: RequestHandler,
  options: StoresRouterOptions = {},
): Router {
  const router = Router();
  const requireDbUser = createRequireDbUser(db);

  router.get("/", authenticate, requireDbUser, async (req: TenantRequest, res, next) => {
    try {
      const stores = await listAccessibleStores(db, req.dbUser!.id);
      res.status(200).json({
        success: true,
        data: stores,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/",
    authenticate,
    requireDbUser,
    validateBody(createStoreSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await createStoreForOwner(db, req.dbUser!.id, req.body as CreateStoreInput);
        res.status(201).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await getAuthorizedStore(db, req.tenant!.storeId, req.tenant!.role);
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(updateStoreSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await updateAuthorizedStore(
          db,
          req.tenant!.storeId,
          req.body as UpdateStoreInput,
        );
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/settings",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const settings = await getAuthorizedStoreSettings(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: settings,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/settings",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(updateStoreSettingsSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const settings = await updateAuthorizedStoreSettings(
          db,
          req.tenant!.storeId,
          req.body as UpdateStoreSettingsInput,
        );
        res.status(200).json({
          success: true,
          data: settings,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/theme",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const theme = await getAuthorizedStoreTheme(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: theme,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/theme",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(updateStoreThemeSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const theme = await updateAuthorizedStoreTheme(
          db,
          req.tenant!.storeId,
          req.body as UpdateStoreThemeInput,
        );
        res.status(200).json({
          success: true,
          data: theme,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/publish",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await publishAuthorizedStore(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/unpublish",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    async (req: TenantRequest, res, next) => {
      try {
        const store = await unpublishAuthorizedStore(db, req.tenant!.storeId);
        res.status(200).json({
          success: true,
          data: store,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  // Categories (tenant-scoped)
  router.get(
    "/:id/categories",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const categories = await listStoreCategories(db, req.tenant!.storeId);
        res.status(200).json({ success: true, data: categories });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/categories",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    validateBody(createCategorySchema),
    async (req: TenantRequest, res, next) => {
      try {
        const category = await createStoreCategory(
          db,
          req.tenant!.storeId,
          req.body as CreateCategoryInput,
        );
        res.status(201).json({ success: true, data: category });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/categories/:categoryId",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    validateBody(updateCategorySchema),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.categoryId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_CATEGORY_ID", "Category ID must be a valid UUID.");
        }
        const category = await updateStoreCategory(
          db,
          req.tenant!.storeId,
          parsedId.data,
          req.body as UpdateCategoryInput,
        );
        res.status(200).json({ success: true, data: category });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/:id/categories/:categoryId",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.categoryId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_CATEGORY_ID", "Category ID must be a valid UUID.");
        }
        await deleteStoreCategory(db, req.tenant!.storeId, parsedId.data);
        res.status(200).json({ success: true, data: { deleted: true } });
      } catch (error) {
        next(error);
      }
    },
  );

  // Products & Inventory (tenant-scoped)
  router.get(
    "/:id/products",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const products = await listStoreProducts(db, req.tenant!.storeId);
        res.status(200).json({ success: true, data: products });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/products",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    validateBody(createProductSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const product = await createStoreProduct(
          db,
          req.tenant!.storeId,
          req.body as CreateProductInput,
        );
        res.status(201).json({ success: true, data: product });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/products/:productId",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.productId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_PRODUCT_ID", "Product ID must be a valid UUID.");
        }
        const product = await getStoreProduct(db, req.tenant!.storeId, parsedId.data);
        res.status(200).json({ success: true, data: product });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/products/:productId",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    validateBody(updateProductSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.productId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_PRODUCT_ID", "Product ID must be a valid UUID.");
        }
        const product = await updateStoreProduct(
          db,
          req.tenant!.storeId,
          parsedId.data,
          req.body as UpdateProductInput,
        );
        res.status(200).json({ success: true, data: product });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/:id/products/:productId",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.productId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_PRODUCT_ID", "Product ID must be a valid UUID.");
        }
        const archived = await archiveStoreProduct(db, req.tenant!.storeId, parsedId.data);
        res.status(200).json({ success: true, data: archived });
      } catch (error) {
        next(error);
      }
    },
  );

  // Orders (tenant-scoped)
  router.get(
    "/:id/orders",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const orders = await listStoreOrders(db, req.tenant!.storeId);
        res.status(200).json({ success: true, data: orders });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/orders/:orderId",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.orderId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_ORDER_ID", "Order ID must be a valid UUID.");
        }
        const order = await getStoreOrder(db, req.tenant!.storeId, parsedId.data);
        res.status(200).json({ success: true, data: order });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/orders/:orderId/status",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    validateBody(updateOrderStatusSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.orderId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_ORDER_ID", "Order ID must be a valid UUID.");
        }
        const body = req.body as UpdateOrderStatusInput;
        const order = await updateStoreOrderStatus(
          db,
          req.tenant!.storeId,
          parsedId.data,
          body.status,
          body.expectedStatus,
          body.note,
        );
        res.status(200).json({ success: true, data: order });
      } catch (error) {
        next(error);
      }
    },
  );

  // Order Refunds (tenant-scoped, idempotent, integer paise)
  router.get(
    "/:id/orders/:orderId/refunds",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.orderId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_ORDER_ID", "Order ID must be a valid UUID.");
        }
        const refunds = await listStoreOrderRefunds(db, req.tenant!.storeId, parsedId.data);
        res.status(200).json({ success: true, data: refunds });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/orders/:orderId/refunds",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    validateBody(initiatePaymentRefundSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.orderId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_ORDER_ID", "Order ID must be a valid UUID.");
        }
        const idempotencyKey =
          typeof req.headers["idempotency-key"] === "string"
            ? req.headers["idempotency-key"]
            : undefined;
        const { refund, replayed } = await initiateStorePaymentRefund(
          db,
          req.tenant!.storeId,
          parsedId.data,
          req.body as InitiatePaymentRefundInput,
          {
            idempotencyKey,
            actorUserId: req.dbUser?.id,
            deps: options.refundDeps,
          },
        );
        if (replayed) {
          res.setHeader("Idempotency-Replayed", "true");
        }
        res.status(replayed ? 200 : 201).json({ success: true, data: refund });
      } catch (error) {
        next(error);
      }
    },
  );

  // Payment Methods configuration (tenant-scoped)
  router.get(
    "/:id/payment-methods",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const config = await getStorePaymentMethods(db, req.tenant!.storeId);
        res.status(200).json({ success: true, data: config });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/payment-methods",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(updateStorePaymentMethodsSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const config = await updateStorePaymentMethods(
          db,
          req.tenant!.storeId,
          req.body as UpdateStorePaymentMethodsInput,
          options.paymentModeOverrides,
        );
        res.status(200).json({ success: true, data: config });
      } catch (error) {
        next(error);
      }
    },
  );

  // Media Uploads (tenant-scoped, magic-byte + MIME/extension verified, GCS in prod / local in dev)
  const mediaStorage =
    options.mediaStorage ?? createMediaStorageAdapter({ uploadsRootDir: options.uploadsRootDir });

  router.post(
    "/:id/uploads",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    express.raw({
      type: ["image/jpeg", "image/png", "image/webp", "image/avif", "application/octet-stream"],
      limit: MAX_IMAGE_UPLOAD_BYTES,
    }),
    async (req: TenantRequest, res, next) => {
      try {
        const purpose = sanitizeUploadPurpose(req.header("x-upload-purpose"));
        const configuredBase = env.MEDIA_PUBLIC_BASE_URL?.trim();
        const forwardedProto = req.header("x-forwarded-proto")?.split(",")[0]?.trim();
        const protocol = forwardedProto || req.protocol || "http";
        const host = req.header("host") ?? "localhost:8080";
        const publicBaseUrl = configuredBase || `${protocol}://${host}`;
        const asset = await mediaStorage.upload({
          storeId: req.tenant!.storeId,
          buffer: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
          purpose,
          publicBaseUrl,
          claimedContentType: req.header("content-type"),
          originalFilename: req.header("x-upload-filename"),
        });
        res.status(201).json({ success: true, data: asset });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/:id/uploads/:filename",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER"]),
    async (req: TenantRequest, res, next) => {
      try {
        const filename = String(req.params.filename ?? "");
        const deleted = await mediaStorage.deleteObject(req.tenant!.storeId, filename);
        if (!deleted) {
          throw new AppError(404, "MEDIA_NOT_FOUND", "Media asset was not found.");
        }
        res.status(200).json({ success: true, data: { deleted: true, filename } });
      } catch (error) {
        next(error);
      }
    },
  );

  // Store Subscription & Plan Upgrades (tenant-scoped)
  router.get(
    "/:id/subscription",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN", "MANAGER", "STAFF"]),
    async (req: TenantRequest, res, next) => {
      try {
        const summary = await getStoreSubscriptionSummary(db, req.tenant!.storeId);
        res.status(200).json({ success: true, data: summary });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/subscription/upgrade",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(createStoreUpgradeCheckoutSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const session = await createStoreSubscriptionUpgradeCheckout(
          db,
          req.tenant!.storeId,
          req.body as CreateStoreUpgradeCheckoutInput,
          options.subscriptionDeps,
        );
        res.status(201).json({ success: true, data: session });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/subscription/upgrade/:checkoutId/verify",
    authenticate,
    requireDbUser,
    createRequireStoreRole(db, ["OWNER", "ADMIN"]),
    validateBody(verifySubscriptionPaymentSchema),
    async (req: TenantRequest, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.checkoutId);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_CHECKOUT_ID", "Checkout ID must be a valid UUID.");
        }
        const summary = await verifyStoreSubscriptionUpgrade(
          db,
          req.tenant!.storeId,
          parsedId.data,
          req.body as VerifySubscriptionPaymentInput,
          options.subscriptionDeps,
        );
        res.status(200).json({ success: true, data: summary });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
