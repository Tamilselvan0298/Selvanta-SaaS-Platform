import { Prisma, type PrismaClient } from "@prisma/client";
import { logger } from "../../config/logger.js";

export const DEFAULT_RESERVATION_TTL_MS = 15 * 60 * 1000;

const RETRYABLE_PG_CODES = new Set(["40P01", "40001"]);

function isRetryableTransactionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2034") {
      return true;
    }
    const metaCode = (error.meta as { code?: unknown } | undefined)?.code;
    if (typeof metaCode === "string" && RETRYABLE_PG_CODES.has(metaCode)) {
      return true;
    }
  }
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && RETRYABLE_PG_CODES.has(code)) {
      return true;
    }
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Retries a transactional operation on PostgreSQL transient concurrency errors
 * (40P01 deadlock_detected, 40001 serialization_failure, Prisma P2034) with jittered backoff.
 */
export async function withSerializableRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 3,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isRetryableTransactionError(error) || attempt >= maxAttempts) {
        throw error;
      }
      const jitterMs = 25 + Math.floor(Math.random() * 75) * attempt;
      await sleep(jitterMs);
    }
  }
  throw lastError;
}

/**
 * Read-time storefront accuracy helper: computes the sum of expired-but-unreaped ACTIVE
 * reservations per inventory_id so public product/cart availability updates immediately
 * once expires_at passes (even before background sweep runs).
 */
export async function getExpiredActiveReservedMap(
  db: PrismaClient,
  inventoryIds: string[],
  now: Date = new Date(),
): Promise<Map<string, number>> {
  const uniqueIds = Array.from(new Set(inventoryIds.filter(Boolean)));
  const result = new Map<string, number>();
  if (uniqueIds.length === 0) {
    return result;
  }

  const rows = await db.$queryRaw<Array<{ inventory_id: string; expired_qty: number }>>`
    SELECT "inventory_id", COALESCE(SUM("quantity"), 0)::int AS "expired_qty"
    FROM "inventory_reservations"
    WHERE "inventory_id" = ANY(${uniqueIds}::uuid[])
      AND "status" = 'ACTIVE'
      AND "expires_at" <= (${now}::timestamptz AT TIME ZONE 'UTC')
    GROUP BY "inventory_id"
  `;

  for (const row of rows) {
    result.set(row.inventory_id, Number(row.expired_qty));
  }
  return result;
}

export interface ReapExpiredOrdersResult {
  reapedReservations: number;
  cancelledOrders: number;
}

/**
 * Reaps expired ACTIVE inventory reservations strictly in canonical lock order:
 *   Level 3: orders (ORDER BY id ASC FOR UPDATE SKIP LOCKED)
 *   Level 4: payments (ORDER BY id ASC FOR UPDATE)
 *   Level 5: inventories (ORDER BY id ASC FOR UPDATE)
 *   Level 6: inventory_reservations (ORDER BY id ASC FOR UPDATE)
 *
 * Always runs in its own transaction BEFORE Checkout acquires Level 2/5 locks,
 * eliminating lock-order inversion deadlocks.
 */
