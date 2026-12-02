import type { Order as PrismaOrder, OrderItem, PrismaClient } from "@prisma/client";
import type { Order, OrderStatus } from "@selvanta/shared-types";
import { AppError } from "../../middleware/error-handler.js";
import { paiseToJson } from "../../utils/money.js";
import { withSerializableRetry } from "../inventory/reservations.service.js";

export type OrderWithItems = PrismaOrder & { items: OrderItem[] };

/**
 * Valid merchant-driven order state machine transitions.
 * Note: PENDING_PAYMENT -> CONFIRMED is intentionally NOT allowed via manual status update;
 * online orders confirm strictly through verified payment capture.
 */
export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, ReadonlySet<OrderStatus>> = {
  PENDING_PAYMENT: new Set(["CANCELLED"]),
  CONFIRMED: new Set(["PROCESSING", "PACKED", "SHIPPED", "CANCELLED"]),
  PROCESSING: new Set(["PACKED", "SHIPPED", "CANCELLED"]),
  PACKED: new Set(["SHIPPED", "CANCELLED"]),
  SHIPPED: new Set(["DELIVERED"]),
  DELIVERED: new Set(["RETURN_REQUESTED"]),
  RETURN_REQUESTED: new Set(["RETURNED", "DELIVERED"]),
  RETURNED: new Set(["REFUNDED"]),
  CANCELLED: new Set([]),
  REFUNDED: new Set([]),
};

export function isValidOrderStatusTransition(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true;
  return ALLOWED_ORDER_TRANSITIONS[from].has(to);
}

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

/**
 * Transactional order state machine with canonical lock order:
 *   Level 3 (orders FOR UPDATE)
 *   -> Level 4 (payments ORDER BY id ASC FOR UPDATE)
 *   -> Level 5 (inventories ORDER BY id ASC FOR UPDATE)
 *   -> Level 6 (inventory_reservations ORDER BY id ASC FOR UPDATE)
 *
 * Guarantees:
 * - Strict state transition validation (rejects invalid jumps with 409 INVALID_ORDER_STATUS_TRANSITION)
 * - Idempotent repeated calls for same status (zero duplicate stock restoration or reservation release)
 * - Cancelling PENDING_PAYMENT releases all ACTIVE inventory reservations and decrements inventories.reserved
 *   while preserving payment provider_order_state (never weakening reconciliation holds)
 * - Cancelling CONFIRMED / PROCESSING / PACKED restores inventories.quantity atomically EXACTLY ONCE
 *   guarded by immutable orders.stock_restored_at
 */
