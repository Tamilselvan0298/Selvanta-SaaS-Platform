import "dotenv/config";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  RazorpayApiError,
  type RazorpayOrderCreateParams,
  type RazorpayOrderResult,
  type RazorpayPaymentDetail,
  type RazorpayRefundDetail,
} from "../src/integrations/razorpay/index.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";
import { buildDeterministicRazorpayReceipt } from "../src/modules/carts/storefront-cart.service.js";
import { sweepExpiredInventoryReservations } from "../src/modules/inventory/reservations.service.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

const TEST_KEY_SECRET = "rzp_test_m011_secret_0001";
const TEST_WEBHOOK_SECRET = "rzp_test_m011_whsec_0001";
const STORE_RZP_KEY_ID = "rzp_test_m011Key0001";

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-m011-owner-a": {
    firebaseUid: "fb-uid-m011-owner-a",
    email: "owner-a@m011.test",
    emailVerified: true,
    name: "Owner A",
  },
  "token-m011-owner-b": {
    firebaseUid: "fb-uid-m011-owner-b",
    email: "owner-b@m011.test",
    emailVerified: true,
    name: "Owner B",
  },
  "token-m011-admin-1": {
    firebaseUid: "fb-uid-m011-admin-1",
    email: "admin1@selvanta.test",
    emailVerified: true,
    name: "Super Admin One",
  },
  "token-m011-admin-2": {
    firebaseUid: "fb-uid-m011-admin-2",
    email: "admin2@selvanta.test",
    emailVerified: true,
    name: "Super Admin Two",
  },
  "token-m011-admin-1-same-email": {
    firebaseUid: "fb-uid-m011-admin-1-alt",
    email: "ADMIN1@SELVANTA.TEST",
    emailVerified: true,
    name: "Super Admin One Alt UID Same Email",
  },
};

const PLATFORM_ADMIN_EMAILS = ["admin1@selvanta.test", "admin2@selvanta.test"];

async function cleanTestDb(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `TRUNCATE TABLE "admin_audit_logs", "payment_reconciliation_logs", "payment_reconciliation_attestations", "payment_reconciliation_evidence_files", "payments" CASCADE`,
  );
  await db.checkoutIdempotencyKey.deleteMany();
  await db.$transaction([
    db.inventoryReservation.deleteMany(),
    db.inventory.updateMany({ data: { reserved: 0 } }),
  ]);
  await db.subscriptionCheckout.deleteMany();
  await db.subscription.deleteMany();
  await db.paymentWebhook.deleteMany();
  await db.paymentAccount.deleteMany();
  await db.orderItem.deleteMany();
  await db.order.deleteMany();
  await db.cartItem.deleteMany();
  await db.cart.deleteMany();
  await db.customer.deleteMany();
  await db.inventory.deleteMany();
  await db.productVariant.deleteMany();
  await db.productImage.deleteMany();
  await db.product.deleteMany();
  await db.category.deleteMany();
  await db.storeDomain.deleteMany();
  await db.storeTheme.deleteMany();
  await db.storeSettings.deleteMany();
  await db.storeMember.deleteMany();
  await db.store.deleteMany();
  await db.user.deleteMany();
}

function makeCheckoutBody(cartId: string, overrides: Record<string, unknown> = {}) {
  return {
    cartId,
    customerName: "Karthik Sundaram",
    customerPhone: "+919876501234",
    customerEmail: "karthik@example.test",
    shippingAddressLine1: "12 Anna Salai",
    shippingCity: "Chennai",
    shippingState: "Tamil Nadu",
    shippingPostalCode: "600002",
    paymentMethod: "ONLINE",
    ...overrides,
  };
}

function makeCsvEvidence(receipt: string, orderIds: string[]): Buffer {
  const header = "order_id,receipt,amount,currency,status,created_at";
  const rows = orderIds.map((id) => `${id},${receipt},150000,INR,paid,${new Date().toISOString()}`);
  return Buffer.from([header, ...rows].join("\n"), "utf8");
}

function makeValidChecklist(params: {
  receipt: string;
  paymentCreatedAt: Date;
  orderCount: number;
  overrides?: Record<string, unknown>;
}) {
  const start = new Date(params.paymentCreatedAt.getTime() - 60_000).toISOString();
  const end = new Date(params.paymentCreatedAt.getTime() + 3600_000).toISOString();
  return {
    confirmedSourceAuthentic: true,
    confirmedEvidenceComplete: true,
    verifiedRazorpayAccount: STORE_RZP_KEY_ID,
    verifiedReceiptExact: params.receipt,
    verifiedSearchCriteria: `Razorpay Dashboard Orders filter receipt=${params.receipt}`,
    verifiedCoveredDateRangeStart: start,
    verifiedCoveredDateRangeEnd: end,
    verifiedPaginationAndCounts: {
      totalReportedRecords: params.orderCount,
      exportedRecordsCount: params.orderCount,
      allPagesIncluded: true,
    },
    reviewNote:
      "Independently inspected original retained Razorpay Dashboard export; account, receipt, window, and totals verified authentic and complete.",
    ...params.overrides,
  };
}

