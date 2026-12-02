import type { Payment as PrismaPayment, PrismaClient } from "@prisma/client";
import type {
  Order,
  PaymentRecord,
  PublicPaymentMethodsConfig,
  StorePaymentMethodsConfig,
} from "@selvanta/shared-types";
import type {
  UpdateStorePaymentMethodsInput,
  VerifyRazorpayPaymentInput,
} from "@selvanta/validation";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { sendTransactionalEmail, type EmailSender } from "../../integrations/email/index.js";
import {
  assertStoreRazorpayModeMatchesServer,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
  type RazorpayMode,
} from "../../integrations/razorpay/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { paiseToJson } from "../../utils/money.js";
import { withSerializableRetry } from "../inventory/reservations.service.js";
import { serializeOrder } from "../orders/orders.service.js";
import { dispatchOrderNotificationsViaOutbox } from "../outbox/outbox.service.js";
import {
  recoverSubscriptionCheckoutFromWebhook,
  type SubscriptionServiceDeps,
} from "../subscriptions/subscriptions.service.js";
import { handleRazorpayRefundWebhook } from "./refunds.service.js";

export function serializePayment(payment: PrismaPayment): PaymentRecord {
  return {
    id: payment.id,
    storeId: payment.storeId,
    orderId: payment.orderId,
    provider: payment.provider,
    providerOrderId: payment.providerOrderId,
    providerPaymentId: payment.providerPaymentId,
    amountPaise: paiseToJson(payment.amount),
    currency: payment.currency,
    status: payment.status,
    verifiedAt: payment.verifiedAt ? payment.verifiedAt.toISOString() : null,
    createdAt: payment.createdAt.toISOString(),
  };
}

function getServerRazorpayKeyId(): string | null {
  const key = env.RAZORPAY_KEY_ID?.trim();
  return key && key.length > 0 ? key : null;
}

