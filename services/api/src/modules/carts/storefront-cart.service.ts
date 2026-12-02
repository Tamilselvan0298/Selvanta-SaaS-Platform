import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { CartView, CheckoutResult } from "@selvanta/shared-types";
import type { CheckoutOrderInput } from "@selvanta/validation";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import type { EmailSender } from "../../integrations/email/index.js";
import {
  assertStoreRazorpayModeMatchesServer,
  createRazorpayOrder,
  fetchRazorpayOrdersByReceipt,
  parseRazorpayOrderResult,
  RazorpayApiError,
  type RazorpayOrderCreator,
  type RazorpayOrderFetcher,
  type RazorpayOrderResult,
} from "../../integrations/razorpay/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { paiseToJson } from "../../utils/money.js";
import {
  DEFAULT_RESERVATION_TTL_MS,
  getExpiredActiveReservedMap,
  reapExpiredReservationsForInventories,
  withSerializableRetry,
} from "../inventory/reservations.service.js";
import { serializeOrder } from "../orders/orders.service.js";
import {
  evaluateCartCheckoutBlockInTx,
  getCartCheckoutBlockStatus,
} from "../payments/cart-checkout-block.service.js";
import {
  getStorePaymentMethods,
  notifyStoreOrderConfirmed,
  serializePayment,
} from "../payments/payments.service.js";

const DEFAULT_CHECKOUT_LEASE_MS = 60_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 20_000;
const MAX_CONCURRENT_POLL_MS = 5_000;
const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{8,128}$/;

export interface CheckoutStorefrontOptions {
  idempotencyKey?: string;
  createRazorpayOrder?: RazorpayOrderCreator;
  fetchRazorpayOrdersByReceipt?: RazorpayOrderFetcher;
  emailSender?: EmailSender;
  reservationTtlMs?: number;
  leaseTtlMs?: number;
  heartbeatIntervalMs?: number;
  serverRazorpayKeyId?: string | null;
  nodeEnv?: string;
}

export interface CheckoutExecutionResult {
  result: CheckoutResult;
  replayed: boolean;
}

interface ClaimedIdempotencyRow {
  id: string;
  order_id: string | null;
  claim_token: string;
  claim_version: bigint;
}

class CheckoutLeaseLostError extends AppError {
  constructor() {
    super(
      409,
      "CHECKOUT_LEASE_LOST",
      "Checkout ownership lease expired before completion; operation aborted safely.",
    );
  }
}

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validateIdempotencyKey(rawKey: string | undefined): string {
  const trimmed = rawKey?.trim() ?? "";
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new AppError(
      400,
      "MISSING_IDEMPOTENCY_KEY",
      "A valid Idempotency-Key header (8–128 printable ASCII characters) is required for checkout.",
    );
  }
  return trimmed;
}

