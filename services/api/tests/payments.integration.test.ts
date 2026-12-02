import "dotenv/config";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

const TEST_KEY_SECRET = "rzp_test_secret_unit_verification_only";
const TEST_WEBHOOK_SECRET = "rzp_webhook_secret_unit_verification_only";

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-pay-owner": {
    firebaseUid: "fb-uid-pay-owner",
    email: "pay-owner@selvanta.test",
    name: "Pay Owner",
  },
  "token-pay-staff": {
    firebaseUid: "fb-uid-pay-staff",
    email: "pay-staff@selvanta.test",
    name: "Pay Staff",
  },
  "token-pay-outsider": {
    firebaseUid: "fb-uid-pay-outsider",
    email: "pay-outsider@selvanta.test",
    name: "Pay Outsider",
  },
};

describe.skipIf(!hasTestDatabase)(
  "Real PostgreSQL payments, Razorpay HMAC verification, and idempotent webhooks",
  () => {
    let db: PrismaClient;
    let app: ReturnType<typeof createApp>;
    let rzpOrderCounter = 0;

    beforeAll(async () => {
      expect(assertSafeTestDatabase(testDatabaseUrl!)).toBe("selvanta_test");
      db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
      await db.$connect();

      app = createApp({
        db,
        verifyIdToken: async (token) => {
          const identity = USERS[token];
          if (!identity) throw new Error("Invalid token");
          return identity;
        },
        paymentOptions: {
          storefrontPaymentDeps: {
            createRazorpayOrder: async ({ amountPaise, currency, receipt }) => {
              rzpOrderCounter += 1;
              return {
                id: `order_test_${rzpOrderCounter}`,
                amount: Number(amountPaise),
                currency,
                receipt,
              };
            },
            razorpayKeySecret: TEST_KEY_SECRET,
          },
          razorpayWebhookSecret: TEST_WEBHOOK_SECRET,
        },
      });
    });

    beforeEach(async () => {
      await db.checkoutIdempotencyKey.deleteMany();
      await db.$transaction([
        db.inventoryReservation.deleteMany(),
        db.inventory.updateMany({ data: { reserved: 0 } }),
      ]);
      await db.paymentWebhook.deleteMany();
      await db.payment.deleteMany();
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
    });

    afterAll(async () => {
      await db.checkoutIdempotencyKey.deleteMany();
      await db.$transaction([
        db.inventoryReservation.deleteMany(),
        db.inventory.updateMany({ data: { reserved: 0 } }),
      ]);
      await db.paymentWebhook.deleteMany();
      await db.payment.deleteMany();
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
      await db.$disconnect();
    });

    it("enforces payment method RBAC, verifies Razorpay HMAC checkout signatures, and processes webhooks idempotently", async () => {
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-pay-owner")
        .send({ name: "Owner" });
      const staffUser = await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-pay-staff")
        .send({ name: "Staff" });
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-pay-outsider")
        .send({ name: "Outsider" });

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-pay-owner")
        .send({ name: "Salem Silks", slug: "salem-silks" });
      const storeId: string = storeRes.body.data.id;

      await db.storeMember.create({
        data: { storeId, userId: staffUser.body.data.id, role: "STAFF" },
      });

      await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", "Bearer token-pay-owner");

      // STAFF and Outsider cannot change payment settings (403)
      expect(
        (
          await request(app)
            .patch(`/api/v1/stores/${storeId}/payment-methods`)
            .set("Authorization", "Bearer token-pay-staff")
            .send({ razorpayEnabled: true })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/stores/${storeId}/payment-methods`)
            .set("Authorization", "Bearer token-pay-outsider")
            .send({ razorpayEnabled: true })
        ).status,
      ).toBe(403);

      // Owner enables Razorpay test mode and disables COD temporarily
      const updatePay = await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", "Bearer token-pay-owner")
        .send({
          codEnabled: false,
          razorpayEnabled: true,
          razorpayMode: "test",
          razorpayKeyId: "rzp_test_SelvantaDemo01",
        });
      expect(updatePay.status).toBe(200);
      expect(updatePay.body.data.razorpayEnabled).toBe(true);
      expect(updatePay.body.data.codEnabled).toBe(false);

      // Public storefront sees Razorpay enabled + UPI/GPay labels, COD disabled
      const pubMethods = await request(app)
        .get("/api/v1/public/payment-methods")
        .set("x-forwarded-host", "salem-silks.localhost");
      expect(pubMethods.status).toBe(200);
      expect(pubMethods.body.data.razorpayEnabled).toBe(true);
      expect(pubMethods.body.data.codEnabled).toBe(false);
      expect(pubMethods.body.data.supportedOnlineLabels).toContain("Google Pay (GPay)");

      // Add active product with stock = 4
      const prod = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", "Bearer token-pay-owner")
        .send({
          name: "Salem Pure Silk",
          slug: "salem-pure-silk",
          pricePaise: "250000",
          status: "ACTIVE",
          stockQuantity: 4,
        });
      const variantId: string = prod.body.data.variants[0].id;

      // Create cart & add 2 items
      const cartRes = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", "salem-silks.localhost");
      const cartId: string = cartRes.body.data.id;

      await request(app)
        .post(`/api/v1/storefront/cart/${cartId}/items`)
        .set("x-forwarded-host", "salem-silks.localhost")
        .send({ variantId, quantity: 2 });

      // COD checkout rejected because COD is disabled
      const blockedCod = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", "salem-silks.localhost")
        .set("Idempotency-Key", "pay-test-blocked-cod-0001")
        .send({
          cartId,
          customerName: "Priya",
          customerPhone: "+919876543210",
          shippingAddressLine1: "12 Five Roads",
          shippingCity: "Salem",
          shippingState: "Tamil Nadu",
          shippingPostalCode: "636004",
          paymentMethod: "COD",
        });
      expect(blockedCod.status).toBe(400);
      expect(blockedCod.body.error.code).toBe("PAYMENT_METHOD_DISABLED");

      // ONLINE Razorpay checkout creates PENDING_PAYMENT order reserving stock without decrementing quantity yet
      const onlineRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", "salem-silks.localhost")
        .set("Idempotency-Key", "pay-test-online-key-0001")
        .send({
          cartId,
          customerName: "Priya",
          customerPhone: "+919876543210",
          shippingAddressLine1: "12 Five Roads",
          shippingCity: "Salem",
          shippingState: "Tamil Nadu",
          shippingPostalCode: "636004",
          paymentMethod: "ONLINE",
          provider: "RAZORPAY",
        });
      expect(onlineRes.status).toBe(201);
      expect(onlineRes.body.data.order.status).toBe("PENDING_PAYMENT");
      expect(onlineRes.body.data.razorpay.keyId).toBe("rzp_test_SelvantaDemo01");
      const paymentId: string = onlineRes.body.data.payment.id;
      const rzpOrderId: string = onlineRes.body.data.razorpay.razorpayOrderId;

      // Stock MUST still be 4 before payment verification
      const beforeStock = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(beforeStock.quantity).toBe(4);

      // Tampered Razorpay signature MUST be rejected (401)
      const badVerify = await request(app)
        .post(`/api/v1/storefront/payments/${paymentId}/verify`)
        .set("x-forwarded-host", "salem-silks.localhost")
        .send({
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: "pay_tampered_123",
          razorpaySignature: "0".repeat(64),
        });
      expect(badVerify.status).toBe(401);
      expect(badVerify.body.error.code).toBe("INVALID_PAYMENT_SIGNATURE");

      // Valid HMAC-SHA256 signature confirms order & decrements stock 4 -> 2
      const validPaymentId = "pay_verified_001";
      const validSig = crypto
        .createHmac("sha256", TEST_KEY_SECRET)
        .update(`${rzpOrderId}|${validPaymentId}`)
        .digest("hex");

      const okVerify = await request(app)
        .post(`/api/v1/storefront/payments/${paymentId}/verify`)
        .set("x-forwarded-host", "salem-silks.localhost")
        .send({
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: validPaymentId,
          razorpaySignature: validSig,
        });
      expect(okVerify.status).toBe(200);
      expect(okVerify.body.data.order.status).toBe("CONFIRMED");
      expect(okVerify.body.data.payment.status).toBe("CAPTURED");

      const afterStock = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(afterStock.quantity).toBe(2);

      // Webhook verification: tampered webhook rejected (401); valid signed webhook idempotent & never double-decrements stock
      const webhookBody = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: validPaymentId,
              order_id: rzpOrderId,
            },
          },
        },
      });

      const badWebhook = await request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", "bad_sig")
        .set("x-razorpay-event-id", "evt_001")
        .send(webhookBody);
      expect(badWebhook.status).toBe(401);

      const validWebhookSig = crypto
        .createHmac("sha256", TEST_WEBHOOK_SECRET)
        .update(webhookBody)
        .digest("hex");

      const firstWebhook = await request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", validWebhookSig)
        .set("x-razorpay-event-id", "evt_001")
        .send(webhookBody);
      expect(firstWebhook.status).toBe(200);
      expect(firstWebhook.body.data.duplicate).toBe(false);

      // Replay same event_id -> duplicate: true, stock still 2!
      const replayWebhook = await request(app)
        .post("/api/v1/webhooks/razorpay")
        .set("Content-Type", "application/json")
        .set("x-razorpay-signature", validWebhookSig)
        .set("x-razorpay-event-id", "evt_001")
        .send(webhookBody);
      expect(replayWebhook.status).toBe(200);
      expect(replayWebhook.body.data.duplicate).toBe(true);

      const finalStock = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(finalStock.quantity).toBe(2);
    });
  },
);