export async function getStorePaymentMethods(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<StorePaymentMethodsConfig> {
  const accounts = await db.paymentAccount.findMany({
    where: { storeId: authorizedStoreId },
  });

  const cod = accounts.find((a) => a.provider === "COD");
  const razorpay = accounts.find((a) => a.provider === "RAZORPAY");
  const serverKey = getServerRazorpayKeyId();

  return {
    storeId: authorizedStoreId,
    codEnabled: cod ? cod.isEnabled : true,
    razorpayEnabled: razorpay ? razorpay.isEnabled : false,
    razorpayMode: razorpay?.mode === "live" ? "live" : "test",
    razorpayKeyId: razorpay?.publicKeyId ?? serverKey,
    serverRazorpayConfigured: Boolean(serverKey && env.RAZORPAY_KEY_SECRET?.trim()),
  };
}

export async function updateStorePaymentMethods(
  db: PrismaClient,
  authorizedStoreId: string,
  input: UpdateStorePaymentMethodsInput,
  modeGuardOverrides?: { serverRazorpayKeyId?: string | null; nodeEnv?: string },
): Promise<StorePaymentMethodsConfig> {
  if (
    input.razorpayEnabled !== undefined ||
    input.razorpayMode !== undefined ||
    input.razorpayKeyId !== undefined
  ) {
    const existingRzp = await db.paymentAccount.findUnique({
      where: { storeId_provider: { storeId: authorizedStoreId, provider: "RAZORPAY" } },
      select: { isEnabled: true, mode: true, publicKeyId: true },
    });
    const nextEnabled = input.razorpayEnabled ?? existingRzp?.isEnabled ?? false;
    const nextMode: RazorpayMode =
      (input.razorpayMode ?? (existingRzp?.mode === "live" ? "live" : "test")) === "live"
        ? "live"
        : "test";
    const nextPublicKeyId =
      input.razorpayKeyId !== undefined ? input.razorpayKeyId : (existingRzp?.publicKeyId ?? null);

    // Always validate store mode <-> key prefix alignment; when enabling Razorpay (or setting mode/key),
    // strictly enforce alignment with server RAZORPAY_KEY_ID and NODE_ENV.
    if (nextEnabled || input.razorpayMode !== undefined || input.razorpayKeyId !== undefined) {
      assertStoreRazorpayModeMatchesServer({
        storeMode: nextMode,
        storePublicKeyId: nextPublicKeyId,
        serverKeyId:
          modeGuardOverrides?.serverRazorpayKeyId !== undefined
            ? modeGuardOverrides.serverRazorpayKeyId
            : env.RAZORPAY_KEY_ID?.trim(),
        nodeEnv: modeGuardOverrides?.nodeEnv ?? env.NODE_ENV,
      });
    }
  }

  await db.$transaction(async (tx) => {
    if (input.codEnabled !== undefined) {
      await tx.paymentAccount.upsert({
        where: { storeId_provider: { storeId: authorizedStoreId, provider: "COD" } },
        update: { isEnabled: input.codEnabled },
        create: {
          storeId: authorizedStoreId,
          provider: "COD",
          isEnabled: input.codEnabled,
          mode: "live",
        },
      });
    }

    if (
      input.razorpayEnabled !== undefined ||
      input.razorpayMode !== undefined ||
      input.razorpayKeyId !== undefined
    ) {
      await tx.paymentAccount.upsert({
        where: { storeId_provider: { storeId: authorizedStoreId, provider: "RAZORPAY" } },
        update: {
          ...(input.razorpayEnabled !== undefined ? { isEnabled: input.razorpayEnabled } : {}),
          ...(input.razorpayMode !== undefined ? { mode: input.razorpayMode } : {}),
          ...(input.razorpayKeyId !== undefined ? { publicKeyId: input.razorpayKeyId } : {}),
        },
        create: {
          storeId: authorizedStoreId,
          provider: "RAZORPAY",
          isEnabled: input.razorpayEnabled ?? false,
          mode: input.razorpayMode ?? "test",
          publicKeyId: input.razorpayKeyId ?? null,
        },
      });
    }
  });

  return getStorePaymentMethods(db, authorizedStoreId);
}

export async function getPublicPaymentMethods(
  db: PrismaClient,
  storeId: string,
): Promise<PublicPaymentMethodsConfig> {
  const config = await getStorePaymentMethods(db, storeId);
  return {
    codEnabled: config.codEnabled,
    razorpayEnabled: config.razorpayEnabled,
    razorpayKeyId: config.razorpayEnabled ? config.razorpayKeyId : null,
    supportedOnlineLabels: config.razorpayEnabled
      ? ["Google Pay (GPay)", "PhonePe", "UPI", "Debit / Credit Cards", "NetBanking"]
      : [],
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Atomically transitions a verified Razorpay payment to CAPTURED, confirms the pending order,
 * consumes ACTIVE inventory reservations (decrementing both quantity and reserved), and clears cart_items.
 *
 * If the payment capture arrives AFTER the order was cancelled, reservation expired/missing,
 * payment failed, or payment entered/resolved reconciliation, NEVER confirms the order and NEVER
 * deducts inventory: durably commits `late_capture_detected_at`, preserves provider payment/order
 * evidence, sets `RECONCILIATION_REQUIRED` (if unresolved), and appends an immutable
 * `LATE_CAPTURE_DETECTED` record to `payment_reconciliation_logs` so the cart is immediately held.
 *
 * Strictly follows canonical lock order:
 *   Level 2 (carts) -> Level 3 (orders) -> Level 4 (payments) -> Level 5 (inventories) -> Level 6 (inventory_reservations).
 */
async function capturePaymentAndConfirmOrder(
  db: PrismaClient,
  paymentId: string,
  providerPaymentId: string,
  options: { source: "VERIFY" | "WEBHOOK"; providerOrderId?: string } = { source: "VERIFY" },
): Promise<{
  order: Order;
  payment: PaymentRecord;
  alreadyCaptured: boolean;
  lateCaptureDetected: boolean;
}> {
  // Lock-free pre-read of orderId & cartId so we can lock Level 2 (carts) before Level 3 (orders)
  const paymentLookup = await db.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      orderId: true,
      order: { select: { cartId: true } },
    },
  });
  if (!paymentLookup) {
    throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment record not found.");
  }

  const now = new Date();
  const result = await withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      // Level 2: lock cart (if present) BEFORE Level 3 (orders)
      if (paymentLookup.order.cartId) {
        await tx.$queryRaw`
          SELECT "id"
          FROM "carts"
          WHERE "id" = ${paymentLookup.order.cartId}::uuid
          FOR NO KEY UPDATE
        `;
      }

      // Level 3: lock order
      await tx.$queryRaw`
        SELECT "id"
        FROM "orders"
        WHERE "id" = ${paymentLookup.orderId}::uuid
        FOR UPDATE
      `;

      // Level 4: lock payment
      await tx.$queryRaw`
        SELECT "id"
        FROM "payments"
        WHERE "id" = ${paymentId}::uuid
        FOR UPDATE
      `;

      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: {
          order: {
            include: { items: true },
          },
        },
      });

      if (!payment) {
        throw new AppError(404, "PAYMENT_NOT_FOUND", "Payment record not found.");
      }

      if (
        payment.status === "CAPTURED" &&
        payment.order.status !== "PENDING_PAYMENT" &&
        payment.lateCaptureDetectedAt === null
      ) {
        return {
          order: payment.order,
          payment,
          alreadyCaptured: true,
          lateCaptureDetected: false,
        };
      }

      const recordLateCaptureInTx = async (reasonDetail: string) => {
        const evidenceNote = [payment.failureReason, reasonDetail].filter(Boolean).join(" | ");
        const canSetProviderOrderId =
          payment.providerOrderId === null && Boolean(options.providerOrderId);
        const existingWithProviderPayId =
          payment.providerPaymentId === null
            ? await tx.payment.findUnique({
                where: { providerPaymentId },
                select: { id: true },
              })
            : null;
        const canSetProviderPaymentId =
          payment.providerPaymentId === null && !existingWithProviderPayId;

        if (payment.reconciliationResolvedAt === null) {
          await tx.$executeRaw`
            UPDATE "payments"
            SET "late_capture_detected_at" = COALESCE("late_capture_detected_at", (${now}::timestamptz AT TIME ZONE 'UTC')),
                "provider_order_state" = 'RECONCILIATION_REQUIRED'::"ProviderOrderState",
                "provider_order_id" = CASE WHEN ${canSetProviderOrderId} THEN ${options.providerOrderId ?? null} ELSE "provider_order_id" END,
                "provider_payment_id" = CASE WHEN ${canSetProviderPaymentId} THEN ${providerPaymentId} ELSE "provider_payment_id" END,
                "failure_reason" = ${evidenceNote.slice(0, 500)},
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ${payment.id}::uuid
          `;
        } else {
          // Previously resolved payment: immutable trigger preserves resolution columns & provider_order_state,
          // while permitting late_capture_detected_at to be durably stamped to immediately re-block the cart.
          await tx.$executeRaw`
            UPDATE "payments"
            SET "late_capture_detected_at" = COALESCE("late_capture_detected_at", (${now}::timestamptz AT TIME ZONE 'UTC')),
                "provider_payment_id" = CASE WHEN ${canSetProviderPaymentId} THEN ${providerPaymentId} ELSE "provider_payment_id" END,
                "failure_reason" = ${evidenceNote.slice(0, 500)},
                "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
            WHERE "id" = ${payment.id}::uuid
          `;
        }

        await tx.paymentReconciliationLog.create({
          data: {
            storeId: payment.storeId,
            orderId: payment.orderId,
            paymentId: payment.id,
            attestationId: payment.reconciliationAttestationId,
            eventType: "LATE_CAPTURE_DETECTED",
            actorFirebaseUid:
              options.source === "WEBHOOK" ? "system:razorpay-webhook" : "system:storefront-verify",
            actorEmail: "system@selvanta.internal",
            errorCode: "LATE_PAYMENT_CAPTURE_DETECTED",
            details: {
              source: options.source,
              providerOrderId: options.providerOrderId ?? payment.providerOrderId,
              providerPaymentId,
              orderStatus: payment.order.status,
              paymentStatus: payment.status,
              providerOrderState: payment.providerOrderState,
              wasPreviouslyResolved: payment.reconciliationResolvedAt !== null,
              reason: reasonDetail,
            },
          },
        });

        const updatedLatePayment = await tx.payment.findUniqueOrThrow({
          where: { id: payment.id },
        });
        return {
          order: payment.order,
          payment: updatedLatePayment,
          alreadyCaptured: false,
          lateCaptureDetected: true,
        };
      };

      // Anomalous / late-capture states MUST NEVER confirm the order or deduct inventory
      if (
        payment.order.status !== "PENDING_PAYMENT" ||
        payment.status === "FAILED" ||
        payment.providerOrderState === "RECONCILIATION_REQUIRED" ||
        payment.providerOrderState === "REQUESTED_UNKNOWN" ||
        payment.reconciliationResolvedAt !== null ||
        payment.lateCaptureDetectedAt !== null
      ) {
        return recordLateCaptureInTx(
          `Late capture ${providerPaymentId} received while order=${payment.order.status}, payment=${payment.status}, providerOrderState=${payment.providerOrderState}, resolved=${payment.reconciliationResolvedAt !== null}.`,
        );
      }

      // Discover affected inventories for this order and lock at Level 5 (ORDER BY id ASC)
      const variantIds = Array.from(
        new Set(
          payment.order.items
            .map((item) => item.variantId)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      const invRows =
        variantIds.length > 0
          ? await tx.$queryRaw<
              Array<{ id: string; variant_id: string; quantity: number; reserved: number }>
            >`
              SELECT "id", "variant_id", "quantity", "reserved"
              FROM "inventories"
              WHERE "variant_id" = ANY(${variantIds}::uuid[])
              ORDER BY "id" ASC
              FOR UPDATE
            `
          : [];

      const invByVariantId = new Map(invRows.map((row) => [row.variant_id, row]));

      // Level 6: lock all reservations for this order (ORDER BY id ASC)
      const orderReservations = await tx.$queryRaw<
        Array<{
          id: string;
          variant_id: string;
          inventory_id: string;
          quantity: number;
          status: string;
        }>
      >`
        SELECT "id", "variant_id", "inventory_id", "quantity", "status"::text AS "status"
        FROM "inventory_reservations"
        WHERE "order_id" = ${payment.orderId}::uuid
        ORDER BY "id" ASC
        FOR UPDATE
      `;

      const activeResByVariant = new Map(
        orderReservations.filter((r) => r.status === "ACTIVE").map((r) => [r.variant_id, r]),
      );

      // Verify ALL order items still have valid ACTIVE reservations before mutating stock
      for (const item of payment.order.items) {
        if (!item.variantId) continue;
        const inv = invByVariantId.get(item.variantId);
        const activeRes = activeResByVariant.get(item.variantId);

        if (
          !inv ||
          !activeRes ||
          activeRes.quantity < item.quantity ||
          inv.quantity < item.quantity ||
          inv.reserved < item.quantity
        ) {
          return recordLateCaptureInTx(
            `Late capture ${providerPaymentId} arrived after stock reservation for "${item.productName}" expired or became unavailable.`,
          );
        }
      }

      // Consume reservations and decrement quantity & reserved atomically
      for (const item of payment.order.items) {
        if (!item.variantId) continue;
        const inv = invByVariantId.get(item.variantId)!;
        const activeRes = activeResByVariant.get(item.variantId)!;

        await tx.$executeRaw`
          UPDATE "inventory_reservations"
          SET "status" = 'CONSUMED',
              "consumed_at" = (${now}::timestamptz AT TIME ZONE 'UTC'),
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${activeRes.id}::uuid
            AND "status" = 'ACTIVE'
        `;

        await tx.$executeRaw`
          UPDATE "inventories"
          SET "quantity" = "quantity" - ${item.quantity},
              "reserved" = "reserved" - ${item.quantity},
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${inv.id}::uuid
        `;
      }

      const updatedPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "CAPTURED",
          providerPaymentId,
          verifiedAt: now,
        },
      });

      const updatedOrder = await tx.order.update({
        where: { id: payment.orderId },
        data: {
          status: "CONFIRMED",
        },
        include: { items: true },
      });

      if (payment.order.cartId) {
        await tx.cartItem.deleteMany({ where: { cartId: payment.order.cartId } });
      }

      return {
        order: updatedOrder,
        payment: updatedPayment,
        alreadyCaptured: false,
        lateCaptureDetected: false,
      };
    }),
  );

  return {
    order: serializeOrder(result.order),
    payment: serializePayment(result.payment),
    alreadyCaptured: result.alreadyCaptured,
    lateCaptureDetected: result.lateCaptureDetected,
  };
}

