import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { CartView, Order } from "@selvanta/shared-types";
import type { CheckoutOrderInput } from "@selvanta/validation";
import { AppError } from "../../middleware/error-handler.js";
import { paiseToJson } from "../../utils/money.js";
import { serializeOrder } from "../orders/orders.service.js";

const CART_INCLUDE = {
  store: { select: { currency: true } },
  items: {
    include: {
      variant: {
        include: {
          inventory: true,
          product: {
            include: {
              images: { orderBy: { sortOrder: "asc" as const }, take: 1 },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" as const },
  },
};

async function loadSerializedCart(
  db: PrismaClient,
  storeId: string,
  cartId: string,
): Promise<CartView> {
  const cart = await db.cart.findFirst({
    where: { id: cartId, storeId },
    include: CART_INCLUDE,
  });

  if (!cart) {
    throw new AppError(404, "CART_NOT_FOUND", "Shopping cart not found for this store.");
  }

  let subtotal = 0n;
  let itemCount = 0;

  const items = cart.items.map((item) => {
    const unitPrice = item.variant.price;
    const lineTotal = unitPrice * BigInt(item.quantity);
    subtotal += lineTotal;
    itemCount += item.quantity;

    const quantity = item.variant.inventory?.quantity ?? 0;
    const reserved = item.variant.inventory?.reserved ?? 0;
    const availableStock = Math.max(0, quantity - reserved);

    return {
      id: item.id,
      variantId: item.variantId,
      productId: item.variant.productId,
      productName: item.variant.product.name,
      productSlug: item.variant.product.slug,
      variantTitle: item.variant.title,
      imageUrl: item.variant.product.images[0]?.url ?? null,
      unitPricePaise: paiseToJson(unitPrice),
      quantity: item.quantity,
      lineTotalPaise: paiseToJson(lineTotal),
      availableStock,
    };
  });

  return {
    id: cart.id,
    storeId: cart.storeId,
    items,
    itemCount,
    subtotalPaise: paiseToJson(subtotal),
    currency: cart.store.currency,
  };
}

export async function createStorefrontCart(db: PrismaClient, storeId: string): Promise<CartView> {
  const cart = await db.cart.create({
    data: { storeId },
  });
  return loadSerializedCart(db, storeId, cart.id);
}

export async function getStorefrontCart(
  db: PrismaClient,
  storeId: string,
  cartId: string,
): Promise<CartView> {
  return loadSerializedCart(db, storeId, cartId);
}

export async function addItemToStorefrontCart(
  db: PrismaClient,
  storeId: string,
  cartId: string,
  variantId: string,
  quantity: number,
): Promise<CartView> {
  const cart = await db.cart.findFirst({ where: { id: cartId, storeId } });
  if (!cart) {
    throw new AppError(404, "CART_NOT_FOUND", "Shopping cart not found for this store.");
  }

  const variant = await db.productVariant.findFirst({
    where: {
      id: variantId,
      product: { storeId, status: "ACTIVE" },
    },
    include: { inventory: true },
  });

  if (!variant) {
    throw new AppError(404, "VARIANT_NOT_FOUND", "Product variant is unavailable in this store.");
  }

  const existingItem = await db.cartItem.findUnique({
    where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } },
  });
  const nextQuantity = (existingItem?.quantity ?? 0) + quantity;
  const available = Math.max(
    0,
    (variant.inventory?.quantity ?? 0) - (variant.inventory?.reserved ?? 0),
  );

  if (nextQuantity > available) {
    throw new AppError(
      409,
      "INSUFFICIENT_STOCK",
      `Only ${available} unit(s) currently available in stock.`,
    );
  }

  await db.cartItem.upsert({
    where: { cartId_variantId: { cartId: cart.id, variantId: variant.id } },
    update: { quantity: nextQuantity },
    create: { cartId: cart.id, variantId: variant.id, quantity },
  });

  return loadSerializedCart(db, storeId, cart.id);
}

export async function updateStorefrontCartItem(
  db: PrismaClient,
  storeId: string,
  cartId: string,
  itemId: string,
  quantity: number,
): Promise<CartView> {
  const item = await db.cartItem.findFirst({
    where: { id: itemId, cart: { id: cartId, storeId } },
    include: { variant: { include: { inventory: true } } },
  });
  if (!item) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found.");
  }

  const available = Math.max(
    0,
    (item.variant.inventory?.quantity ?? 0) - (item.variant.inventory?.reserved ?? 0),
  );
  if (quantity > available) {
    throw new AppError(
      409,
      "INSUFFICIENT_STOCK",
      `Only ${available} unit(s) currently available in stock.`,
    );
  }

  await db.cartItem.update({ where: { id: item.id }, data: { quantity } });
  return loadSerializedCart(db, storeId, cartId);
}

export async function removeStorefrontCartItem(
  db: PrismaClient,
  storeId: string,
  cartId: string,
  itemId: string,
): Promise<CartView> {
  const item = await db.cartItem.findFirst({
    where: { id: itemId, cart: { id: cartId, storeId } },
  });
  if (!item) {
    throw new AppError(404, "CART_ITEM_NOT_FOUND", "Cart item not found.");
  }
  await db.cartItem.delete({ where: { id: item.id } });
  return loadSerializedCart(db, storeId, cartId);
}

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `SLV-${datePart}-${suffix}`;
}

/**
 * Atomically converts a storefront cart into a confirmed Cash-on-Delivery (COD) order,
 * verifying and decrementing inventory inside a PostgreSQL transaction.
 */
export async function checkoutStorefrontCart(
  db: PrismaClient,
  storeId: string,
  input: CheckoutOrderInput,
): Promise<Order> {
  const createdOrder = await db.$transaction(async (tx) => {
    const cart = await tx.cart.findFirst({
      where: { id: input.cartId, storeId },
      include: CART_INCLUDE,
    });

    if (!cart) {
      throw new AppError(404, "CART_NOT_FOUND", "Shopping cart not found for this store.");
    }

    if (cart.items.length === 0) {
      throw new AppError(400, "EMPTY_CART", "Your cart is empty.");
    }

    let subtotal = 0n;
    const orderItemsData: Array<{
      productId: string;
      variantId: string;
      productName: string;
      variantTitle: string;
      unitPrice: bigint;
      quantity: number;
      lineTotal: bigint;
    }> = [];

    for (const item of cart.items) {
      if (item.variant.product.status !== "ACTIVE") {
        throw new AppError(
          409,
          "PRODUCT_UNAVAILABLE",
          `Product "${item.variant.product.name}" is no longer available.`,
        );
      }

      const inv = item.variant.inventory;
      const available = Math.max(0, (inv?.quantity ?? 0) - (inv?.reserved ?? 0));
      if (!inv || item.quantity > available) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient stock for "${item.variant.product.name}". Only ${available} left.`,
        );
      }

      // Atomic conditional stock decrement to prevent overselling under concurrency
      const updatedInv = await tx.inventory.updateMany({
        where: {
          id: inv.id,
          quantity: { gte: item.quantity },
        },
        data: {
          quantity: { decrement: item.quantity },
        },
      });

      if (updatedInv.count === 0) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient stock for "${item.variant.product.name}".`,
        );
      }

      const unitPrice = item.variant.price;
      const lineTotal = unitPrice * BigInt(item.quantity);
      subtotal += lineTotal;

      orderItemsData.push({
        productId: item.variant.productId,
        variantId: item.variantId,
        productName: item.variant.product.name,
        variantTitle: item.variant.title,
        unitPrice,
        quantity: item.quantity,
        lineTotal,
      });
    }

    // Find or create customer scoped strictly to this store
    let customer = await tx.customer.findFirst({
      where: { storeId, phone: input.customerPhone },
    });

    if (!customer) {
      customer = await tx.customer.create({
        data: {
          storeId,
          name: input.customerName,
          phone: input.customerPhone,
          email: input.customerEmail ?? null,
        },
      });
    }

    const order = await tx.order.create({
      data: {
        storeId,
        customerId: customer.id,
        orderNumber: generateOrderNumber(),
        status: "CONFIRMED",
        paymentMethod: input.paymentMethod,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerEmail: input.customerEmail ?? null,
        shippingAddressLine1: input.shippingAddressLine1,
        shippingAddressLine2: input.shippingAddressLine2 ?? null,
        shippingCity: input.shippingCity,
        shippingState: input.shippingState,
        shippingPostalCode: input.shippingPostalCode,
        subtotal,
        shipping: 0n,
        discount: 0n,
        total: subtotal,
        currency: cart.store.currency,
        items: {
          create: orderItemsData,
        },
      },
      include: { items: true },
    });

    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

    return order;
  });

  return serializeOrder(createdOrder);
}