function buildMultipartBody(params: {
  boundary: string;
  fields: Record<string, string>;
  file: { fieldName: string; filename: string; mimeType: string; content: Buffer };
}): Buffer {
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(params.fields)) {
    chunks.push(
      Buffer.from(
        `--${params.boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        "utf8",
      ),
    );
  }
  chunks.push(
    Buffer.from(
      `--${params.boundary}\r\nContent-Disposition: form-data; name="${params.file.fieldName}"; filename="${params.file.filename}"\r\nContent-Type: ${params.file.mimeType}\r\n\r\n`,
      "utf8",
    ),
  );
  chunks.push(params.file.content);
  chunks.push(Buffer.from(`\r\n--${params.boundary}--\r\n`, "utf8"));
  return Buffer.concat(chunks);
}

describe.skipIf(!hasTestDatabase)(
  "Sprint 8B-1 Migration 011 — Cart Enforcement, Four-Eyes Evidence Review, Amount/Refund Verification & Late Capture (Real PostgreSQL)",
  () => {
    let db: PrismaClient;
    let createOrderImpl: (params: RazorpayOrderCreateParams) => Promise<RazorpayOrderResult>;
    let fetchOrdersByReceiptImpl: (receipt: string) => Promise<RazorpayOrderResult[]>;
    let fetchOrderByIdImpl: (orderId: string) => Promise<RazorpayOrderResult>;
    let fetchOrderPaymentsImpl: (orderId: string) => Promise<RazorpayPaymentDetail[]>;
    let fetchPaymentRefundsImpl: (paymentId: string) => Promise<RazorpayRefundDetail[]>;
    let app: ReturnType<typeof createApp>;

    beforeAll(async () => {
      assertSafeTestDatabase(testDatabaseUrl!);
      db = new PrismaClient({
        datasources: { db: { url: testDatabaseUrl } },
      });
      await db.$connect();

      app = createApp({
        db,
        verifyIdToken: async (token) => {
          const identity = USERS[token];
          if (!identity) throw new Error("Invalid token");
          return identity;
        },
        paymentOptions: {
          platformAdminEmails: PLATFORM_ADMIN_EMAILS,
          razorpayWebhookSecret: TEST_WEBHOOK_SECRET,
          storefrontPaymentDeps: {
            createRazorpayOrder: (p) => createOrderImpl(p),
            fetchRazorpayOrdersByReceipt: (r) => fetchOrdersByReceiptImpl(r),
            razorpayKeySecret: TEST_KEY_SECRET,
          },
          reconciliationDeps: {
            fetchOrdersByReceipt: (r) => fetchOrdersByReceiptImpl(r),
            fetchOrderById: (id) => fetchOrderByIdImpl(id),
            fetchOrderPayments: (id) => fetchOrderPaymentsImpl(id),
            fetchPaymentRefunds: (id) => fetchPaymentRefundsImpl(id),
          },
        },
      });
    });

    beforeEach(async () => {
      await cleanTestDb(db);
      let seq = 0;
      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        seq += 1;
        return {
          id: `order_m011_${seq}`,
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
          amountPaid: 0,
          amountDue: Number(amountPaise),
        };
      };
      fetchOrdersByReceiptImpl = async () => [];
      fetchOrderByIdImpl = async (orderId) => {
        throw new Error(`Unexpected fetchOrderById(${orderId})`);
      };
      fetchOrderPaymentsImpl = async (orderId) => {
        throw new Error(`Unexpected fetchOrderPayments(${orderId})`);
      };
      fetchPaymentRefundsImpl = async (paymentId) => {
        throw new Error(`Unexpected fetchPaymentRefunds(${paymentId})`);
      };
    });

    afterAll(async () => {
      if (db) {
        await cleanTestDb(db);
        await db.$disconnect();
      }
    });

    async function setupActiveStoreWithProduct(options?: {
      ownerToken?: string;
      slug?: string;
      stockQuantity?: number;
      pricePaise?: string;
    }) {
      const ownerToken = options?.ownerToken ?? "token-m011-owner-a";
      const slug = options?.slug ?? "m011-atelier";
      const host = `${slug}.localhost`;
      const stockQuantity = options?.stockQuantity ?? 10;
      const pricePaise = options?.pricePaise ?? "150000";

      const syncRes = await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ name: "Merchant" });
      expect([200, 201]).toContain(syncRes.status);

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ name: `Store ${slug}`, slug });
      expect(storeRes.status).toBe(201);
      const storeId: string = storeRes.body.data.id;

      const pmRes = await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          codEnabled: true,
          razorpayEnabled: true,
          razorpayMode: "test",
          razorpayKeyId: STORE_RZP_KEY_ID,
        });
      expect(pmRes.status).toBe(200);

      const pubRes = await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", `Bearer ${ownerToken}`);
      expect(pubRes.status).toBe(200);

      const prodRes = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          name: "Handloom Silk Saree",
          slug: `silk-saree-${slug}`,
          pricePaise,
          status: "ACTIVE",
          stockQuantity,
        });
      expect(prodRes.status).toBe(201);
      const variantId: string = prodRes.body.data.variants[0].id;

      return { storeId, host, variantId };
    }

    async function createCartWithItem(host: string, variantId: string, quantity = 1) {
      const cartRes = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", host);
      expect(cartRes.status).toBe(201);
      const cartId: string = cartRes.body.data.id;

      const addRes = await request(app)
        .post(`/api/v1/storefront/cart/${cartId}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId, quantity });
      expect(addRes.status).toBe(200);
      return cartId;
    }

    async function createReconciliationRequiredCart(params: {
      storeId: string;
      host: string;
      variantId: string;
      idempKey: string;
      providerOrderIds: string[];
    }) {
      const receipt = buildDeterministicRazorpayReceipt(params.storeId, params.idempKey);
      createOrderImpl = async () => {
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_TIMEOUT",
          message: "Simulated timeout",
          isDefinitiveRejection: false,
        });
      };
      fetchOrdersByReceiptImpl = async (r) =>
        params.providerOrderIds.map((id) => ({
          id,
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "created",
          amountPaid: 0,
          amountDue: 150000,
        }));

      const cartId = await createCartWithItem(params.host, params.variantId, 1);
      const checkoutRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", params.host)
        .set("Idempotency-Key", params.idempKey)
        .send(makeCheckoutBody(cartId));
      expect(checkoutRes.status).toBe(503);
      expect(checkoutRes.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      const payment = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: receipt },
      });
      expect(payment.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      return { cartId, payment, receipt };
    }

    it("blocks brand-new Idempotency-Keys on the same cart for RECONCILIATION_REQUIRED, zero-order REQUESTED_UNKNOWN, and active payable checkouts (with concurrent serialization)", async () => {
      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "cart-hold-enforcement",
        stockQuantity: 10,
      });

      // 1. Unresolved RECONCILIATION_REQUIRED blocks a completely NEW Idempotency-Key (even COD!)
      const { cartId: recCartId } = await createReconciliationRequiredCart({
        storeId,
        host,
        variantId,
        idempKey: "m011-rec-key-1",
        providerOrderIds: ["order_m011_rec_1"],
      });

      const cartGetRec = await request(app)
        .get(`/api/v1/storefront/cart/${recCartId}`)
        .set("x-forwarded-host", host);
      expect(cartGetRec.status).toBe(200);
      expect(cartGetRec.body.data.hasUnresolvedReconciliation).toBe(true);
      expect(cartGetRec.body.data.reconciliationBlockReason).toBe("RECONCILIATION_REQUIRED");

      let razorpayCreateCalled = 0;
      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        razorpayCreateCalled += 1;
        return {
          id: "order_should_never_create",
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
        };
      };

      const bypassOnline = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "m011-brand-new-bypass-key-001")
        .send(makeCheckoutBody(recCartId, { paymentMethod: "ONLINE" }));
      expect(bypassOnline.status).toBe(503);
      expect(bypassOnline.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");
      expect(razorpayCreateCalled).toBe(0);

      const bypassCod = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "m011-brand-new-bypass-cod-002")
        .send(makeCheckoutBody(recCartId, { paymentMethod: "COD" }));
      expect(bypassCod.status).toBe(503);
      expect(bypassCod.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      // 2. Zero-order REQUESTED_UNKNOWN stays permanently blocked even after receipt lookup returns [] and reservation expiry!
      createOrderImpl = async () => {
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_TIMEOUT",
          message: "Timeout",
          isDefinitiveRejection: false,
        });
      };
      fetchOrdersByReceiptImpl = async () => [];

      const unkCartId = await createCartWithItem(host, variantId, 1);
      const unkRes1 = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "m011-zero-unk-001")
        .send(makeCheckoutBody(unkCartId));
      expect(unkRes1.status).toBe(503);
      expect(unkRes1.body.error.code).toBe("CHECKOUT_PROVIDER_STATE_UNKNOWN");

      // Expire & reap the local reservation — payment MUST stay REQUESTED_UNKNOWN and cart MUST remain blocked!
      const unkOrder = await db.order.findFirstOrThrow({ where: { cartId: unkCartId } });
      await db.inventoryReservation.updateMany({
        where: { orderId: unkOrder.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      await sweepExpiredInventoryReservations(db);

      const unkCartGet = await request(app)
        .get(`/api/v1/storefront/cart/${unkCartId}`)
        .set("x-forwarded-host", host);
      expect(unkCartGet.body.data.hasUnresolvedReconciliation).toBe(true);
      expect(unkCartGet.body.data.reconciliationBlockReason).toBe("PROVIDER_STATE_UNKNOWN");

      const unkNewKeyRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "m011-zero-unk-new-key-002")
        .send(makeCheckoutBody(unkCartId));
      expect(unkNewKeyRes.status).toBe(503);
      expect(unkNewKeyRes.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      // Super Admin cannot submit a zero-order REQUESTED_UNKNOWN release attestation under Migration 011
      const unkPayment = await db.payment.findFirstOrThrow({ where: { orderId: unkOrder.id } });
      const zeroSubmit = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${unkPayment.id}/reconciliation/attestations`,
        )
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({
          evidenceSource: "RAZORPAY_DASHBOARD_EXPORT",
          externalReferenceId: "EXP-ZERO-1",
          proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
          attestedProviderOrderIds: ["order_fake_1"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Attempt to submit attestation on REQUESTED_UNKNOWN payment.",
          evidenceSubmittedMetadata: { account: STORE_RZP_KEY_ID },
          evidenceFile: {
            originalFilename: "zero.csv",
            mimeType: "text/csv",
            contentBase64: makeCsvEvidence(unkPayment.providerOrderReceipt!, [
              "order_fake_1",
            ]).toString("base64"),
          },
        });
      expect(zeroSubmit.status).toBe(409);
      expect(zeroSubmit.body.error.code).toBe("PAYMENT_NOT_IN_RECONCILIATION");

      // 3. Active payable checkout blocks a different Idempotency-Key on the same cart (and concurrent keys serialize safely)
      let activeCreateCount = 0;
      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        activeCreateCount += 1;
        await new Promise((r) => setTimeout(r, 40));
        return {
          id: `order_active_cart_${activeCreateCount}`,
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
          amountPaid: 0,
          amountDue: Number(amountPaise),
        };
      };

      const activeCartId = await createCartWithItem(host, variantId, 1);
      const [c1, c2] = await Promise.all([
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "m011-conc-key-alpha")
          .send(makeCheckoutBody(activeCartId)),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "m011-conc-key-beta")
          .send(makeCheckoutBody(activeCartId)),
      ]);

      const statuses = [c1.status, c2.status].sort((a, b) => a - b);
      expect(statuses[0]).toBe(201);
      expect([409, 503]).toContain(statuses[1]);
      expect(activeCreateCount).toBe(1);

      // Once active payable order exists, a 3rd distinct key gets 409 CHECKOUT_ACTIVE_ORDER_EXISTS
      const thirdKey = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "m011-conc-key-gamma")
        .send(makeCheckoutBody(activeCartId));
      expect(thirdKey.status).toBe(409);
      expect(thirdKey.body.error.code).toBe("CHECKOUT_ACTIVE_ORDER_EXISTS");
    });

    it("enforces PostgreSQL safe CASE-based JSONB constraint (23514, never 22023), four-eyes CHECK, immutability triggers, and cross-store composite FKs", async () => {
      const storeA = await setupActiveStoreWithProduct({
        ownerToken: "token-m011-owner-a",
        slug: "pg-checks-a",
      });
      const storeB = await setupActiveStoreWithProduct({
        ownerToken: "token-m011-owner-b",
        slug: "pg-checks-b",
      });

      const recA = await createReconciliationRequiredCart({
        storeId: storeA.storeId,
        host: storeA.host,
        variantId: storeA.variantId,
        idempKey: "pg-chk-a-001",
        providerOrderIds: ["order_PgA0001"],
      });
      const recA2 = await createReconciliationRequiredCart({
        storeId: storeA.storeId,
        host: storeA.host,
        variantId: storeA.variantId,
        idempKey: "pg-chk-a-002",
        providerOrderIds: ["order_PgA0002"],
      });
      const recB = await createReconciliationRequiredCart({
        storeId: storeB.storeId,
        host: storeB.host,
        variantId: storeB.variantId,
        idempKey: "pg-chk-b-001",
        providerOrderIds: ["order_PgB0001"],
      });

      const csvBytes = makeCsvEvidence(recA.receipt, ["order_PgA0001"]);
      const sha = crypto.createHash("sha256").update(csvBytes).digest("hex");

      const createEvidenceFile = async (storeId: string) =>
        db.paymentReconciliationEvidenceFile.create({
          data: {
            storeId,
            originalFilename: "export.csv",
            mimeType: "text/csv",
            byteSize: csvBytes.length,
            sha256Hex: sha,
            contentBytes: new Uint8Array(csvBytes),
            uploadedByFirebaseUid: "fb-uid-m011-admin-1",
            uploadedByEmail: "admin1@selvanta.test",
          },
        });

      // 1. Safe CASE-based JSONB constraint MUST reject non-arrays AND empty array cleanly with SQLSTATE 23514 (NEVER 22023!)
      const badJsonbInputs = ["{}", '"order_pg_a_1"', "123", "true", "null", "[]"];
      for (const rawJson of badJsonbInputs) {
        const ef = await createEvidenceFile(storeA.storeId);
        let caughtCode: string | undefined;
        let caughtMsg = "";
        try {
          await db.$executeRaw`
            INSERT INTO "payment_reconciliation_attestations" (
              "id", "store_id", "order_id", "payment_id", "evidence_file_id",
              "evidence_source", "external_reference_id", "evidence_sha256",
              "evidence_submitted_metadata", "proposed_outcome",
              "attested_provider_order_ids", "attested_no_other_orders_exist",
              "submission_note", "submitted_by_firebase_uid", "submitted_by_email"
            ) VALUES (
              gen_random_uuid(), ${storeA.storeId}::uuid, ${recA.payment.orderId}::uuid,
              ${recA.payment.id}::uuid, ${ef.id}::uuid,
              'RAZORPAY_DASHBOARD_EXPORT'::"ReconciliationEvidenceSource",
              'REF-JSONB', ${sha}, '{}'::jsonb,
              'CAPTURED_AND_REFUND_CONFIRMED'::"ReconciliationResolutionOutcome",
              ${rawJson}::jsonb, TRUE,
              'Testing safe JSONB array check constraint behavior.',
              'fb-uid-m011-admin-1', 'admin1@selvanta.test'
            )
          `;
        } catch (err: unknown) {
          const meta = (err as { meta?: { code?: string }; message?: string })?.meta;
          caughtCode = meta?.code;
          caughtMsg = err instanceof Error ? err.message : String(err);
        }
        expect(caughtMsg).toMatch(/payment_reconciliation_attestations_order_ids_chk/i);
        expect(caughtMsg).not.toMatch(/cannot get array length of a non-array/i);
        if (caughtCode) {
          expect(caughtCode).toBe("23514");
        }
      }

      // 2. Malformed/duplicate elements inside JSONB array rejected by trigger
      for (const badElemJson of ["[null]", '[""]', "[123]", '["order_PgA0001","order_PgA0001"]']) {
        const ef = await createEvidenceFile(storeA.storeId);
        await expect(
          db.$executeRaw`
            INSERT INTO "payment_reconciliation_attestations" (
              "id", "store_id", "order_id", "payment_id", "evidence_file_id",
              "evidence_source", "external_reference_id", "evidence_sha256",
              "evidence_submitted_metadata", "proposed_outcome",
              "attested_provider_order_ids", "attested_no_other_orders_exist",
              "submission_note", "submitted_by_firebase_uid", "submitted_by_email"
            ) VALUES (
              gen_random_uuid(), ${storeA.storeId}::uuid, ${recA.payment.orderId}::uuid,
              ${recA.payment.id}::uuid, ${ef.id}::uuid,
              'RAZORPAY_DASHBOARD_EXPORT'::"ReconciliationEvidenceSource",
              'REF-ELEM', ${sha}, '{}'::jsonb,
              'CAPTURED_AND_REFUND_CONFIRMED'::"ReconciliationResolutionOutcome",
              ${badElemJson}::jsonb, TRUE,
              'Testing malformed array element rejection.',
              'fb-uid-m011-admin-1', 'admin1@selvanta.test'
            )
          `,
        ).rejects.toThrow(/attested_provider_order_ids|Invalid Razorpay|Duplicate Razorpay/i);
      }

      // 3. Cross-store composite FK rejects Store A attestation pointing to Store B payment/order
      const efCross = await createEvidenceFile(storeA.storeId);
      await expect(
        db.$executeRaw`
          INSERT INTO "payment_reconciliation_attestations" (
            "id", "store_id", "order_id", "payment_id", "evidence_file_id",
            "evidence_source", "external_reference_id", "evidence_sha256",
            "evidence_submitted_metadata", "proposed_outcome",
            "attested_provider_order_ids", "attested_no_other_orders_exist",
            "submission_note", "submitted_by_firebase_uid", "submitted_by_email"
          ) VALUES (
            gen_random_uuid(), ${storeA.storeId}::uuid, ${recB.payment.orderId}::uuid,
            ${recB.payment.id}::uuid, ${efCross.id}::uuid,
            'RAZORPAY_DASHBOARD_EXPORT'::"ReconciliationEvidenceSource",
            'REF-CROSS', ${sha}, '{}'::jsonb,
            'CAPTURED_AND_REFUND_CONFIRMED'::"ReconciliationResolutionOutcome",
            '["order_PgB0001"]'::jsonb, TRUE,
            'Cross-store tenant isolation composite FK test.',
            'fb-uid-m011-admin-1', 'admin1@selvanta.test'
          )
        `,
      ).rejects.toThrow(/foreign key|does not belong/i);

      // 4. Evidence file immutability trigger forbids UPDATE and DELETE
      await expect(
        db.$executeRaw`UPDATE "payment_reconciliation_evidence_files" SET "original_filename" = 'tampered.csv' WHERE "id" = ${efCross.id}::uuid`,
      ).rejects.toThrow(/append-only and immutable/i);
      await expect(
        db.$executeRaw`DELETE FROM "payment_reconciliation_evidence_files" WHERE "id" = ${efCross.id}::uuid`,
      ).rejects.toThrow(/append-only and immutable/i);

      // 5. Four-eyes DB CHECK rejects same email (case-insensitive) approving
      const efValid = await createEvidenceFile(storeA.storeId);
      const pendingAtt = await db.paymentReconciliationAttestation.create({
        data: {
          storeId: storeA.storeId,
          orderId: recA.payment.orderId,
          paymentId: recA.payment.id,
          evidenceFileId: efValid.id,
          evidenceSource: "RAZORPAY_DASHBOARD_EXPORT",
          externalReferenceId: "REF-VALID-1",
          evidenceSha256: sha,
          evidenceSubmittedMetadata: { account: STORE_RZP_KEY_ID },
          proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
          attestedProviderOrderIds: ["order_PgA0001"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Valid submission for four-eyes and immutability DB tests.",
          submittedByFirebaseUid: "fb-uid-m011-admin-1",
          submittedByEmail: "admin1@selvanta.test",
          status: "PENDING_REVIEW",
        },
      });

      await expect(
        db.$executeRaw`
          UPDATE "payment_reconciliation_attestations"
          SET "status" = 'APPROVED'::"ReconciliationAttestationStatus",
              "reviewed_by_firebase_uid" = 'fb-uid-different',
              "reviewed_by_email" = 'ADMIN1@SELVANTA.TEST',
              "reviewed_at" = NOW(),
              "reviewer_inspected_evidence_at" = NOW(),
              "reviewer_confirmed_authentic" = TRUE,
              "reviewer_confirmed_complete" = TRUE,
              "reviewer_verification_checklist" = '{}'::jsonb,
              "api_verification_snapshot" = '{}'::jsonb,
              "review_note" = 'Same email case-insensitive must fail four-eyes check.'
          WHERE "id" = ${pendingAtt.id}::uuid
        `,
      ).rejects.toThrow(/payment_reconciliation_attestations_four_eyes_chk|check constraint/i);

      // Approve legitimately in SQL, then test immutability & cross-payment link rejection
      await db.$executeRaw`
        UPDATE "payment_reconciliation_attestations"
        SET "status" = 'APPROVED'::"ReconciliationAttestationStatus",
            "reviewed_by_firebase_uid" = 'fb-uid-m011-admin-2',
            "reviewed_by_email" = 'admin2@selvanta.test',
            "reviewed_at" = NOW(),
            "reviewer_inspected_evidence_at" = NOW() - INTERVAL '1 second',
            "reviewer_confirmed_authentic" = TRUE,
            "reviewer_confirmed_complete" = TRUE,
            "reviewer_verification_checklist" = '{"ok":true}'::jsonb,
            "api_verification_snapshot" = '{"ok":true}'::jsonb,
            "review_note" = 'Approved cleanly by distinct second super admin reviewer.'
        WHERE "id" = ${pendingAtt.id}::uuid
      `;

      // Terminal APPROVED attestation is immutable
      await expect(
        db.$executeRaw`
          UPDATE "payment_reconciliation_attestations"
          SET "review_note" = 'Attempted tamper after approval'
          WHERE "id" = ${pendingAtt.id}::uuid
        `,
      ).rejects.toThrow(/Terminal reconciliation attestation .* is immutable/i);

      // Cross-payment attestation link (approved attestation for recA linked onto recA2) MUST fail in trg_payments_reconciliation_immutable!
      await expect(
        db.$executeRaw`
          UPDATE "payments"
          SET "reconciliation_resolved_at" = NOW(),
              "reconciliation_outcome" = 'CAPTURED_AND_REFUND_CONFIRMED'::"ReconciliationResolutionOutcome",
              "reconciliation_resolved_by_firebase_uid" = 'fb-uid-m011-admin-2',
              "reconciliation_resolved_by_email" = 'admin2@selvanta.test',
              "reconciliation_attestation_id" = ${pendingAtt.id}::uuid
          WHERE "id" = ${recA2.payment.id}::uuid
        `,
      ).rejects.toThrow(/must reference an APPROVED attestation for this exact payment/i);

      // Legitimate resolution on recA succeeds, then clearing reconciliation_resolved_at fails!
      await db.$executeRaw`
        UPDATE "payments"
        SET "reconciliation_resolved_at" = NOW(),
            "reconciliation_outcome" = 'CAPTURED_AND_REFUND_CONFIRMED'::"ReconciliationResolutionOutcome",
            "reconciliation_resolved_by_firebase_uid" = 'fb-uid-m011-admin-2',
            "reconciliation_resolved_by_email" = 'admin2@selvanta.test',
            "reconciliation_attestation_id" = ${pendingAtt.id}::uuid
        WHERE "id" = ${recA.payment.id}::uuid
      `;

      await expect(
        db.$executeRaw`
          UPDATE "payments"
          SET "reconciliation_resolved_at" = NULL,
              "reconciliation_outcome" = NULL,
              "reconciliation_resolved_by_firebase_uid" = NULL,
              "reconciliation_resolved_by_email" = NULL,
              "reconciliation_attestation_id" = NULL
          WHERE "id" = ${recA.payment.id}::uuid
        `,
      ).rejects.toThrow(/reconciliation resolution fields are immutable once resolved/i);
    });

    it("enforces four-eyes independent evidence inspection, support document format, checklist verification, reject flow, and full approval unlocking cart", async () => {
      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "four-eyes-workflow",
        stockQuantity: 5,
      });

      const { cartId, payment, receipt } = await createReconciliationRequiredCart({
        storeId,
        host,
        variantId,
        idempKey: "m011-4eyes-001",
        providerOrderIds: ["order_4Eyes0001"],
      });

      // 1. Support confirmation MUST reject plain-text / non-original formats
      const badSupport = await request(app)
        .post(`/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations`)
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({
          evidenceSource: "RAZORPAY_SUPPORT_CONFIRMATION",
          externalReferenceId: "SUP-CASE-9001",
          proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
          attestedProviderOrderIds: ["order_4Eyes0001"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Attempting support attestation with plain CSV instead of .eml/PDF.",
          evidenceSubmittedMetadata: { ticket: "SUP-CASE-9001" },
          evidenceFile: {
            originalFilename: "note.csv",
            mimeType: "text/csv",
            contentBase64: makeCsvEvidence(receipt, ["order_4Eyes0001"]).toString("base64"),
          },
        });
      expect(badSupport.status).toBe(400);
      expect(badSupport.body.error.code).toBe("UNSUPPORTED_SUPPORT_EVIDENCE_FORMAT");

      // 2. Submit valid multipart/form-data Dashboard CSV export as Super Admin #1
      const csvBytes = makeCsvEvidence(receipt, ["order_4Eyes0001"]);
      const expectedSha = crypto.createHash("sha256").update(csvBytes).digest("hex");
      const boundary = "----SelvantaM011Boundary";
      const multipartBuf = buildMultipartBody({
        boundary,
        fields: {
          payload: JSON.stringify({
            evidenceSource: "RAZORPAY_DASHBOARD_EXPORT",
            externalReferenceId: "DASH-EXP-2026-001",
            proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
            attestedProviderOrderIds: ["order_4Eyes0001"],
            attestedNoOtherOrdersExist: true,
            submissionNote:
              "Exported complete Razorpay Dashboard orders CSV filtered by exact receipt.",
            evidenceSubmittedMetadata: {
              razorpayAccount: STORE_RZP_KEY_ID,
              receipt,
              exportedRecordsCount: 1,
            },
          }),
        },
        file: {
          fieldName: "file",
          filename: "razorpay-orders-export.csv",
          mimeType: "text/csv",
          content: csvBytes,
        },
      });

      const submitRes = await request(app)
        .post(`/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations`)
        .set("Authorization", "Bearer token-m011-admin-1")
        .set("Content-Type", `multipart/form-data; boundary=${boundary}`)
        .send(multipartBuf);

      expect(submitRes.status).toBe(201);
      const attestationId: string = submitRes.body.data.id;
      expect(submitRes.body.data.evidenceSha256).toBe(expectedSha);
      expect(submitRes.body.data.status).toBe("PENDING_REVIEW");

      // 3. Same Super Admin #1 (and alt-UID same email) CANNOT approve -> 403 FOUR_EYES_VIOLATION
      const validChecklist = makeValidChecklist({
        receipt,
        paymentCreatedAt: payment.createdAt,
        orderCount: 1,
      });

      const selfApprove = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attestationId}/approve`,
        )
        .set("Authorization", "Bearer token-m011-admin-1")
        .send(validChecklist);
      expect(selfApprove.status).toBe(403);
      expect(selfApprove.body.error.code).toBe("FOUR_EYES_VIOLATION");

      const sameEmailApprove = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attestationId}/approve`,
        )
        .set("Authorization", "Bearer token-m011-admin-1-same-email")
        .send(validChecklist);
      expect(sameEmailApprove.status).toBe(403);
      expect(sameEmailApprove.body.error.code).toBe("FOUR_EYES_VIOLATION");

      // 4. Independent Super Admin #2 CANNOT approve BEFORE downloading/inspecting the original evidence!
      const beforeInspect = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attestationId}/approve`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .send(validChecklist);
      expect(beforeInspect.status).toBe(409);
      expect(beforeInspect.body.error.code).toBe("EVIDENCE_NOT_INSPECTED_BY_REVIEWER");

      // 5. Super Admin #2 retrieves exact original retained evidence via GET .../evidence
      const downloadRes = await request(app)
        .get(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attestationId}/evidence`,
        )
        .set("Authorization", "Bearer token-m011-admin-2");
      expect(downloadRes.status).toBe(200);
      expect(downloadRes.headers["x-evidence-sha256"]).toBe(expectedSha);
      expect(downloadRes.text).toBe(csvBytes.toString("utf8"));

      // 6. Checklist failures keep hold active (authenticity false, wrong receipt, wrong account, bad date range, incomplete pagination)
      const checklistFailureCases = [
        { confirmedSourceAuthentic: false },
        { confirmedEvidenceComplete: false },
        { verifiedReceiptExact: "rcpt_wrong_receipt" },
        { verifiedRazorpayAccount: "rzp_test_wrong_account" },
        { verifiedCoveredDateRangeStart: new Date(Date.now() + 60_000).toISOString() },
        {
          verifiedPaginationAndCounts: {
            totalReportedRecords: 2,
            exportedRecordsCount: 1,
            allPagesIncluded: false,
          },
        },
      ];
      for (const badOverride of checklistFailureCases) {
        const failCheck = await request(app)
          .post(
            `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attestationId}/approve`,
          )
          .set("Authorization", "Bearer token-m011-admin-2")
          .send(
            makeValidChecklist({
              receipt,
              paymentCreatedAt: payment.createdAt,
              orderCount: 1,
              overrides: badOverride,
            }),
          );
        expect(failCheck.status).toBe(409);
        expect(failCheck.body.error.code).toBe("EVIDENCE_REVIEW_VERIFICATION_FAILED");
      }

      // 7. Reject flow keeps cart blocked, then a fresh .eml Support Confirmation attestation succeeds end-to-end!
      const rejectRes = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attestationId}/reject`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .send({
          confirmedSourceAuthentic: false,
          confirmedEvidenceComplete: false,
          reviewNote: "Need official Razorpay Support email confirmation for this order.",
        });
      expect(rejectRes.status).toBe(200);
      expect(rejectRes.body.data.status).toBe("REJECTED");

      const cartStillBlocked = await request(app)
        .get(`/api/v1/storefront/cart/${cartId}`)
        .set("x-forwarded-host", host);
      expect(cartStillBlocked.body.data.hasUnresolvedReconciliation).toBe(true);

      // Submit authentic retained .eml Razorpay Support response
      const emlBytes = Buffer.from(
        [
          "From: Razorpay Support <support@razorpay.com>",
          "To: ops@selvanta.test",
          `Date: ${new Date().toUTCString()}`,
          "Subject: [Ticket SUP-CASE-9002] Complete order list for receipt",
          "Message-ID: <sup-9002@razorpay.com>",
          "",
          `Confirmed: for receipt ${receipt} under account ${STORE_RZP_KEY_ID}, only order_4Eyes0001 exists and was fully refunded.`,
        ].join("\r\n"),
        "utf8",
      );

      const submitEml = await request(app)
        .post(`/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations`)
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({
          evidenceSource: "RAZORPAY_SUPPORT_CONFIRMATION",
          externalReferenceId: "SUP-CASE-9002",
          proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
          attestedProviderOrderIds: ["order_4Eyes0001"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Attached original retained Razorpay Support .eml response.",
          evidenceSubmittedMetadata: { ticketId: "SUP-CASE-9002", receipt },
          evidenceFile: {
            originalFilename: "razorpay-support-9002.eml",
            mimeType: "message/rfc822",
            contentBase64: emlBytes.toString("base64"),
          },
        });
      expect(submitEml.status).toBe(201);
      const emlAttId: string = submitEml.body.data.id;

      // Reviewer #2 inspects the .eml bytes
      const emlDownload = await request(app)
        .get(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${emlAttId}/evidence`,
        )
        .set("Authorization", "Bearer token-m011-admin-2");
      expect(emlDownload.status).toBe(200);
      expect(emlDownload.headers["content-type"]).toContain("message/rfc822");

      // Configure direct Razorpay API mocks showing paid order + 2 partial processed refunds summing exactly to 150000
      fetchOrdersByReceiptImpl = async (r) => [
        {
          id: "order_4Eyes0001",
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "paid",
          amountPaid: 150000,
          amountDue: 0,
        },
      ];
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 150000,
        currency: "INR",
        receipt,
        status: "paid",
        amountPaid: 150000,
        amountDue: 0,
      });
      fetchOrderPaymentsImpl = async (id) => [
        {
          id: "pay_4eyes_1",
          orderId: id,
          amount: 150000,
          currency: "INR",
          status: "refunded",
          amountRefunded: 150000,
        },
      ];
      fetchPaymentRefundsImpl = async (pid) => [
        { id: "rfnd_part_1", paymentId: pid, amount: 50000, currency: "INR", status: "processed" },
        { id: "rfnd_part_2", paymentId: pid, amount: 100000, currency: "INR", status: "processed" },
      ];

      const approveRes = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${emlAttId}/approve`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .send(
          makeValidChecklist({
            receipt,
            paymentCreatedAt: payment.createdAt,
            orderCount: 1,
            overrides: {
              verifiedOriginalSupportDocument: true,
              verifiedSupportTicketId: "SUP-CASE-9002",
              verifiedSupportSenderHeader: "support@razorpay.com",
              verifiedSupportResponseTimestamp: new Date().toISOString(),
            },
          }),
        );
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.data.status).toBe("APPROVED");
      expect(approveRes.body.data.cartHoldStatus.hasUnresolvedReconciliation).toBe(false);

      // GET /storefront/cart/:id now confirms hold cleared!
      const cartCleared = await request(app)
        .get(`/api/v1/storefront/cart/${cartId}`)
        .set("x-forwarded-host", host);
      expect(cartCleared.body.data.hasUnresolvedReconciliation).toBe(false);

      // Fresh checkout on the same cart with a new Idempotency-Key now SUCCEEDS!
      createOrderImpl = async ({ amountPaise, currency, receipt: newRcpt }) => ({
        id: "order_fresh_after_resolution",
        amount: Number(amountPaise),
        currency,
        receipt: newRcpt,
        status: "created",
        amountPaid: 0,
        amountDue: Number(amountPaise),
      });
      const freshCheckout = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "m011-fresh-after-resolution-001")
        .send(makeCheckoutBody(cartId));
      expect(freshCheckout.status).toBe(201);
      expect(freshCheckout.body.data.razorpay.razorpayOrderId).toBe("order_fresh_after_resolution");

      // Immutable reconciliation summary & audit logs retain full evidence trail
      const summaryRes = await request(app)
        .get(`/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation`)
        .set("Authorization", "Bearer token-m011-admin-2");
      expect(summaryRes.status).toBe(200);
      const logTypes = (summaryRes.body.data.logs as Array<{ eventType: string }>).map(
        (l) => l.eventType,
      );
      expect(logTypes).toContain("ATTESTATION_SUBMITTED");
      expect(logTypes).toContain("EVIDENCE_INSPECTED");
      expect(logTypes).toContain("ATTESTATION_REJECTED");
      expect(logTypes).toContain("ATTESTATION_APPROVED");
    });

    it("enforces exact payment amount, currency, capture, deduplicated refund aggregation, and duplicate-order resolution rules", async () => {
      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "amount-currency-refunds",
        stockQuantity: 10,
      });

      const { payment, receipt } = await createReconciliationRequiredCart({
        storeId,
        host,
        variantId,
        idempKey: "m011-amt-ref-001",
        providerOrderIds: ["order_Amt0001"],
      });

      const csvBytes = makeCsvEvidence(receipt, ["order_Amt0001"]);
      const submitRes = await request(app)
        .post(`/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations`)
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({
          evidenceSource: "RAZORPAY_DASHBOARD_EXPORT",
          externalReferenceId: "DASH-AMT-1",
          proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
          attestedProviderOrderIds: ["order_Amt0001"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Submitted export for exhaustive amount/currency/refund checks.",
          evidenceSubmittedMetadata: { receipt },
          evidenceFile: {
            originalFilename: "amt.csv",
            mimeType: "text/csv",
            contentBase64: csvBytes.toString("base64"),
          },
        });
      expect(submitRes.status).toBe(201);
      const attId: string = submitRes.body.data.id;

      // Reviewer #2 inspects evidence once
      const dl = await request(app)
        .get(
          `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attId}/evidence`,
        )
        .set("Authorization", "Bearer token-m011-admin-2");
      expect(dl.status).toBe(200);

      const checklist = makeValidChecklist({
        receipt,
        paymentCreatedAt: payment.createdAt,
        orderCount: 1,
      });

      const attemptApprove = () =>
        request(app)
          .post(
            `/api/v1/admin/stores/${storeId}/payments/${payment.id}/reconciliation/attestations/${attId}/approve`,
          )
          .set("Authorization", "Bearer token-m011-admin-2")
          .send(checklist);

      const resetValidProviderMocks = () => {
        fetchOrdersByReceiptImpl = async (r) => [
          {
            id: "order_Amt0001",
            amount: 150000,
            currency: "INR",
            receipt: r,
            status: "paid",
            amountPaid: 150000,
            amountDue: 0,
          },
        ];
        fetchOrderByIdImpl = async (id) => ({
          id,
          amount: 150000,
          currency: "INR",
          receipt,
          status: "paid",
          amountPaid: 150000,
          amountDue: 0,
        });
        fetchOrderPaymentsImpl = async (id) => [
          {
            id: "pay_amt_1",
            orderId: id,
            amount: 150000,
            currency: "INR",
            status: "refunded",
            amountRefunded: 150000,
          },
        ];
        fetchPaymentRefundsImpl = async (pid) => [
          {
            id: "rfnd_full_1",
            paymentId: pid,
            amount: 150000,
            currency: "INR",
            status: "processed",
          },
        ];
      };

      // R1: Provider order still payable (status=created)
      resetValidProviderMocks();
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 150000,
        currency: "INR",
        receipt,
        status: "created",
        amountPaid: 0,
        amountDue: 150000,
      });
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_ORDER_STILL_PAYABLE");

      // R2: Provider order amount mismatch
      resetValidProviderMocks();
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 149900,
        currency: "INR",
        receipt,
        status: "paid",
        amountPaid: 149900,
        amountDue: 0,
      });
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_ORDER_AMOUNT_MISMATCH");

      // R3: Provider order amount_paid mismatch
      resetValidProviderMocks();
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 150000,
        currency: "INR",
        receipt,
        status: "paid",
        amountPaid: 140000,
        amountDue: 0,
      });
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_ORDER_AMOUNT_MISMATCH");

      // R4: Provider order currency mismatch
      resetValidProviderMocks();
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 150000,
        currency: "USD",
        receipt,
        status: "paid",
        amountPaid: 150000,
        amountDue: 0,
      });
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_CURRENCY_MISMATCH");

      // R5: Captured payment amount mismatch
      resetValidProviderMocks();
      fetchOrderPaymentsImpl = async (id) => [
        {
          id: "pay_amt_1",
          orderId: id,
          amount: 149900,
          currency: "INR",
          status: "refunded",
          amountRefunded: 149900,
        },
      ];
      expect((await attemptApprove()).body.error.code).toBe(
        "RECONCILIATION_PAYMENT_AMOUNT_MISMATCH",
      );

      // R6: Captured payment currency mismatch
      resetValidProviderMocks();
      fetchOrderPaymentsImpl = async (id) => [
        {
          id: "pay_amt_1",
          orderId: id,
          amount: 150000,
          currency: "USD",
          status: "refunded",
          amountRefunded: 150000,
        },
      ];
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_CURRENCY_MISMATCH");

      // R7: Multi-capture sum mismatch on single order
      resetValidProviderMocks();
      fetchOrderPaymentsImpl = async (id) => [
        {
          id: "pay_cap_a",
          orderId: id,
          amount: 150000,
          currency: "INR",
          status: "refunded",
          amountRefunded: 150000,
        },
        {
          id: "pay_cap_b",
          orderId: id,
          amount: 150000,
          currency: "INR",
          status: "refunded",
          amountRefunded: 150000,
        },
      ];
      expect((await attemptApprove()).body.error.code).toBe(
        "RECONCILIATION_PAYMENT_AMOUNT_MISMATCH",
      );

      // R8: Refund currency mismatch
      resetValidProviderMocks();
      fetchPaymentRefundsImpl = async (pid) => [
        { id: "rfnd_usd", paymentId: pid, amount: 150000, currency: "USD", status: "processed" },
      ];
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_CURRENCY_MISMATCH");

      // R9: Pending refund keeps hold active
      resetValidProviderMocks();
      fetchPaymentRefundsImpl = async (pid) => [
        { id: "rfnd_p1", paymentId: pid, amount: 75000, currency: "INR", status: "processed" },
        { id: "rfnd_p2", paymentId: pid, amount: 75000, currency: "INR", status: "pending" },
      ];
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_REFUND_PENDING");

      // R10: Duplicate refund.id across pages MUST NOT double-count (75000 returned twice != 150000!)
      resetValidProviderMocks();
      fetchPaymentRefundsImpl = async (pid) => [
        {
          id: "rfnd_dup_page",
          paymentId: pid,
          amount: 75000,
          currency: "INR",
          status: "processed",
        },
        {
          id: "rfnd_dup_page",
          paymentId: pid,
          amount: 75000,
          currency: "INR",
          status: "processed",
        },
      ];
      expect((await attemptApprove()).body.error.code).toBe("RECONCILIATION_REFUND_INCOMPLETE");

      // R11: Conflicting duplicate refund.id rejected with 503 RAZORPAY_INCONSISTENT_REFUND_DATA
      resetValidProviderMocks();
      fetchPaymentRefundsImpl = async (pid) => [
        {
          id: "rfnd_conflict",
          paymentId: pid,
          amount: 75000,
          currency: "INR",
          status: "processed",
        },
        {
          id: "rfnd_conflict",
          paymentId: pid,
          amount: 80000,
          currency: "INR",
          status: "processed",
        },
      ];
      const conflictRes = await attemptApprove();
      expect(conflictRes.status).toBe(503);
      expect(conflictRes.body.error.code).toBe("RAZORPAY_INCONSISTENT_REFUND_DATA");

      // R12: Over-refund (> captured amount) rejected with 409 RECONCILIATION_REFUND_AMOUNT_MISMATCH
      resetValidProviderMocks();
      fetchPaymentRefundsImpl = async (pid) => [
        { id: "rfnd_over_1", paymentId: pid, amount: 100000, currency: "INR", status: "processed" },
        { id: "rfnd_over_2", paymentId: pid, amount: 60000, currency: "INR", status: "processed" },
      ];
      expect((await attemptApprove()).body.error.code).toBe(
        "RECONCILIATION_REFUND_AMOUNT_MISMATCH",
      );

      // R13: Unattested order returned by live receipt lookup rejected
      resetValidProviderMocks();
      fetchOrdersByReceiptImpl = async (r) => [
        {
          id: "order_Amt0001",
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "paid",
          amountPaid: 150000,
          amountDue: 0,
        },
        {
          id: "order_unattested_extra",
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "created",
          amountPaid: 0,
          amountDue: 150000,
        },
      ];
      expect((await attemptApprove()).body.error.code).toBe(
        "RECONCILIATION_UNATTESTED_ORDER_FOUND",
      );

      // Payment hold MUST still be active after all 13 failed attempts
      const payStillHeld = await db.payment.findUniqueOrThrow({ where: { id: payment.id } });
      expect(payStillHeld.reconciliationResolvedAt).toBeNull();

      // R14: Duplicate refund.id across overlapping pages WITH genuine second refund summing to exact 150000 PASSES!
      resetValidProviderMocks();
      fetchPaymentRefundsImpl = async (pid) => [
        { id: "rfnd_part_a", paymentId: pid, amount: 50000, currency: "INR", status: "processed" },
        { id: "rfnd_part_a", paymentId: pid, amount: 50000, currency: "INR", status: "processed" }, // duplicate overlap ignored
        { id: "rfnd_part_b", paymentId: pid, amount: 100000, currency: "INR", status: "processed" },
        { id: "rfnd_failed_c", paymentId: pid, amount: 25000, currency: "INR", status: "failed" }, // failed excluded
      ];
      const passRes = await attemptApprove();
      expect(passRes.status).toBe(200);
      expect(passRes.body.data.status).toBe("APPROVED");

      // R15: DUPLICATE_ORDERS_ALL_RESOLVED (2 provider orders both paid + 100% refunded) PASSES!
      const dup = await createReconciliationRequiredCart({
        storeId,
        host,
        variantId,
        idempKey: "m011-dup-both-001",
        providerOrderIds: ["order_DupA0001", "order_DupB0002"],
      });
      const dupCsv = makeCsvEvidence(dup.receipt, ["order_DupA0001", "order_DupB0002"]);
      const dupSub = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${dup.payment.id}/reconciliation/attestations`,
        )
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({
          evidenceSource: "RAZORPAY_DASHBOARD_EXPORT",
          externalReferenceId: "DASH-DUP-2",
          proposedOutcome: "DUPLICATE_ORDERS_ALL_RESOLVED",
          attestedProviderOrderIds: ["order_DupA0001", "order_DupB0002"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Both duplicate Razorpay orders verified paid and 100% refunded.",
          evidenceSubmittedMetadata: { receipt: dup.receipt },
          evidenceFile: {
            originalFilename: "dup.csv",
            mimeType: "text/csv",
            contentBase64: dupCsv.toString("base64"),
          },
        });
      expect(dupSub.status).toBe(201);
      const dupAttId: string = dupSub.body.data.id;

      await request(app)
        .get(
          `/api/v1/admin/stores/${storeId}/payments/${dup.payment.id}/reconciliation/attestations/${dupAttId}/evidence`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .expect(200);

      fetchOrdersByReceiptImpl = async (r) => [
        {
          id: "order_DupA0001",
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "paid",
          amountPaid: 150000,
          amountDue: 0,
        },
        {
          id: "order_DupB0002",
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "paid",
          amountPaid: 150000,
          amountDue: 0,
        },
      ];
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 150000,
        currency: "INR",
        receipt: dup.receipt,
        status: "paid",
        amountPaid: 150000,
        amountDue: 0,
      });
      fetchOrderPaymentsImpl = async (id) => [
        {
          id: `pay_for_${id}`,
          orderId: id,
          amount: 150000,
          currency: "INR",
          status: "refunded",
          amountRefunded: 150000,
        },
      ];
      fetchPaymentRefundsImpl = async (pid) => [
        {
          id: `rfnd_for_${pid}`,
          paymentId: pid,
          amount: 150000,
          currency: "INR",
          status: "processed",
        },
      ];

      const dupApprove = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${dup.payment.id}/reconciliation/attestations/${dupAttId}/approve`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .send(
          makeValidChecklist({
            receipt: dup.receipt,
            paymentCreatedAt: dup.payment.createdAt,
            orderCount: 2,
          }),
        );
      expect(dupApprove.status).toBe(200);
      expect(dupApprove.body.data.reconciliationOutcome).toBe("DUPLICATE_ORDERS_ALL_RESOLVED");
    });

    it("records durable late_capture_detected_at on late webhooks (cancelled, resolved, and REQUESTED_UNKNOWN) and enforces tenant isolation & suspended-store blocking", async () => {
      const storeA = await setupActiveStoreWithProduct({
        ownerToken: "token-m011-owner-a",
        slug: "late-cap-store-a",
        stockQuantity: 4,
      });
      const storeB = await setupActiveStoreWithProduct({
        ownerToken: "token-m011-owner-b",
        slug: "late-cap-store-b",
        stockQuantity: 4,
      });

      const sendSignedWebhook = async (payload: Record<string, unknown>, eventId: string) => {
        const raw = JSON.stringify(payload);
        const sig = crypto.createHmac("sha256", TEST_WEBHOOK_SECRET).update(raw).digest("hex");
        return request(app)
          .post("/api/v1/webhooks/razorpay")
          .set("Content-Type", "application/json")
          .set("x-razorpay-signature", sig)
          .set("x-razorpay-event-id", eventId)
          .send(raw);
      };

      // 1. Late payment.captured webhook after reservation expiry/cancellation
      const cart1 = await createCartWithItem(storeA.host, storeA.variantId, 2);
      const co1 = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", storeA.host)
        .set("Idempotency-Key", "late-wh-expired-001")
        .send(makeCheckoutBody(cart1));
      expect(co1.status).toBe(201);
      const order1Id: string = co1.body.data.order.id;
      const payment1Id: string = co1.body.data.payment.id;
      const rzpOrder1Id: string = co1.body.data.razorpay.razorpayOrderId;

      await db.inventoryReservation.updateMany({
        where: { orderId: order1Id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      await sweepExpiredInventoryReservations(db);

      const wh1 = await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_late_after_cancel_1",
                order_id: rzpOrder1Id,
              },
            },
          },
        },
        "evt_late_cancel_1",
      );
      expect(wh1.status).toBe(200);
      expect(wh1.body.data.lateCaptureDetected).toBe(true);

      // Order remains CANCELLED, inventory untouched (qty=4, reserved=0), payment stamped with late_capture_detected_at!
      const order1After = await db.order.findUniqueOrThrow({ where: { id: order1Id } });
      const pay1After = await db.payment.findUniqueOrThrow({ where: { id: payment1Id } });
      const invAfter = await db.inventory.findUniqueOrThrow({
        where: { variantId: storeA.variantId },
      });
      expect(order1After.status).toBe("CANCELLED");
      expect(pay1After.lateCaptureDetectedAt).not.toBeNull();
      expect(pay1After.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      expect(invAfter.quantity).toBe(4);
      expect(invAfter.reserved).toBe(0);

      // New Idempotency-Key on cart1 is BLOCKED!
      const blockedAfterLate = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", storeA.host)
        .set("Idempotency-Key", "late-wh-new-key-002")
        .send(makeCheckoutBody(cart1));
      expect(blockedAfterLate.status).toBe(503);
      expect(blockedAfterLate.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      // 2. Late webhook arriving AFTER a reconciliation was already APPROVED re-blocks the cart!
      const rec = await createReconciliationRequiredCart({
        storeId: storeA.storeId,
        host: storeA.host,
        variantId: storeA.variantId,
        idempKey: "late-after-resolve-001",
        providerOrderIds: ["order_LateAfterRes001"],
      });
      const csvBytes = makeCsvEvidence(rec.receipt, ["order_LateAfterRes001"]);
      const subRes = await request(app)
        .post(
          `/api/v1/admin/stores/${storeA.storeId}/payments/${rec.payment.id}/reconciliation/attestations`,
        )
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({
          evidenceSource: "RAZORPAY_DASHBOARD_EXPORT",
          externalReferenceId: "DASH-LATE-RES-1",
          proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
          attestedProviderOrderIds: ["order_LateAfterRes001"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Resolve first, then test late capture webhook re-blocking cart.",
          evidenceSubmittedMetadata: { receipt: rec.receipt },
          evidenceFile: {
            originalFilename: "late.csv",
            mimeType: "text/csv",
            contentBase64: csvBytes.toString("base64"),
          },
        });
      const attId: string = subRes.body.data.id;
      await request(app)
        .get(
          `/api/v1/admin/stores/${storeA.storeId}/payments/${rec.payment.id}/reconciliation/attestations/${attId}/evidence`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .expect(200);

      fetchOrdersByReceiptImpl = async (r) => [
        {
          id: "order_LateAfterRes001",
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "paid",
          amountPaid: 150000,
          amountDue: 0,
        },
      ];
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 150000,
        currency: "INR",
        receipt: rec.receipt,
        status: "paid",
        amountPaid: 150000,
        amountDue: 0,
      });
      fetchOrderPaymentsImpl = async (id) => [
        {
          id: "pay_lar_1",
          orderId: id,
          amount: 150000,
          currency: "INR",
          status: "refunded",
          amountRefunded: 150000,
        },
      ];
      fetchPaymentRefundsImpl = async (pid) => [
        { id: "rfnd_lar_1", paymentId: pid, amount: 150000, currency: "INR", status: "processed" },
      ];

      await request(app)
        .post(
          `/api/v1/admin/stores/${storeA.storeId}/payments/${rec.payment.id}/reconciliation/attestations/${attId}/approve`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .send(
          makeValidChecklist({
            receipt: rec.receipt,
            paymentCreatedAt: rec.payment.createdAt,
            orderCount: 1,
          }),
        )
        .expect(200);

      // Now a late capture webhook arrives on that already-resolved payment!
      const whLateResolved = await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_late_surprise_after_resolve",
                order_id: "order_LateAfterRes001",
              },
            },
          },
        },
        "evt_late_after_resolve_1",
      );
      expect(whLateResolved.status).toBe(200);
      expect(whLateResolved.body.data.lateCaptureDetected).toBe(true);

      const reBlockedCheckout = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", storeA.host)
        .set("Idempotency-Key", "late-after-resolve-new-key")
        .send(makeCheckoutBody(rec.cartId));
      expect(reBlockedCheckout.status).toBe(503);
      expect(reBlockedCheckout.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      // 3. Tenant isolation: Store B path cannot read Store A's payment reconciliation
      const crossStoreRead = await request(app)
        .get(`/api/v1/admin/stores/${storeB.storeId}/payments/${rec.payment.id}/reconciliation`)
        .set("Authorization", "Bearer token-m011-admin-1");
      expect(crossStoreRead.status).toBe(404);

      // 4. Suspended store blocks storefront checkout while Super Admin can still audit reconciliation
      const suspendRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeA.storeId}/status`)
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({ status: "SUSPENDED" });
      expect(suspendRes.status).toBe(200);

      const suspendedCheckout = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", storeA.host)
        .set("Idempotency-Key", "suspended-store-key-001")
        .send(makeCheckoutBody(rec.cartId));
      expect([403, 404]).toContain(suspendedCheckout.status);

      const adminStillReads = await request(app)
        .get(`/api/v1/admin/stores/${storeA.storeId}/payments/${rec.payment.id}/reconciliation`)
        .set("Authorization", "Bearer token-m011-admin-1");
      expect(adminStillReads.status).toBe(200);
      expect(adminStillReads.body.data.payment.lateCaptureDetectedAt).not.toBeNull();
    });

    it("catches late payment.captured webhook on REQUESTED_UNKNOWN via notes.orderId and handles concurrent reconciliation approval + checkout + expiry without deadlocks", async () => {
      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "late-unknown-and-conc",
        stockQuantity: 5,
      });

      const sendSignedWebhook = async (payload: Record<string, unknown>, eventId: string) => {
        const raw = JSON.stringify(payload);
        const sig = crypto.createHmac("sha256", TEST_WEBHOOK_SECRET).update(raw).digest("hex");
        return request(app)
          .post("/api/v1/webhooks/razorpay")
          .set("Content-Type", "application/json")
          .set("x-razorpay-signature", sig)
          .set("x-razorpay-event-id", eventId)
          .send(raw);
      };

      // 1. Create a REQUESTED_UNKNOWN payment (provider_order_id IS NULL)
      createOrderImpl = async () => {
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_TIMEOUT",
          message: "Timed out",
          isDefinitiveRejection: false,
        });
      };
      fetchOrdersByReceiptImpl = async () => [];

      const unkCart = await createCartWithItem(host, variantId, 1);
      const unkCheckout = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "unk-wh-fallback-001")
        .send(makeCheckoutBody(unkCart));
      expect(unkCheckout.status).toBe(503);

      const unkOrder = await db.order.findFirstOrThrow({ where: { cartId: unkCart } });
      const unkPayBefore = await db.payment.findFirstOrThrow({ where: { orderId: unkOrder.id } });
      expect(unkPayBefore.providerOrderId).toBeNull();
      expect(unkPayBefore.providerOrderState).toBe("REQUESTED_UNKNOWN");

      // Late webhook arrives with notes.orderId -> matched, stamps providerOrderId & late_capture_detected_at!
      const whUnk = await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_late_unk_001",
                order_id: "order_rzp_unknown_late_001",
                notes: { storeId, orderId: unkOrder.id },
              },
            },
          },
        },
        "evt_late_unk_001",
      );
      expect(whUnk.status).toBe(200);
      expect(whUnk.body.data.lateCaptureDetected).toBe(true);

      const unkPayAfter = await db.payment.findUniqueOrThrow({ where: { id: unkPayBefore.id } });
      expect(unkPayAfter.providerOrderId).toBe("order_rzp_unknown_late_001");
      expect(unkPayAfter.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      expect(unkPayAfter.lateCaptureDetectedAt).not.toBeNull();

      // 2. Concurrent reconciliation approval + checkout on same cart + expiry sweeper (zero deadlocks!)
      const rec = await createReconciliationRequiredCart({
        storeId,
        host,
        variantId,
        idempKey: "conc-approve-vs-checkout-001",
        providerOrderIds: ["order_ConcApp0001"],
      });
      const csvBytes = makeCsvEvidence(rec.receipt, ["order_ConcApp0001"]);
      const subRes = await request(app)
        .post(
          `/api/v1/admin/stores/${storeId}/payments/${rec.payment.id}/reconciliation/attestations`,
        )
        .set("Authorization", "Bearer token-m011-admin-1")
        .send({
          evidenceSource: "RAZORPAY_DASHBOARD_EXPORT",
          externalReferenceId: "DASH-CONC-1",
          proposedOutcome: "CAPTURED_AND_REFUND_CONFIRMED",
          attestedProviderOrderIds: ["order_ConcApp0001"],
          attestedNoOtherOrdersExist: true,
          submissionNote: "Testing lock-order safety across concurrent approval and checkout.",
          evidenceSubmittedMetadata: { receipt: rec.receipt },
          evidenceFile: {
            originalFilename: "conc.csv",
            mimeType: "text/csv",
            contentBase64: csvBytes.toString("base64"),
          },
        });
      const attId: string = subRes.body.data.id;

      await request(app)
        .get(
          `/api/v1/admin/stores/${storeId}/payments/${rec.payment.id}/reconciliation/attestations/${attId}/evidence`,
        )
        .set("Authorization", "Bearer token-m011-admin-2")
        .expect(200);

      fetchOrdersByReceiptImpl = async (r) => [
        {
          id: "order_ConcApp0001",
          amount: 150000,
          currency: "INR",
          receipt: r,
          status: "paid",
          amountPaid: 150000,
          amountDue: 0,
        },
      ];
      fetchOrderByIdImpl = async (id) => ({
        id,
        amount: 150000,
        currency: "INR",
        receipt: rec.receipt,
        status: "paid",
        amountPaid: 150000,
        amountDue: 0,
      });
      fetchOrderPaymentsImpl = async (id) => [
        {
          id: "pay_conc_1",
          orderId: id,
          amount: 150000,
          currency: "INR",
          status: "refunded",
          amountRefunded: 150000,
        },
      ];
      fetchPaymentRefundsImpl = async (pid) => [
        { id: "rfnd_conc_1", paymentId: pid, amount: 150000, currency: "INR", status: "processed" },
      ];
      createOrderImpl = async ({ amountPaise, currency, receipt: nextRcpt }) => ({
        id: "order_conc_next_checkout",
        amount: Number(amountPaise),
        currency,
        receipt: nextRcpt,
        status: "created",
        amountPaid: 0,
        amountDue: Number(amountPaise),
      });

      const [approveRes, concurrentCheckoutRes, sweepRes] = await Promise.all([
        request(app)
          .post(
            `/api/v1/admin/stores/${storeId}/payments/${rec.payment.id}/reconciliation/attestations/${attId}/approve`,
          )
          .set("Authorization", "Bearer token-m011-admin-2")
          .send(
            makeValidChecklist({
              receipt: rec.receipt,
              paymentCreatedAt: rec.payment.createdAt,
              orderCount: 1,
            }),
          ),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "conc-checkout-during-approve")
          .send(makeCheckoutBody(rec.cartId)),
        sweepExpiredInventoryReservations(db),
      ]);

      expect(approveRes.status).toBe(200);
      // Concurrent checkout either arrived before approval (503 held) or right after approval (201 succeeded) — NEVER 500/deadlock!
      expect([201, 503]).toContain(concurrentCheckoutRes.status);
      expect(sweepRes.reapedReservations).toBeGreaterThanOrEqual(0);
    });
  },
);