export async function resolveStoreContactContext(
  db: PrismaClient,
  storeId: string,
): Promise<{ storeName: string; supportEmail: string | null }> {
  const store = await db.store.findUnique({
    where: { id: storeId },
    include: {
      settings: { select: { supportEmail: true, legalBusinessName: true } },
      owner: { select: { email: true } },
    },
  });
  if (!store) {
    return { storeName: "SELVANTA Store", supportEmail: null };
  }
  const supportEmail =
    store.settings?.supportEmail?.trim() ||
    store.contactEmail?.trim() ||
    store.owner.email?.trim() ||
    null;
  return {
    storeName: store.name,
    supportEmail,
  };
}

export async function notifyStoreOrderConfirmed(
  db: PrismaClient,
  storeId: string,
  order: Order,
  emailSender: EmailSender = sendTransactionalEmail,
): Promise<void> {
  const storeCtx = await resolveStoreContactContext(db, storeId);
  const shippingAddress = [
    order.shippingAddressLine1,
    order.shippingAddressLine2,
    order.shippingCity,
    order.shippingState,
    order.shippingPostalCode,
  ]
    .filter(Boolean)
    .join(", ");

  await dispatchOrderNotificationsViaOutbox(
    db,
    {
      storeId,
      orderId: order.id,
      payload: {
        storeName: storeCtx.storeName,
        storeSupportEmail: storeCtx.supportEmail,
        orderNumber: order.orderNumber,
        paymentMethod: order.paymentMethod,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        customerPhone: order.customerPhone,
        shippingAddress,
        totalPaise: order.totalPaise,
        items: order.items.map((item) => ({
          productName: item.productName,
          quantity: item.quantity,
          lineTotalPaise: item.lineTotalPaise,
        })),
      },
    },
    emailSender,
  );
}

