import "dotenv/config";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  assertServerRazorpayModeValid,
  RazorpayApiError,
  type RazorpayOrderCreateParams,
  type RazorpayOrderResult,
  type RazorpayRefundCreateParams,
  type RazorpayRefundDetail,
} from "../src/integrations/razorpay/index.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import { createWebhooksRouter } from "../src/modules/payments/webhooks.routes.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

const TEST_KEY_ID = "rzp_test_phase1Key001";
const TEST_KEY_SECRET = "rzp_test_phase1_secret_0001";
const TEST_WEBHOOK_SECRET = "rzp_test_phase1_whsec_0001";

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-p1-owner-a": {
    firebaseUid: "fb-uid-p1-owner-a",
    email: "owner-a@phase1.test",
    emailVerified: true,
    name: "Owner A",
  },
  "token-p1-owner-b": {
    firebaseUid: "fb-uid-p1-owner-b",
    email: "owner-b@phase1.test",
    emailVerified: true,
    name: "Owner B",
  },
  "token-p1-admin": {
    firebaseUid: "fb-uid-p1-admin",
    email: "admin@phase1.test",
    emailVerified: true,
    name: "Platform Admin",
  },
};

async function cleanTestDb(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `TRUNCATE TABLE "admin_audit_logs", "payment_reconciliation_logs", "payment_reconciliation_attestations", "payment_reconciliation_evidence_files", "payment_refunds", "payments", "payment_webhooks" CASCADE`,
  );
  await db.checkoutIdempotencyKey.deleteMany();
  await db.$transaction([
    db.inventoryReservation.deleteMany(),
    db.inventory.updateMany({ data: { reserved: 0 } }),
  ]);
  await db.subscriptionCheckout.deleteMany();
  await db.subscription.deleteMany();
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

async function assertInventoryAccountingInvariant(db: PrismaClient): Promise<void> {
  const rows = await db.$queryRaw<
    Array<{ id: string; quantity: number; reserved: number; active_sum: number }>
  >`
    SELECT
      i."id",
      i."quantity",
      i."reserved",
      COALESCE(SUM(CASE WHEN r."status" = 'ACTIVE' THEN r."quantity" ELSE 0 END), 0)::int AS "active_sum"
    FROM "inventories" i
    LEFT JOIN "inventory_reservations" r ON r."inventory_id" = i."id"
    GROUP BY i."id", i."quantity", i."reserved"
  `;

  for (const row of rows) {
    expect(row.quantity).toBeGreaterThanOrEqual(0);
    expect(row.reserved).toBeGreaterThanOrEqual(0);
    expect(row.reserved).toBeLessThanOrEqual(row.quantity);
    expect(row.reserved).toBe(row.active_sum);
  }
}

function makeCheckoutBody(cartId: string, overrides: Record<string, unknown> = {}) {
  return {
    cartId,
    customerName: "Meena Lakshmi",
    customerPhone: "+919840012345",
    customerEmail: "meena@phase1.test",
    shippingAddressLine1: "22 Mount Road",
    shippingCity: "Chennai",
    shippingState: "Tamil Nadu",
    shippingPostalCode: "600002",
    paymentMethod: "COD",
    ...overrides,
  };
}