export function buildDeterministicRazorpayReceipt(storeId: string, idempotencyKey: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${storeId}:${idempotencyKey}`)
    .digest("hex")
    .slice(0, 32);
  // 5 + 32 = 37 chars (strictly <= Razorpay's 40-char receipt limit)
  return `rcpt_${hash}`;
}

function computeCheckoutFingerprint(storeId: string, input: CheckoutOrderInput): string {
  const resolvedProvider = input.paymentMethod === "ONLINE" ? "RAZORPAY" : "COD";
  const canonical = JSON.stringify({
    storeId,
    cartId: input.cartId,
    paymentMethod: input.paymentMethod,
    provider: resolvedProvider,
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    customerEmail: input.customerEmail?.trim() || null,
    shippingAddressLine1: input.shippingAddressLine1.trim(),
    shippingAddressLine2: input.shippingAddressLine2?.trim() || null,
    shippingCity: input.shippingCity.trim(),
    shippingState: input.shippingState.trim(),
    shippingPostalCode: input.shippingPostalCode.trim(),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `SLV-${datePart}-${suffix}`;
}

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

  const inventoryIds = cart.items
    .map((item) => item.variant.inventory?.id)
    .filter((id): id is string => Boolean(id));
  const expiredMap = await getExpiredActiveReservedMap(db, inventoryIds);

  let subtotal = 0n;
  let itemCount = 0;

  const items = cart.items.map((item) => {
    const unitPrice = item.variant.price;
    const lineTotal = unitPrice * BigInt(item.quantity);
    subtotal += lineTotal;
    itemCount += item.quantity;

    const quantity = item.variant.inventory?.quantity ?? 0;
    const rawReserved = item.variant.inventory?.reserved ?? 0;
    const expiredQty = item.variant.inventory
      ? (expiredMap.get(item.variant.inventory.id) ?? 0)
      : 0;
    const effectiveReserved = Math.max(0, rawReserved - expiredQty);
    const availableStock = Math.max(0, quantity - effectiveReserved);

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

  const checkoutBlock = await getCartCheckoutBlockStatus(db, storeId, cart.id);

  return {
    id: cart.id,
    storeId: cart.storeId,
    items,
    itemCount,
    subtotalPaise: paiseToJson(subtotal),
    currency: cart.store.currency,
    hasUnresolvedReconciliation: checkoutBlock.hasUnresolvedReconciliation,
    hasActiveCheckout: checkoutBlock.hasActiveCheckout,
    reconciliationBlockReason: checkoutBlock.reason,
    reconciliationBlockMessage: checkoutBlock.message,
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
  const expiredMap = variant.inventory
    ? await getExpiredActiveReservedMap(db, [variant.inventory.id])
    : new Map<string, number>();
  const expiredQty = variant.inventory ? (expiredMap.get(variant.inventory.id) ?? 0) : 0;
  const effectiveReserved = Math.max(0, (variant.inventory?.reserved ?? 0) - expiredQty);
  const available = Math.max(0, (variant.inventory?.quantity ?? 0) - effectiveReserved);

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

  const expiredMap = item.variant.inventory
    ? await getExpiredActiveReservedMap(db, [item.variant.inventory.id])
    : new Map<string, number>();
  const expiredQty = item.variant.inventory ? (expiredMap.get(item.variant.inventory.id) ?? 0) : 0;
  const effectiveReserved = Math.max(0, (item.variant.inventory?.reserved ?? 0) - expiredQty);
  const available = Math.max(0, (item.variant.inventory?.quantity ?? 0) - effectiveReserved);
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

async function claimOrAwaitIdempotencyKey(
  db: PrismaClient,
  storeId: string,
  idempotencyKey: string,
  requestFingerprint: string,
  leaseTtlMs: number,
): Promise<{ claimed: ClaimedIdempotencyRow } | { replayedResult: CheckoutResult }> {
  const newClaimToken = crypto.randomUUID();
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + leaseTtlMs);

  // Attempt atomic fresh insert (storing UTC naive timestamps matching Prisma DateTime columns)
  const inserted = await db.$queryRaw<ClaimedIdempotencyRow[]>`
    INSERT INTO "checkout_idempotency_keys" (
      "id", "store_id", "idempotency_key", "request_fingerprint",
      "status", "claim_token", "claim_version", "claimed_at", "lease_expires_at",
      "created_at", "updated_at"
    )
    VALUES (
      gen_random_uuid(), ${storeId}::uuid, ${idempotencyKey}, ${requestFingerprint},
      'IN_PROGRESS', ${newClaimToken}::uuid, 1,
      (${now}::timestamptz AT TIME ZONE 'UTC'),
      (${leaseExpiresAt}::timestamptz AT TIME ZONE 'UTC'),
      (${now}::timestamptz AT TIME ZONE 'UTC'),
      (${now}::timestamptz AT TIME ZONE 'UTC')
    )
    ON CONFLICT ("store_id", "idempotency_key") DO NOTHING
    RETURNING "id", "order_id", "claim_token", "claim_version"
  `;

  if (inserted[0]) {
    return { claimed: inserted[0] };
  }

  const deadline = Date.now() + MAX_CONCURRENT_POLL_MS;
  let pollDelayMs = 50;

  while (true) {
    const existing = await db.checkoutIdempotencyKey.findUnique({
      where: { storeId_idempotencyKey: { storeId, idempotencyKey } },
    });

    if (!existing) {
      const retryNow = new Date();
      const retryLeaseUntil = new Date(retryNow.getTime() + leaseTtlMs);
      const retryClaim = await db.$queryRaw<ClaimedIdempotencyRow[]>`
        INSERT INTO "checkout_idempotency_keys" (
          "id", "store_id", "idempotency_key", "request_fingerprint",
          "status", "claim_token", "claim_version", "claimed_at", "lease_expires_at",
          "created_at", "updated_at"
        )
        VALUES (
          gen_random_uuid(), ${storeId}::uuid, ${idempotencyKey}, ${requestFingerprint},
          'IN_PROGRESS', ${newClaimToken}::uuid, 1,
          (${retryNow}::timestamptz AT TIME ZONE 'UTC'),
          (${retryLeaseUntil}::timestamptz AT TIME ZONE 'UTC'),
          (${retryNow}::timestamptz AT TIME ZONE 'UTC'),
          (${retryNow}::timestamptz AT TIME ZONE 'UTC')
        )
        ON CONFLICT ("store_id", "idempotency_key") DO NOTHING
        RETURNING "id", "order_id", "claim_token", "claim_version"
      `;
      if (retryClaim[0]) {
        return { claimed: retryClaim[0] };
      }
      continue;
    }

    if (existing.requestFingerprint !== requestFingerprint) {
      throw new AppError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "Idempotency-Key was already used with a different checkout request payload.",
      );
    }

    if (existing.status === "COMPLETED" && existing.responsePayload) {
      return { replayedResult: existing.responsePayload as unknown as CheckoutResult };
    }

    const currentNow = new Date();
    const isLeaseExpired =
      existing.status === "IN_PROGRESS" &&
      existing.leaseExpiresAt !== null &&
      existing.leaseExpiresAt.getTime() <= currentNow.getTime();

    if (existing.status === "FAILED" || isLeaseExpired) {
      const reclaimToken = crypto.randomUUID();
      const reclaimLeaseUntil = new Date(currentNow.getTime() + leaseTtlMs);
      const reclaimed = await db.$queryRaw<ClaimedIdempotencyRow[]>`
        UPDATE "checkout_idempotency_keys"
        SET "status" = 'IN_PROGRESS',
            "claim_token" = ${reclaimToken}::uuid,
            "claim_version" = "claim_version" + 1,
            "claimed_at" = (${currentNow}::timestamptz AT TIME ZONE 'UTC'),
            "lease_expires_at" = (${reclaimLeaseUntil}::timestamptz AT TIME ZONE 'UTC'),
            "last_error" = NULL,
            "updated_at" = (${currentNow}::timestamptz AT TIME ZONE 'UTC')
        WHERE "id" = ${existing.id}::uuid
          AND "request_fingerprint" = ${requestFingerprint}
          AND (
            "status" = 'FAILED'
            OR ("status" = 'IN_PROGRESS' AND "lease_expires_at" <= (${currentNow}::timestamptz AT TIME ZONE 'UTC'))
          )
        RETURNING "id", "order_id", "claim_token", "claim_version"
      `;
      if (reclaimed[0]) {
        return { claimed: reclaimed[0] };
      }
      // Another worker won the reclaim; fall through to polling
    }

    if (Date.now() >= deadline) {
      throw new AppError(
        409,
        "CHECKOUT_IN_PROGRESS",
        "A checkout with this Idempotency-Key is currently in progress. Please retry shortly.",
      );
    }

    await sleep(pollDelayMs + Math.floor(Math.random() * 40));
    pollDelayMs = Math.min(250, Math.floor(pollDelayMs * 1.5));
  }
}

async function markIdempotencyKeyFailedFenced(
  db: PrismaClient,
  claimed: ClaimedIdempotencyRow,
  errorCode: string,
): Promise<void> {
  const now = new Date();
  await db.$executeRaw`
    UPDATE "checkout_idempotency_keys"
    SET "status" = 'FAILED',
        "claim_token" = NULL,
        "lease_expires_at" = NULL,
        "last_error" = ${errorCode.slice(0, 500)},
        "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
    WHERE "id" = ${claimed.id}::uuid
      AND "status" = 'IN_PROGRESS'
      AND "claim_token" = ${claimed.claim_token}::uuid
      AND "claim_version" = ${claimed.claim_version}
  `;
}

function startLeaseHeartbeat(
  db: PrismaClient,
  claimed: ClaimedIdempotencyRow,
  leaseTtlMs: number,
  heartbeatIntervalMs: number,
): { isLeaseLost: () => boolean; stop: () => void } {
  let lost = false;
  const safeInterval = Math.max(100, heartbeatIntervalMs);
  const timer = setInterval(() => {
    const now = new Date();
    const nextLease = new Date(now.getTime() + leaseTtlMs);
    void db.$executeRaw`
      UPDATE "checkout_idempotency_keys"
      SET "lease_expires_at" = (${nextLease}::timestamptz AT TIME ZONE 'UTC'),
          "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
      WHERE "id" = ${claimed.id}::uuid
        AND "status" = 'IN_PROGRESS'
        AND "claim_token" = ${claimed.claim_token}::uuid
        AND "claim_version" = ${claimed.claim_version}
    `
      .then((count) => {
        if (count === 0) {
          lost = true;
        }
      })
      .catch(() => {
        // Transient heartbeat failure; fencing check in DB commit remains authoritative
      });
  }, safeInterval);
  timer.unref();
  return {
    isLeaseLost: () => lost,
    stop: () => clearInterval(timer),
  };
}

function buildCheckoutResponse(params: {
  order: Parameters<typeof serializeOrder>[0];
  payment: Parameters<typeof serializePayment>[0];
  razorpayKeyId?: string;
}): CheckoutResult {
  const serializedOrder = serializeOrder(params.order);
  const serializedPayment = serializePayment(params.payment);
  return {
    order: serializedOrder,
    payment: serializedPayment,
    ...(params.payment.provider === "RAZORPAY" &&
    params.payment.providerOrderId &&
    params.razorpayKeyId
      ? {
          razorpay: {
            keyId: params.razorpayKeyId,
            razorpayOrderId: params.payment.providerOrderId,
            amountPaise: paiseToJson(params.order.total),
            currency: params.order.currency,
          },
        }
      : {}),
  };
}

/**
 * Finalizes an ONLINE Razorpay payment once providerOrderId is known (either from Worker A's
 * direct response or Worker B's receipt lookup).
 *
 * Strictly enforces canonical lock order:
 *   Level 1 (checkout_idempotency_keys FOR UPDATE)
 *   -> Level 3 (orders FOR UPDATE)
 *   -> Level 4 (payments FOR UPDATE)
 *
 * Verifies inside the transaction:
 *   - claim_token and claim_version still belong to this worker
 *   - order.status === 'PENDING_PAYMENT'
 *   - payment.status === 'CREATED'
 *   - payment.provider_order_state === 'REQUESTED_UNKNOWN' && provider_order_id IS NULL
 *
 * If the order was already CANCELLED/expired/terminal (e.g. reaped while Razorpay API was in flight),
 * NEVER returns a payable Razorpay session: durably preserves provider_order_id evidence, sets
 * provider_order_state = 'RECONCILIATION_REQUIRED', marks the idempotency key FAILED, and throws 503.
 */
async function finalizeRazorpayOrderFenced(
  db: PrismaClient,
  claimed: ClaimedIdempotencyRow,
  orderId: string,
  paymentId: string,
  providerOrderId: string,
  razorpayKeyId: string,
): Promise<CheckoutResult> {
  const now = new Date();
  const outcome = await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Level 1: lock idempotency key & verify fencing ownership
      const keyRows = await tx.$queryRaw<
        Array<{ id: string; status: string; claim_token: string | null; claim_version: bigint }>
      >`
        SELECT "id", "status"::text AS "status", "claim_token", "claim_version"
        FROM "checkout_idempotency_keys"
        WHERE "id" = ${claimed.id}::uuid
        FOR UPDATE
      `;
      const key = keyRows[0];
      if (
        !key ||
        key.status !== "IN_PROGRESS" ||
        key.claim_token !== claimed.claim_token ||
        key.claim_version !== claimed.claim_version
      ) {
        throw new CheckoutLeaseLostError();
      }

      // Level 3: genuine PostgreSQL row lock on orders
      const lockedOrders = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "orders"
        WHERE "id" = ${orderId}::uuid
        FOR UPDATE
      `;
      const orderLock = lockedOrders[0];
      if (!orderLock) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Checkout order record was not found.");
      }

      // Level 4: genuine PostgreSQL row lock on payments
      const lockedPayments = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          provider_order_id: string | null;
          provider_order_state: string;
          failure_reason: string | null;
        }>
      >`
        SELECT "id", "status"::text AS "status", "provider_order_id",
               "provider_order_state"::text AS "provider_order_state", "failure_reason"
        FROM "payments"
        WHERE "id" = ${paymentId}::uuid
        FOR UPDATE
      `;
      const payLock = lockedPayments[0];
      if (!payLock) {
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Checkout payment record was not found.");
      }

      // If another worker already transitioned provider_order_state or saved provider_order_id,
      // reject this stale/ineligible worker without overwriting anything.
      if (
        payLock.provider_order_state !== "REQUESTED_UNKNOWN" ||
        payLock.provider_order_id !== null
      ) {
        throw new CheckoutLeaseLostError();
      }

      // Guard against reservation expiry / cancellation racing with Razorpay finalization:
      // NEVER return a payable Razorpay checkout session for a non-PENDING_PAYMENT order or non-CREATED payment!
      if (orderLock.status !== "PENDING_PAYMENT" || payLock.status !== "CREATED") {
        const evidenceNote = [
          payLock.failure_reason,
          `Razorpay order ${providerOrderId} observed after order=${orderLock.status}, payment=${payLock.status}. Reconciliation required.`,
        ]
          .filter(Boolean)
          .join(" | ");

        const payUpdated = await tx.$executeRaw`
          UPDATE "payments"
          SET "provider_order_id" = ${providerOrderId},
              "provider_order_state" = 'RECONCILIATION_REQUIRED'::"ProviderOrderState",
              "failure_reason" = ${evidenceNote.slice(0, 500)},
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${paymentId}::uuid
            AND "provider_order_state" = 'REQUESTED_UNKNOWN'
            AND "provider_order_id" IS NULL
        `;
        if (payUpdated !== 1) {
          throw new CheckoutLeaseLostError();
        }

        const keyUpdated = await tx.$executeRaw`
          UPDATE "checkout_idempotency_keys"
          SET "status" = 'FAILED',
              "claim_token" = NULL,
              "lease_expires_at" = NULL,
              "last_error" = 'PAYMENT_RECONCILIATION_REQUIRED',
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${claimed.id}::uuid
            AND "status" = 'IN_PROGRESS'
            AND "claim_token" = ${claimed.claim_token}::uuid
            AND "claim_version" = ${claimed.claim_version}
        `;
        if (keyUpdated !== 1) {
          throw new CheckoutLeaseLostError();
        }

        return { kind: "RECONCILIATION_REQUIRED" as const, orderStatus: orderLock.status };
      }

      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { items: true },
      });

      const updatedPayment = await tx.payment.update({
        where: { id: paymentId },
        data: {
          providerOrderId,
          providerOrderState: "CREATED",
        },
      });

      const checkoutResult = buildCheckoutResponse({
        order,
        payment: updatedPayment,
        razorpayKeyId,
      });

      const updatedKeyCount = await tx.$executeRaw`
        UPDATE "checkout_idempotency_keys"
        SET "status" = 'COMPLETED',
            "claim_token" = NULL,
            "lease_expires_at" = NULL,
            "order_id" = ${order.id}::uuid,
            "response_payload" = ${JSON.stringify(checkoutResult)}::jsonb,
            "last_error" = NULL,
            "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
        WHERE "id" = ${claimed.id}::uuid
          AND "status" = 'IN_PROGRESS'
          AND "claim_token" = ${claimed.claim_token}::uuid
          AND "claim_version" = ${claimed.claim_version}
      `;
      if (updatedKeyCount !== 1) {
        throw new CheckoutLeaseLostError();
      }

      return { kind: "FINALIZED" as const, checkoutResult };
    }),
  );

  if (outcome.kind === "RECONCILIATION_REQUIRED") {
    throw new AppError(
      503,
      "PAYMENT_RECONCILIATION_REQUIRED",
      `Checkout order is already ${outcome.orderStatus}; provider order ${providerOrderId} was recorded for reconciliation and cannot be paid.`,
    );
  }

  return outcome.checkoutResult;
}

