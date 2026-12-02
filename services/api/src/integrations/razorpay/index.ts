import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/error-handler.js";

export const RAZORPAY_HTTP_TIMEOUT_MS = 15_000;
export const RAZORPAY_ORDERS_PAGE_SIZE = 100;
export const RAZORPAY_MAX_LOOKUP_PAGES = 5;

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
  status?: string;
  amountPaid?: number;
  amountDue?: number;
}

export interface RazorpayPaymentDetail {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: string;
  amountRefunded?: number;
}

export interface RazorpayRefundDetail {
  id: string;
  paymentId: string;
  amount: number;
  currency?: string;
  status: string;
}

export type RazorpayOrderCreator = (
  params: RazorpayOrderCreateParams,
) => Promise<RazorpayOrderResult>;

export type RazorpayOrderFetcher = (receipt: string) => Promise<RazorpayOrderResult[]>;

export type RazorpayDirectOrderFetcher = (providerOrderId: string) => Promise<RazorpayOrderResult>;

export type RazorpayOrderPaymentsFetcher = (
  providerOrderId: string,
) => Promise<RazorpayPaymentDetail[]>;

export type RazorpayPaymentRefundsFetcher = (
  providerPaymentId: string,
) => Promise<RazorpayRefundDetail[]>;

export type RazorpayMode = "test" | "live";

export interface RazorpayRefundCreateParams {
  providerPaymentId: string;
  amountPaise: bigint;
  receipt?: string;
  notes?: Record<string, string>;
}

export type RazorpayRefundCreator = (
  params: RazorpayRefundCreateParams,
) => Promise<RazorpayRefundDetail>;

export interface RazorpayReconciliationDeps {
  fetchOrdersByReceipt?: RazorpayOrderFetcher;
  fetchOrderById?: RazorpayDirectOrderFetcher;
  fetchOrderPayments?: RazorpayOrderPaymentsFetcher;
  fetchPaymentRefunds?: RazorpayPaymentRefundsFetcher;
}

export function detectRazorpayKeyMode(keyId: string | null | undefined): RazorpayMode | null {
  const trimmed = keyId?.trim() ?? "";
  if (trimmed.startsWith("rzp_live_")) return "live";
  if (trimmed.startsWith("rzp_test_")) return "test";
  return null;
}

/**
 * Enforces strict environment-to-key mode alignment:
 *  - production MUST use rzp_live_* keys (never rzp_test_*)
 *  - staging MUST use rzp_test_* keys (never rzp_live_*)
 */
export function assertServerRazorpayModeValid(
  keyId: string,
  nodeEnv: string = env.NODE_ENV,
): RazorpayMode {
  const keyMode = detectRazorpayKeyMode(keyId);
  if (!keyMode) {
    throw new AppError(
      503,
      "RAZORPAY_INVALID_KEY_PREFIX",
      "Server RAZORPAY_KEY_ID must begin with rzp_test_ or rzp_live_.",
    );
  }
  if (nodeEnv === "production" && keyMode !== "live") {
    throw new AppError(
      503,
      "RAZORPAY_MODE_MISMATCH",
      "Production environment cannot run with Razorpay test-mode credentials (rzp_test_*).",
    );
  }
  if (nodeEnv === "staging" && keyMode !== "test") {
    throw new AppError(
      503,
      "RAZORPAY_MODE_MISMATCH",
      "Staging environment cannot run with Razorpay live-mode credentials (rzp_live_*).",
    );
  }
  return keyMode;
}

/**
 * Enforces strict test/live mode alignment between:
 *  1. NODE_ENV and server RAZORPAY_KEY_ID
 *  2. Store payment_accounts.mode and store payment_accounts.public_key_id prefix
 *  3. Store payment_accounts mode/key and server RAZORPAY_KEY_ID mode
 */
