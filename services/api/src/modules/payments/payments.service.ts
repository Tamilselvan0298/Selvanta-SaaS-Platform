import { Prisma, type Payment as PrismaPayment, type PrismaClient } from "@prisma/client";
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
import {
  sendStoreOrderNotifications,
  sendTransactionalEmail,
  type EmailSender,
} from "../../integrations/email/index.js";
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from "../../integrations/razorpay/index.js";
import { AppError } from "../../middleware/error-handler.js";
import { paiseToJson } from "../../utils/money.js";
import { serializeOrder } from "../orders/orders.service.js";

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
): Promise<StorePaymentMethodsConfig> {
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

/**
 * Atomically transitions a verified Razorpay payment to CAPTURED,
 * confirms the pending order, and decrements variant inventory exactly once.
 */
async function capturePaymentAndConfirmOrder(
  db: PrismaClient,
  paymentId: string,
  providerPaymentId: string,
): Promise<{ order: Order; payment: PaymentRecord; alreadyCaptured: boolean }> {
  const result = await db.$transaction(async (tx) => {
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

    if (payment.status === "CAPTURED" && payment.order.status !== "PENDING_PAYMENT") {
      return {
        order: payment.order,
        payment,
        alreadyCaptured: true,
      };
    }

    // Decrement inventory for each order item atomically upon confirmed payment
    for (const item of payment.order.items) {
      if (!item.variantId) continue;
      const updatedInv = await tx.inventory.updateMany({
        where: {
          variantId: item.variantId,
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
          `Stock exhausted for "${item.productName}" before payment capture.`,
        );
      }
    }

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "CAPTURED",
        providerPaymentId,
        verifiedAt: new Date(),
      },
    });

    const updatedOrder = await tx.order.update({
      where: { id: payment.orderId },
      data: {
        status: "CONFIRMED",
      },
      include: { items: true },
    });

    return {
      order: updatedOrder,
      payment: updatedPayment,
      alreadyCaptured: false,
    };
  });

  return {
    order: serializeOrder(result.order),
    payment: serializePayment(result.payment),
    alreadyCaptured: result.alreadyCaptured,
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

  await sendStoreOrderNotifications(
    {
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

  const confirmed = await capturePaymentAndConfirmOrder(db, payment.id, input.razorpayPaymentId);
  if (!confirmed.alreadyCaptured) {
    await notifyStoreOrderConfirmed(db, storeId, confirmed.order, emailSender);
  }
  return { order: confirmed.order, payment: confirmed.payment };
}

export async function processRazorpayWebhook(
  db: PrismaClient,
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  eventIdHeader: string | undefined,
  parsedBody: Record<string, unknown>,
  webhookSecretOverride?: string,
): Promise<{ processed: boolean; duplicate: boolean }> {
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
  const providerOrderId = typeof entity.order_id === "string" ? entity.order_id : null;
  const providerPaymentId = typeof entity.id === "string" ? entity.id : null;

  const eventId =
    eventIdHeader?.trim() ||
    `${eventType}:${providerOrderId ?? "none"}:${providerPaymentId ?? "none"}`;

  // Idempotency guard via unique payment_webhooks.event_id
  try {
    await db.paymentWebhook.create({
      data: {
        provider: "RAZORPAY",
        eventId,
        eventType,
        payload: parsedBody as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { processed: false, duplicate: true };
    }
    throw error;
  }

  if (eventType === "payment.captured" && providerOrderId && providerPaymentId) {
    const payment = await db.payment.findUnique({
      where: { providerOrderId },
    });
    if (payment) {
      await capturePaymentAndConfirmOrder(db, payment.id, providerPaymentId);
    }
    return { processed: true, duplicate: false };
  }

  if (eventType === "payment.failed" && providerOrderId) {
    await db.payment.updateMany({
      where: { providerOrderId, status: { not: "CAPTURED" } },
      data: {
        status: "FAILED",
        failureReason:
          typeof entity.error_description === "string"
            ? entity.error_description
            : "Payment failed",
      },
    });
    return { processed: true, duplicate: false };
  }

  return { processed: true, duplicate: false };
}