/**
 * Compensating fenced transaction (Level 1 -> 3 -> 4 -> 5 -> 6) used ONLY when Razorpay
 * definitively rejected order creation OR when duplicate provider orders require reconciliation.
 * Releases ACTIVE reservations, decrements inventories.reserved, cancels order, and fails payment.
 */
async function abortOnlineCheckoutFenced(
  db: PrismaClient,
  claimed: ClaimedIdempotencyRow,
  orderId: string,
  paymentId: string,
  params: {
    providerOrderState: "FAILED" | "RECONCILIATION_REQUIRED";
    failureReason: string;
    keyError: string;
    providerOrderIdEvidence?: string;
  },
): Promise<void> {
  const now = new Date();
  await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Level 1: verify fencing ownership
      const keyRows = await tx.$queryRaw<
        Array<{ id: string; status: string; claim_token: string | null; claim_version: bigint }>
      >`
        SELECT "id", "status"::text AS "status", "claim_token", "claim_version"
        FROM "checkout_idempotency_keys"
        WHERE "id" = ${claimed.id}::uuid
        FOR UPDATE
      `;
      const key = keyRows[0];
      if (
        !key ||
        key.status !== "IN_PROGRESS" ||
        key.claim_token !== claimed.claim_token ||
        key.claim_version !== claimed.claim_version
      ) {
        throw new CheckoutLeaseLostError();
      }

      // Level 3: lock order
      await tx.$queryRaw`
        SELECT "id" FROM "orders" WHERE "id" = ${orderId}::uuid FOR UPDATE
      `;

      // Level 4: lock payment
      await tx.$queryRaw`
        SELECT "id" FROM "payments" WHERE "id" = ${paymentId}::uuid FOR UPDATE
      `;

      // Discover & lock affected inventories at Level 5 (ORDER BY id ASC)
      const invIdRows = await tx.$queryRaw<Array<{ inventory_id: string }>>`
        SELECT DISTINCT "inventory_id"
        FROM "inventory_reservations"
        WHERE "order_id" = ${orderId}::uuid
          AND "status" = 'ACTIVE'
        ORDER BY "inventory_id" ASC
      `;

      if (invIdRows.length > 0) {
        const sortedInvIds = invIdRows.map((r) => r.inventory_id);
        await tx.$queryRaw`
          SELECT "id"
          FROM "inventories"
          WHERE "id" = ANY(${sortedInvIds}::uuid[])
          ORDER BY "id" ASC
          FOR UPDATE
        `;

        // Level 6: lock and release ACTIVE reservations
        const activeRes = await tx.$queryRaw<
          Array<{ id: string; inventory_id: string; quantity: number }>
        >`
          SELECT "id", "inventory_id", "quantity"
          FROM "inventory_reservations"
          WHERE "order_id" = ${orderId}::uuid
            AND "status" = 'ACTIVE'
          ORDER BY "id" ASC
          FOR UPDATE
        `;

        if (activeRes.length > 0) {
          const resIds = activeRes.map((r) => r.id);
          await tx.$executeRaw`
            UPDATE "inventory_reservations"
            SET "status" = 'RELEASED',
                "released_at" = (${now}::timestamptz AT TIME ZONE 'UTC'),
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ANY(${resIds}::uuid[])
              AND "status" = 'ACTIVE'
          `;

          const releaseByInv = new Map<string, number>();
          for (const r of activeRes) {
            releaseByInv.set(
              r.inventory_id,
              (releaseByInv.get(r.inventory_id) ?? 0) + Number(r.quantity),
            );
          }

          for (const invId of sortedInvIds) {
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
      }

      await tx.$executeRaw`
        UPDATE "orders"
        SET "status" = 'CANCELLED',
            "cancelled_at" = COALESCE("cancelled_at", (${now}::timestamptz AT TIME ZONE 'UTC')),
            "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
        WHERE "id" = ${orderId}::uuid
          AND "status" = 'PENDING_PAYMENT'
      `;

      await tx.$executeRaw`
        UPDATE "payments"
        SET "status" = 'FAILED',
            "provider_order_id" = COALESCE("provider_order_id", ${params.providerOrderIdEvidence ?? null}),
            "provider_order_state" = ${params.providerOrderState}::"ProviderOrderState",
            "failure_reason" = ${params.failureReason.slice(0, 500)},
            "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
        WHERE "id" = ${paymentId}::uuid
          AND "status" <> 'CAPTURED'
      `;

      const keyUpdated = await tx.$executeRaw`
        UPDATE "checkout_idempotency_keys"
        SET "status" = 'FAILED',
            "claim_token" = NULL,
            "lease_expires_at" = NULL,
            "last_error" = ${params.keyError},
            "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
        WHERE "id" = ${claimed.id}::uuid
          AND "status" = 'IN_PROGRESS'
          AND "claim_token" = ${claimed.claim_token}::uuid
          AND "claim_version" = ${claimed.claim_version}
      `;
      if (keyUpdated !== 1) {
        throw new CheckoutLeaseLostError();
      }
    }),
  );
}