export function assertStoreRazorpayModeMatchesServer(params: {
  storeMode: RazorpayMode;
  storePublicKeyId?: string | null;
  serverKeyId?: string | null;
  nodeEnv?: string;
}): void {
  const nodeEnv = params.nodeEnv ?? env.NODE_ENV;
  const storeKeyTrimmed = params.storePublicKeyId?.trim() || null;

  if (storeKeyTrimmed) {
    const storeKeyMode = detectRazorpayKeyMode(storeKeyTrimmed);
    if (!storeKeyMode) {
      throw new AppError(
        400,
        "RAZORPAY_INVALID_KEY_PREFIX",
        "Store Razorpay Key ID must begin with rzp_test_ or rzp_live_.",
      );
    }
    if (storeKeyMode !== params.storeMode) {
      throw new AppError(
        409,
        "RAZORPAY_MODE_MISMATCH",
        `Store Razorpay mode ("${params.storeMode}") does not match store public key prefix ("${storeKeyMode}").`,
      );
    }
  }

  if (nodeEnv === "production" && params.storeMode !== "live") {
    throw new AppError(
      409,
      "RAZORPAY_MODE_MISMATCH",
      "Production stores cannot enable Razorpay in test mode.",
    );
  }
  if (nodeEnv === "staging" && params.storeMode !== "test") {
    throw new AppError(
      409,
      "RAZORPAY_MODE_MISMATCH",
      "Staging stores cannot enable Razorpay in live mode.",
    );
  }

  const resolvedServerKey =
    params.serverKeyId !== undefined ? params.serverKeyId : env.RAZORPAY_KEY_ID?.trim();
  if (resolvedServerKey && resolvedServerKey.trim().length > 0) {
    const serverMode = assertServerRazorpayModeValid(resolvedServerKey, nodeEnv);
    if (params.storeMode !== serverMode) {
      throw new AppError(
        409,
        "RAZORPAY_MODE_MISMATCH",
        `Store Razorpay mode ("${params.storeMode}") conflicts with server Razorpay credentials mode ("${serverMode}").`,
      );
    }
    if (storeKeyTrimmed) {
      const storeKeyMode = detectRazorpayKeyMode(storeKeyTrimmed);
      if (storeKeyMode !== serverMode) {
        throw new AppError(
          409,
          "RAZORPAY_MODE_MISMATCH",
          `Store Razorpay key mode ("${storeKeyMode ?? "unknown"}") conflicts with server Razorpay credentials mode ("${serverMode}").`,
        );
      }
    }
  }
}

export class RazorpayApiError extends AppError {
  public readonly providerHttpStatus?: number;
  public readonly isDefinitiveRejection: boolean;
  public readonly isDuplicateReceipt: boolean;

  constructor(params: {
    statusCode: number;
    code: string;
    message: string;
    providerHttpStatus?: number;
    isDefinitiveRejection: boolean;
    isDuplicateReceipt?: boolean;
  }) {
    super(params.statusCode, params.code, params.message);
    this.providerHttpStatus = params.providerHttpStatus;
    this.isDefinitiveRejection = params.isDefinitiveRejection;
    this.isDuplicateReceipt = params.isDuplicateReceipt ?? false;
  }
}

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
 * Runtime validation of a Razorpay Order response object.
 * Fails closed with an uncertain RazorpayApiError (isDefinitiveRejection=false)
 * so malformed responses never corrupt local state or silently pass.
 */
export function parseRazorpayOrderResult(raw: unknown): RazorpayOrderResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay returned a malformed order object.",
      isDefinitiveRejection: false,
    });
  }

  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const amount = record.amount;
  const currency = typeof record.currency === "string" ? record.currency.trim() : "";
  const receipt = typeof record.receipt === "string" ? record.receipt.trim() : "";
  const status = record.status;
  const rawAmountPaid = record.amount_paid ?? record.amountPaid;
  const rawAmountDue = record.amount_due ?? record.amountDue;

  if (
    !id ||
    typeof amount !== "number" ||
    !Number.isInteger(amount) ||
    amount <= 0 ||
    currency.length < 3 ||
    !receipt ||
    (status !== undefined && (typeof status !== "string" || status.trim().length === 0)) ||
    (rawAmountPaid !== undefined &&
      (typeof rawAmountPaid !== "number" ||
        !Number.isInteger(rawAmountPaid) ||
        rawAmountPaid < 0)) ||
    (rawAmountDue !== undefined &&
      (typeof rawAmountDue !== "number" || !Number.isInteger(rawAmountDue) || rawAmountDue < 0))
  ) {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay order response is missing required id, amount, currency, or receipt.",
      isDefinitiveRejection: false,
    });
  }

  return {
    id,
    amount,
    currency,
    receipt,
    ...(typeof status === "string" ? { status: status.trim() } : {}),
    ...(typeof rawAmountPaid === "number" ? { amountPaid: rawAmountPaid } : {}),
    ...(typeof rawAmountDue === "number" ? { amountDue: rawAmountDue } : {}),
  };
}