describe.skipIf(!hasTestDatabase)(
  "Phase 1: Order Cancellation, Refunds, Retryable Webhooks, Razorpay Mode Guards & Subscription Recovery (Real PostgreSQL)",
  () => {
    let db: PrismaClient;
    let createOrderImpl: (params: RazorpayOrderCreateParams) => Promise<RazorpayOrderResult>;
    let createRefundImpl: (params: RazorpayRefundCreateParams) => Promise<RazorpayRefundDetail>;
    let provisionAuthImpl: (params: {
      email: string;
      name: string;
      redirectUrl: string;
    }) => Promise<{ firebaseUid: string; passwordSetupLink: string }>;
    let serverKeyIdOverride: string | null;
    let nodeEnvOverride: string;
    let sentEmails: Array<{ to: string; subject: string }>;
    let app: ReturnType<typeof createApp>;

    beforeAll(async () => {
      assertSafeTestDatabase(testDatabaseUrl!);
      db = new PrismaClient({
        datasources: { db: { url: testDatabaseUrl } },
      });
      await db.$connect();

      // Ensure baseline plans exist for subscription recovery tests
      const starterExists = await db.plan.findUnique({ where: { code: "starter" } });
      if (!starterExists) {
        await db.plan.create({
          data: {
            code: "starter",
            name: "Starter",
            tagline: "Start selling online",
            monthlyPricePaise: 99900n,
            yearlyPricePaise: 999900n,
            maxStores: 1,
            maxProducts: 100,
            maxStaff: 2,
            customDomainEnabled: false,
            features: ["Storefront"],
            isActive: true,
            sortOrder: 1,
          },
        });
      }
      const growthExists = await db.plan.findUnique({ where: { code: "growth" } });
      if (!growthExists) {
        await db.plan.create({
          data: {
            code: "growth",
            name: "Growth",
            tagline: "Scale your brand",
            monthlyPricePaise: 249900n,
            yearlyPricePaise: 2499900n,
            maxStores: 3,
            maxProducts: 1000,
            maxStaff: 10,
            customDomainEnabled: true,
            features: ["Custom Domain"],
            isActive: true,
            sortOrder: 2,
          },
        });
      }

      app = createApp({
        db,
        verifyIdToken: async (token) => {
          const identity = USERS[token];
          if (!identity) throw new Error("Invalid token");
          return identity;
        },
        paymentOptions: {
          platformAdminEmails: ["admin@phase1.test"],
          razorpayWebhookSecret: TEST_WEBHOOK_SECRET,
          paymentModeOverrides: {
            get serverRazorpayKeyId() {
              return serverKeyIdOverride;
            },
            get nodeEnv() {
              return nodeEnvOverride;
            },
          },
          storefrontPaymentDeps: {
            createRazorpayOrder: (p) => createOrderImpl(p),
            fetchRazorpayOrdersByReceipt: async () => [],
            razorpayKeySecret: TEST_KEY_SECRET,
            emailSender: async (msg) => {
              sentEmails.push({ to: msg.to, subject: msg.subject });
              return { sent: true, provider: "test" };
            },
            get serverRazorpayKeyId() {
              return serverKeyIdOverride;
            },
            get nodeEnv() {
              return nodeEnvOverride;
            },
          },
          refundDeps: {
            createRazorpayRefund: (p) => createRefundImpl(p),
            get serverRazorpayKeyId() {
              return serverKeyIdOverride;
            },
            get nodeEnv() {
              return nodeEnvOverride;
            },
          },
          subscriptionDeps: {
            createRazorpayOrder: (p) => createOrderImpl(p),
            razorpayKeyId: TEST_KEY_ID,
            razorpayKeySecret: TEST_KEY_SECRET,
            provisionAuthAccount: (p) => provisionAuthImpl(p),
            emailSender: async (msg) => {
              sentEmails.push({ to: msg.to, subject: msg.subject });
              return { sent: true, provider: "test" };
            },
            platformAdminEmails: ["admin@phase1.test"],
          },
        },
      });
    });

    beforeEach(async () => {
      await cleanTestDb(db);
      sentEmails = [];
      serverKeyIdOverride = TEST_KEY_ID;
      nodeEnvOverride = "test";
      let orderSeq = 0;
      let refundSeq = 0;

      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        orderSeq += 1;
        return {
          id: `order_P1Test${orderSeq}`,
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
          amountPaid: 0,
          amountDue: Number(amountPaise),
        };
      };

      createRefundImpl = async ({ providerPaymentId, amountPaise }) => {
        refundSeq += 1;
        return {
          id: `rfnd_P1Test${refundSeq}`,
          paymentId: providerPaymentId,
          amount: Number(amountPaise),
          currency: "INR",
          status: "pending",
        };
      };

      provisionAuthImpl = async ({ email }) => ({
        firebaseUid: `fb-sub-${email.replace(/[^a-z0-9]/gi, "-")}`,
        passwordSetupLink: "https://merchant.selvanta.test/reset?oob=test",
      });
    });

    afterAll(async () => {
      if (db) {
        await cleanTestDb(db);
        await db.$disconnect();
      }
    });

    async function setupStoreWithProduct(options?: {
      ownerToken?: string;
      slug?: string;
      stockQuantity?: number;
      pricePaise?: string;
    }) {
      const ownerToken = options?.ownerToken ?? "token-p1-owner-a";
      const slug = options?.slug ?? "phase1-loom";
      const host = `${slug}.localhost`;
      const stockQuantity = options?.stockQuantity ?? 5;
      const pricePaise = options?.pricePaise ?? "150000";

      const profileRes = await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ name: "Merchant" });
      expect([200, 201]).toContain(profileRes.status);

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ name: `Store ${slug}`, slug })
        .expect(201);
      const storeId: string = storeRes.body.data.id;

      await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          codEnabled: true,
          razorpayEnabled: true,
          razorpayMode: "test",
          razorpayKeyId: TEST_KEY_ID,
        })
        .expect(200);

      await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .expect(200);

      const prodRes = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          name: "Pattu Saree",
          slug: `pattu-${slug}`,
          pricePaise,
          status: "ACTIVE",
          stockQuantity,
        })
        .expect(201);
      const variantId: string = prodRes.body.data.variants[0].id;

      return { storeId, host, variantId };
    }

    async function createCartWithItem(host: string, variantId: string, quantity = 1) {
      const cartRes = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", host)
        .expect(201);
      const cartId: string = cartRes.body.data.id;
      await request(app)
        .post(`/api/v1/storefront/cart/${cartId}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId, quantity })
        .expect(200);
      return cartId;
    }

    function sendSignedWebhook(payload: Record<string, unknown>, eventId: string) {
      const raw = JSON.stringify(payload);
      const sig = crypto.createHmac("sha256", TEST_WEBHOOK_SECRET).update(raw).digest("hex");
      return request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", sig)
        .set("x-razorpay-event-id", eventId)
        .send(raw);
    }

    it("enforces order state machine transitions, releases ACTIVE reservations on PENDING_PAYMENT cancel, and restores confirmed COD stock EXACTLY ONCE", async () => {
      const { storeId, host, variantId } = await setupStoreWithProduct({
        slug: "cancel-state-machine",
        stockQuantity: 6,
      });

      // 1. ONLINE PENDING_PAYMENT order reserves 2 units
      const cartOnline = await createCartWithItem(host, variantId, 2);
      const onlineCo = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "p1-pending-cancel-001")
        .send(makeCheckoutBody(cartOnline, { paymentMethod: "ONLINE" }))
        .expect(201);
      const pendingOrderId: string = onlineCo.body.data.order.id;

      let inv = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(inv.quantity).toBe(6);
      expect(inv.reserved).toBe(2);

      // Invalid transition: PENDING_PAYMENT -> CONFIRMED manually MUST be rejected!
      const badConfirm = await request(app)
        .patch(`/api/v1/stores/${storeId}/orders/${pendingOrderId}/status`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({ status: "CONFIRMED", expectedStatus: "PENDING_PAYMENT" });
      expect(badConfirm.status).toBe(409);
      expect(badConfirm.body.error.code).toBe("INVALID_ORDER_STATUS_TRANSITION");

      // Valid transition: PENDING_PAYMENT -> CANCELLED releases ACTIVE reservation & decrements reserved
      const cancelPending = await request(app)
        .patch(`/api/v1/stores/${storeId}/orders/${pendingOrderId}/status`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({
          status: "CANCELLED",
          expectedStatus: "PENDING_PAYMENT",
          note: "Customer requested cancellation before paying",
        })
        .expect(200);
      expect(cancelPending.body.data.status).toBe("CANCELLED");

      inv = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(inv.quantity).toBe(6);
      expect(inv.reserved).toBe(0);
      const releasedRes = await db.inventoryReservation.findFirstOrThrow({
        where: { orderId: pendingOrderId },
      });
      expect(releasedRes.status).toBe("RELEASED");
      await assertInventoryAccountingInvariant(db);

      // Terminal CANCELLED -> CONFIRMED rejected
      const reopenCancelled = await request(app)
        .patch(`/api/v1/stores/${storeId}/orders/${pendingOrderId}/status`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({ status: "CONFIRMED", expectedStatus: "CANCELLED" });
      expect(reopenCancelled.status).toBe(409);
      expect(reopenCancelled.body.error.code).toBe("INVALID_ORDER_STATUS_TRANSITION");

      // 2. Confirmed COD order deducts 3 units -> cancelling restores 3 units EXACTLY ONCE!
      const cartCod = await createCartWithItem(host, variantId, 3);
      const codCo = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "p1-cod-cancel-001")
        .send(makeCheckoutBody(cartCod, { paymentMethod: "COD" }))
        .expect(201);
      const codOrderId: string = codCo.body.data.order.id;

      inv = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(inv.quantity).toBe(3);

      // Concurrent duplicate CANCELLED requests with expectedStatus=CONFIRMED ->
      // one commits 200 and restores stock ONCE; the competing caller gets 409 ORDER_STATUS_CONFLICT!
      const [c1, c2] = await Promise.all([
        request(app)
          .patch(`/api/v1/stores/${storeId}/orders/${codOrderId}/status`)
          .set("Authorization", "Bearer token-p1-owner-a")
          .send({
            status: "CANCELLED",
            expectedStatus: "CONFIRMED",
            note: "Out of delivery zone",
          }),
        request(app)
          .patch(`/api/v1/stores/${storeId}/orders/${codOrderId}/status`)
          .set("Authorization", "Bearer token-p1-owner-a")
          .send({
            status: "CANCELLED",
            expectedStatus: "CONFIRMED",
            note: "Out of delivery zone",
          }),
      ]);
      const statuses = [c1.status, c2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);
      const conflictResp = c1.status === 409 ? c1 : c2;
      expect(conflictResp.body.error.code).toBe("ORDER_STATUS_CONFLICT");

      inv = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(inv.quantity).toBe(6);

      const codOrderRow = await db.order.findUniqueOrThrow({ where: { id: codOrderId } });
      expect(codOrderRow.stockRestoredAt).not.toBeNull();
      expect(codOrderRow.cancelledAt).not.toBeNull();

      // DB immutability trigger forbids clearing stock_restored_at!
      await expect(
        db.$executeRaw`UPDATE "orders" SET "stock_restored_at" = NULL WHERE "id" = ${codOrderId}::uuid`,
      ).rejects.toThrow(/stock_restored_at is immutable/i);

      // 3. Shipped/Delivered order cannot be cancelled
      const cartShip = await createCartWithItem(host, variantId, 1);
      const shipCo = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "p1-shipped-001")
        .send(makeCheckoutBody(cartShip, { paymentMethod: "COD" }))
        .expect(201);
      const shipOrderId: string = shipCo.body.data.order.id;

      await request(app)
        .patch(`/api/v1/stores/${storeId}/orders/${shipOrderId}/status`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({ status: "SHIPPED", expectedStatus: "CONFIRMED" })
        .expect(200);

      const cancelShipped = await request(app)
        .patch(`/api/v1/stores/${storeId}/orders/${shipOrderId}/status`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({ status: "CANCELLED", expectedStatus: "SHIPPED" });
      expect(cancelShipped.status).toBe(409);
      expect(cancelShipped.body.error.code).toBe("INVALID_ORDER_STATUS_TRANSITION");
      await assertInventoryAccountingInvariant(db);
    });

    it("initiates idempotent partial/full refunds in integer paise, enforces DB over-refund guards, and handles refund.processed & refund.failed webhooks", async () => {
      const storeA = await setupStoreWithProduct({
        ownerToken: "token-p1-owner-a",
        slug: "refunds-store-a",
        stockQuantity: 4,
        pricePaise: "150000",
      });
      const storeB = await setupStoreWithProduct({
        ownerToken: "token-p1-owner-b",
        slug: "refunds-store-b",
        stockQuantity: 4,
      });

      // Create & capture an ONLINE order (150000 paise)
      const cartId = await createCartWithItem(storeA.host, storeA.variantId, 1);
      const co = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", storeA.host)
        .set("Idempotency-Key", "p1-refund-order-001")
        .send(makeCheckoutBody(cartId, { paymentMethod: "ONLINE" }))
        .expect(201);
      const orderId: string = co.body.data.order.id;
      const paymentId: string = co.body.data.payment.id;
      const rzpOrderId: string = co.body.data.razorpay.razorpayOrderId;
      const rzpPayId = "pay_P1Captured001";
      const sig = crypto
        .createHmac("sha256", TEST_KEY_SECRET)
        .update(`${rzpOrderId}|${rzpPayId}`)
        .digest("hex");

      await request(app)
        .post(`/api/v1/storefront/payments/${paymentId}/verify`)
        .set("x-forwarded-host", storeA.host)
        .send({
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: rzpPayId,
          razorpaySignature: sig,
        })
        .expect(200);

      // Cancel confirmed ONLINE order -> restores stock once, keeps payment CAPTURED for refund!
      await request(app)
        .patch(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/status`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({
          status: "CANCELLED",
          expectedStatus: "CONFIRMED",
          note: "Customer cancelled after payment",
        })
        .expect(200);

      const invRestored = await db.inventory.findUniqueOrThrow({
        where: { variantId: storeA.variantId },
      });
      expect(invRestored.quantity).toBe(4);
      const payCaptured = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
      expect(payCaptured.status).toBe("CAPTURED");

      // Missing Idempotency-Key -> 400
      const missingKey = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({ amountPaise: "50000", reason: "Partial refund" });
      expect(missingKey.status).toBe(400);
      expect(missingKey.body.error.code).toBe("MISSING_IDEMPOTENCY_KEY");

      // Tenant isolation: Owner B cannot refund Store A order
      const crossTenant = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-b")
        .set("Idempotency-Key", "p1-cross-tenant-rfnd")
        .send({ amountPaise: "50000" });
      expect(crossTenant.status).toBe(403);
      expect(storeB.storeId).toBeTruthy();

      // Initiate partial refund #1 (50000 paise) -> PENDING; replay returns same record with 0 extra Razorpay calls
      let rzpRefundCalls = 0;
      createRefundImpl = async ({ providerPaymentId, amountPaise }) => {
        rzpRefundCalls += 1;
        return {
          id: `rfnd_P1Part${rzpRefundCalls}`,
          paymentId: providerPaymentId,
          amount: Number(amountPaise),
          currency: "INR",
          status: "pending",
        };
      };

      const ref1 = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .set("Idempotency-Key", "p1-rfnd-part-1")
        .send({ amountPaise: "50000", reason: "First partial refund" })
        .expect(201);
      expect(ref1.body.data.status).toBe("PENDING");
      expect(ref1.body.data.amountPaise).toBe("50000");
      expect(ref1.body.data.providerRefundId).toBe("rfnd_P1Part1");
      expect(rzpRefundCalls).toBe(1);

      const ref1Replay = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .set("Idempotency-Key", "p1-rfnd-part-1")
        .send({ amountPaise: "50000", reason: "First partial refund" })
        .expect(200);
      expect(ref1Replay.headers["idempotency-replayed"]).toBe("true");
      expect(ref1Replay.body.data.id).toBe(ref1.body.data.id);
      expect(rzpRefundCalls).toBe(1);

      // Same Idempotency-Key with different amount -> 409 IDEMPOTENCY_KEY_CONFLICT
      const conflictKey = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .set("Idempotency-Key", "p1-rfnd-part-1")
        .send({ amountPaise: "60000" });
      expect(conflictKey.status).toBe(409);
      expect(conflictKey.body.error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");

      // Over-refund attempt (> remaining 100000) -> 409 REFUND_EXCEEDS_PAYMENT_AMOUNT
      const overRefund = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .set("Idempotency-Key", "p1-rfnd-over-1")
        .send({ amountPaise: "110000" });
      expect(overRefund.status).toBe(409);
      expect(overRefund.body.error.code).toBe("REFUND_EXCEEDS_PAYMENT_AMOUNT");
      expect(rzpRefundCalls).toBe(1);

      // Direct SQL over-refund also rejected by PostgreSQL trigger trg_payment_refunds_integrity!
      await expect(
        db.$executeRaw`
          INSERT INTO "payment_refunds" (
            "id", "store_id", "order_id", "payment_id", "idempotency_key",
            "provider", "amount", "currency", "status"
          ) VALUES (
            gen_random_uuid(), ${storeA.storeId}::uuid, ${orderId}::uuid, ${paymentId}::uuid,
            'sql-over-refund-test', 'RAZORPAY'::"PaymentProvider", 110000, 'INR',
            'PENDING'::"PaymentRefundStatus"
          )
        `,
      ).rejects.toThrow(/Cumulative refund amount .* exceeds payment amount/i);

      // Webhook refund.failed on rfnd_P1Part1 -> marks refund FAILED, releases budget, keeps payment CAPTURED!
      const whFailed = await sendSignedWebhook(
        {
          event: "refund.failed",
          payload: {
            refund: {
              entity: {
                id: "rfnd_P1Part1",
                payment_id: rzpPayId,
                amount: 50000,
                currency: "INR",
                status: "failed",
                error_description: "Beneficiary bank declined",
              },
            },
          },
        },
        "evt_rfnd_failed_1",
      );
      expect(whFailed.status).toBe(200);
      const ref1AfterFail = await db.paymentRefund.findUniqueOrThrow({
        where: { id: ref1.body.data.id },
      });
      expect(ref1AfterFail.status).toBe("FAILED");
      expect(ref1AfterFail.failureReason).toContain("Beneficiary bank declined");

      // Because rfnd_P1Part1 FAILED, full 150000 budget is available again! Initiate 50000 + 100000
      const ref2 = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .set("Idempotency-Key", "p1-rfnd-retry-a")
        .send({ amountPaise: "50000" })
        .expect(201);
      const ref3 = await request(app)
        .post(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .set("Idempotency-Key", "p1-rfnd-retry-b")
        .send({ amountPaise: "100000" })
        .expect(201);

      // Process ref2 via refund.processed webhook -> payment still CAPTURED (50000 < 150000)
      await sendSignedWebhook(
        {
          event: "refund.processed",
          payload: {
            refund: {
              entity: {
                id: ref2.body.data.providerRefundId,
                payment_id: rzpPayId,
                amount: 50000,
                currency: "INR",
                status: "processed",
              },
            },
          },
        },
        "evt_rfnd_proc_2",
      ).expect(200);
      expect((await db.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe(
        "CAPTURED",
      );

      // Process ref3 via refund.processed webhook -> 50000 + 100000 = 150000 -> payment & order become REFUNDED!
      await sendSignedWebhook(
        {
          event: "refund.processed",
          payload: {
            refund: {
              entity: {
                id: ref3.body.data.providerRefundId,
                payment_id: rzpPayId,
                amount: 100000,
                currency: "INR",
                status: "processed",
              },
            },
          },
        },
        "evt_rfnd_proc_3",
      ).expect(200);

      expect((await db.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe(
        "REFUNDED",
      );
      expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe(
        "REFUNDED",
      );

      // Duplicate refund.processed webhook returns duplicate: true
      const dupProc = await sendSignedWebhook(
        {
          event: "refund.processed",
          payload: {
            refund: {
              entity: {
                id: ref3.body.data.providerRefundId,
                payment_id: rzpPayId,
                amount: 100000,
                currency: "INR",
                status: "processed",
              },
            },
          },
        },
        "evt_rfnd_proc_3",
      ).expect(200);
      expect(dupProc.body.data.duplicate).toBe(true);

      // GET refunds returns all 3 tracked refund records
      const listRes = await request(app)
        .get(`/api/v1/stores/${storeA.storeId}/orders/${orderId}/refunds`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .expect(200);
      expect(listRes.body.data).toHaveLength(3);
    });

    it("rejects missing raw webhook bodies (no JSON.stringify fallback) and safely retries failed webhooks with same event_id without duplicate processing", async () => {
      // 1. Direct mount of webhooks router WITHOUT express.json verify(rawBody) -> MUST reject with 400 MISSING_RAW_WEBHOOK_BODY!
      const noRawBodyApp = express();
      noRawBodyApp.use(express.json()); // intentionally omits rawBody capture
      noRawBodyApp.use("/webhooks", createWebhooksRouter(db, TEST_WEBHOOK_SECRET));
      noRawBodyApp.use(errorHandler);

      const missingRawRes = await request(noRawBodyApp)
        .post("/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", "deadbeef")
        .send({ event: "payment.captured" });
      expect(missingRawRes.status).toBe(400);
      expect(missingRawRes.body.error.code).toBe("MISSING_RAW_WEBHOOK_BODY");

      // 2. Transient webhook failure -> retry with SAME x-razorpay-event-id succeeds -> 3rd replay is duplicate!
      const subCoRes = await request(app)
        .post("/api/v1/public/subscriptions/checkout")
        .send({
          planCode: "starter",
          billingCycle: "MONTHLY",
          ownerName: "Retry Owner",
          ownerEmail: "retry-owner@phase1.test",
          ownerPhone: "+919840099999",
          storeName: "Retry Silks",
          storeSlug: "retry-silks",
        })
        .expect(201);
      const rzpSubOrderId: string = subCoRes.body.data.razorpayOrderId;
      const subAmountPaise = Number(subCoRes.body.data.amountPaise);

      let authProvisionAttempts = 0;
      provisionAuthImpl = async ({ email }) => {
        authProvisionAttempts += 1;
        if (authProvisionAttempts === 1) {
          throw new RazorpayApiError({
            statusCode: 503,
            code: "TRANSIENT_FIREBASE_OUTAGE",
            message: "Simulated transient outage on attempt 1",
            isDefinitiveRejection: false,
          });
        }
        return {
          firebaseUid: `fb-retry-${email.replace(/[^a-z0-9]/gi, "-")}`,
          passwordSetupLink: "https://merchant.selvanta.test/setup",
        };
      };

      const whPayload = {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_SubRetry001",
              order_id: rzpSubOrderId,
              amount: subAmountPaise,
              currency: "INR",
            },
          },
        },
      };

      // Attempt 1 fails transiently -> webhook ledger records FAILED (attempt_count = 1)
      const attempt1 = await sendSignedWebhook(whPayload, "evt_sub_retry_001");
      expect(attempt1.status).toBe(503);
      const whRow1 = await db.paymentWebhook.findUniqueOrThrow({
        where: { eventId: "evt_sub_retry_001" },
      });
      expect(whRow1.status).toBe("FAILED");
      expect(whRow1.attemptCount).toBe(1);
      expect(whRow1.lastError).toContain("Simulated transient outage");

      // Attempt 2 with SAME x-razorpay-event-id reclaims FAILED row -> succeeds & provisions store!
      const attempt2 = await sendSignedWebhook(whPayload, "evt_sub_retry_001").expect(200);
      expect(attempt2.body.data.processed).toBe(true);
      expect(attempt2.body.data.duplicate).toBe(false);
      expect(attempt2.body.data.subscriptionRecoveredStoreId).toBeTruthy();

      const whRow2 = await db.paymentWebhook.findUniqueOrThrow({
        where: { eventId: "evt_sub_retry_001" },
      });
      expect(whRow2.status).toBe("PROCESSED");
      expect(whRow2.attemptCount).toBe(2);
      expect(whRow2.completedAt).not.toBeNull();

      // Attempt 3 with SAME x-razorpay-event-id -> strictly deduplicated (no 3rd attempt!)
      const attempt3 = await sendSignedWebhook(whPayload, "evt_sub_retry_001").expect(200);
      expect(attempt3.body.data.processed).toBe(false);
      expect(attempt3.body.data.duplicate).toBe(true);
      expect(authProvisionAttempts).toBe(2);
      const whRow3 = await db.paymentWebhook.findUniqueOrThrow({
        where: { eventId: "evt_sub_retry_001" },
      });
      expect(whRow3.attemptCount).toBe(2);
    });

    it("enforces strict Razorpay test/live mode alignment across environment, store settings, checkout, and refunds", async () => {
      // 1. Environment <-> server key prefix enforcement
      expect(() => assertServerRazorpayModeValid("rzp_test_123", "production")).toThrow(
        /Production environment cannot run with Razorpay test-mode/i,
      );
      expect(() => assertServerRazorpayModeValid("rzp_live_123", "staging")).toThrow(
        /Staging environment cannot run with Razorpay live-mode/i,
      );
      expect(assertServerRazorpayModeValid("rzp_live_123", "production")).toBe("live");
      expect(assertServerRazorpayModeValid("rzp_test_123", "staging")).toBe("test");

      const { storeId, host, variantId } = await setupStoreWithProduct({
        slug: "mode-guard-store",
        stockQuantity: 3,
      });

      // 2. Store settings reject mode/key prefix mismatch (mode=live with rzp_test_ key)
      const mismatchKeyRes = await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({
          razorpayEnabled: true,
          razorpayMode: "live",
          razorpayKeyId: "rzp_test_mismatch001",
        });
      expect(mismatchKeyRes.status).toBe(409);
      expect(mismatchKeyRes.body.error.code).toBe("RAZORPAY_MODE_MISMATCH");

      // 3. Store settings reject live mode when server uses rzp_test_* credentials
      const liveAgainstTestServer = await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({
          razorpayEnabled: true,
          razorpayMode: "live",
          razorpayKeyId: "rzp_live_storeKey001",
        });
      expect(liveAgainstTestServer.status).toBe(409);
      expect(liveAgainstTestServer.body.error.code).toBe("RAZORPAY_MODE_MISMATCH");

      // 4. If server switches to live key while store remains in test mode, ONLINE checkout is blocked with 409 RAZORPAY_MODE_MISMATCH!
      serverKeyIdOverride = "rzp_live_serverKey999";
      nodeEnvOverride = "production";
      const cartId = await createCartWithItem(host, variantId, 1);
      const blockedCo = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "p1-mode-mismatch-co-1")
        .send(makeCheckoutBody(cartId, { paymentMethod: "ONLINE" }));
      expect(blockedCo.status).toBe(409);
      expect(blockedCo.body.error.code).toBe("RAZORPAY_MODE_MISMATCH");
    });

    it("recovers both public onboarding and store upgrade subscriptions via payment.captured webhook idempotently alongside browser /verify", async () => {
      // 1. Public onboarding checkout recovered by webhook (customer closed browser before /verify)
      const onboardCo = await request(app)
        .post("/api/v1/public/subscriptions/checkout")
        .send({
          planCode: "starter",
          billingCycle: "YEARLY",
          ownerName: "Kavitha Devi",
          ownerEmail: "kavitha@phase1.test",
          ownerPhone: "+919840055555",
          storeName: "Kavitha Handlooms",
          storeSlug: "kavitha-handlooms",
        })
        .expect(201);
      const onboardCheckoutId: string = onboardCo.body.data.checkoutId;
      const onboardRzpOrderId: string = onboardCo.body.data.razorpayOrderId;
      const onboardAmountPaise = Number(onboardCo.body.data.amountPaise);
      const onboardRzpPayId = "pay_OnboardWh001";

      const whOnboard = await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: onboardRzpPayId,
                order_id: onboardRzpOrderId,
                amount: onboardAmountPaise,
                currency: "INR",
              },
            },
          },
        },
        "evt_onboard_recover_1",
      ).expect(200);
      const recoveredStoreId: string = whOnboard.body.data.subscriptionRecoveredStoreId;
      expect(recoveredStoreId).toBeTruthy();

      const checkoutAfterWh = await db.subscriptionCheckout.findUniqueOrThrow({
        where: { id: onboardCheckoutId },
      });
      expect(checkoutAfterWh.status).toBe("PROVISIONED");
      expect(checkoutAfterWh.provisionedStoreId).toBe(recoveredStoreId);
      expect(sentEmails.some((e) => e.to === "kavitha@phase1.test")).toBe(true);

      // Late browser /verify arriving AFTER webhook recovery returns 200 idempotently with same storeId!
      const onboardSig = crypto
        .createHmac("sha256", TEST_KEY_SECRET)
        .update(`${onboardRzpOrderId}|${onboardRzpPayId}`)
        .digest("hex");
      const lateVerify = await request(app)
        .post(`/api/v1/public/subscriptions/checkout/${onboardCheckoutId}/verify`)
        .send({
          razorpayOrderId: onboardRzpOrderId,
          razorpayPaymentId: onboardRzpPayId,
          razorpaySignature: onboardSig,
        })
        .expect(200);
      expect(lateVerify.body.data.storeId).toBe(recoveredStoreId);
      expect(await db.store.count({ where: { slug: "kavitha-handlooms" } })).toBe(1);

      // 2. Existing store plan upgrade recovered by webhook
      const { storeId } = await setupStoreWithProduct({ slug: "upgrade-recover-store" });
      const upgCo = await request(app)
        .post(`/api/v1/stores/${storeId}/subscription/upgrade`)
        .set("Authorization", "Bearer token-p1-owner-a")
        .send({ planCode: "growth", billingCycle: "MONTHLY" })
        .expect(201);
      const upgRzpOrderId: string = upgCo.body.data.razorpayOrderId;
      const upgAmountPaise = Number(upgCo.body.data.amountPaise);

      await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_UpgradeWh001",
                order_id: upgRzpOrderId,
                amount: upgAmountPaise,
                currency: "INR",
              },
            },
          },
        },
        "evt_upgrade_recover_1",
      ).expect(200);

      const upgradedSub = await db.subscription.findUniqueOrThrow({
        where: { storeId },
        include: { plan: true },
      });
      expect(upgradedSub.status).toBe("ACTIVE");
      expect(upgradedSub.plan.code).toBe("growth");
    });
  },
);