export async function reapExpiredOrders(
  db: PrismaClient,
  candidateOrderIds: string[],
  now: Date = new Date(),
): Promise<ReapExpiredOrdersResult> {
  const sortedOrderIds = Array.from(new Set(candidateOrderIds.filter(Boolean))).sort();
  if (sortedOrderIds.length === 0) {
    return { reapedReservations: 0, cancelledOrders: 0 };
  }

  return withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Level 3: lock candidate orders in deterministic id ASC order, skipping orders busy in capture/cancel
      const lockedOrders = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "orders"
        WHERE "id" = ANY(${sortedOrderIds}::uuid[])
        ORDER BY "id" ASC
        FOR UPDATE SKIP LOCKED
      `;

      if (lockedOrders.length === 0) {
        return { reapedReservations: 0, cancelledOrders: 0 };
      }

      const lockedOrderIds = lockedOrders.map((o) => o.id);

      // Level 4: lock associated payments in deterministic id ASC order
      const lockedPayments = await tx.$queryRaw<
        Array<{ id: string; order_id: string; status: string }>
      >`
        SELECT "id", "order_id", "status"::text AS "status"
        FROM "payments"
        WHERE "order_id" = ANY(${lockedOrderIds}::uuid[])
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      // Discover affected inventories for these locked orders and lock at Level 5 (ORDER BY id ASC)
      const invIdRows = await tx.$queryRaw<Array<{ inventory_id: string }>>`
        SELECT DISTINCT "inventory_id"
        FROM "inventory_reservations"
        WHERE "order_id" = ANY(${lockedOrderIds}::uuid[])
          AND "status" = 'ACTIVE'
          AND "expires_at" <= (${now}::timestamptz AT TIME ZONE 'UTC')
        ORDER BY "inventory_id" ASC
      `;

      if (invIdRows.length === 0) {
        return { reapedReservations: 0, cancelledOrders: 0 };
      }

      const sortedInvIds = invIdRows.map((r) => r.inventory_id);

      await tx.$queryRaw`
        SELECT "id"
        FROM "inventories"
        WHERE "id" = ANY(${sortedInvIds}::uuid[])
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      // Level 6: lock expired ACTIVE reservations in deterministic id ASC order
      const expiredReservations = await tx.$queryRaw<
        Array<{ id: string; order_id: string; inventory_id: string; quantity: number }>
      >`
        SELECT "id", "order_id", "inventory_id", "quantity"
        FROM "inventory_reservations"
        WHERE "order_id" = ANY(${lockedOrderIds}::uuid[])
          AND "status" = 'ACTIVE'
          AND "expires_at" <= (${now}::timestamptz AT TIME ZONE 'UTC')
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      if (expiredReservations.length === 0) {
        return { reapedReservations: 0, cancelledOrders: 0 };
      }

      const expiredResIds = expiredReservations.map((r) => r.id);
      const releaseByInventory = new Map<string, number>();
      const touchedOrderIds = new Set<string>();

      for (const res of expiredReservations) {
        releaseByInventory.set(
          res.inventory_id,
          (releaseByInventory.get(res.inventory_id) ?? 0) + Number(res.quantity),
        );
        touchedOrderIds.add(res.order_id);
      }

      // Transition expired ACTIVE reservations -> EXPIRED (terminal)
      await tx.$executeRaw`
        UPDATE "inventory_reservations"
        SET "status" = 'EXPIRED',
            "released_at" = (${now}::timestamptz AT TIME ZONE 'UTC'),
            "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
        WHERE "id" = ANY(${expiredResIds}::uuid[])
          AND "status" = 'ACTIVE'
      `;

      // Decrement inventories.reserved in deterministic inventory_id ASC order
      for (const invId of sortedInvIds) {
        const decrementQty = releaseByInventory.get(invId) ?? 0;
        if (decrementQty <= 0) continue;
        await tx.$executeRaw`
          UPDATE "inventories"
          SET "reserved" = "reserved" - ${decrementQty},
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${invId}::uuid
        `;
      }

      // Check which touched orders still have any remaining ACTIVE reservations
      const remainingActiveRows = await tx.$queryRaw<Array<{ order_id: string }>>`
        SELECT DISTINCT "order_id"
        FROM "inventory_reservations"
        WHERE "order_id" = ANY(${Array.from(touchedOrderIds)}::uuid[])
          AND "status" = 'ACTIVE'
      `;
      const ordersWithRemainingActive = new Set(remainingActiveRows.map((r) => r.order_id));

      const orderStatusById = new Map(lockedOrders.map((o) => [o.id, o.status]));
      const paymentsByOrderId = new Map<string, Array<{ id: string; status: string }>>();
      for (const p of lockedPayments) {
        const list = paymentsByOrderId.get(p.order_id) ?? [];
        list.push({ id: p.id, status: p.status });
        paymentsByOrderId.set(p.order_id, list);
      }

      let cancelledOrders = 0;
      for (const orderId of touchedOrderIds) {
        if (ordersWithRemainingActive.has(orderId)) continue;
        if (orderStatusById.get(orderId) !== "PENDING_PAYMENT") continue;

        const orderPayments = paymentsByOrderId.get(orderId) ?? [];
        const hasCapturedPayment = orderPayments.some((p) => p.status === "CAPTURED");
        if (hasCapturedPayment) continue;

        await tx.$executeRaw`
          UPDATE "orders"
          SET "status" = 'CANCELLED',
              "cancelled_at" = COALESCE("cancelled_at", (${now}::timestamptz AT TIME ZONE 'UTC')),
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${orderId}::uuid
            AND "status" = 'PENDING_PAYMENT'
        `;

        // Fail unpaid payments while preserving provider_order_state (e.g. REQUESTED_UNKNOWN stays intact!)
        await tx.$executeRaw`
          UPDATE "payments"
          SET "status" = 'FAILED',
              "failure_reason" = COALESCE("failure_reason", 'RESERVATION_EXPIRED'),
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "order_id" = ${orderId}::uuid
            AND "status" IN ('CREATED', 'AUTHORIZED')
        `;

        cancelledOrders += 1;
      }

      return {
        reapedReservations: expiredReservations.length,
        cancelledOrders,
      };
    }),
  );
}

