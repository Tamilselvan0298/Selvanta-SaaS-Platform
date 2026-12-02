import type { Order as PrismaOrder, OrderItem, PrismaClient } from "@prisma/client";
import type { Order, OrderStatus } from "@selvanta/shared-types";
import { AppError } from "../../middleware/error-handler.js";
import { paiseToJson } from "../../utils/money.js";

export type OrderWithItems = PrismaOrder & { items: OrderItem[] };

export function serializeOrder(order: OrderWithItems): Order {
  return {
    id: order.id,
    storeId: order.storeId,
    customerId: order.customerId,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    customerEmail: order.customerEmail,
    shippingAddressLine1: order.shippingAddressLine1,
    shippingAddressLine2: order.shippingAddressLine2,
    shippingCity: order.shippingCity,
    shippingState: order.shippingState,
    shippingPostalCode: order.shippingPostalCode,
    subtotalPaise: paiseToJson(order.subtotal),
    shippingPaise: paiseToJson(order.shipping),
    discountPaise: paiseToJson(order.discount),
    totalPaise: paiseToJson(order.total),
    currency: order.currency,
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantTitle: item.variantTitle,
      unitPricePaise: paiseToJson(item.unitPrice),
      quantity: item.quantity,
      lineTotalPaise: paiseToJson(item.lineTotal),
    })),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

export async function listStoreOrders(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<Order[]> {
  const orders = await db.order.findMany({
    where: { storeId: authorizedStoreId },
    include: { items: true },
    orderBy: { createdAt: "desc" },
  });
  return orders.map(serializeOrder);
}

export async function getStoreOrder(
  db: PrismaClient,
  authorizedStoreId: string,
  orderId: string,
): Promise<Order> {
  const order = await db.order.findFirst({
    where: { id: orderId, storeId: authorizedStoreId },
    include: { items: true },
  });
  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
  }
  return serializeOrder(order);
}

export async function updateStoreOrderStatus(
  db: PrismaClient,
  authorizedStoreId: string,
  orderId: string,
  status: OrderStatus,
): Promise<Order> {
  const existing = await db.order.findFirst({
    where: { id: orderId, storeId: authorizedStoreId },
  });
  if (!existing) {
    throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
  }

  const updated = await db.order.update({
    where: { id: existing.id },
    data: { status },
    include: { items: true },
  });
  return serializeOrder(updated);
}
