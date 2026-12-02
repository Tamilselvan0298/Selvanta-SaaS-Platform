import type { Prisma, PrismaClient } from "@prisma/client";

export type CartCheckoutBlockReason =
  | "LATE_CAPTURE_DETECTED"
  | "PROVIDER_STATE_UNKNOWN"
  | "RECONCILIATION_REQUIRED"
  | "ACTIVE_CHECKOUT_EXISTS";

export interface CartCheckoutBlockRow {
  order_id: string;
  order_status: string;
  order_idempotency_key: string | null;
  payment_id: string;
  payment_provider: string;
  payment_status: string;
  provider_order_state: string;
  reconciliation_resolved_at: Date | null;
  late_capture_detected_at: Date | null;
  has_unexpired_active_reservation: boolean;
}

export interface CartCheckoutBlockEvaluation {
  blocked: boolean;
  hasUnresolvedReconciliation: boolean;
  hasActiveCheckout: boolean;
  reason: CartCheckoutBlockReason | null;
  blockingPaymentId: string | null;
  blockingOrderId: string | null;
  blockingIdempotencyKey: string | null;
  message: string | null;
}

const RECONCILIATION_HOLD_MESSAGE =
  "This checkout requires payment verification before another attempt can be made. Please do not make another payment until store support confirms your existing payment status.";

const LATE_CAPTURE_HOLD_MESSAGE =
  "A late payment capture was detected for a prior checkout on this cart. Further checkout attempts are blocked pending payment verification by support.";

const UNKNOWN_PROVIDER_HOLD_MESSAGE =
  "A previous online payment attempt on this cart has an unverified gateway state. Further checkout attempts are blocked until payment verification completes.";

const ACTIVE_CHECKOUT_MESSAGE =
  "An active online checkout is already pending payment for this cart. Please complete or wait for the existing checkout to finish before starting a new one.";

/**
 * Pure deterministic cart-checkout hold predicate shared across:
 *  1. Checkout transaction enforcement (after Level 2 cart -> Level 3 orders -> Level 4 payments locks)
 *  2. GET /api/v1/storefront/cart/:id checkout hold status
 *  3. Reconciliation service and frontend hold synchronization
 *
 * Priority order (strictly fail-closed):
 *  1. late_capture_detected_at IS NOT NULL
 *  2. provider_order_state = 'REQUESTED_UNKNOWN'
 *  3. provider_order_state = 'RECONCILIATION_REQUIRED' AND reconciliation_resolved_at IS NULL
 *  4. Active payable ONLINE checkout (PENDING_PAYMENT + CREATED + CREATED) for another Idempotency-Key
 */
export function evaluateCartCheckoutBlockRows(
  rows: readonly CartCheckoutBlockRow[],
  options: { currentIdempotencyKey?: string } = {},
): CartCheckoutBlockEvaluation {
  // Priority 1: Late capture detected on ANY prior payment for this cart (even if previously resolved)
  const lateCapture = rows.find((r) => r.late_capture_detected_at !== null);
  if (lateCapture) {
    return {
      blocked: true,
      hasUnresolvedReconciliation: true,
      hasActiveCheckout: false,
      reason: "LATE_CAPTURE_DETECTED",
      blockingPaymentId: lateCapture.payment_id,
      blockingOrderId: lateCapture.order_id,
      blockingIdempotencyKey: lateCapture.order_idempotency_key,
      message: LATE_CAPTURE_HOLD_MESSAGE,
    };
  }

  // Priority 2: Any payment with REQUESTED_UNKNOWN external gateway outcome
  const unknownState = rows.find((r) => r.provider_order_state === "REQUESTED_UNKNOWN");
  if (unknownState) {
    return {
      blocked: true,
      hasUnresolvedReconciliation: true,
      hasActiveCheckout: false,
      reason: "PROVIDER_STATE_UNKNOWN",
      blockingPaymentId: unknownState.payment_id,
      blockingOrderId: unknownState.order_id,
      blockingIdempotencyKey: unknownState.order_idempotency_key,
      message: UNKNOWN_PROVIDER_HOLD_MESSAGE,
    };
  }

  // Priority 3: Any unresolved RECONCILIATION_REQUIRED payment
  const unresolvedRec = rows.find(
    (r) =>
      r.provider_order_state === "RECONCILIATION_REQUIRED" && r.reconciliation_resolved_at === null,
  );
  if (unresolvedRec) {
    return {
      blocked: true,
      hasUnresolvedReconciliation: true,
      hasActiveCheckout: false,
      reason: "RECONCILIATION_REQUIRED",
      blockingPaymentId: unresolvedRec.payment_id,
      blockingOrderId: unresolvedRec.order_id,
      blockingIdempotencyKey: unresolvedRec.order_idempotency_key,
      message: RECONCILIATION_HOLD_MESSAGE,
    };
  }

  // Priority 4: Active payable ONLINE checkout on this cart belonging to a different Idempotency-Key
  const activeCheckout = rows.find(
    (r) =>
      r.order_status === "PENDING_PAYMENT" &&
      r.payment_provider === "RAZORPAY" &&
      r.payment_status === "CREATED" &&
      r.provider_order_state === "CREATED" &&
      r.has_unexpired_active_reservation &&
      (!options.currentIdempotencyKey || r.order_idempotency_key !== options.currentIdempotencyKey),
  );
  if (activeCheckout) {
    return {
      blocked: true,
      hasUnresolvedReconciliation: false,
      hasActiveCheckout: true,
      reason: "ACTIVE_CHECKOUT_EXISTS",
      blockingPaymentId: activeCheckout.payment_id,
      blockingOrderId: activeCheckout.order_id,
      blockingIdempotencyKey: activeCheckout.order_idempotency_key,
      message: ACTIVE_CHECKOUT_MESSAGE,
    };
  }

  return {
    blocked: false,
    hasUnresolvedReconciliation: false,
    hasActiveCheckout: false,
    reason: null,
    blockingPaymentId: null,
    blockingOrderId: null,
    blockingIdempotencyKey: null,
    message: null,
  };
}