export async function verifyStorefrontRazorpayPayment(
  db: PrismaClient,
  storeId: string,
  paymentId: string,
  input: VerifyRazorpayPaymentInput,
  keySecretOverride?: string,
  emailSender?: EmailSender,
): Promise<{ order: Order; payment: PaymentRecord }> {
  const keySecret = keySecretOverride ?? env.RAZORPAY_KEY_SECRET?.trim();
  if (!keySecret) {
    throw new AppError(
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED",
      "Razorpay verification secret is not configured on the server.",
    );
  }

  const payment = await db.payment.findFirst({
    where: { id: paymentId, storeId, provider: "RAZORPAY" },
  });

  if (!payment || payment.providerOrderId !== input.razorpayOrderId) {
    throw new AppError(
      404,
      "PAYMENT_NOT_FOUND",
      "Matching payment record not found for this store.",
    );
  }

  const valid = verifyRazorpayCheckoutSignature({
    razorpayOrderId: input.razorpayOrderId,
    razorpayPaymentId: input.razorpayPaymentId,
    razorpaySignature: input.razorpaySignature,
    keySecret,
  });

  if (!valid) {
    throw new AppError(
      401,
      "INVALID_PAYMENT_SIGNATURE",
      "Payment signature verification failed. Order remains pending.",
    );
  }

  const confirmed = await capturePaymentAndConfirmOrder(db, payment.id, input.razorpayPaymentId, {
    source: "VERIFY",
    providerOrderId: input.razorpayOrderId,
  });
  if (confirmed.lateCaptureDetected) {
    throw new AppError(
      409,
      "LATE_PAYMENT_CAPTURE_DETECTED",
      "Payment was received after the checkout reservation expired or entered reconciliation. Your cart is held for payment verification; please do not make another payment.",
    );
  }
  if (!confirmed.alreadyCaptured) {
    await notifyStoreOrderConfirmed(db, storeId, confirmed.order, emailSender);
  }
  return { order: confirmed.order, payment: confirmed.payment };
}