/**
 * Lookup-first reconciliation protocol when a Razorpay POST /v1/orders outcome is uncertain
 * (network timeout, 5xx, duplicate receipt error, or Worker B reclaiming an expired lease).
 *
 * CRITICAL MIGRATION 011 INVARIANTS:
 * - NEVER calls POST /v1/orders a second time for a payment already in REQUESTED_UNKNOWN.
 * - NEVER auto-adopts an order from REQUESTED_UNKNOWN via GET /v1/orders?receipt=... because
 *   Razorpay does not publish a read-after-write consistency SLA on receipt search (a single
 *   returned order does not prove a second duplicate order does not exist).
 * - If >= 1 matching order is discovered, records provider evidence, transitions to
 *   RECONCILIATION_REQUIRED, cancels local pending order / releases reservations, and keeps
 *   the cart durably blocked pending four-eyes Super Admin reconciliation approval.
 * - If 0 matching orders are returned (or lookup fails), preserves REQUESTED_UNKNOWN permanently
 *   and keeps the cart blocked (no zero-order auto-release).
 */
async function reconcileUnknownRazorpayOrder(params: {
  db: PrismaClient;
  claimed: ClaimedIdempotencyRow;
  orderId: string;
  paymentId: string;
  receipt: string;
  expectedAmountPaise: bigint;
  expectedCurrency: string;
  razorpayKeyId: string;
  orderStatus: string;
  fetchOrdersByReceipt: RazorpayOrderFetcher;
}): Promise<never> {
  let providerOrders: RazorpayOrderResult[];
  try {
    const rawOrders = await params.fetchOrdersByReceipt(params.receipt);
    if (!Array.isArray(rawOrders)) {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_INVALID_RESPONSE",
        message: "Razorpay lookup did not return an order array.",
        isDefinitiveRejection: false,
      });
    }
    providerOrders = rawOrders.map((item) => parseRazorpayOrderResult(item));
  } catch (lookupError) {
    // Provider lookup failed or returned invalid shape -> preserve REQUESTED_UNKNOWN, release key lease cleanly
    await markIdempotencyKeyFailedFenced(
      params.db,
      params.claimed,
      "CHECKOUT_PROVIDER_STATE_UNKNOWN",
    );
    logger.warn(
      {
        orderId: params.orderId,
        paymentId: params.paymentId,
        receipt: params.receipt,
        err: lookupError,
      },
      "Razorpay receipt lookup failed; preserving REQUESTED_UNKNOWN state for reconciliation",
    );
    throw new AppError(
      503,
      "CHECKOUT_PROVIDER_STATE_UNKNOWN",
      "Payment gateway order creation outcome could not be verified yet. Further checkout attempts on this cart are paused pending payment verification.",
    );
  }

  const matchingOrders = providerOrders.filter((o) => o.receipt === params.receipt);

  if (matchingOrders.length > 1) {
    await abortOnlineCheckoutFenced(params.db, params.claimed, params.orderId, params.paymentId, {
      providerOrderState: "RECONCILIATION_REQUIRED",
      failureReason: `Multiple Razorpay orders (${matchingOrders.length}) found for receipt ${params.receipt}.`,
      keyError: "PAYMENT_RECONCILIATION_REQUIRED",
    });
    throw new AppError(
      503,
      "PAYMENT_RECONCILIATION_REQUIRED",
      "Duplicate payment gateway orders were detected for this checkout. This cart is held pending payment verification.",
    );
  }

  if (matchingOrders.length === 1 && matchingOrders[0]) {
    const found = matchingOrders[0];
    const normalizedStatus = found.status?.trim().toLowerCase() ?? "missing";
    await abortOnlineCheckoutFenced(params.db, params.claimed, params.orderId, params.paymentId, {
      providerOrderState: "RECONCILIATION_REQUIRED",
      providerOrderIdEvidence: found.id,
      failureReason: `Razorpay order ${found.id} (status=${normalizedStatus}) discovered after uncertain POST outcome; auto-adoption disabled under Migration 011 safety policy. Reconciliation required.`,
      keyError: "PAYMENT_RECONCILIATION_REQUIRED",
    });
    throw new AppError(
      503,
      "PAYMENT_RECONCILIATION_REQUIRED",
      "An existing payment gateway order was discovered after an uncertain gateway response. Please do not make another payment until store support verifies your payment status.",
    );
  }

  // matchingOrders.length === 0:
  // Provider has not recorded an order for this receipt yet, OR Worker A's in-flight POST
  // may still arrive late. NEVER create a second Razorpay order, NEVER release the cart!
  await markIdempotencyKeyFailedFenced(
    params.db,
    params.claimed,
    "CHECKOUT_PROVIDER_STATE_UNKNOWN",
  );
  throw new AppError(
    503,
    "CHECKOUT_PROVIDER_STATE_UNKNOWN",
    "Payment gateway order status is still unknown. This cart remains paused pending payment verification without creating a duplicate order.",
  );
}

