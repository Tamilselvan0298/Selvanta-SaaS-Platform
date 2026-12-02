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

const TEST_RAZORPAY_KEY_ID = "rzp_test_sub_key";
const TEST_RAZORPAY_SECRET = "rzp_test_sub_secret_12345";

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

function signRazorpayCheckout(orderId: string, paymentId: string): string {
  return crypto
    .createHmac("sha256", TEST_RAZORPAY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-new-owner": {
    firebaseUid: "fb-uid-provisioned-owner",
    email: "kavitha@chennaisilks.test",
    name: "Kavitha Raman",
  },
  "token-outsider": {
    firebaseUid: "fb-uid-sub-outsider",
    email: "outsider@selvanta.test",
    name: "Outsider",
  },
};

describe.skipIf(!hasTestDatabase)(
  "Real PostgreSQL SaaS subscriptions, Razorpay checkout verification, and client provisioning",
  () => {
    let db: PrismaClient;
    let app: ReturnType<typeof createApp>;
    let orderCounter = 0;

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
          subscriptionDeps: {
            razorpayKeyId: TEST_RAZORPAY_KEY_ID,
            razorpayKeySecret: TEST_RAZORPAY_SECRET,
            createRazorpayOrder: async (params) => {
              orderCounter += 1;
              return {
                id: `order_sub_test_${orderCounter}`,
                amount: Number(params.amountPaise),
                currency: params.currency,
                receipt: params.receipt,
              };
            },
            provisionAuthAccount: async ({ email }) => ({
              firebaseUid: "fb-uid-provisioned-owner",
              passwordSetupLink: `https://auth.selvanta.test/setup-password?email=${encodeURIComponent(email)}&oobCode=test-one-time-token`,
            }),
          },
        },
      });
    });

    beforeEach(async () => {
      await db.subscriptionCheckout.deleteMany();
      await db.subscription.deleteMany();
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
      await db.subscriptionCheckout.deleteMany();
      await db.subscription.deleteMany();
      await db.paymentWebhook.deleteMany();
      await db.payment.deleteMany();
      await db.paymentAccount.deleteMany();
      await db.storeDomain.deleteMany();
      await db.storeTheme.deleteMany();
      await db.storeSettings.deleteMany();
      await db.storeMember.deleteMany();
      await db.store.deleteMany();
      await db.user.deleteMany();
      await db.$disconnect();
    });

    it("lists seeded INR plans, rejects tampered payment signatures, provisions a multi-tenant store with password-setup link, and supports plan upgrades", async () => {
      // 1. Public plans list returns Starter ₹199, Growth ₹499, Scale ₹799
      const plansRes = await request(app).get("/api/v1/public/plans");
      expect(plansRes.status).toBe(200);
      expect(plansRes.body.data).toHaveLength(3);
      expect(plansRes.body.data.map((p: { code: string }) => p.code)).toEqual([
        "starter",
        "growth",
        "scale",
      ]);
      expect(plansRes.body.data[0].monthlyPricePaise).toBe("19900");
      expect(plansRes.body.data[0].maxStores).toBe(1);
      expect(plansRes.body.data[1].monthlyPricePaise).toBe("49900");
      expect(plansRes.body.data[1].maxStores).toBe(3);
      expect(plansRes.body.data[2].monthlyPricePaise).toBe("79900");
      expect(plansRes.body.data[2].maxStores).toBe(6);

      // 2. Initiate self-serve public Growth subscription checkout
      const checkoutRes = await request(app).post("/api/v1/public/subscriptions/checkout").send({
        planCode: "growth",
        billingCycle: "MONTHLY",
        ownerName: "Kavitha Raman",
        ownerEmail: "kavitha@chennaisilks.test",
        ownerPhone: "+919876543210",
        storeName: "Chennai Heritage Silks",
        storeSlug: "chennai-heritage-silks",
      });

      expect(checkoutRes.status).toBe(201);
      expect(checkoutRes.body.data.amountPaise).toBe("49900");
      expect(checkoutRes.body.data.razorpayOrderId).toMatch(/^order_sub_test_/);

      const { checkoutId, razorpayOrderId } = checkoutRes.body.data as {
        checkoutId: string;
        razorpayOrderId: string;
      };

      // 3. Tampered Razorpay signature must be rejected (401) and provision NOTHING
      const tamperRes = await request(app)
        .post(`/api/v1/public/subscriptions/checkout/${checkoutId}/verify`)
        .send({
          razorpayOrderId,
          razorpayPaymentId: "pay_tampered_001",
          razorpaySignature: "0000000000000000000000000000000000000000000000000000000000000000",
        });
      expect(tamperRes.status).toBe(401);
      expect(tamperRes.body.error.code).toBe("INVALID_PAYMENT_SIGNATURE");
      expect(await db.store.count()).toBe(0);

      // 4. Valid HMAC signature provisions User + Store + OWNER + Settings + Theme + Subscription + Password-Setup Link
      const paymentId = "pay_valid_growth_001";
      const validSig = signRazorpayCheckout(razorpayOrderId, paymentId);

      const verifyRes = await request(app)
        .post(`/api/v1/public/subscriptions/checkout/${checkoutId}/verify`)
        .send({
          razorpayOrderId,
          razorpayPaymentId: paymentId,
          razorpaySignature: validSig,
        });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.status).toBe("PROVISIONED");
      expect(verifyRes.body.data.ownerEmail).toBe("kavitha@chennaisilks.test");
      expect(verifyRes.body.data.storeSlug).toBe("chennai-heritage-silks");
      expect(verifyRes.body.data.passwordSetupLink).toContain("setup-password");
      const storeId: string = verifyRes.body.data.storeId;

      // 5. Idempotent replay returns 200 without duplicating store
      const replayRes = await request(app)
        .post(`/api/v1/public/subscriptions/checkout/${checkoutId}/verify`)
        .send({
          razorpayOrderId,
          razorpayPaymentId: paymentId,
          razorpaySignature: validSig,
        });
      expect(replayRes.status).toBe(200);
      expect(await db.store.count()).toBe(1);

      // 6. Duplicate store slug is rejected (409 SLUG_TAKEN)
      const dupSlugRes = await request(app).post("/api/v1/public/subscriptions/checkout").send({
        planCode: "starter",
        billingCycle: "MONTHLY",
        ownerName: "Another Seller",
        ownerEmail: "another@example.com",
        ownerPhone: "+919876543211",
        storeName: "Duplicate Silks",
        storeSlug: "chennai-heritage-silks",
      });
      expect(dupSlugRes.status).toBe(409);
      expect(dupSlugRes.body.error.code).toBe("SLUG_TAKEN");

      // 7. New owner checks their subscription in Merchant Dashboard API
      const subRes = await request(app)
        .get(`/api/v1/stores/${storeId}/subscription`)
        .set("Authorization", "Bearer token-new-owner");
      expect(subRes.status).toBe(200);
      expect(subRes.body.data.status).toBe("ACTIVE");
      expect(subRes.body.data.plan.code).toBe("growth");
      expect(subRes.body.data.usage.staffCount).toBe(1);

      // 8. Outsider tenant gets 403 on another store's subscription
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-outsider")
        .send({ name: "Outsider" });
      const crossRes = await request(app)
        .get(`/api/v1/stores/${storeId}/subscription`)
        .set("Authorization", "Bearer token-outsider");
      expect(crossRes.status).toBe(403);

      // 9. Owner upgrades from Growth -> Scale (Yearly ₹7,990 = 799000 paise)
      const upgCheckout = await request(app)
        .post(`/api/v1/stores/${storeId}/subscription/upgrade`)
        .set("Authorization", "Bearer token-new-owner")
        .send({ planCode: "scale", billingCycle: "YEARLY" });
      expect(upgCheckout.status).toBe(201);
      expect(upgCheckout.body.data.amountPaise).toBe("799000");

      const upgOrderId: string = upgCheckout.body.data.razorpayOrderId;
      const upgCheckoutId: string = upgCheckout.body.data.checkoutId;
      const upgPaymentId = "pay_valid_scale_002";
      const upgVerify = await request(app)
        .post(`/api/v1/stores/${storeId}/subscription/upgrade/${upgCheckoutId}/verify`)
        .set("Authorization", "Bearer token-new-owner")
        .send({
          razorpayOrderId: upgOrderId,
          razorpayPaymentId: upgPaymentId,
          razorpaySignature: signRazorpayCheckout(upgOrderId, upgPaymentId),
        });

      expect(upgVerify.status).toBe(200);
      expect(upgVerify.body.data.plan.code).toBe("scale");
      expect(upgVerify.body.data.plan.maxStores).toBe(6);
      expect(upgVerify.body.data.billingCycle).toBe("YEARLY");
      expect(upgVerify.body.data.amountPaise).toBe("799000");

      // 10. Multi-store allowance enforcement: Scale owner can create a 2nd store,
      // while a Starter owner (maxStores = 1) is blocked at 2nd store with 403 PLAN_STORE_LIMIT_REACHED
      const secondStoreRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-new-owner")
        .send({ name: "Chennai Festive Menswear", slug: "chennai-festive-menswear" });
      expect(secondStoreRes.status).toBe(201);

      const outsiderStore1 = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-outsider")
        .send({ name: "Solo Shop One", slug: "solo-shop-one" });
      expect(outsiderStore1.status).toBe(201);

      const outsiderStore2 = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-outsider")
        .send({ name: "Solo Shop Two", slug: "solo-shop-two" });
      expect(outsiderStore2.status).toBe(403);
      expect(outsiderStore2.body.error.code).toBe("PLAN_STORE_LIMIT_REACHED");
    });
  },
);
