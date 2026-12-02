import type { PrismaClient } from "@prisma/client";
import {
  addCartItemSchema,
  checkoutOrderSchema,
  updateCartItemSchema,
  uuidSchema,
  type AddCartItemInput,
  type CheckoutOrderInput,
  type UpdateCartItemInput,
} from "@selvanta/validation";
import { Router } from "express";
import { AppError } from "../../middleware/error-handler.js";
import { validateBody } from "../../middleware/validate.js";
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

export function createStorefrontRouter(db: PrismaClient): Router {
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
      const order = await checkoutStorefrontCart(
        db,
        resolved.storeId,
        req.body as CheckoutOrderInput,
      );
      res.status(201).json({ success: true, data: order });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
