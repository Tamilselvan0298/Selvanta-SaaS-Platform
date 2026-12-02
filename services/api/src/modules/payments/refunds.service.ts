import {
  Prisma,
  type PaymentRefund as PrismaPaymentRefund,
  type PrismaClient,
} from "@prisma/client";
import type { PaymentRefundRecord } from "@selvanta/shared-types";
import type { InitiatePaymentRefundInput } from "@selvanta/validation";
import { env } from "../../config/env.js";
import {
  assertStoreRazorpayModeMatchesServer,
  createRazorpayRefund,
  parseRazorpayRefundDetail,
  RazorpayApiError,
  type RazorpayMode,
  type RazorpayRefundCreator,
} from "../../integrations/razorpay/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { paiseToJson } from "../../utils/money.js";
import { withSerializableRetry } from "../inventory/reservations.service.js";

const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{8,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RefundServiceDeps {
  createRazorpayRefund?: RazorpayRefundCreator;
  serverRazorpayKeyId?: string | null;
  nodeEnv?: string;
}

export function serializePaymentRefund(refund: PrismaPaymentRefund): PaymentRefundRecord {
  return {
    id: refund.id,
    storeId: refund.storeId,
    orderId: refund.orderId,
    paymentId: refund.paymentId,
    idempotencyKey: refund.idempotencyKey,
    provider: refund.provider,
    providerRefundId: refund.providerRefundId,
    amountPaise: paiseToJson(refund.amount),
    currency: refund.currency,
    status: refund.status,
    reason: refund.reason,
    failureReason: refund.failureReason,
    processedAt: refund.processedAt ? refund.processedAt.toISOString() : null,
    createdAt: refund.createdAt.toISOString(),
    updatedAt: refund.updatedAt.toISOString(),
  };
}

function validateRefundIdempotencyKey(rawKey: string | undefined): string {
  const trimmed = rawKey?.trim() ?? "";
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new AppError(
      400,
      "MISSING_IDEMPOTENCY_KEY",
      "A valid Idempotency-Key header (8–128 printable ASCII characters) is required to initiate a refund.",
    );
  }
  return trimmed;
}

export async function listStoreOrderRefunds(
  db: PrismaClient,
  authorizedStoreId: string,
  orderId: string,
): Promise<PaymentRefundRecord[]> {
  const order = await db.order.findFirst({
    where: { id: orderId, storeId: authorizedStoreId },
    select: { id: true },
  });
  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
  }

  const refunds = await db.paymentRefund.findMany({
    where: { storeId: authorizedStoreId, orderId },
    orderBy: { createdAt: "desc" },
  });
  return refunds.map(serializePaymentRefund);
}

/**
 * Initiates an idempotent full or partial Razorpay refund in integer paise.
 *
 * Canonical lock order:
 *   Level 3 (orders FOR UPDATE) -> Level 4 (payments FOR UPDATE) -> Level 8 (payment_refunds FOR UPDATE)
 *
 * - Reserves refund budget in PostgreSQL (status = INITIATED) BEFORE calling Razorpay API.
 * - Replaying with the same (storeId, idempotencyKey) and matching order/amount returns the
 *   existing refund record with zero duplicate Razorpay POST calls.
 * - Definitive 4xx Razorpay rejections transition refund -> FAILED (releasing budget).
 * - Uncertain timeout/network/5xx errors keep refund -> PENDING (preserving budget so a retry
 *   cannot double-refund while awaiting webhook confirmation).
 */
