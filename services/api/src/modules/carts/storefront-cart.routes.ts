import type { PrismaClient } from "@prisma/client";
import {
  addCartItemSchema,
  checkoutOrderSchema,
  updateCartItemSchema,
  uuidSchema,
  verifyRazorpayPaymentSchema,
  type AddCartItemInput,
  type CheckoutOrderInput,
  type UpdateCartItemInput,
  type VerifyRazorpayPaymentInput,
} from "@selvanta/validation";
import { Router } from "express";
import { z } from "zod";
import {
  sendStoreContactInquiryEmail,
  sendTransactionalEmail,
  type EmailSender,
} from "../../integrations/email/index.js";
import type {
  RazorpayOrderCreator,
  RazorpayOrderFetcher,
} from "../../integrations/razorpay/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { validateBody } from "../../middleware/validate.js";
import {
  resolveStoreContactContext,
  verifyStorefrontRazorpayPayment,
} from "../payments/payments.service.js";
import { getStorefrontHostHeader } from "../public/public.routes.js";
import { resolvePublishedStoreByHostname } from "../public/public.service.js";
import {
  addItemToStorefrontCart,
  checkoutStorefrontCart,
  createStorefrontCart,
  getStorefrontCart,
  removeStorefrontCartItem,
  updateStorefrontCartItem,
} from "./storefront-cart.service.js";

const contactStoreSchema = z.object({
  senderName: z.string().trim().min(2).max(120),
  senderEmail: z.string().trim().email().max(160),
  senderPhone: z.string().trim().max(24).optional(),
  message: z.string().trim().min(5).max(2000),
});

export interface StorefrontPaymentDeps {
  createRazorpayOrder?: RazorpayOrderCreator;
  fetchRazorpayOrdersByReceipt?: RazorpayOrderFetcher;
  razorpayKeySecret?: string;
  emailSender?: EmailSender;
  reservationTtlMs?: number;
  checkoutLeaseTtlMs?: number;
  checkoutHeartbeatIntervalMs?: number;
  serverRazorpayKeyId?: string | null;
  nodeEnv?: string;
}

export function createStorefrontRouter(db: PrismaClient, deps: StorefrontPaymentDeps = {}): Router {
  const router = Router();

  router.post("/cart", async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const cart = await createStorefrontCart(db, resolved.storeId);
      res.status(201).json({ success: true, data: cart });
    } catch (error) {
      next(error);
    }
  });

  router.get("/cart/:id", async (req, res, next) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        throw new AppError(400, "INVALID_CART_ID", "Cart ID must be a valid UUID.");
      }
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const cart = await getStorefrontCart(db, resolved.storeId, parsedId.data);
      res.status(200).json({ success: true, data: cart });
    } catch (error) {
      next(error);
    }
  });

  router.post("/cart/:id/items", validateBody(addCartItemSchema), async (req, res, next) => {
    try {
      const parsedId = uuidSchema.safeParse(req.params.id);
      if (!parsedId.success) {
        throw new AppError(400, "INVALID_CART_ID", "Cart ID must be a valid UUID.");
      }
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const body = req.body as AddCartItemInput;
      const cart = await addItemToStorefrontCart(
        db,
        resolved.storeId,
        parsedId.data,
        body.variantId,
        body.quantity,
      );
      res.status(200).json({ success: true, data: cart });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/cart/:id/items/:itemId",
    validateBody(updateCartItemSchema),
    async (req, res, next) => {
      try {
        const parsedCartId = uuidSchema.safeParse(req.params.id);
        const parsedItemId = uuidSchema.safeParse(req.params.itemId);
        if (!parsedCartId.success || !parsedItemId.success) {
          throw new AppError(400, "INVALID_ID", "Cart and item IDs must be valid UUIDs.");
        }
        const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
        const body = req.body as UpdateCartItemInput;
        const cart = await updateStorefrontCartItem(
          db,
          resolved.storeId,
          parsedCartId.data,
          parsedItemId.data,
          body.quantity,
        );
        res.status(200).json({ success: true, data: cart });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete("/cart/:id/items/:itemId", async (req, res, next) => {
    try {
      const parsedCartId = uuidSchema.safeParse(req.params.id);
      const parsedItemId = uuidSchema.safeParse(req.params.itemId);
      if (!parsedCartId.success || !parsedItemId.success) {
        throw new AppError(400, "INVALID_ID", "Cart and item IDs must be valid UUIDs.");
      }
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const cart = await removeStorefrontCartItem(
        db,
        resolved.storeId,
        parsedCartId.data,
        parsedItemId.data,
      );
      res.status(200).json({ success: true, data: cart });
    } catch (error) {
      next(error);
    }
  });

  router.post("/checkout", validateBody(checkoutOrderSchema), async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const idempotencyKey =
        typeof req.headers["idempotency-key"] === "string"
          ? req.headers["idempotency-key"]
          : undefined;
      const { result, replayed } = await checkoutStorefrontCart(
        db,
        resolved.storeId,
        req.body as CheckoutOrderInput,
        {
          idempotencyKey,
          createRazorpayOrder: deps.createRazorpayOrder,
          fetchRazorpayOrdersByReceipt: deps.fetchRazorpayOrdersByReceipt,
          emailSender: deps.emailSender,
          reservationTtlMs: deps.reservationTtlMs,
          leaseTtlMs: deps.checkoutLeaseTtlMs,
          heartbeatIntervalMs: deps.checkoutHeartbeatIntervalMs,
          serverRazorpayKeyId: deps.serverRazorpayKeyId,
          nodeEnv: deps.nodeEnv,
        },
      );
      if (replayed) {
        res.setHeader("Idempotency-Replayed", "true");
      }
      res.status(replayed ? 200 : 201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/payments/:id/verify",
    validateBody(verifyRazorpayPaymentSchema),
    async (req, res, next) => {
      try {
        const parsedId = uuidSchema.safeParse(req.params.id);
        if (!parsedId.success) {
          throw new AppError(400, "INVALID_PAYMENT_ID", "Payment ID must be a valid UUID.");
        }
        const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
        const verified = await verifyStorefrontRazorpayPayment(
          db,
          resolved.storeId,
          parsedId.data,
          req.body as VerifyRazorpayPaymentInput,
          deps.razorpayKeySecret,
          deps.emailSender,
        );
        res.status(200).json({ success: true, data: verified });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/contact", validateBody(contactStoreSchema), async (req, res, next) => {
    try {
      const resolved = await resolvePublishedStoreByHostname(db, getStorefrontHostHeader(req));
      const body = req.body as z.infer<typeof contactStoreSchema>;
      const storeCtx = await resolveStoreContactContext(db, resolved.storeId);
      if (!storeCtx.supportEmail) {
        throw new AppError(
          422,
          "STORE_CONTACT_NOT_SET",
          "This store has not configured a contact email yet.",
        );
      }
      const delivery = await sendStoreContactInquiryEmail(
        {
          storeName: storeCtx.storeName,
          storeSupportEmail: storeCtx.supportEmail,
          senderName: body.senderName,
          senderEmail: body.senderEmail,
          senderPhone: body.senderPhone,
          message: body.message,
        },
        deps.emailSender ?? sendTransactionalEmail,
      );
      res.status(200).json({
        success: true,
        data: {
          sent: delivery.sent,
          provider: delivery.provider,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