/**
 * Transactional cart-level enforcement helper.
 * MUST be called inside a transaction that ALREADY holds Level 2 (carts FOR NO KEY UPDATE)
 * and BEFORE acquiring Level 5 (inventories).
 *
 * Acquires locks strictly in canonical order:
 *   Level 3: orders (ORDER BY id ASC FOR UPDATE)
 *   Level 4: payments (ORDER BY id ASC FOR UPDATE)
 */
export async function evaluateCartCheckoutBlockInTx(
  tx: Prisma.TransactionClient,
  storeId: string,
  cartId: string,
  options: { currentIdempotencyKey?: string; now?: Date } = {},
): Promise<CartCheckoutBlockEvaluation> {
  const now = options.now ?? new Date();

  // Level 3: lock all existing orders for this (store_id, cart_id) in deterministic id ASC order
  const lockedOrders = await tx.$queryRaw<
    Array<{ id: string; status: string; idempotency_key: string | null }>
  >`
    SELECT "id", "status"::text AS "status", "idempotency_key"
    FROM "orders"
    WHERE "store_id" = ${storeId}::uuid
      AND "cart_id" = ${cartId}::uuid
    ORDER BY "id" ASC
    FOR UPDATE
  `;

  if (lockedOrders.length === 0) {
    return evaluateCartCheckoutBlockRows([], options);
  }

  const orderIds = lockedOrders.map((o) => o.id);
  const orderById = new Map(lockedOrders.map((o) => [o.id, o]));

  // Level 4: lock all payments for these orders in deterministic id ASC order
  const lockedPayments = await tx.$queryRaw<
    Array<{
      id: string;
      order_id: string;
      provider: string;
      status: string;
      provider_order_state: string;
      reconciliation_resolved_at: Date | null;
      late_capture_detected_at: Date | null;
    }>
  >`
    SELECT
      "id",
      "order_id",
      "provider"::text AS "provider",
      "status"::text AS "status",
      "provider_order_state"::text AS "provider_order_state",
      "reconciliation_resolved_at",
      "late_capture_detected_at"
    FROM "payments"
    WHERE "store_id" = ${storeId}::uuid
      AND "order_id" = ANY(${orderIds}::uuid[])
    ORDER BY "id" ASC
    FOR UPDATE
  `;

  if (lockedPayments.length === 0) {
    return evaluateCartCheckoutBlockRows([], options);
  }

  const activeReservationOrderRows = await tx.$queryRaw<Array<{ order_id: string }>>`
    SELECT DISTINCT "order_id"
    FROM "inventory_reservations"
    WHERE "store_id" = ${storeId}::uuid
      AND "order_id" = ANY(${orderIds}::uuid[])
      AND "status" = 'ACTIVE'
      AND "expires_at" > (${now}::timestamptz AT TIME ZONE 'UTC')
  `;
  const ordersWithActiveRes = new Set(activeReservationOrderRows.map((r) => r.order_id));

  const rows: CartCheckoutBlockRow[] = lockedPayments.map((p) => {
    const order = orderById.get(p.order_id)!;
    return {
      order_id: order.id,
      order_status: order.status,
      order_idempotency_key: order.idempotency_key,
      payment_id: p.id,
      payment_provider: p.provider,
      payment_status: p.status,
      provider_order_state: p.provider_order_state,
      reconciliation_resolved_at: p.reconciliation_resolved_at,
      late_capture_detected_at: p.late_capture_detected_at,
      has_unexpired_active_reservation: ordersWithActiveRes.has(order.id),
    };
  });

  return evaluateCartCheckoutBlockRows(rows, options);
}

/**
 * Lock-free read-only cart hold evaluation for GET /api/v1/storefront/cart/:id
 * and frontend reconciliation hold synchronization. Uses the exact same predicate.
 */
export async function getCartCheckoutBlockStatus(
  db: PrismaClient,
  storeId: string,
  cartId: string,
  now: Date = new Date(),
): Promise<CartCheckoutBlockEvaluation> {
  const rows = await db.$queryRaw<CartCheckoutBlockRow[]>`
    SELECT
      o."id" AS "order_id",
      o."status"::text AS "order_status",
      o."idempotency_key" AS "order_idempotency_key",
      p."id" AS "payment_id",
      p."provider"::text AS "payment_provider",
      p."status"::text AS "payment_status",
      p."provider_order_state"::text AS "provider_order_state",
      p."reconciliation_resolved_at",
      p."late_capture_detected_at",
      EXISTS (
        SELECT 1
        FROM "inventory_reservations" r
        WHERE r."order_id" = o."id"
          AND r."store_id" = ${storeId}::uuid
          AND r."status" = 'ACTIVE'
          AND r."expires_at" > (${now}::timestamptz AT TIME ZONE 'UTC')
      ) AS "has_unexpired_active_reservation"
    FROM "orders" o
    JOIN "payments" p
      ON p."order_id" = o."id"
     AND p."store_id" = o."store_id"
    WHERE o."store_id" = ${storeId}::uuid
      AND o."cart_id" = ${cartId}::uuid
    ORDER BY o."id" ASC, p."id" ASC
  `;

  return evaluateCartCheckoutBlockRows(rows);
}