export async function initiateStorePaymentRefund(
  db: PrismaClient,
  authorizedStoreId: string,
  orderId: string,
  input: InitiatePaymentRefundInput,
  options: {
    idempotencyKey?: string;
    actorUserId?: string;
    deps?: RefundServiceDeps;
  } = {},
): Promise<{ refund: PaymentRefundRecord; replayed: boolean }> {
  const idempotencyKey = validateRefundIdempotencyKey(options.idempotencyKey);
  const requestedPaise = input.amountPaise !== undefined ? BigInt(input.amountPaise) : undefined;
  const reason = input.reason?.trim() ? input.reason.trim().slice(0, 500) : null;

  // Fast idempotent replay check on (storeId, idempotencyKey)
  const existingByKey = await db.paymentRefund.findUnique({
    where: { storeId_idempotencyKey: { storeId: authorizedStoreId, idempotencyKey } },
  });
  if (existingByKey) {
    if (
      existingByKey.orderId !== orderId ||
      (requestedPaise !== undefined && existingByKey.amount !== requestedPaise)
    ) {
      throw new AppError(
        409,
        "IDEMPOTENCY_KEY_CONFLICT",
        "Idempotency-Key was already used for a different refund order or amount.",
      );
    }
    return { refund: serializePaymentRefund(existingByKey), replayed: true };
  }

  // Enforce strict Razorpay test/live mode alignment before initiating refund
  const rzpAccount = await db.paymentAccount.findUnique({
    where: { storeId_provider: { storeId: authorizedStoreId, provider: "RAZORPAY" } },
    select: { mode: true, publicKeyId: true },
  });
  const storeMode: RazorpayMode = rzpAccount?.mode === "live" ? "live" : "test";
  assertStoreRazorpayModeMatchesServer({
    storeMode,
    storePublicKeyId: rzpAccount?.publicKeyId ?? null,
    serverKeyId:
      options.deps?.serverRazorpayKeyId !== undefined
        ? options.deps.serverRazorpayKeyId
        : env.RAZORPAY_KEY_ID?.trim(),
    nodeEnv: options.deps?.nodeEnv ?? env.NODE_ENV,
  });

  // Tx 1: Reserve refund budget atomically in canonical lock order (Level 3 -> Level 4 -> Level 8)
  let reserved:
    | { kind: "REPLAY"; refund: PrismaPaymentRefund }
    | {
        kind: "CREATED";
        refund: PrismaPaymentRefund;
        providerPaymentId: string;
        paymentAmount: bigint;
      };

  try {
    reserved = await withSerializableRetry(() =>
      db.$transaction(async (tx) => {
        // Level 3: lock order
        const lockedOrders = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "orders"
        WHERE "id" = ${orderId}::uuid
          AND "store_id" = ${authorizedStoreId}::uuid
        FOR UPDATE
      `;
        if (!lockedOrders[0]) {
          throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
        }

        // Re-check idempotency key under order lock
        const racedExisting = await tx.paymentRefund.findUnique({
          where: { storeId_idempotencyKey: { storeId: authorizedStoreId, idempotencyKey } },
        });
        if (racedExisting) {
          if (
            racedExisting.orderId !== orderId ||
            (requestedPaise !== undefined && racedExisting.amount !== requestedPaise)
          ) {
            throw new AppError(
              409,
              "IDEMPOTENCY_KEY_CONFLICT",
              "Idempotency-Key was already used for a different refund order or amount.",
            );
          }
          return { kind: "REPLAY" as const, refund: racedExisting };
        }

        // Level 4: lock payments for this order
        const lockedPayments = await tx.$queryRaw<
          Array<{
            id: string;
            provider: string;
            provider_payment_id: string | null;
            amount: bigint;
            currency: string;
            status: string;
          }>
        >`
        SELECT
          "id",
          "provider"::text AS "provider",
          "provider_payment_id",
          "amount",
          "currency",
          "status"::text AS "status"
        FROM "payments"
        WHERE "order_id" = ${orderId}::uuid
          AND "store_id" = ${authorizedStoreId}::uuid
        ORDER BY "id" ASC
        FOR UPDATE
      `;

        const payment = lockedPayments.find((p) => p.provider === "RAZORPAY");
        if (!payment) {
          throw new AppError(
            409,
            "PAYMENT_NOT_REFUNDABLE",
            "Only captured online Razorpay payments can be refunded through Razorpay.",
          );
        }

        if (payment.status === "REFUNDED") {
          throw new AppError(
            409,
            "PAYMENT_ALREADY_FULLY_REFUNDED",
            "This payment has already been fully refunded.",
          );
        }

        if (payment.status !== "CAPTURED" || !payment.provider_payment_id) {
          throw new AppError(
            409,
            "PAYMENT_NOT_CAPTURED",
            `Cannot refund payment in status ${payment.status} without a captured provider payment ID.`,
          );
        }

        // Level 8: lock existing refunds for this payment
        const existingRefunds = await tx.$queryRaw<
          Array<{ id: string; amount: bigint; status: string }>
        >`
        SELECT "id", "amount", "status"::text AS "status"
        FROM "payment_refunds"
        WHERE "payment_id" = ${payment.id}::uuid
          AND "store_id" = ${authorizedStoreId}::uuid
        ORDER BY "id" ASC
        FOR UPDATE
      `;

        let committedTotal = 0n;
        for (const r of existingRefunds) {
          if (r.status !== "FAILED") {
            committedTotal += BigInt(r.amount);
          }
        }

        const paymentAmount = BigInt(payment.amount);
        const remaining = paymentAmount - committedTotal;
        if (remaining <= 0n) {
          throw new AppError(
            409,
            "REFUND_EXCEEDS_PAYMENT_AMOUNT",
            "No refundable balance remains on this payment.",
          );
        }

        const refundAmount = requestedPaise ?? remaining;
        if (refundAmount <= 0n || refundAmount > remaining) {
          throw new AppError(
            409,
            "REFUND_EXCEEDS_PAYMENT_AMOUNT",
            `Requested refund (${refundAmount.toString()} paise) exceeds remaining refundable amount (${remaining.toString()} paise).`,
          );
        }

        const createdRefund = await tx.paymentRefund.create({
          data: {
            storeId: authorizedStoreId,
            orderId,
            paymentId: payment.id,
            idempotencyKey,
            provider: "RAZORPAY",
            amount: refundAmount,
            currency: payment.currency,
            status: "INITIATED",
            reason,
            initiatedByUserId: options.actorUserId ?? null,
          },
        });

        return {
          kind: "CREATED" as const,
          refund: createdRefund,
          providerPaymentId: payment.provider_payment_id,
          paymentAmount,
        };
      }),
    );
  } catch (error) {
    // Handle concurrent cross-order or same-order Idempotency-Key collision on (store_id, idempotency_key)
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await db.paymentRefund.findUnique({
        where: { storeId_idempotencyKey: { storeId: authorizedStoreId, idempotencyKey } },
      });
      if (existing) {
        if (
          existing.orderId !== orderId ||
          (requestedPaise !== undefined && existing.amount !== requestedPaise)
        ) {
          throw new AppError(
            409,
            "IDEMPOTENCY_KEY_CONFLICT",
            "Idempotency-Key was already used for a different refund order or amount.",
          );
        }
        return { refund: serializePaymentRefund(existing), replayed: true };
      }
    }
    throw error;
  }

  if (reserved.kind === "REPLAY") {
    return { refund: serializePaymentRefund(reserved.refund), replayed: true };
  }

  // External Razorpay Refund POST outside DB locks
  const createRefundFn = options.deps?.createRazorpayRefund ?? createRazorpayRefund;
  let rzpRefund;
  try {
    const rawRzp = await createRefundFn({
      providerPaymentId: reserved.providerPaymentId,
      amountPaise: reserved.refund.amount,
      receipt: `rfnd_${reserved.refund.id.slice(0, 32)}`,
      notes: {
        storeId: authorizedStoreId,
        orderId,
        paymentId: reserved.refund.paymentId,
        refundId: reserved.refund.id,
      },
    });
    rzpRefund = parseRazorpayRefundDetail(rawRzp);
  } catch (error) {
    const isDefinitiveRejection = error instanceof RazorpayApiError && error.isDefinitiveRejection;
    const now = new Date();
    const failMsg = error instanceof Error ? error.message.slice(0, 500) : "Refund request failed";

    await withSerializableRetry(() =>
      db.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "orders" WHERE "id" = ${orderId}::uuid FOR UPDATE
        `;
        await tx.$queryRaw`
          SELECT "id" FROM "payments" WHERE "id" = ${reserved.refund.paymentId}::uuid FOR UPDATE
        `;
        await tx.$queryRaw`
          SELECT "id" FROM "payment_refunds" WHERE "id" = ${reserved.refund.id}::uuid FOR UPDATE
        `;
        await tx.$executeRaw`
          UPDATE "payment_refunds"
          SET "status" = ${isDefinitiveRejection ? "FAILED" : "PENDING"}::"PaymentRefundStatus",
              "failure_reason" = ${failMsg},
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${reserved.refund.id}::uuid
            AND "status" = 'INITIATED'
        `;
      }),
    );

    if (isDefinitiveRejection) {
      throw error;
    }
    throw new AppError(
      503,
      "RAZORPAY_REFUND_STATE_UNKNOWN",
      "Refund request outcome could not be confirmed yet. Refund record is held in PENDING pending webhook confirmation; do not retry with a new Idempotency-Key.",
    );
  }

  // Tx 2: Finalize refund record & update payment/order status if 100% processed
  const now = new Date();
  const isAlreadyProcessed = rzpRefund.status === "processed";
  const finalized = await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Level 3 -> Level 4 -> Level 8
      const lockedOrders = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "orders"
        WHERE "id" = ${orderId}::uuid
        FOR UPDATE
      `;
      const lockedPayments = await tx.$queryRaw<
        Array<{ id: string; amount: bigint; status: string }>
      >`
        SELECT "id", "amount", "status"::text AS "status"
        FROM "payments"
        WHERE "id" = ${reserved.refund.paymentId}::uuid
        FOR UPDATE
      `;
      const lockedRefund = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "payment_refunds"
        WHERE "id" = ${reserved.refund.id}::uuid
        FOR UPDATE
      `;

      if (
        lockedRefund[0] &&
        lockedRefund[0].status !== "PROCESSED" &&
        lockedRefund[0].status !== "FAILED"
      ) {
        await tx.$executeRaw`
          UPDATE "payment_refunds"
          SET "provider_refund_id" = COALESCE("provider_refund_id", ${rzpRefund.id}),
              "status" = ${isAlreadyProcessed ? "PROCESSED" : "PENDING"}::"PaymentRefundStatus",
              "processed_at" = CASE
                WHEN ${isAlreadyProcessed} THEN COALESCE("processed_at", (${now}::timestamptz AT TIME ZONE 'UTC'))
                ELSE NULL
              END,
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${reserved.refund.id}::uuid
        `;
      }

      if (isAlreadyProcessed && lockedPayments[0]) {
        const sumRows = await tx.$queryRaw<Array<{ total_processed: bigint }>>`
          SELECT COALESCE(SUM("amount"), 0)::bigint AS "total_processed"
          FROM "payment_refunds"
          WHERE "payment_id" = ${reserved.refund.paymentId}::uuid
            AND "status" = 'PROCESSED'
        `;
        const totalProcessed = BigInt(sumRows[0]?.total_processed ?? 0);
        if (totalProcessed === BigInt(lockedPayments[0].amount)) {
          await tx.$executeRaw`
            UPDATE "payments"
            SET "status" = 'REFUNDED'::"PaymentStatus",
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ${reserved.refund.paymentId}::uuid
              AND "status" = 'CAPTURED'
          `;
          if (
            lockedOrders[0] &&
            ["CANCELLED", "RETURNED", "RETURN_REQUESTED"].includes(lockedOrders[0].status)
          ) {
            await tx.$executeRaw`
              UPDATE "orders"
              SET "status" = 'REFUNDED'::"OrderStatus",
                  "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
              WHERE "id" = ${orderId}::uuid
            `;
          }
        }
      }

      return tx.paymentRefund.findUniqueOrThrow({ where: { id: reserved.refund.id } });
    }),
  );

  return { refund: serializePaymentRefund(finalized), replayed: false };
}