/**
 * Converts a storefront cart into a COD or ONLINE (Razorpay) order with:
 * - Mandatory Idempotency-Key + SHA-256 request fingerprint validation
 * - Durable ownership lease, heartbeat renewal, and monotonic claim_version fencing
 * - Canonical deadlock-free lock order (Expiry pre-step 3->4->5->6; Checkout 1->2->5->6)
 * - Atomic ONLINE stock reservation (inventories.reserved = SUM(ACTIVE reservations))
 * - COD stock deduction strictly enforcing (quantity - reserved) >= item.quantity
 * - Safe lookup-first Razorpay external-order recovery (never creates duplicate provider orders)
 */
export async function checkoutStorefrontCart(
  db: PrismaClient,
  storeId: string,
  input: CheckoutOrderInput,
  options: CheckoutStorefrontOptions = {},
): Promise<CheckoutExecutionResult> {
  const idempotencyKey = validateIdempotencyKey(options.idempotencyKey);
  const requestFingerprint = computeCheckoutFingerprint(storeId, input);
  const leaseTtlMs = options.leaseTtlMs ?? DEFAULT_CHECKOUT_LEASE_MS;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const reservationTtlMs = options.reservationTtlMs ?? DEFAULT_RESERVATION_TTL_MS;
  const razorpayOrderCreator = options.createRazorpayOrder ?? createRazorpayOrder;
  const razorpayOrderFetcher = options.fetchRazorpayOrdersByReceipt ?? fetchRazorpayOrdersByReceipt;

  // Step 0: Claim idempotency ownership (or await concurrent winner / replay completed response)
  const claimOutcome = await claimOrAwaitIdempotencyKey(
    db,
    storeId,
    idempotencyKey,
    requestFingerprint,
    leaseTtlMs,
  );
  if ("replayedResult" in claimOutcome) {
    return { result: claimOutcome.replayedResult, replayed: true };
  }

  const claimed = claimOutcome.claimed;
  const heartbeat = startLeaseHeartbeat(db, claimed, leaseTtlMs, heartbeatIntervalMs);

  try {
    const paymentConfig = await getStorePaymentMethods(db, storeId);
    const isOnline = input.paymentMethod === "ONLINE";

    // Recovery Path: Previous worker already committed an Order for this Idempotency-Key!
    if (claimed.order_id) {
      const existingOrder = await db.order.findFirst({
        where: { id: claimed.order_id, storeId },
        include: { items: true, payments: { orderBy: { createdAt: "asc" } } },
      });

      if (!existingOrder || !existingOrder.payments[0]) {
        await markIdempotencyKeyFailedFenced(db, claimed, "ORDER_RECOVERY_NOT_FOUND");
        throw new AppError(
          500,
          "ORDER_RECOVERY_NOT_FOUND",
          "Linked checkout order could not be loaded during recovery.",
        );
      }

      const existingPayment = existingOrder.payments[0];
      const razorpayKeyId = paymentConfig.razorpayKeyId ?? env.RAZORPAY_KEY_ID?.trim();

      // Priority 1: Late capture detected on this order -> ALWAYS blocked!
      if (existingPayment.lateCaptureDetectedAt !== null) {
        await markIdempotencyKeyFailedFenced(db, claimed, "PAYMENT_RECONCILIATION_REQUIRED");
        throw new AppError(
          503,
          "PAYMENT_RECONCILIATION_REQUIRED",
          "A late payment capture was detected for this checkout. Please do not make another payment until store support confirms your existing payment status.",
        );
      }

      // Already finalized (COD order or Razorpay order already saved before previous worker crashed)
      if (
        existingPayment.provider === "COD" ||
        (existingPayment.providerOrderState === "CREATED" &&
          existingPayment.providerOrderId &&
          existingOrder.status !== "CANCELLED")
      ) {
        const result = buildCheckoutResponse({
          order: existingOrder,
          payment: existingPayment,
          razorpayKeyId,
        });
        const now = new Date();
        const updated = await db.$executeRaw`
          UPDATE "checkout_idempotency_keys"
          SET "status" = 'COMPLETED',
              "claim_token" = NULL,
              "lease_expires_at" = NULL,
              "response_payload" = ${JSON.stringify(result)}::jsonb,
              "last_error" = NULL,
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${claimed.id}::uuid
            AND "status" = 'IN_PROGRESS'
            AND "claim_token" = ${claimed.claim_token}::uuid
            AND "claim_version" = ${claimed.claim_version}
        `;
        if (updated !== 1) {
          throw new CheckoutLeaseLostError();
        }
        return { result, replayed: true };
      }

      // Uncertain external Razorpay order outcome -> lookup-first reconciliation (NEVER re-POST, NEVER auto-adopt!)
      if (
        existingPayment.provider === "RAZORPAY" &&
        existingPayment.providerOrderState === "REQUESTED_UNKNOWN" &&
        existingPayment.providerOrderReceipt
      ) {
        if (!razorpayKeyId) {
          await markIdempotencyKeyFailedFenced(db, claimed, "PAYMENT_GATEWAY_NOT_CONFIGURED");
          throw new AppError(
            503,
            "PAYMENT_GATEWAY_NOT_CONFIGURED",
            "Razorpay publishable key is not configured.",
          );
        }
        return await reconcileUnknownRazorpayOrder({
          db,
          claimed,
          orderId: existingOrder.id,
          paymentId: existingPayment.id,
          receipt: existingPayment.providerOrderReceipt,
          expectedAmountPaise: existingPayment.amount,
          expectedCurrency: existingPayment.currency,
          razorpayKeyId,
          orderStatus: existingOrder.status,
          fetchOrdersByReceipt: razorpayOrderFetcher,
        });
      }

      // Order was already cancelled, failed, or flagged for reconciliation
      const unresolvedReconciliation =
        existingPayment.providerOrderState === "RECONCILIATION_REQUIRED" &&
        existingPayment.reconciliationResolvedAt === null;

      await markIdempotencyKeyFailedFenced(
        db,
        claimed,
        unresolvedReconciliation ? "PAYMENT_RECONCILIATION_REQUIRED" : "CHECKOUT_ORDER_CLOSED",
      );
      if (unresolvedReconciliation) {
        throw new AppError(
          503,
          "PAYMENT_RECONCILIATION_REQUIRED",
          "This checkout requires payment verification. Please do not make another payment until store support confirms your existing payment status.",
        );
      }
      throw new AppError(
        409,
        "CHECKOUT_ORDER_CLOSED",
        "This checkout attempt has expired or closed. Please start a fresh checkout.",
      );
    }

    // Fresh checkout validation (payment methods)
    if (!isOnline && !paymentConfig.codEnabled) {
      throw new AppError(
        400,
        "PAYMENT_METHOD_DISABLED",
        "Cash on Delivery is currently disabled for this store.",
      );
    }

    if (isOnline && !paymentConfig.razorpayEnabled) {
      throw new AppError(
        400,
        "PAYMENT_METHOD_DISABLED",
        "Online Razorpay checkout is not enabled for this store.",
      );
    }

    const razorpayKeyId = isOnline
      ? (paymentConfig.razorpayKeyId ?? env.RAZORPAY_KEY_ID?.trim())
      : undefined;

    if (isOnline && !razorpayKeyId) {
      throw new AppError(
        503,
        "PAYMENT_GATEWAY_NOT_CONFIGURED",
        "Razorpay publishable key is not configured.",
      );
    }

    // Strict Razorpay test/live mode enforcement between server credentials and store config
    if (isOnline) {
      assertStoreRazorpayModeMatchesServer({
        storeMode: paymentConfig.razorpayMode,
        storePublicKeyId: paymentConfig.razorpayKeyId,
        serverKeyId:
          options.serverRazorpayKeyId !== undefined
            ? options.serverRazorpayKeyId
            : env.RAZORPAY_KEY_ID?.trim(),
        nodeEnv: options.nodeEnv ?? env.NODE_ENV,
      });
    }

    // Lock-free pre-step: discover target inventory IDs and reap expired reservations
    // in canonical lock order (Level 3 -> 4 -> 5 -> 6) BEFORE Checkout locks Level 1/2/5!
    const cartPreRead = await db.cart.findFirst({
      where: { id: input.cartId, storeId },
      include: {
        items: {
          include: { variant: { include: { inventory: { select: { id: true } } } } },
        },
      },
    });
    if (!cartPreRead) {
      throw new AppError(404, "CART_NOT_FOUND", "Shopping cart not found for this store.");
    }
    if (cartPreRead.items.length === 0) {
      throw new AppError(400, "EMPTY_CART", "Your cart is empty.");
    }

    const targetInventoryIds = cartPreRead.items
      .map((item) => item.variant.inventory?.id)
      .filter((id): id is string => Boolean(id));

    await reapExpiredReservationsForInventories(db, targetInventoryIds);

    const orderNumber = generateOrderNumber();
    const deterministicReceipt = isOnline
      ? buildDeterministicRazorpayReceipt(storeId, idempotencyKey)
      : null;

    // Helper to execute Checkout Step 1 (COD complete or ONLINE reserve) with 1 bounded reap retry
    const executeCheckoutStep1 = async () => {
      for (let reapAttempt = 0; reapAttempt < 2; reapAttempt += 1) {
        try {
          return await withSerializableRetry(() =>
            db.$transaction(async (tx) => {
              const now = new Date();

              // Level 1: verify idempotency fencing ownership & no order created yet
              const keyRows = await tx.$queryRaw<
                Array<{
                  id: string;
                  status: string;
                  claim_token: string | null;
                  claim_version: bigint;
                  order_id: string | null;
                }>
              >`
                SELECT "id", "status"::text AS "status", "claim_token", "claim_version", "order_id"
                FROM "checkout_idempotency_keys"
                WHERE "id" = ${claimed.id}::uuid
                FOR UPDATE
              `;
              const key = keyRows[0];
              if (
                !key ||
                key.status !== "IN_PROGRESS" ||
                key.claim_token !== claimed.claim_token ||
                key.claim_version !== claimed.claim_version ||
                key.order_id !== null
              ) {
                throw new CheckoutLeaseLostError();
              }

              // Level 2: lock cart (FOR NO KEY UPDATE)
              const lockedCart = await tx.$queryRaw<Array<{ id: string }>>`
                SELECT "id"
                FROM "carts"
                WHERE "id" = ${input.cartId}::uuid AND "store_id" = ${storeId}::uuid
                FOR NO KEY UPDATE
              `;
              if (!lockedCart[0]) {
                throw new AppError(
                  404,
                  "CART_NOT_FOUND",
                  "Shopping cart not found for this store.",
                );
              }

              // Level 3 (orders) -> Level 4 (payments): cart-level reconciliation & active-checkout hold enforcement.
              // Runs BEFORE Level 5 (inventories) and BEFORE creating any Order, Payment, Reservation, or Razorpay order.
              // A brand-new Idempotency-Key or different client CANNOT bypass this server-side hold!
              const cartBlock = await evaluateCartCheckoutBlockInTx(tx, storeId, input.cartId, {
                currentIdempotencyKey: idempotencyKey,
                now,
              });
              if (cartBlock.blocked) {
                if (cartBlock.hasUnresolvedReconciliation) {
                  throw new AppError(
                    503,
                    "PAYMENT_RECONCILIATION_REQUIRED",
                    cartBlock.message ??
                      "This checkout requires payment verification before another attempt can be made.",
                  );
                }
                throw new AppError(
                  409,
                  "CHECKOUT_ACTIVE_ORDER_EXISTS",
                  cartBlock.message ??
                    "An active online checkout is already pending payment for this cart.",
                );
              }

              const cart = await tx.cart.findFirst({
                where: { id: input.cartId, storeId },
                include: CART_INCLUDE,
              });
              if (!cart || cart.items.length === 0) {
                throw new AppError(400, "EMPTY_CART", "Your cart is empty.");
              }

              // Level 5: lock ALL affected inventories in deterministic ORDER BY id ASC
              const variantIds = Array.from(new Set(cart.items.map((item) => item.variantId)));
              const lockedInventories = await tx.$queryRaw<
                Array<{ id: string; variant_id: string; quantity: number; reserved: number }>
              >`
                SELECT "id", "variant_id", "quantity", "reserved"
                FROM "inventories"
                WHERE "variant_id" = ANY(${variantIds}::uuid[])
                ORDER BY "id" ASC
                FOR UPDATE
              `;
              const invByVariantId = new Map(lockedInventories.map((row) => [row.variant_id, row]));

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
              const reservationsToCreate: Array<{
                variantId: string;
                inventoryId: string;
                quantity: number;
              }> = [];

              for (const item of cart.items) {
                if (item.variant.product.status !== "ACTIVE") {
                  throw new AppError(
                    409,
                    "PRODUCT_UNAVAILABLE",
                    `Product "${item.variant.product.name}" is no longer available.`,
                  );
                }

                const inv = invByVariantId.get(item.variantId);
                const available = inv ? Math.max(0, inv.quantity - inv.reserved) : 0;
                if (!inv || item.quantity > available) {
                  throw new AppError(
                    409,
                    "INSUFFICIENT_STOCK",
                    `Insufficient stock for "${item.variant.product.name}". Only ${available} left.`,
                  );
                }

                if (!isOnline) {
                  // COD decrements quantity directly (respecting reserved stock via check above + DB CHECK)
                  const updatedInv = await tx.$executeRaw`
                    UPDATE "inventories"
                    SET "quantity" = "quantity" - ${item.quantity},
                        "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
                    WHERE "id" = ${inv.id}::uuid
                      AND ("quantity" - "reserved") >= ${item.quantity}
                  `;
                  if (updatedInv !== 1) {
                    throw new AppError(
                      409,
                      "INSUFFICIENT_STOCK",
                      `Insufficient stock for "${item.variant.product.name}".`,
                    );
                  }
                } else {
                  // ONLINE increments reserved atomically (verified against ACTIVE reservations at COMMIT!)
                  const updatedInv = await tx.$executeRaw`
                    UPDATE "inventories"
                    SET "reserved" = "reserved" + ${item.quantity},
                        "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
                    WHERE "id" = ${inv.id}::uuid
                      AND ("quantity" - "reserved") >= ${item.quantity}
                  `;
                  if (updatedInv !== 1) {
                    throw new AppError(
                      409,
                      "INSUFFICIENT_STOCK",
                      `Insufficient stock for "${item.variant.product.name}".`,
                    );
                  }
                  reservationsToCreate.push({
                    variantId: item.variantId,
                    inventoryId: inv.id,
                    quantity: item.quantity,
                  });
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
                  cartId: cart.id,
                  idempotencyKey,
                  orderNumber,
                  status: isOnline ? "PENDING_PAYMENT" : "CONFIRMED",
                  paymentMethod: isOnline ? "ONLINE" : "COD",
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

              const payment = await tx.payment.create({
                data: {
                  storeId,
                  orderId: order.id,
                  provider: isOnline ? "RAZORPAY" : "COD",
                  providerOrderReceipt: deterministicReceipt,
                  providerOrderState: isOnline ? "REQUESTED_UNKNOWN" : "NOT_STARTED",
                  amount: subtotal,
                  currency: cart.store.currency,
                  status: "CREATED",
                },
              });

              if (isOnline && reservationsToCreate.length > 0) {
                const expiresAt = new Date(now.getTime() + reservationTtlMs);
                await tx.inventoryReservation.createMany({
                  data: reservationsToCreate.map((r) => ({
                    storeId,
                    orderId: order.id,
                    variantId: r.variantId,
                    inventoryId: r.inventoryId,
                    quantity: r.quantity,
                    status: "ACTIVE",
                    expiresAt,
                  })),
                });
              }

              if (!isOnline) {
                await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
                const codResult = buildCheckoutResponse({ order, payment });
                const updatedCodKey = await tx.$executeRaw`
                  UPDATE "checkout_idempotency_keys"
                  SET "status" = 'COMPLETED',
                      "claim_token" = NULL,
                      "lease_expires_at" = NULL,
                      "order_id" = ${order.id}::uuid,
                      "response_payload" = ${JSON.stringify(codResult)}::jsonb,
                      "last_error" = NULL,
                      "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
                  WHERE "id" = ${claimed.id}::uuid
                    AND "status" = 'IN_PROGRESS'
                    AND "claim_token" = ${claimed.claim_token}::uuid
                    AND "claim_version" = ${claimed.claim_version}
                `;
                if (updatedCodKey !== 1) {
                  throw new CheckoutLeaseLostError();
                }
                return { order, payment, codResult };
              }

              // ONLINE: link order_id to idempotency key inside Tx 1 before external Razorpay call
              const updatedOnlineKey = await tx.$executeRaw`
                UPDATE "checkout_idempotency_keys"
                SET "order_id" = ${order.id}::uuid,
                    "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
                WHERE "id" = ${claimed.id}::uuid
                  AND "status" = 'IN_PROGRESS'
                  AND "claim_token" = ${claimed.claim_token}::uuid
                  AND "claim_version" = ${claimed.claim_version}
              `;
              if (updatedOnlineKey !== 1) {
                throw new CheckoutLeaseLostError();
              }

              return { order, payment, codResult: null };
            }),
          );
        } catch (err) {
          // Bounded 1 retry if a reservation expired between pre-step and Main Tx,
          // refreshing targetInventoryIds from the current cart in case cart items changed.
          if (reapAttempt === 0 && err instanceof AppError && err.code === "INSUFFICIENT_STOCK") {
            const refreshedCart = await db.cart.findFirst({
              where: { id: input.cartId, storeId },
              include: {
                items: {
                  include: { variant: { include: { inventory: { select: { id: true } } } } },
                },
              },
            });
            const refreshedInvIds = refreshedCart
              ? refreshedCart.items
                  .map((item) => item.variant.inventory?.id)
                  .filter((id): id is string => Boolean(id))
              : targetInventoryIds;
            const reaped = await reapExpiredReservationsForInventories(db, refreshedInvIds);
            if (reaped.reapedReservations > 0) {
              continue;
            }
          }
          throw err;
        }
      }
      throw new AppError(409, "INSUFFICIENT_STOCK", "Insufficient stock to complete checkout.");
    };

    const step1 = await executeCheckoutStep1();

    // COD completes in Step 1 -> send confirmation email post-commit
    if (!isOnline && step1.codResult) {
      await notifyStoreOrderConfirmed(db, storeId, step1.codResult.order, options.emailSender);
      return { result: step1.codResult, replayed: false };
    }

    // ONLINE Step 2: External Razorpay POST /v1/orders (outside DB lock, with lease heartbeat!)
    const receipt = deterministicReceipt!;
    try {
      const rawCreatedRzp = await razorpayOrderCreator({
        amountPaise: step1.order.total,
        currency: step1.order.currency,
        receipt,
        notes: {
          storeId,
          orderId: step1.order.id,
          orderNumber: step1.order.orderNumber,
        },
      });

      if (heartbeat.isLeaseLost()) {
        logger.warn(
          {
            orderId: step1.order.id,
            staleRazorpayOrderId:
              rawCreatedRzp && typeof rawCreatedRzp === "object"
                ? (rawCreatedRzp as { id?: unknown }).id
                : undefined,
            receipt,
          },
          "Checkout lease lost while Razorpay createOrder was in flight; discarding stale response",
        );
        throw new CheckoutLeaseLostError();
      }

      // Runtime response validation & strict receipt/amount/currency/status verification
      const createdRzp = parseRazorpayOrderResult(rawCreatedRzp);
      const receiptMatches = createdRzp.receipt === receipt;
      const amountMatches = BigInt(createdRzp.amount) === step1.order.total;
      const currencyMatches =
        createdRzp.currency.trim().toUpperCase() === step1.order.currency.trim().toUpperCase();
      const normalizedStatus = createdRzp.status?.trim().toLowerCase();
      const statusEligible =
        normalizedStatus === undefined ||
        normalizedStatus === "created" ||
        normalizedStatus === "attempted";

      if (!receiptMatches || !amountMatches || !currencyMatches || !statusEligible) {
        await abortOnlineCheckoutFenced(db, claimed, step1.order.id, step1.payment.id, {
          providerOrderState: "RECONCILIATION_REQUIRED",
          providerOrderIdEvidence: createdRzp.id,
          failureReason: `Razorpay createOrder response mismatch (receiptMatch=${receiptMatches}, amountMatch=${amountMatches}, currencyMatch=${currencyMatches}, status=${normalizedStatus ?? "omitted"}).`,
          keyError: "PAYMENT_RECONCILIATION_REQUIRED",
        });
        throw new AppError(
          503,
          "PAYMENT_RECONCILIATION_REQUIRED",
          "Payment gateway returned an order that does not match this checkout. Flagged for reconciliation.",
        );
      }

      // ONLINE Step 3A: Fenced save of provider_order_id & key COMPLETED
      const finalized = await finalizeRazorpayOrderFenced(
        db,
        claimed,
        step1.order.id,
        step1.payment.id,
        createdRzp.id,
        razorpayKeyId!,
      );
      return { result: finalized, replayed: false };
    } catch (providerError) {
      if (providerError instanceof CheckoutLeaseLostError) {
        throw providerError;
      }

      // Avoid unnecessary external provider lookup if this worker already lost its ownership lease
      if (heartbeat.isLeaseLost()) {
        throw new CheckoutLeaseLostError();
      }

      if (
        providerError instanceof AppError &&
        providerError.code === "PAYMENT_RECONCILIATION_REQUIRED"
      ) {
        throw providerError;
      }

      const isDefinitiveNonDuplicateRejection =
        providerError instanceof RazorpayApiError &&
        providerError.isDefinitiveRejection &&
        !providerError.isDuplicateReceipt;

      // Definitive non-duplicate rejection (e.g. 401/403/422) -> safe compensating abort
      if (isDefinitiveNonDuplicateRejection) {
        await abortOnlineCheckoutFenced(db, claimed, step1.order.id, step1.payment.id, {
          providerOrderState: "FAILED",
          failureReason: providerError.message,
          keyError: providerError.code,
        });
        throw providerError;
      }

      // Duplicate receipt OR uncertain timeout/network/5xx/malformed error -> lookup-first reconciliation!
      return await reconcileUnknownRazorpayOrder({
        db,
        claimed,
        orderId: step1.order.id,
        paymentId: step1.payment.id,
        receipt,
        expectedAmountPaise: step1.order.total,
        expectedCurrency: step1.order.currency,
        razorpayKeyId: razorpayKeyId!,
        orderStatus: step1.order.status,
        fetchOrdersByReceipt: razorpayOrderFetcher,
      });
    }
  } catch (error) {
    // Release idempotency claim ONLY if we still own the exact (claim_token, claim_version)
    if (!(error instanceof CheckoutLeaseLostError)) {
      const errCode = error instanceof AppError ? error.code : "CHECKOUT_FAILED";
      await markIdempotencyKeyFailedFenced(db, claimed, errCode);
    }
    throw error;
  } finally {
    heartbeat.stop();
  }
}
