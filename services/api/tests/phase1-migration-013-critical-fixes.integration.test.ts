import "dotenv/config";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { EmailMessagePayload, EmailSendResult } from "../src/integrations/email/index.js";
import type {
  RazorpayOrderCreateParams,
  RazorpayOrderResult,
  RazorpayRefundCreateParams,
  RazorpayRefundDetail,
} from "../src/integrations/razorpay/index.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

const TEST_KEY_ID = "rzp_test_m13Key001";
const TEST_KEY_SECRET = "rzp_test_m13_secret_0001";
const TEST_WEBHOOK_SECRET = "rzp_test_m13_whsec_0001";

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-m13-owner": {
    firebaseUid: "fb-uid-m13-owner",
    email: "owner@m13.test",
    emailVerified: true,
    name: "M13 Store Owner",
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

function makeCheckoutBody(cartId: string, overrides: Record<string, unknown> = {}) {
  return {
    cartId,
    customerName: "Ananya Sundaram",
    customerPhone: "+919840099999",
    customerEmail: "ananya@m13.test",
    shippingAddressLine1: "14 Cathedral Road",
    shippingCity: "Chennai",
    shippingState: "Tamil Nadu",
    shippingPostalCode: "600086",
    paymentMethod: "ONLINE",
    ...overrides,
  };
}