/**
 * Lock-free discovery of expired orders touching target inventory IDs, followed by
 * canonical-lock-order reaping in its own separate transaction.
 */
export async function reapExpiredReservationsForInventories(
  db: PrismaClient,
  inventoryIds: string[],
  now: Date = new Date(),
): Promise<ReapExpiredOrdersResult> {
  const uniqueInvIds = Array.from(new Set(inventoryIds.filter(Boolean)));
  if (uniqueInvIds.length === 0) {
    return { reapedReservations: 0, cancelledOrders: 0 };
  }

  const orderRows = await db.$queryRaw<Array<{ order_id: string }>>`
    SELECT DISTINCT "order_id"
    FROM "inventory_reservations"
    WHERE "inventory_id" = ANY(${uniqueInvIds}::uuid[])
      AND "status" = 'ACTIVE'
      AND "expires_at" <= (${now}::timestamptz AT TIME ZONE 'UTC')
    ORDER BY "order_id" ASC
  `;

  if (orderRows.length === 0) {
    return { reapedReservations: 0, cancelledOrders: 0 };
  }

  return reapExpiredOrders(
    db,
    orderRows.map((r) => r.order_id),
    now,
  );
}

/**
 * Multi-instance-safe background sweep of expired ACTIVE reservations.
 */
export async function sweepExpiredInventoryReservations(
  db: PrismaClient,
  limit = 50,
  now: Date = new Date(),
): Promise<ReapExpiredOrdersResult> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const orderRows = await db.$queryRaw<Array<{ order_id: string }>>`
    SELECT DISTINCT "order_id"
    FROM "inventory_reservations"
    WHERE "status" = 'ACTIVE'
      AND "expires_at" <= (${now}::timestamptz AT TIME ZONE 'UTC')
    ORDER BY "order_id" ASC
    LIMIT ${safeLimit}
  `;

  if (orderRows.length === 0) {
    return { reapedReservations: 0, cancelledOrders: 0 };
  }

  return reapExpiredOrders(
    db,
    orderRows.map((r) => r.order_id),
    now,
  );
}

export function startReservationExpirySweeper(
  db: PrismaClient,
  intervalMs = 60_000,
): NodeJS.Timeout {
  const timer = setInterval(() => {
    void sweepExpiredInventoryReservations(db)
      .then((res) => {
        if (res.reapedReservations > 0) {
          logger.info(res, "Expired inventory reservations reaped");
        }
      })
      .catch((error: unknown) => {
        logger.error({ err: error }, "Failed to sweep expired inventory reservations");
      });
  }, intervalMs);
  timer.unref();
  return timer;
}