export function parseRazorpayPaymentDetail(raw: unknown): RazorpayPaymentDetail {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay returned a malformed payment object.",
      isDefinitiveRejection: false,
    });
  }

  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const orderIdRaw = record.order_id ?? record.orderId;
  const orderId = typeof orderIdRaw === "string" ? orderIdRaw.trim() : "";
  const amount = record.amount;
  const currency = typeof record.currency === "string" ? record.currency.trim() : "";
  const status = typeof record.status === "string" ? record.status.trim().toLowerCase() : "";
  const rawAmountRefunded = record.amount_refunded ?? record.amountRefunded;

  if (
    !id ||
    !orderId ||
    typeof amount !== "number" ||
    !Number.isInteger(amount) ||
    amount <= 0 ||
    currency.length < 3 ||
    !status ||
    (rawAmountRefunded !== undefined &&
      (typeof rawAmountRefunded !== "number" ||
        !Number.isInteger(rawAmountRefunded) ||
        rawAmountRefunded < 0))
  ) {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message:
        "Razorpay payment response is missing required id, order_id, amount, currency, or status.",
      isDefinitiveRejection: false,
    });
  }

  return {
    id,
    orderId,
    amount,
    currency,
    status,
    ...(typeof rawAmountRefunded === "number" ? { amountRefunded: rawAmountRefunded } : {}),
  };
}

