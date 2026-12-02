import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/error-handler.js";

export interface RazorpayOrderCreateParams {
  amountPaise: bigint;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface RazorpayOrderResult {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
}

export type RazorpayOrderCreator = (
  params: RazorpayOrderCreateParams,
) => Promise<RazorpayOrderResult>;

export function getRazorpayConfig(): { keyId: string; keySecret: string } | null {
  const keyId = env.RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    return null;
  }
  return { keyId, keySecret };
}

function constantTimeHexEquals(expectedHex: string, actualHex: string): boolean {
  const expected = Buffer.from(expectedHex.trim().toLowerCase(), "utf8");
  const actual = Buffer.from(actualHex.trim().toLowerCase(), "utf8");
  if (expected.length !== actual.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

/**
 * Verifies Razorpay Checkout callback signature:
 * HMAC_SHA256(razorpay_order_id + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)
 */
export function verifyRazorpayCheckoutSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  keySecret: string;
}): boolean {
  const payload = `${params.razorpayOrderId}|${params.razorpayPaymentId}`;
  const expected = crypto.createHmac("sha256", params.keySecret).update(payload).digest("hex");
  return constantTimeHexEquals(expected, params.razorpaySignature);
}

/**
 * Verifies Razorpay Webhook signature against the exact raw request body:
 * HMAC_SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)
 */
export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  webhookSecret: string,
): boolean {
  if (!signatureHeader || !webhookSecret) {
    return false;
  }
  const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
  return constantTimeHexEquals(expected, signatureHeader);
}

/**
 * Creates a Razorpay Order using the official Razorpay REST API v1.
 * Fails closed with 503 if server credentials are not configured.
 */
export async function createRazorpayOrder(
  params: RazorpayOrderCreateParams,
): Promise<RazorpayOrderResult> {
  const keyId = env.RAZORPAY_KEY_ID?.trim();
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    throw new AppError(
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED",
      "Razorpay test/live API credentials are not configured on the server.",
    );
  }

  const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const response = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: `Basic ${authHeader}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: Number(params.amountPaise),
      currency: params.currency,
      receipt: params.receipt,
      notes: params.notes ?? {},
    }),
  });

  if (!response.ok) {
    throw new AppError(
      502,
      "RAZORPAY_ORDER_FAILED",
      `Razorpay order creation failed with status ${response.status}.`,
    );
  }

  const body = (await response.json()) as RazorpayOrderResult;
  return body;
}