/**
 * Handles Razorpay `refund.processed` and `refund.failed` webhooks idempotently
 * in canonical lock order (Level 3 orders -> Level 4 payments -> Level 8 payment_refunds).
 */
export async function handleRazorpayRefundWebhook(
  db: PrismaClient,
  eventType: "refund.processed" | "refund.failed",
  payloadObj: Record<string, unknown>,
): Promise<{ matched: boolean; refundId?: string }> {
  const refundWrapper = (payloadObj.refund as Record<string, unknown> | undefined) ?? {};
  const entity = (refundWrapper.entity as Record<string, unknown> | undefined) ?? {};
  const providerRefundId = typeof entity.id === "string" ? entity.id.trim() : "";
  const providerPaymentId = typeof entity.payment_id === "string" ? entity.payment_id.trim() : "";
  const rawAmount = entity.amount;
  const currency =
    typeof entity.currency === "string" ? entity.currency.trim().toUpperCase() : null;
  const notesObj =
    entity.notes && typeof entity.notes === "object" && !Array.isArray(entity.notes)
      ? (entity.notes as Record<string, unknown>)
      : undefined;
  const noteRefundId =
    typeof notesObj?.refundId === "string" && UUID_PATTERN.test(notesObj.refundId)
      ? notesObj.refundId
      : null;

  if (!providerRefundId || !providerPaymentId) {
    return { matched: false };
  }

  // Lock-free discovery of payment/order so we acquire Level 3 -> Level 4 -> Level 8 strictly
  let existingRefund = await db.paymentRefund.findUnique({
    where: { providerRefundId },
    select: { id: true, storeId: true, orderId: true, paymentId: true },
  });
  if (!existingRefund && noteRefundId) {
    existingRefund = await db.paymentRefund.findUnique({
      where: { id: noteRefundId },
      select: { id: true, storeId: true, orderId: true, paymentId: true },
    });
  }

  const paymentLookup = existingRefund
    ? {
        id: existingRefund.paymentId,
        storeId: existingRefund.storeId,
        orderId: existingRefund.orderId,
      }
    : await db.payment.findUnique({
        where: { providerPaymentId },
        select: { id: true, storeId: true, orderId: true },
      });

  if (!paymentLookup) {
    return { matched: false };
  }

  const webhookAmountPaise =
    typeof rawAmount === "number" && Number.isInteger(rawAmount) && rawAmount > 0
      ? BigInt(rawAmount)
      : null;
  const now = new Date();

  const resultRefundId = await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Level 3: lock order
      const lockedOrders = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "orders"
        WHERE "id" = ${paymentLookup.orderId}::uuid
        FOR UPDATE
      `;

      // Level 4: lock payment
      const lockedPayments = await tx.$queryRaw<
        Array<{ id: string; amount: bigint; currency: string; status: string }>
      >`
        SELECT "id", "amount", "currency", "status"::text AS "status"
        FROM "payments"
        WHERE "id" = ${paymentLookup.id}::uuid
        FOR UPDATE
      `;
      const payment = lockedPayments[0];
      if (!payment) {
        return null;
      }

      if (currency && currency !== payment.currency.trim().toUpperCase()) {
        throw new AppError(
          409,
          "REFUND_WEBHOOK_CURRENCY_MISMATCH",
          `Refund webhook currency (${currency}) does not match payment currency (${payment.currency}).`,
        );
      }

      // Level 8: lock refunds for this payment in deterministic id ASC order
      const lockedRefunds = await tx.$queryRaw<
        Array<{
          id: string;
          provider_refund_id: string | null;
          amount: bigint;
          status: string;
        }>
      >`
        SELECT "id", "provider_refund_id", "amount", "status"::text AS "status"
        FROM "payment_refunds"
        WHERE "payment_id" = ${payment.id}::uuid
          AND "store_id" = ${paymentLookup.storeId}::uuid
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      let targetRefund =
        lockedRefunds.find((r) => r.provider_refund_id === providerRefundId) ??
        (noteRefundId ? lockedRefunds.find((r) => r.id === noteRefundId) : undefined);

      if (eventType === "refund.processed") {
        if (targetRefund) {
          if (webhookAmountPaise !== null && BigInt(targetRefund.amount) !== webhookAmountPaise) {
            throw new AppError(
              409,
              "REFUND_WEBHOOK_AMOUNT_MISMATCH",
              `Refund webhook amount (${webhookAmountPaise.toString()}) disagrees with local refund (${targetRefund.amount.toString()}).`,
            );
          }
          if (targetRefund.status !== "PROCESSED" && targetRefund.status !== "FAILED") {
            await tx.$executeRaw`
              UPDATE "payment_refunds"
              SET "provider_refund_id" = COALESCE("provider_refund_id", ${providerRefundId}),
                  "status" = 'PROCESSED'::"PaymentRefundStatus",
                  "processed_at" = COALESCE("processed_at", (${now}::timestamptz AT TIME ZONE 'UTC')),
                  "failure_reason" = NULL,
                  "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
              WHERE "id" = ${targetRefund.id}::uuid
            `;
          }
        } else {
          // Refund initiated directly in Razorpay Dashboard -> track idempotently via webhook:<providerRefundId>
          if (webhookAmountPaise === null) {
            throw new AppError(
              400,
              "INVALID_REFUND_WEBHOOK_AMOUNT",
              "Refund webhook missing valid positive integer amount.",
            );
          }
          const created = await tx.paymentRefund.create({
            data: {
              storeId: paymentLookup.storeId,
              orderId: paymentLookup.orderId,
              paymentId: payment.id,
              idempotencyKey: `webhook:${providerRefundId}`,
              provider: "RAZORPAY",
              providerRefundId,
              amount: webhookAmountPaise,
              currency: currency ?? payment.currency,
              status: "PROCESSED",
              reason: "Recorded from Razorpay refund.processed webhook",
              processedAt: now,
            },
          });
          targetRefund = {
            id: created.id,
            provider_refund_id: created.providerRefundId,
            amount: created.amount,
            status: created.status,
          };
        }

        // Recompute total PROCESSED refunds; if equal to payment.amount -> mark payment (& eligible order) REFUNDED
        const sumRows = await tx.$queryRaw<Array<{ total_processed: bigint }>>`
          SELECT COALESCE(SUM("amount"), 0)::bigint AS "total_processed"
          FROM "payment_refunds"
          WHERE "payment_id" = ${payment.id}::uuid
            AND "status" = 'PROCESSED'
        `;
        const totalProcessed = BigInt(sumRows[0]?.total_processed ?? 0);
        if (totalProcessed === BigInt(payment.amount)) {
          await tx.$executeRaw`
            UPDATE "payments"
            SET "status" = 'REFUNDED'::"PaymentStatus",
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ${payment.id}::uuid
              AND "status" = 'CAPTURED'
          `;
          if (
            lockedOrders[0] &&
            ["CANCELLED", "RETURNED", "RETURN_REQUESTED"].includes(lockedOrders[0].status)
          ) {
            await tx.$executeRaw`
              UPDATE "orders"
              SET "status" = 'REFUNDED'::"OrderStatus",
                  "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
              WHERE "id" = ${paymentLookup.orderId}::uuid
            `;
          }
        }

        return targetRefund.id;
      }

      // eventType === "refund.failed"
      const failReason =
        typeof entity.error_description === "string" && entity.error_description.trim().length > 0
          ? entity.error_description.trim().slice(0, 500)
          : "Razorpay refund failed";

      if (targetRefund) {
        if (targetRefund.status !== "PROCESSED" && targetRefund.status !== "FAILED") {
          await tx.$executeRaw`
            UPDATE "payment_refunds"
            SET "provider_refund_id" = COALESCE("provider_refund_id", ${providerRefundId}),
                "status" = 'FAILED'::"PaymentRefundStatus",
                "failure_reason" = ${failReason},
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ${targetRefund.id}::uuid
          `;
        }
        return targetRefund.id;
      }

      if (webhookAmountPaise !== null) {
        const createdFailed = await tx.paymentRefund.create({
          data: {
            storeId: paymentLookup.storeId,
            orderId: paymentLookup.orderId,
            paymentId: payment.id,
            idempotencyKey: `webhook:${providerRefundId}`,
            provider: "RAZORPAY",
            providerRefundId,
            amount: webhookAmountPaise,
            currency: currency ?? payment.currency,
            status: "FAILED",
            failureReason: failReason,
          },
        });
        return createdFailed.id;
      }

      return null;
    }),
  );

  return resultRefundId ? { matched: true, refundId: resultRefundId } : { matched: false };
}