export function parseRazorpayRefundDetail(raw: unknown): RazorpayRefundDetail {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay returned a malformed refund object.",
      isDefinitiveRejection: false,
    });
  }

  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const paymentIdRaw = record.payment_id ?? record.paymentId;
  const paymentId = typeof paymentIdRaw === "string" ? paymentIdRaw.trim() : "";
  const amount = record.amount;
  const currencyRaw = record.currency;
  const currency = typeof currencyRaw === "string" ? currencyRaw.trim() : undefined;
  const status = typeof record.status === "string" ? record.status.trim().toLowerCase() : "";

  if (
    !id ||
    !paymentId ||
    typeof amount !== "number" ||
    !Number.isInteger(amount) ||
    amount <= 0 ||
    !status ||
    (currencyRaw !== undefined &&
      (typeof currencyRaw !== "string" || currencyRaw.trim().length < 3))
  ) {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay refund response is missing required id, payment_id, amount, or status.",
      isDefinitiveRejection: false,
    });
  }

  return {
    id,
    paymentId,
    amount,
    ...(currency ? { currency } : {}),
    status,
  };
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

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = RAZORPAY_HTTP_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    const isAbort = error instanceof Error && error.name === "AbortError";
    throw new RazorpayApiError({
      statusCode: 503,
      code: isAbort ? "RAZORPAY_TIMEOUT" : "RAZORPAY_NETWORK_ERROR",
      message: isAbort
        ? "Razorpay order request timed out; external order outcome is unknown."
        : "Network error communicating with Razorpay; external order outcome is unknown.",
      isDefinitiveRejection: false,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Creates a Razorpay Order using the official Razorpay REST API v1.
 * Fails closed with 503 if server credentials are not configured.
 * Distinguishes definitive provider rejections (4xx) from uncertain outcomes (timeout/network/5xx/malformed).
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
  const response = await fetchWithTimeout("https://api.razorpay.com/v1/orders", {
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
    let errorDesc = "";
    try {
      const errJson = (await response.json()) as {
        error?: { description?: string; code?: string };
      };
      errorDesc = errJson.error?.description ?? "";
    } catch {
      // ignore non-JSON error body
    }

    const isDuplicateReceipt = response.status === 400 && /duplicate|receipt/i.test(errorDesc);
    const isDefinitiveRejection =
      !isDuplicateReceipt &&
      (response.status === 400 ||
        response.status === 401 ||
        response.status === 403 ||
        response.status === 422);

    throw new RazorpayApiError({
      statusCode: isDefinitiveRejection ? 502 : 503,
      code: isDuplicateReceipt ? "RAZORPAY_DUPLICATE_RECEIPT" : "RAZORPAY_ORDER_FAILED",
      message: `Razorpay order creation failed with status ${response.status}.`,
      providerHttpStatus: response.status,
      isDefinitiveRejection,
      isDuplicateReceipt,
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await response.json();
  } catch {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay returned invalid JSON on order creation.",
      isDefinitiveRejection: false,
    });
  }

  return parseRazorpayOrderResult(rawBody);
}

/**
 * Read-only paginated lookup of existing Razorpay orders by deterministic receipt:
 *   GET https://api.razorpay.com/v1/orders?receipt=<receipt>&count=100&skip=<skip>
 *
 * Validates response shape and every returned item. Fails closed with RAZORPAY_LOOKUP_TRUNCATED
 * if pagination reaches RAZORPAY_MAX_LOOKUP_PAGES full pages so matching or duplicate orders
 * are never silently hidden by truncation.
 */
export async function fetchRazorpayOrdersByReceipt(
  receipt: string,
  configOverride?: { keyId: string; keySecret: string },
): Promise<RazorpayOrderResult[]> {
  const keyId = configOverride?.keyId ?? env.RAZORPAY_KEY_ID?.trim();
  const keySecret = configOverride?.keySecret ?? env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    throw new AppError(
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED",
      "Razorpay test/live API credentials are not configured on the server.",
    );
  }

  const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const collected: RazorpayOrderResult[] = [];
  const seenIds = new Set<string>();

  for (let page = 0; page < RAZORPAY_MAX_LOOKUP_PAGES; page += 1) {
    const skip = page * RAZORPAY_ORDERS_PAGE_SIZE;
    const url = `https://api.razorpay.com/v1/orders?receipt=${encodeURIComponent(receipt)}&count=${RAZORPAY_ORDERS_PAGE_SIZE}&skip=${skip}`;
    const response = await fetchWithTimeout(url, {
      method: "GET",
      headers: {
        Authorization: `Basic ${authHeader}`,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_ORDER_LOOKUP_FAILED",
        message: `Razorpay order lookup failed with status ${response.status}.`,
        providerHttpStatus: response.status,
        isDefinitiveRejection: false,
      });
    }

    let rawBody: unknown;
    try {
      rawBody = await response.json();
    } catch {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_INVALID_RESPONSE",
        message: "Razorpay returned invalid JSON on order lookup.",
        isDefinitiveRejection: false,
      });
    }

    if (
      !rawBody ||
      typeof rawBody !== "object" ||
      Array.isArray(rawBody) ||
      !Array.isArray((rawBody as { items?: unknown }).items)
    ) {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_INVALID_RESPONSE",
        message: "Razorpay order lookup response is missing an items array.",
        isDefinitiveRejection: false,
      });
    }

    const rawItems = (rawBody as { items: unknown[] }).items;
    for (const rawItem of rawItems) {
      const parsed = parseRazorpayOrderResult(rawItem);
      if (!seenIds.has(parsed.id)) {
        seenIds.add(parsed.id);
        collected.push(parsed);
      }
    }

    if (rawItems.length < RAZORPAY_ORDERS_PAGE_SIZE) {
      return collected;
    }
  }

  throw new RazorpayApiError({
    statusCode: 503,
    code: "RAZORPAY_LOOKUP_TRUNCATED",
    message:
      "Razorpay order lookup exceeded safe pagination limit; provider state cannot be reliably established.",
    isDefinitiveRejection: false,
  });
}