const WEBHOOK_IN_PROGRESS_LEASE_MS = 60_000;

export interface ProcessWebhookResult {
  processed: boolean;
  duplicate: boolean;
  lateCaptureDetected?: boolean;
  refundId?: string;
  subscriptionRecoveredStoreId?: string;
}

/**
 * Atomically claims a webhook event in `payment_webhooks` with safe transient-failure retry:
 * - First arrival inserts `status = 'PROCESSING', attempt_count = 1`.
 * - Duplicate arrival after `PROCESSED` returns `{ duplicate: true }` with zero re-execution.
 * - Arrival after a prior `FAILED` attempt (or stale `PROCESSING` > 60s) reclaims ownership
 *   atomically (`status = 'PROCESSING', attempt_count = attempt_count + 1`) so Razorpay retries
 *   recover cleanly without losing events or double-processing completed events.
 */
async function claimWebhookEvent(
  db: PrismaClient,
  eventId: string,
  eventType: string,
  parsedBody: Record<string, unknown>,
): Promise<
  | { claimed: true; webhookRowId: string; attemptCount: number }
  | { claimed: false; reason: "DUPLICATE" | "IN_PROGRESS" }
> {
  const now = new Date();

  const inserted = await db.$queryRaw<Array<{ id: string; attempt_count: number }>>`
    INSERT INTO "payment_webhooks" (
      "id", "provider", "event_id", "event_type", "payload",
      "status", "attempt_count", "last_error", "processed_at", "updated_at"
    )
    VALUES (
      gen_random_uuid(),
      'RAZORPAY'::"PaymentProvider",
      ${eventId},
      ${eventType},
      ${JSON.stringify(parsedBody)}::jsonb,
      'PROCESSING'::"PaymentWebhookStatus",
      1,
      NULL,
      (${now}::timestamptz AT TIME ZONE 'UTC'),
      (${now}::timestamptz AT TIME ZONE 'UTC')
    )
    ON CONFLICT ("event_id") DO NOTHING
    RETURNING "id", "attempt_count"
  `;

  if (inserted[0]) {
    return {
      claimed: true,
      webhookRowId: inserted[0].id,
      attemptCount: Number(inserted[0].attempt_count),
    };
  }

  return withSerializableRetry(() =>
    db.$transaction(async (tx) => {
      const existingRows = await tx.$queryRaw<
        Array<{ id: string; status: string; updated_at: Date }>
      >`
        SELECT "id", "status"::text AS "status", "updated_at"
        FROM "payment_webhooks"
        WHERE "event_id" = ${eventId}
        FOR UPDATE
      `;
      const existing = existingRows[0];
      if (!existing) {
        return { claimed: false as const, reason: "IN_PROGRESS" as const };
      }
      if (existing.status === "PROCESSED") {
        return { claimed: false as const, reason: "DUPLICATE" as const };
      }

      const staleCutoff = new Date(now.getTime() - WEBHOOK_IN_PROGRESS_LEASE_MS);
      const isStaleProcessing =
        existing.status === "PROCESSING" && existing.updated_at.getTime() <= staleCutoff.getTime();

      if (existing.status === "FAILED" || isStaleProcessing) {
        const reclaimed = await tx.$queryRaw<Array<{ attempt_count: number }>>`
          UPDATE "payment_webhooks"
          SET "status" = 'PROCESSING'::"PaymentWebhookStatus",
              "attempt_count" = "attempt_count" + 1,
              "last_error" = NULL,
              "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
          WHERE "id" = ${existing.id}::uuid
          RETURNING "attempt_count"
        `;
        return {
          claimed: true as const,
          webhookRowId: existing.id,
          attemptCount: Number(reclaimed[0]?.attempt_count ?? 1),
        };
      }

      return { claimed: false as const, reason: "IN_PROGRESS" as const };
    }),
  );
}