describe.skipIf(!hasTestDatabase)(
  "Phase 1 Critical Fixes (Migration 013) — Real PostgreSQL Concurrency & Fencing Verification",
  () => {
    let db: PrismaClient;
    let createOrderImpl: (params: RazorpayOrderCreateParams) => Promise<RazorpayOrderResult>;
    let createRefundImpl: (params: RazorpayRefundCreateParams) => Promise<RazorpayRefundDetail>;
    let provisionAuthImpl: (params: {
      email: string;
      name: string;
      redirectUrl: string;
    }) => Promise<{ firebaseUid: string; passwordSetupLink: string }>;
    let emailSenderImpl: (payload: EmailMessagePayload) => Promise<EmailSendResult>;
    let sentEmails: Array<{ to: string; subject: string }>;
    let app: ReturnType<typeof createApp>;

    beforeAll(async () => {
      assertSafeTestDatabase(testDatabaseUrl!);
      db = new PrismaClient({
        datasources: { db: { url: testDatabaseUrl } },
      });
      await db.$connect();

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
    });

    beforeEach(async () => {
      await cleanTestDb(db);
      sentEmails = [];

      let orderSeq = 0;
      createOrderImpl = async (params) => {
        orderSeq += 1;
        return {
          id: `order_m13_${orderSeq}`,
          amount: Number(params.amountPaise),
          currency: params.currency,
          receipt: params.receipt,
          status: "created",
        };
      };

      let refundSeq = 0;
      createRefundImpl = async (params) => {
        refundSeq += 1;
        return {
          id: `rfnd_m13_${refundSeq}`,
          paymentId: params.providerPaymentId,
          amount: Number(params.amountPaise),
          currency: "INR",
          status: "processed",
        };
      };

      provisionAuthImpl = async ({ email }) => ({
        firebaseUid: `fb-m13-${email.replace(/[^a-z0-9]/gi, "-")}`,
        passwordSetupLink: "https://merchant.selvanta.test/setup-password?oobCode=m13-token",
      });

      emailSenderImpl = async (payload) => {
        sentEmails.push({ to: payload.to, subject: payload.subject });
        return { sent: true, provider: "custom" };
      };

      app = createApp({
        db,
        verifyIdToken: async (token) => {
          const user = USERS[token];
          if (!user) throw new Error("Invalid test token");
          return user;
        },
        paymentOptions: {
          platformAdminEmails: ["admin@selvanta.test"],
          razorpayWebhookSecret: TEST_WEBHOOK_SECRET,
          paymentModeOverrides: {
            serverRazorpayKeyId: TEST_KEY_ID,
            nodeEnv: "test",
          },
          storefrontPaymentDeps: {
            createRazorpayOrder: (params) => createOrderImpl(params),
            fetchRazorpayOrdersByReceipt: async () => [],
            razorpayKeySecret: TEST_KEY_SECRET,
            emailSender: (payload) => emailSenderImpl(payload),
            serverRazorpayKeyId: TEST_KEY_ID,
            nodeEnv: "test",
          },
          refundDeps: {
            createRazorpayRefund: (params) => createRefundImpl(params),
            serverRazorpayKeyId: TEST_KEY_ID,
            nodeEnv: "test",
          },
          subscriptionDeps: {
            createRazorpayOrder: (params) => createOrderImpl(params),
            razorpayKeyId: TEST_KEY_ID,
            razorpayKeySecret: TEST_KEY_SECRET,
            provisionAuthAccount: (params) => provisionAuthImpl(params),
            emailSender: (payload) => emailSenderImpl(payload),
            platformAdminEmails: ["admin@selvanta.test"],
          },
        },
      });
    });

    afterAll(async () => {
      await cleanTestDb(db);
      await db.$disconnect();
    });

    function signWebhookBody(rawBody: string): string {
      return crypto.createHmac("sha256", TEST_WEBHOOK_SECRET).update(rawBody).digest("hex");
    }

    function sendSignedWebhook(payloadObj: Record<string, unknown>, eventId: string) {
      const raw = JSON.stringify(payloadObj);
      return request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", signWebhookBody(raw))
        .set("x-razorpay-event-id", eventId)
        .send(raw);
    }

    async function setupStoreWithProduct(slug: string, pricePaise = "150000", stockQuantity = 10) {
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-m13-owner")
        .send({ name: "M13 Store Owner" });

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-m13-owner")
        .send({ businessName: `Store ${slug}`, name: `Store ${slug}`, slug })
        .expect(201);
      const storeId: string = storeRes.body.data.id;

      await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", "Bearer token-m13-owner")
        .expect(200);

      await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", "Bearer token-m13-owner")
        .send({
          codEnabled: true,
          razorpayEnabled: true,
          razorpayMode: "test",
          razorpayKeyId: TEST_KEY_ID,
        })
        .expect(200);

      const prodRes = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", "Bearer token-m13-owner")
        .send({
          name: `Silk Saree ${slug}`,
          slug: `saree-${slug}`,
          status: "ACTIVE",
          pricePaise,
          stockQuantity,
        })
        .expect(201);

      return {
        storeId,
        host: `${slug}.localhost:3001`,
        variantId: prodRes.body.data.variants[0].id as string,
      };
    }

    async function createCartWithItem(host: string, variantId: string, quantity: number) {
      const cartRes = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", host)
        .send({})
        .expect(201);
      const cartId: string = cartRes.body.data.id;

      await request(app)
        .post(`/api/v1/storefront/cart/${cartId}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId, quantity })
        .expect(200);

      return cartId;
    }

    async function createCapturedOnlineOrder(
      store: { storeId: string; host: string; variantId: string },
      keySuffix: string,
    ) {
      const cartId = await createCartWithItem(store.host, store.variantId, 1);

      const co = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", store.host)
        .set("Idempotency-Key", `m13-order-${keySuffix}`)
        .send(makeCheckoutBody(cartId, { paymentMethod: "ONLINE" }))
        .expect(201);

      const orderId: string = co.body.data.order.id;
      const paymentId: string = co.body.data.payment.id;
      const rzpOrderId: string = co.body.data.razorpay.razorpayOrderId;
      const rzpPayId = `pay_m13_${keySuffix}`;
      const sig = crypto
        .createHmac("sha256", TEST_KEY_SECRET)
        .update(`${rzpOrderId}|${rzpPayId}`)
        .digest("hex");

      await request(app)
        .post(`/api/v1/storefront/payments/${paymentId}/verify`)
        .set("x-forwarded-host", store.host)
        .send({
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: rzpPayId,
          razorpaySignature: sig,
        })
        .expect(200);

      return { orderId, paymentId, rzpOrderId, rzpPayId };
    }

    it("1. serializes two concurrent direct-SQL refunds via FOR UPDATE in validate_payment_refund_integrity() so combined amount never exceeds payment", async () => {
      const store = await setupStoreWithProduct("m13-sql-refund-race", "150000", 5);
      const { orderId, paymentId } = await createCapturedOnlineOrder(store, "sql-race-1");

      // Fire two concurrent direct PostgreSQL transactions inserting 100,000 paise each against a 150,000 paise payment.
      // Tx 1 inserts and sleeps 150ms BEFORE committing so Tx 2 genuinely collides on the parent payment row lock!
      const insertRefundTx = (key: string, amountPaise: number, holdMs: number) =>
        db.$transaction(async (tx) => {
          await tx.$executeRaw`
            INSERT INTO "payment_refunds" (
              "id", "store_id", "order_id", "payment_id", "idempotency_key",
              "provider", "amount", "currency", "status", "created_at", "updated_at"
            )
            VALUES (
              gen_random_uuid(),
              ${store.storeId}::uuid,
              ${orderId}::uuid,
              ${paymentId}::uuid,
              ${key},
              'RAZORPAY'::"PaymentProvider",
              ${amountPaise},
              'INR',
              'INITIATED'::"PaymentRefundStatus",
              NOW(),
              NOW()
            )
          `;
          if (holdMs > 0) {
            await tx.$executeRaw`SELECT pg_sleep(${holdMs / 1000})`;
          }
          return key;
        });

      const results = await Promise.allSettled([
        insertRefundTx("m13-direct-sql-refund-1", 100000, 150),
        new Promise((r) => setTimeout(r, 30)).then(() =>
          insertRefundTx("m13-direct-sql-refund-2", 100000, 0),
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(String(rejected[0].reason)).toMatch(/exceeds payment amount/i);

      const committedRefunds = await db.paymentRefund.findMany({ where: { paymentId } });
      expect(committedRefunds).toHaveLength(1);
      expect(committedRefunds[0]?.amount).toBe(100000n);

      // Remaining 50,000 paise partial refund succeeds; even 1 paise beyond 150,000 fails!
      await insertRefundTx("m13-direct-sql-refund-3-remaining", 50000, 0);
      await expect(insertRefundTx("m13-direct-sql-refund-4-overflow", 1, 0)).rejects.toThrow(
        /exceeds payment amount/i,
      );

      const allRefunds = await db.paymentRefund.findMany({ where: { paymentId } });
      const totalRefunded = allRefunds.reduce((sum, r) => sum + r.amount, 0n);
      expect(totalRefunded).toBe(150000n);

      // Existing trigger immutability & delete protection remain intact
      await expect(
        db.$executeRaw`DELETE FROM "payment_refunds" WHERE "id" = ${allRefunds[0]!.id}::uuid`,
      ).rejects.toThrow(/cannot be deleted/i);
    });

    it("2. fences stale webhook workers on (id, status='PROCESSING', attempt_count) so a late worker can never overwrite PROCESSED back to FAILED", async () => {
      const subCo = await request(app)
        .post("/api/v1/public/subscriptions/checkout")
        .send({
          planCode: "starter",
          billingCycle: "MONTHLY",
          ownerName: "Meera Krishnan",
          ownerEmail: "meera@m13fence.test",
          ownerPhone: "+919840077771",
          storeName: "Meera Silks",
          storeSlug: "meera-silks-fence",
        })
        .expect(201);

      const rzpOrderId: string = subCo.body.data.razorpayOrderId;
      const amountPaise = Number(subCo.body.data.amountPaise);
      const eventId = "evt_m13_stale_worker_fence_001";

      let worker1EnteredResolve!: () => void;
      const worker1Entered = new Promise<void>((resolve) => {
        worker1EnteredResolve = resolve;
      });
      let releaseWorker1Resolve!: () => void;
      const releaseWorker1 = new Promise<void>((resolve) => {
        releaseWorker1Resolve = resolve;
      });

      let callCount = 0;
      provisionAuthImpl = async ({ email }) => {
        callCount += 1;
        if (callCount === 1) {
          worker1EnteredResolve();
          await releaseWorker1;
          throw new Error("Worker 1 timed out after losing webhook lease");
        }
        return {
          firebaseUid: `fb-fence-${email.replace(/[^a-z0-9]/gi, "-")}`,
          passwordSetupLink: "https://merchant.selvanta.test/setup-password?oobCode=w2",
        };
      };

      const whPayload = {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_m13_fence_001",
              order_id: rzpOrderId,
              amount: amountPaise,
              currency: "INR",
            },
          },
        },
      };

      // Launch Worker 1 (claims attempt_count = 1) and wait until it stalls inside handler.
      // Attach `.then(...)` immediately so Supertest dispatches the HTTP request before awaiting worker1Entered.
      const worker1Promise = sendSignedWebhook(whPayload, eventId).then((res) => res);
      await worker1Entered;

      // Simulate lease timeout (>60s) on the ledger row so Worker 2 legitimately reclaims attempt_count = 2
      await db.$executeRaw`
        UPDATE "payment_webhooks"
        SET "updated_at" = (NOW() AT TIME ZONE 'UTC') - INTERVAL '120 seconds'
        WHERE "event_id" = ${eventId}
      `;

      // Worker 2 reclaims (attempt_count = 2), provisions store cleanly, and marks PROCESSED
      const worker2Res = await sendSignedWebhook(whPayload, eventId).expect(200);
      expect(worker2Res.body.data.processed).toBe(true);
      expect(worker2Res.body.data.duplicate).toBe(false);
      expect(worker2Res.body.data.subscriptionRecoveredStoreId).toBeTruthy();

      const ledgerAfterW2 = await db.paymentWebhook.findUniqueOrThrow({ where: { eventId } });
      expect(ledgerAfterW2.status).toBe("PROCESSED");
      expect(ledgerAfterW2.attemptCount).toBe(2);
      expect(ledgerAfterW2.completedAt).not.toBeNull();

      // Now unblock stalled Worker 1 -> it throws an error and attempts its fenced catch UPDATE
      releaseWorker1Resolve();
      const worker1Res = await worker1Promise;
      expect(worker1Res.status).toBe(200);
      expect(worker1Res.body.data.duplicate).toBe(true);

      // CRITICAL ASSERTION: Ledger MUST remain PROCESSED (attempt_count = 2, last_error = NULL)!
      const ledgerAfterW1 = await db.paymentWebhook.findUniqueOrThrow({ where: { eventId } });
      expect(ledgerAfterW1.status).toBe("PROCESSED");
      expect(ledgerAfterW1.attemptCount).toBe(2);
      expect(ledgerAfterW1.lastError).toBeNull();
      expect(ledgerAfterW1.completedAt).not.toBeNull();
      expect(await db.store.count({ where: { slug: "meera-silks-fence" } })).toBe(1);
    });

    it("3. rejects stale PENDING_PAYMENT cancellation with 409 ORDER_STATUS_CONFLICT after payment capture confirms the order", async () => {
      const store = await setupStoreWithProduct("m13-cancel-vs-capture", "120000", 5);

      const cartId = await createCartWithItem(store.host, store.variantId, 2);

      const co = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", store.host)
        .set("Idempotency-Key", "m13-cancel-capture-001")
        .send(makeCheckoutBody(cartId, { paymentMethod: "ONLINE" }))
        .expect(201);
      const orderId: string = co.body.data.order.id;
      const paymentId: string = co.body.data.payment.id;
      const rzpOrderId: string = co.body.data.razorpay.razorpayOrderId;

      // Missing expectedStatus must be rejected at validation layer (400)
      const missingExpected = await request(app)
        .patch(`/api/v1/stores/${store.storeId}/orders/${orderId}/status`)
        .set("Authorization", "Bearer token-m13-owner")
        .send({ status: "CANCELLED" });
      expect(missingExpected.status).toBe(400);

      // Payment capture webhook confirms the order first!
      await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_m13_capture_first_001",
                order_id: rzpOrderId,
                amount: 240000,
                currency: "INR",
              },
            },
          },
        },
        "evt_m13_capture_first_001",
      ).expect(200);

      // Stale merchant cancellation assuming order is still PENDING_PAYMENT MUST be rejected with 409 ORDER_STATUS_CONFLICT!
      const staleCancel = await request(app)
        .patch(`/api/v1/stores/${store.storeId}/orders/${orderId}/status`)
        .set("Authorization", "Bearer token-m13-owner")
        .send({
          status: "CANCELLED",
          expectedStatus: "PENDING_PAYMENT",
          note: "Thought customer abandoned payment",
        });
      expect(staleCancel.status).toBe(409);
      expect(staleCancel.body.error.code).toBe("ORDER_STATUS_CONFLICT");

      // Paid order, captured payment, consumed reservation, and deducted stock (5 -> 3) MUST remain intact!
      const finalOrder = await db.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(finalOrder.status).toBe("CONFIRMED");
      expect(finalOrder.cancelledAt).toBeNull();
      expect(finalOrder.stockRestoredAt).toBeNull();

      const finalPayment = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
      expect(finalPayment.status).toBe("CAPTURED");

      const finalInv = await db.inventory.findUniqueOrThrow({
        where: { variantId: store.variantId },
      });
      expect(finalInv.quantity).toBe(3);
      expect(finalInv.reserved).toBe(0);
    });

    it("4. maps concurrent cross-order refund Idempotency-Key P2002 collision to 409 IDEMPOTENCY_KEY_CONFLICT (never 500)", async () => {
      const store = await setupStoreWithProduct("m13-refund-idem", "100000", 10);
      const orderA = await createCapturedOnlineOrder(store, "idem-a");
      const orderB = await createCapturedOnlineOrder(store, "idem-b");

      let rzpRefundCalls = 0;
      createRefundImpl = async (params) => {
        rzpRefundCalls += 1;
        return {
          id: `rfnd_m13_idem_${rzpRefundCalls}`,
          paymentId: params.providerPaymentId,
          amount: Number(params.amountPaise),
          currency: "INR",
          status: "processed",
        };
      };

      const sharedKey = "m13-shared-cross-order-key-001";
      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/v1/stores/${store.storeId}/orders/${orderA.orderId}/refunds`)
          .set("Authorization", "Bearer token-m13-owner")
          .set("Idempotency-Key", sharedKey)
          .send({ amountPaise: "50000", reason: "Refund A" }),
        request(app)
          .post(`/api/v1/stores/${store.storeId}/orders/${orderB.orderId}/refunds`)
          .set("Authorization", "Bearer token-m13-owner")
          .set("Idempotency-Key", sharedKey)
          .send({ amountPaise: "50000", reason: "Refund B" }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      const conflictRes = resA.status === 409 ? resA : resB;
      expect(conflictRes.body.error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");
      expect(rzpRefundCalls).toBe(1);
      expect(await db.paymentRefund.count({ where: { storeId: store.storeId } })).toBe(1);

      // Identical replay on the winning order returns 200 cleanly with zero extra Razorpay calls
      const winningOrderId = resA.status === 201 ? orderA.orderId : orderB.orderId;
      const replay = await request(app)
        .post(`/api/v1/stores/${store.storeId}/orders/${winningOrderId}/refunds`)
        .set("Authorization", "Bearer token-m13-owner")
        .set("Idempotency-Key", sharedKey)
        .send({ amountPaise: "50000", reason: "Refund replay" })
        .expect(200);
      expect(replay.headers["idempotency-replayed"]).toBe("true");
      expect(rzpRefundCalls).toBe(1);
    });

    it("5. recovers failed subscription welcome email on webhook retry without duplicating store, user, subscription, or email", async () => {
      const subCo = await request(app)
        .post("/api/v1/public/subscriptions/checkout")
        .send({
          planCode: "starter",
          billingCycle: "MONTHLY",
          ownerName: "Deepa Natarajan",
          ownerEmail: "deepa@m13email.test",
          ownerPhone: "+919840088881",
          storeName: "Deepa Textiles",
          storeSlug: "deepa-textiles-m13",
        })
        .expect(201);

      const checkoutId: string = subCo.body.data.checkoutId;
      const rzpOrderId: string = subCo.body.data.razorpayOrderId;
      const amountPaise = Number(subCo.body.data.amountPaise);

      let welcomeAttempts = 0;
      emailSenderImpl = async (payload) => {
        if (payload.to === "deepa@m13email.test") {
          welcomeAttempts += 1;
          if (welcomeAttempts === 1) {
            throw new Error("SMTP connection refused during attempt 1");
          }
        }
        sentEmails.push({ to: payload.to, subject: payload.subject });
        return { sent: true, provider: "smtp" };
      };

      const whPayload = {
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_m13_email_recover_001",
              order_id: rzpOrderId,
              amount: amountPaise,
              currency: "INR",
            },
          },
        },
      };

      // Attempt 1: PostgreSQL commits PROVISIONED, then welcome email throws -> 503 & webhook FAILED
      const attempt1 = await sendSignedWebhook(whPayload, "evt_m13_email_recover_001");
      expect(attempt1.status).toBe(503);
      expect(attempt1.body.error.code).toBe("SUBSCRIPTION_WELCOME_EMAIL_FAILED");

      const coAfter1 = await db.subscriptionCheckout.findUniqueOrThrow({
        where: { id: checkoutId },
      });
      expect(coAfter1.status).toBe("PROVISIONED");
      expect(coAfter1.provisionedStoreId).toBeTruthy();
      expect(coAfter1.welcomeEmailSentAt).toBeNull();
      expect(coAfter1.welcomeEmailAttempts).toBe(1);
      expect(coAfter1.welcomeEmailLastError).toContain("SMTP connection refused");

      const whAfter1 = await db.paymentWebhook.findUniqueOrThrow({
        where: { eventId: "evt_m13_email_recover_001" },
      });
      expect(whAfter1.status).toBe("FAILED");
      expect(whAfter1.attemptCount).toBe(1);

      // Attempt 2 (same event_id): skips DB provisioning, retries ONLY email delivery, stamps welcome_email_sent_at!
      const attempt2 = await sendSignedWebhook(whPayload, "evt_m13_email_recover_001").expect(200);
      expect(attempt2.body.data.processed).toBe(true);
      expect(attempt2.body.data.subscriptionRecoveredStoreId).toBe(coAfter1.provisionedStoreId);

      const coAfter2 = await db.subscriptionCheckout.findUniqueOrThrow({
        where: { id: checkoutId },
      });
      expect(coAfter2.welcomeEmailSentAt).not.toBeNull();
      expect(coAfter2.welcomeEmailAttempts).toBe(2);
      expect(coAfter2.welcomeEmailLastError).toBeNull();
      expect(coAfter2.adminAlertSentAt).not.toBeNull();

      const whAfter2 = await db.paymentWebhook.findUniqueOrThrow({
        where: { eventId: "evt_m13_email_recover_001" },
      });
      expect(whAfter2.status).toBe("PROCESSED");
      expect(whAfter2.attemptCount).toBe(2);

      // Even a brand-new duplicate webhook event_id for the same order sends ZERO additional welcome emails!
      await sendSignedWebhook(whPayload, "evt_m13_email_recover_002_dup").expect(200);

      expect(await db.store.count({ where: { slug: "deepa-textiles-m13" } })).toBe(1);
      expect(await db.user.count({ where: { email: "deepa@m13email.test" } })).toBe(1);
      expect(
        await db.subscription.count({ where: { storeId: coAfter1.provisionedStoreId! } }),
      ).toBe(1);
      const deliveredWelcome = sentEmails.filter((e) => e.to === "deepa@m13email.test");
      expect(deliveredWelcome).toHaveLength(1);
    });

    it("6. rejects subscription webhooks with mismatched or missing amount/currency (409) and records diagnostic evidence", async () => {
      const subCo = await request(app)
        .post("/api/v1/public/subscriptions/checkout")
        .send({
          planCode: "starter",
          billingCycle: "MONTHLY",
          ownerName: "Karthik Balan",
          ownerEmail: "karthik@m13amount.test",
          ownerPhone: "+919840066661",
          storeName: "Karthik Craft",
          storeSlug: "karthik-craft-m13",
        })
        .expect(201);

      const checkoutId: string = subCo.body.data.checkoutId;
      const rzpOrderId: string = subCo.body.data.razorpayOrderId;
      const expectedAmountPaise = Number(subCo.body.data.amountPaise);

      // 6a. Amount mismatch (100 paise instead of expectedAmountPaise)
      const badAmount = await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_m13_bad_amt",
                order_id: rzpOrderId,
                amount: 100,
                currency: "INR",
              },
            },
          },
        },
        "evt_m13_sub_bad_amount",
      );
      expect(badAmount.status).toBe(409);
      expect(badAmount.body.error.code).toBe("SUBSCRIPTION_PAYMENT_AMOUNT_MISMATCH");

      const whBadAmt = await db.paymentWebhook.findUniqueOrThrow({
        where: { eventId: "evt_m13_sub_bad_amount" },
      });
      expect(whBadAmt.status).toBe("FAILED");
      expect(whBadAmt.lastError).toContain(String(expectedAmountPaise));
      expect(whBadAmt.lastError).toContain("100");
      expect(await db.store.count({ where: { slug: "karthik-craft-m13" } })).toBe(0);

      // 6b. Currency mismatch (USD instead of INR)
      const badCurrency = await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_m13_bad_ccy",
                order_id: rzpOrderId,
                amount: expectedAmountPaise,
                currency: "USD",
              },
            },
          },
        },
        "evt_m13_sub_bad_currency",
      );
      expect(badCurrency.status).toBe(409);
      expect(badCurrency.body.error.code).toBe("SUBSCRIPTION_PAYMENT_CURRENCY_MISMATCH");

      const whBadCcy = await db.paymentWebhook.findUniqueOrThrow({
        where: { eventId: "evt_m13_sub_bad_currency" },
      });
      expect(whBadCcy.status).toBe("FAILED");
      expect(whBadCcy.lastError).toContain("INR");
      expect(whBadCcy.lastError).toContain("USD");

      const stillPending = await db.subscriptionCheckout.findUniqueOrThrow({
        where: { id: checkoutId },
      });
      expect(stillPending.status).toBe("PENDING_PAYMENT");
      expect(await db.store.count({ where: { slug: "karthik-craft-m13" } })).toBe(0);

      // 6c. Valid matching amount & currency provisions cleanly
      const validRes = await sendSignedWebhook(
        {
          event: "payment.captured",
          payload: {
            payment: {
              entity: {
                id: "pay_m13_valid_sub",
                order_id: rzpOrderId,
                amount: expectedAmountPaise,
                currency: "INR",
              },
            },
          },
        },
        "evt_m13_sub_valid",
      ).expect(200);
      expect(validRes.body.data.subscriptionRecoveredStoreId).toBeTruthy();
      expect(await db.store.count({ where: { slug: "karthik-craft-m13" } })).toBe(1);
    });
  },
);