function getRequiredRazorpayAuthHeader(configOverride?: {
  keyId: string;
  keySecret: string;
}): string {
  const keyId = configOverride?.keyId ?? env.RAZORPAY_KEY_ID?.trim();
  const keySecret = configOverride?.keySecret ?? env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    throw new AppError(
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED",
      "Razorpay test/live API credentials are not configured on the server.",
    );
  }
  return Buffer.from(`${keyId}:${keySecret}`).toString("base64");
}

/**
 * Strongly consistent direct primary-key fetch:
 *   GET https://api.razorpay.com/v1/orders/:id
 */
export async function fetchRazorpayOrderById(
  providerOrderId: string,
  configOverride?: { keyId: string; keySecret: string },
): Promise<RazorpayOrderResult> {
  const authHeader = getRequiredRazorpayAuthHeader(configOverride);
  const response = await fetchWithTimeout(
    `https://api.razorpay.com/v1/orders/${encodeURIComponent(providerOrderId)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Basic ${authHeader}`,
        Accept: "application/json",
      },
    },
  );

  if (!response.ok) {
    throw new RazorpayApiError({
      statusCode: response.status === 404 ? 409 : 503,
      code: response.status === 404 ? "RAZORPAY_ORDER_NOT_FOUND" : "RAZORPAY_ORDER_LOOKUP_FAILED",
      message: `Razorpay direct order lookup for ${providerOrderId} failed with status ${response.status}.`,
      providerHttpStatus: response.status,
      isDefinitiveRejection: response.status === 404,
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await response.json();
  } catch {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay returned invalid JSON on direct order lookup.",
      isDefinitiveRejection: false,
    });
  }

  return parseRazorpayOrderResult(rawBody);
}

/**
 * Paginated read-only lookup of all payments associated with a Razorpay order:
 *   GET https://api.razorpay.com/v1/orders/:id/payments?count=100&skip=<skip>
 */
export async function fetchRazorpayOrderPayments(
  providerOrderId: string,
  configOverride?: { keyId: string; keySecret: string },
): Promise<RazorpayPaymentDetail[]> {
  const authHeader = getRequiredRazorpayAuthHeader(configOverride);
  const collected: RazorpayPaymentDetail[] = [];

  for (let page = 0; page < RAZORPAY_MAX_LOOKUP_PAGES; page += 1) {
    const skip = page * RAZORPAY_ORDERS_PAGE_SIZE;
    const url = `https://api.razorpay.com/v1/orders/${encodeURIComponent(providerOrderId)}/payments?count=${RAZORPAY_ORDERS_PAGE_SIZE}&skip=${skip}`;
    const response = await fetchWithTimeout(url, {
      method: "GET",
      headers: {
        Authorization: `Basic ${authHeader}`,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_PAYMENTS_LOOKUP_FAILED",
        message: `Razorpay order payments lookup for ${providerOrderId} failed with status ${response.status}.`,
        providerHttpStatus: response.status,
        isDefinitiveRejection: false,
      });
    }

    let rawBody: unknown;
    try {
      rawBody = await response.json();
    } catch {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_INVALID_RESPONSE",
        message: "Razorpay returned invalid JSON on order payments lookup.",
        isDefinitiveRejection: false,
      });
    }

    if (
      !rawBody ||
      typeof rawBody !== "object" ||
      Array.isArray(rawBody) ||
      !Array.isArray((rawBody as { items?: unknown }).items)
    ) {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_INVALID_RESPONSE",
        message: "Razorpay order payments response is missing an items array.",
        isDefinitiveRejection: false,
      });
    }

    const rawItems = (rawBody as { items: unknown[] }).items;
    for (const rawItem of rawItems) {
      collected.push(parseRazorpayPaymentDetail(rawItem));
    }

    if (rawItems.length < RAZORPAY_ORDERS_PAGE_SIZE) {
      return collected;
    }
  }

  throw new RazorpayApiError({
    statusCode: 503,
    code: "RAZORPAY_LOOKUP_TRUNCATED",
    message:
      "Razorpay order payments lookup exceeded safe pagination limit; provider state cannot be reliably established.",
    isDefinitiveRejection: false,
  });
}

/**
 * Paginated read-only lookup of all refunds associated with a Razorpay payment:
 *   GET https://api.razorpay.com/v1/payments/:id/refunds?count=100&skip=<skip>
 */