export async function updateStoreOrderStatus(
  db: PrismaClient,
  authorizedStoreId: string,
  orderId: string,
  targetStatus: OrderStatus,
  expectedStatus: OrderStatus,
  note?: string,
): Promise<Order> {
  const now = new Date();
  const cleanNote = note?.trim() ? note.trim().slice(0, 500) : null;

  const updated = await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Level 3: lock order row
      const lockedOrders = await tx.$queryRaw<
        Array<{
          id: string;
          status: OrderStatus;
          payment_method: string;
          stock_restored_at: Date | null;
        }>
      >`
        SELECT
          "id",
          "status"::text AS "status",
          "payment_method"::text AS "payment_method",
          "stock_restored_at"
        FROM "orders"
        WHERE "id" = ${orderId}::uuid
          AND "store_id" = ${authorizedStoreId}::uuid
        FOR UPDATE
      `;

      const lockedOrder = lockedOrders[0];
      if (!lockedOrder) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
      }

      const currentStatus = lockedOrder.status;

      // Optimistic concurrency guard under Level 3 lock: prevents stale transitions (e.g.
      // stale PENDING_PAYMENT cancel arriving after payment.captured already confirmed the order).
      if (currentStatus !== expectedStatus) {
        throw new AppError(
          409,
          "ORDER_STATUS_CONFLICT",
          `Order status changed concurrently (expected ${expectedStatus}, actual ${currentStatus}). Refresh the order before retrying.`,
        );
      }

      // Idempotent no-op when already in target status (and caller expected it)
      if (currentStatus === targetStatus) {
        return tx.order.findUniqueOrThrow({
          where: { id: lockedOrder.id },
          include: { items: true },
        });
      }

      if (!isValidOrderStatusTransition(currentStatus, targetStatus)) {
        throw new AppError(
          409,
          "INVALID_ORDER_STATUS_TRANSITION",
          `Order cannot transition from ${currentStatus} to ${targetStatus}.`,
        );
      }

      // Non-cancellation transitions
      if (targetStatus !== "CANCELLED") {
        return tx.order.update({
          where: { id: lockedOrder.id },
          data: { status: targetStatus },
          include: { items: true },
        });
      }

      // --- Transactional Cancellation Path ---
      // Level 4: lock all payments for this order in deterministic id ASC order
      const lockedPayments = await tx.$queryRaw<
        Array<{ id: string; provider: string; status: string }>
      >`
        SELECT "id", "provider"::text AS "provider", "status"::text AS "status"
        FROM "payments"
        WHERE "order_id" = ${lockedOrder.id}::uuid
          AND "store_id" = ${authorizedStoreId}::uuid
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      const orderItems = await tx.orderItem.findMany({
        where: { orderId: lockedOrder.id },
        select: { variantId: true, quantity: true },
      });

      // Discover all affected inventory IDs (from order items AND any ACTIVE reservations)
      const variantIds = Array.from(
        new Set(orderItems.map((i) => i.variantId).filter((v): v is string => Boolean(v))),
      );

      const invRowsByVariant =
        variantIds.length > 0
          ? await tx.$queryRaw<Array<{ id: string; variant_id: string }>>`
              SELECT "id", "variant_id"
              FROM "inventories"
              WHERE "variant_id" = ANY(${variantIds}::uuid[])
            `
          : [];

      const activeResInvRows = await tx.$queryRaw<Array<{ inventory_id: string }>>`
        SELECT DISTINCT "inventory_id"
        FROM "inventory_reservations"
        WHERE "order_id" = ${lockedOrder.id}::uuid
          AND "store_id" = ${authorizedStoreId}::uuid
          AND "status" = 'ACTIVE'
      `;

      const allInvIds = Array.from(
        new Set([
          ...invRowsByVariant.map((r) => r.id),
          ...activeResInvRows.map((r) => r.inventory_id),
        ]),
      ).sort();

      // Level 5: lock affected inventories in deterministic id ASC order
      if (allInvIds.length > 0) {
        await tx.$queryRaw`
          SELECT "id"
          FROM "inventories"
          WHERE "id" = ANY(${allInvIds}::uuid[])
          ORDER BY "id" ASC
          FOR UPDATE
        `;
      }

      // Level 6: lock all reservations for this order in deterministic id ASC order
      const lockedReservations = await tx.$queryRaw<
        Array<{ id: string; inventory_id: string; quantity: number; status: string }>
      >`
        SELECT "id", "inventory_id", "quantity", "status"::text AS "status"
        FROM "inventory_reservations"
        WHERE "order_id" = ${lockedOrder.id}::uuid
          AND "store_id" = ${authorizedStoreId}::uuid
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      if (currentStatus === "PENDING_PAYMENT") {
        // Safety guard: never cancel as unpaid if payment was already captured
        if (lockedPayments.some((p) => p.status === "CAPTURED")) {
          throw new AppError(
            409,
            "ORDER_ALREADY_PAID",
            "Order payment is already captured; refresh order status before cancelling.",
          );
        }

        // Release all ACTIVE reservations and decrement inventories.reserved atomically
        const activeRes = lockedReservations.filter((r) => r.status === "ACTIVE");
        if (activeRes.length > 0) {
          const activeResIds = activeRes.map((r) => r.id);
          await tx.$executeRaw`
            UPDATE "inventory_reservations"
            SET "status" = 'RELEASED'::"InventoryReservationStatus",
                "released_at" = (${now}::timestamptz AT TIME ZONE 'UTC'),
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ANY(${activeResIds}::uuid[])
              AND "status" = 'ACTIVE'
          `;

          const releaseByInv = new Map<string, number>();
          for (const r of activeRes) {
            releaseByInv.set(
              r.inventory_id,
              (releaseByInv.get(r.inventory_id) ?? 0) + Number(r.quantity),
            );
          }

          for (const invId of Array.from(releaseByInv.keys()).sort()) {
            const qty = releaseByInv.get(invId) ?? 0;
            if (qty <= 0) continue;
            await tx.$executeRaw`
              UPDATE "inventories"
              SET "reserved" = "reserved" - ${qty},
                  "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
              WHERE "id" = ${invId}::uuid
            `;
          }
        }

        // Fail unpaid payments while preserving provider_order_state intact (reconciliation holds preserved!)
        await tx.$executeRaw`
          UPDATE "payments"
          SET "status" = 'FAILED'::"PaymentStatus",
              "failure_reason" = COALESCE("failure_reason", ${cleanNote ?? "ORDER_CANCELLED_BY_MERCHANT"}),
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "order_id" = ${lockedOrder.id}::uuid
            AND "store_id" = ${authorizedStoreId}::uuid
            AND "status" IN ('CREATED', 'AUTHORIZED')
        `;

        await tx.$executeRaw`
          UPDATE "orders"
          SET "status" = 'CANCELLED'::"OrderStatus",
              "cancelled_at" = COALESCE("cancelled_at", (${now}::timestamptz AT TIME ZONE 'UTC')),
              "cancellation_reason" = COALESCE("cancellation_reason", ${cleanNote}),
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${lockedOrder.id}::uuid
        `;

        return tx.order.findUniqueOrThrow({
          where: { id: lockedOrder.id },
          include: { items: true },
        });
      }

      // CONFIRMED / PROCESSING / PACKED cancellation -> restore deducted stock EXACTLY ONCE
      let restoredStockNow = false;
      if (lockedOrder.stock_restored_at === null) {
        const invIdByVariant = new Map(invRowsByVariant.map((r) => [r.variant_id, r.id]));
        const restoreByInv = new Map<string, number>();

        for (const item of orderItems) {
          if (!item.variantId || item.quantity <= 0) continue;
          const invId = invIdByVariant.get(item.variantId);
          if (!invId) continue;
          restoreByInv.set(invId, (restoreByInv.get(invId) ?? 0) + item.quantity);
        }

        for (const invId of Array.from(restoreByInv.keys()).sort()) {
          const qty = restoreByInv.get(invId) ?? 0;
          if (qty <= 0) continue;
          await tx.$executeRaw`
            UPDATE "inventories"
            SET "quantity" = "quantity" + ${qty},
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ${invId}::uuid
          `;
        }
        restoredStockNow = true;
      }

      // Fail unpaid COD payment records; keep captured ONLINE payments as CAPTURED for tracked refund initiation
      if (lockedOrder.payment_method === "COD") {
        await tx.$executeRaw`
          UPDATE "payments"
          SET "status" = 'FAILED'::"PaymentStatus",
              "failure_reason" = COALESCE("failure_reason", ${cleanNote ?? "ORDER_CANCELLED"}),
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "order_id" = ${lockedOrder.id}::uuid
            AND "store_id" = ${authorizedStoreId}::uuid
            AND "status" IN ('CREATED', 'AUTHORIZED')
        `;
      }

      await tx.$executeRaw`
        UPDATE "orders"
        SET "status" = 'CANCELLED'::"OrderStatus",
            "cancelled_at" = COALESCE("cancelled_at", (${now}::timestamptz AT TIME ZONE 'UTC')),
            "cancellation_reason" = COALESCE("cancellation_reason", ${cleanNote}),
            "stock_restored_at" = CASE
              WHEN ${restoredStockNow} AND "stock_restored_at" IS NULL
                THEN (${now}::timestamptz AT TIME ZONE 'UTC')
              ELSE "stock_restored_at"
            END,
            "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
        WHERE "id" = ${lockedOrder.id}::uuid
      `;

      return tx.order.findUniqueOrThrow({
        where: { id: lockedOrder.id },
        include: { items: true },
      });
    }),
  );

  return serializeOrder(updated);
}