export async function processRazorpayWebhook(
  db: PrismaClient,
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  eventIdHeader: string | undefined,
  parsedBody: Record<string, unknown>,
  webhookSecretOverride?: string,
  subscriptionDeps?: SubscriptionServiceDeps,
): Promise<ProcessWebhookResult> {
  const webhookSecret = webhookSecretOverride ?? env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    throw new AppError(
      503,
      "WEBHOOK_NOT_CONFIGURED",
      "Razorpay webhook secret is not configured on the server.",
    );
  }

  if (!verifyRazorpayWebhookSignature(rawBody, signatureHeader, webhookSecret)) {
    throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Invalid Razorpay webhook signature.");
  }

  const eventType = typeof parsedBody.event === "string" ? parsedBody.event : "unknown";
  const payloadObj = (parsedBody.payload as Record<string, unknown> | undefined) ?? {};
  const paymentWrapper = (payloadObj.payment as Record<string, unknown> | undefined) ?? {};
  const entity = (paymentWrapper.entity as Record<string, unknown> | undefined) ?? {};
  const refundWrapper = (payloadObj.refund as Record<string, unknown> | undefined) ?? {};
  const refundEntity = (refundWrapper.entity as Record<string, unknown> | undefined) ?? {};
  const providerOrderId = typeof entity.order_id === "string" ? entity.order_id : null;
  const providerPaymentId = typeof entity.id === "string" ? entity.id : null;
  const providerRefundId = typeof refundEntity.id === "string" ? refundEntity.id : null;
  const notesObj =
    entity.notes && typeof entity.notes === "object" && !Array.isArray(entity.notes)
      ? (entity.notes as Record<string, unknown>)
      : undefined;

  const eventId =
    eventIdHeader?.trim() ||
    `${eventType}:${providerOrderId ?? providerRefundId ?? "none"}:${providerPaymentId ?? "none"}`;

  const claim = await claimWebhookEvent(db, eventId, eventType, parsedBody);
  if (!claim.claimed) {
    if (claim.reason === "IN_PROGRESS") {
      throw new AppError(
        503,
        "WEBHOOK_IN_PROGRESS",
        "Webhook event is currently being processed by another worker; retry shortly.",
      );
    }
    return { processed: false, duplicate: true };
  }

  try {
    let result: ProcessWebhookResult = { processed: true, duplicate: false };

    if (eventType === "payment.captured" && providerOrderId && providerPaymentId) {
      let payment = await db.payment.findUnique({
        where: { providerOrderId },
      });
      // Fallback for REQUESTED_UNKNOWN storefront payments where provider_order_id was not yet persisted
      if (
        !payment &&
        typeof notesObj?.orderId === "string" &&
        UUID_PATTERN.test(notesObj.orderId)
      ) {
        const noteStoreId =
          typeof notesObj.storeId === "string" && UUID_PATTERN.test(notesObj.storeId)
            ? notesObj.storeId
            : undefined;
        payment = await db.payment.findFirst({
          where: {
            orderId: notesObj.orderId,
            provider: "RAZORPAY",
            ...(noteStoreId ? { storeId: noteStoreId } : {}),
          },
        });
      }

      if (payment) {
        const captured = await capturePaymentAndConfirmOrder(db, payment.id, providerPaymentId, {
          source: "WEBHOOK",
          providerOrderId,
        });
        result = {
          processed: true,
          duplicate: false,
          ...(captured.lateCaptureDetected ? { lateCaptureDetected: true } : {}),
        };
      } else {
        // Subscription payment capture recovery (public onboarding OR existing store upgrade)
        const webhookAmountPaise =
          typeof entity.amount === "number" && Number.isInteger(entity.amount) && entity.amount > 0
            ? BigInt(entity.amount)
            : typeof entity.amount === "string" && /^[1-9]\d*$/.test(entity.amount.trim())
              ? BigInt(entity.amount.trim())
              : null;
        const webhookCurrency =
          typeof entity.currency === "string" && entity.currency.trim().length > 0
            ? entity.currency.trim().toUpperCase()
            : null;
        const subRecovered = await recoverSubscriptionCheckoutFromWebhook(
          db,
          {
            providerOrderId,
            providerPaymentId,
            amountPaise: webhookAmountPaise,
            currency: webhookCurrency,
          },
          subscriptionDeps,
        );
        if (subRecovered.matched) {
          result = {
            processed: true,
            duplicate: false,
            ...(subRecovered.storeId ? { subscriptionRecoveredStoreId: subRecovered.storeId } : {}),
          };
        }
      }
    } else if (eventType === "payment.failed" && providerOrderId) {
      const failedLookup = await db.payment.findUnique({
        where: { providerOrderId },
        select: { id: true, orderId: true },
      });
      if (failedLookup) {
        const reason =
          typeof entity.error_description === "string"
            ? entity.error_description
            : "Payment failed";
        const now = new Date();
        // Canonical lock order: Level 3 (orders) -> Level 4 (payments)
        await withSerializableRetry(() =>
          db.$transaction(async (tx) => {
            await tx.$queryRaw`
              SELECT "id" FROM "orders" WHERE "id" = ${failedLookup.orderId}::uuid FOR UPDATE
            `;
            await tx.$queryRaw`
              SELECT "id" FROM "payments" WHERE "id" = ${failedLookup.id}::uuid FOR UPDATE
            `;
            await tx.$executeRaw`
              UPDATE "payments"
              SET "status" = 'FAILED'::"PaymentStatus",
                  "failure_reason" = ${reason.slice(0, 500)},
                  "updated_at" = (${now}::timestamptz AT TIME ZONE 'UTC')
              WHERE "id" = ${failedLookup.id}::uuid
                AND "status" NOT IN ('CAPTURED', 'REFUNDED')
                AND "late_capture_detected_at" IS NULL
                AND "reconciliation_resolved_at" IS NULL
            `;
          }),
        );
      } else {
        // Mark unpaid pending subscription checkout as FAILED if matching providerOrderId
        await db.subscriptionCheckout.updateMany({
          where: { providerOrderId, status: "PENDING_PAYMENT" },
          data: { status: "FAILED" },
        });
      }
    } else if (eventType === "refund.processed" || eventType === "refund.failed") {
      const refundResult = await handleRazorpayRefundWebhook(db, eventType, payloadObj);
      result = {
        processed: true,
        duplicate: false,
        ...(refundResult.refundId ? { refundId: refundResult.refundId } : {}),
      };
    }

    const completedNow = new Date();
    const updatedCount = await db.$executeRaw`
      UPDATE "payment_webhooks"
      SET "status" = 'PROCESSED'::"PaymentWebhookStatus",
          "completed_at" = (${completedNow}::timestamptz AT TIME ZONE 'UTC'),
          "last_error" = NULL,
          "updated_at" = (${completedNow}::timestamptz AT TIME ZONE 'UTC')
      WHERE "id" = ${claim.webhookRowId}::uuid
        AND "status" = 'PROCESSING'::"PaymentWebhookStatus"
        AND "attempt_count" = ${claim.attemptCount}
    `;

    if (updatedCount !== 1) {
      logger.warn(
        {
          eventId,
          eventType,
          webhookRowId: claim.webhookRowId,
          attemptCount: claim.attemptCount,
          updatedCount,
        },
        "Stale webhook worker lost lease ownership before marking PROCESSED; ledger preserved",
      );
      return { processed: false, duplicate: true };
    }

    return result;
  } catch (error) {
    const failedNow = new Date();
    const errMsg = error instanceof Error ? error.message.slice(0, 500) : "Webhook handler failed";
    const updatedCount = await db.$executeRaw`
      UPDATE "payment_webhooks"
      SET "status" = 'FAILED'::"PaymentWebhookStatus",
          "last_error" = ${errMsg},
          "updated_at" = (${failedNow}::timestamptz AT TIME ZONE 'UTC')
      WHERE "id" = ${claim.webhookRowId}::uuid
        AND "status" = 'PROCESSING'::"PaymentWebhookStatus"
        AND "attempt_count" = ${claim.attemptCount}
    `;

    if (updatedCount !== 1) {
      const currentRows = await db.$queryRaw<Array<{ status: string; attempt_count: number }>>`
        SELECT "status"::text AS "status", "attempt_count"
        FROM "payment_webhooks"
        WHERE "id" = ${claim.webhookRowId}::uuid
      `;
      const currentStatus = currentRows[0]?.status ?? "UNKNOWN";
      logger.warn(
        {
          eventId,
          eventType,
          webhookRowId: claim.webhookRowId,
          workerAttemptCount: claim.attemptCount,
          currentAttemptCount: currentRows[0]?.attempt_count ?? null,
          currentStatus,
          err: errMsg,
        },
        "Stale webhook worker lost lease ownership before marking FAILED; preserved newer worker result",
      );
      if (currentStatus === "PROCESSED") {
        return { processed: false, duplicate: true };
      }
      throw new AppError(
        503,
        "WEBHOOK_IN_PROGRESS",
        "Webhook lease was reclaimed by a newer worker; retry shortly.",
      );
    }

    throw error;
  }
}