export async function fetchRazorpayPaymentRefunds(
  providerPaymentId: string,
  configOverride?: { keyId: string; keySecret: string },
): Promise<RazorpayRefundDetail[]> {
  const authHeader = getRequiredRazorpayAuthHeader(configOverride);
  const collected: RazorpayRefundDetail[] = [];

  for (let page = 0; page < RAZORPAY_MAX_LOOKUP_PAGES; page += 1) {
    const skip = page * RAZORPAY_ORDERS_PAGE_SIZE;
    const url = `https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}/refunds?count=${RAZORPAY_ORDERS_PAGE_SIZE}&skip=${skip}`;
    const response = await fetchWithTimeout(url, {
      method: "GET",
      headers: {
        Authorization: `Basic ${authHeader}`,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_REFUNDS_LOOKUP_FAILED",
        message: `Razorpay payment refunds lookup for ${providerPaymentId} failed with status ${response.status}.`,
        providerHttpStatus: response.status,
        isDefinitiveRejection: false,
      });
    }

    let rawBody: unknown;
    try {
      rawBody = await response.json();
    } catch {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_INVALID_RESPONSE",
        message: "Razorpay returned invalid JSON on payment refunds lookup.",
        isDefinitiveRejection: false,
      });
    }

    if (
      !rawBody ||
      typeof rawBody !== "object" ||
      Array.isArray(rawBody) ||
      !Array.isArray((rawBody as { items?: unknown }).items)
    ) {
      throw new RazorpayApiError({
        statusCode: 503,
        code: "RAZORPAY_INVALID_RESPONSE",
        message: "Razorpay payment refunds response is missing an items array.",
        isDefinitiveRejection: false,
      });
    }

    const rawItems = (rawBody as { items: unknown[] }).items;
    for (const rawItem of rawItems) {
      collected.push(parseRazorpayRefundDetail(rawItem));
    }

    if (rawItems.length < RAZORPAY_ORDERS_PAGE_SIZE) {
      return collected;
    }
  }

  throw new RazorpayApiError({
    statusCode: 503,
    code: "RAZORPAY_LOOKUP_TRUNCATED",
    message:
      "Razorpay payment refunds lookup exceeded safe pagination limit; provider state cannot be reliably established.",
    isDefinitiveRejection: false,
  });
}

/**
 * Initiates a refund on a captured Razorpay payment using integer paise:
 *   POST https://api.razorpay.com/v1/payments/:id/refund
 */
export async function createRazorpayRefund(
  params: RazorpayRefundCreateParams,
  configOverride?: { keyId: string; keySecret: string },
): Promise<RazorpayRefundDetail> {
  const keyId = configOverride?.keyId ?? env.RAZORPAY_KEY_ID?.trim();
  const keySecret = configOverride?.keySecret ?? env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    throw new AppError(
      503,
      "PAYMENT_GATEWAY_NOT_CONFIGURED",
      "Razorpay test/live API credentials are not configured on the server.",
    );
  }
  assertServerRazorpayModeValid(keyId);

  const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const response = await fetchWithTimeout(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.providerPaymentId)}/refund`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        amount: Number(params.amountPaise),
        ...(params.receipt ? { receipt: params.receipt } : {}),
        notes: params.notes ?? {},
      }),
    },
  );

  if (!response.ok) {
    const isDefinitiveRejection =
      response.status === 400 ||
      response.status === 401 ||
      response.status === 403 ||
      response.status === 404 ||
      response.status === 422;

    throw new RazorpayApiError({
      statusCode: isDefinitiveRejection ? 502 : 503,
      code: "RAZORPAY_REFUND_FAILED",
      message: `Razorpay refund creation failed with status ${response.status}.`,
      providerHttpStatus: response.status,
      isDefinitiveRejection,
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await response.json();
  } catch {
    throw new RazorpayApiError({
      statusCode: 503,
      code: "RAZORPAY_INVALID_RESPONSE",
      message: "Razorpay returned invalid JSON on refund creation.",
      isDefinitiveRejection: false,
    });
  }

  return parseRazorpayRefundDetail(rawBody);
}
