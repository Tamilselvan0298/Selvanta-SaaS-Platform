import "dotenv/config";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { EmailMessagePayload } from "../src/integrations/email/index.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

const TEST_RAZORPAY_SECRET = "rzp_test_email_secret_987";

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

function signRazorpay(orderId: string, paymentId: string): string {
  return crypto
    .createHmac("sha256", TEST_RAZORPAY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-email-owner": {
    firebaseUid: "fb-uid-email-owner",
    email: "owner@kanchisilks.test",
    name: "Meena Sundar",
  },
};

describe.skipIf(!hasTestDatabase)(
  "Real PostgreSQL transactional email notifications (onboarding, per-store orders, contact inquiries)",
  () => {
    let db: PrismaClient;
    let app: ReturnType<typeof createApp>;
    let sentEmails: EmailMessagePayload[] = [];
    let rzOrderSeq = 0;

    beforeAll(async () => {
      expect(assertSafeTestDatabase(testDatabaseUrl!)).toBe("selvanta_test");
      db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
      await db.$connect();

      const spyEmailSender = async (payload: EmailMessagePayload) => {
        sentEmails.push(payload);
        return { sent: true, provider: "custom" as const };
      };

      app = createApp({
        db,
        verifyIdToken: async (token) => {
          const identity = USERS[token];
          if (!identity) throw new Error("Invalid token");
          return identity;
        },
        paymentOptions: {
          platformAdminEmails: ["founder@selvanta.test"],
          paymentModeOverrides: {
            serverRazorpayKeyId: "rzp_test_EmailTest01",
            nodeEnv: "test",
          },
          subscriptionDeps: {
            razorpayKeyId: "rzp_test_EmailTest01",
            razorpayKeySecret: TEST_RAZORPAY_SECRET,
            platformAdminEmails: ["founder@selvanta.test"],
            emailSender: spyEmailSender,
            createRazorpayOrder: async (params) => {
              rzOrderSeq += 1;
              return {
                id: `order_email_sub_${rzOrderSeq}`,
                amount: Number(params.amountPaise),
                currency: params.currency,
                receipt: params.receipt,
              };
            },
            provisionAuthAccount: async ({ email }) => ({
              firebaseUid: "fb-uid-email-owner",
              passwordSetupLink: `https://auth.selvanta.test/reset?email=${encodeURIComponent(email)}`,
            }),
          },
          storefrontPaymentDeps: {
            serverRazorpayKeyId: "rzp_test_EmailTest01",
            nodeEnv: "test",
            razorpayKeySecret: TEST_RAZORPAY_SECRET,
            emailSender: spyEmailSender,
            createRazorpayOrder: async (params) => {
              rzOrderSeq += 1;
              return {
                id: `order_email_sf_${rzOrderSeq}`,
                amount: Number(params.amountPaise),
                currency: params.currency,
                receipt: params.receipt,
              };
            },
          },
        },
      });
    });

    beforeEach(async () => {
      sentEmails = [];
      await db.checkoutIdempotencyKey.deleteMany();
      await db.$transaction([
        db.inventoryReservation.deleteMany(),
        db.inventory.updateMany({ data: { reserved: 0 } }),
      ]);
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
      await db.checkoutIdempotencyKey.deleteMany();
      await db.$transaction([
        db.inventoryReservation.deleteMany(),
        db.inventory.updateMany({ data: { reserved: 0 } }),
      ]);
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
      await db.$disconnect();
    });

    it("sends onboarding welcome & admin alerts on subscription purchase, per-store order emails on COD/verified Razorpay, and routes contact form inquiries to each store support email", async () => {
      // 1. Purchase subscription -> verify -> welcome email + platform admin alert sent
      const subInit = await request(app).post("/api/v1/public/subscriptions/checkout").send({
        planCode: "growth",
        billingCycle: "MONTHLY",
        ownerName: "Meena Sundar",
        ownerEmail: "owner@kanchisilks.test",
        ownerPhone: "+919876543210",
        storeName: "Kanchi Silks Studio",
        storeSlug: "kanchi-silks-studio",
      });
      expect(subInit.status).toBe(201);
      const { checkoutId, razorpayOrderId } = subInit.body.data as {
        checkoutId: string;
        razorpayOrderId: string;
      };

      const subPayId = "pay_email_sub_001";
      const subVerify = await request(app)
        .post(`/api/v1/public/subscriptions/checkout/${checkoutId}/verify`)
        .send({
          razorpayOrderId,
          razorpayPaymentId: subPayId,
          razorpaySignature: signRazorpay(razorpayOrderId, subPayId),
        });
      expect(subVerify.status).toBe(200);
      expect(subVerify.body.data.welcomeEmailSent).toBe(true);
      const storeId: string = subVerify.body.data.storeId;

      expect(sentEmails).toHaveLength(2);
      expect(sentEmails[0]?.to).toBe("owner@kanchisilks.test");
      expect(sentEmails[0]?.text).toContain("https://auth.selvanta.test/reset");
      expect(sentEmails[1]?.to).toBe("founder@selvanta.test");
      expect(sentEmails[1]?.subject).toContain("Kanchi Silks Studio");

      // 2. Store configures its OWN dedicated store contact email & publishes + adds product
      sentEmails = [];
      await request(app)
        .patch(`/api/v1/stores/${storeId}/settings`)
        .set("Authorization", "Bearer token-email-owner")
        .send({ supportEmail: "orders@kanchisilks.in" });

      const payMethodsRes = await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", "Bearer token-email-owner")
        .send({
          codEnabled: true,
          razorpayEnabled: true,
          razorpayMode: "test",
          razorpayKeyId: "rzp_test_EmailTest01",
        });
      expect(payMethodsRes.status).toBe(200);

      await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", "Bearer token-email-owner");

      const prodRes = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", "Bearer token-email-owner")
        .send({
          name: "Royal Zari Saree",
          slug: "royal-zari-saree",
          pricePaise: "450000",
          status: "ACTIVE",
          stockQuantity: 10,
        });
      const variantId: string = prodRes.body.data.variants[0].id;

      // 3. COD Checkout -> sends confirmation to shopper + new order alert to orders@kanchisilks.in
      const cart1 = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", "kanchi-silks-studio.localhost");
      await request(app)
        .post(`/api/v1/storefront/cart/${cart1.body.data.id}/items`)
        .set("x-forwarded-host", "kanchi-silks-studio.localhost")
        .send({ variantId, quantity: 1 });

      const codRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", "kanchi-silks-studio.localhost")
        .set("Idempotency-Key", "email-test-cod-key-0001")
        .send({
          cartId: cart1.body.data.id,
          customerName: "Divya Raj",
          customerPhone: "+919876500001",
          customerEmail: "divya@shopper.test",
          shippingAddressLine1: "42 Anna Salai",
          shippingCity: "Chennai",
          shippingState: "Tamil Nadu",
          shippingPostalCode: "600002",
          paymentMethod: "COD",
        });
      expect(codRes.status).toBe(201);
      expect(sentEmails).toHaveLength(2);
      expect(sentEmails[0]?.to).toBe("divya@shopper.test");
      expect(sentEmails[0]?.replyTo).toBe("orders@kanchisilks.in");
      expect(sentEmails[1]?.to).toBe("orders@kanchisilks.in");
      expect(sentEmails[1]?.subject).toContain("New Order");

      // 4. Razorpay Online Checkout -> ZERO emails before verify, 2 emails right AFTER verify
      sentEmails = [];
      const cart2 = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", "kanchi-silks-studio.localhost");
      await request(app)
        .post(`/api/v1/storefront/cart/${cart2.body.data.id}/items`)
        .set("x-forwarded-host", "kanchi-silks-studio.localhost")
        .send({ variantId, quantity: 1 });

      const onlineInit = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", "kanchi-silks-studio.localhost")
        .set("Idempotency-Key", "email-test-online-key-0001")
        .send({
          cartId: cart2.body.data.id,
          customerName: "Karthik Nair",
          customerPhone: "+919876500002",
          customerEmail: "karthik@shopper.test",
          shippingAddressLine1: "99 MG Road",
          shippingCity: "Bengaluru",
          shippingState: "Karnataka",
          shippingPostalCode: "560001",
          paymentMethod: "ONLINE",
        });
      expect(onlineInit.status).toBe(201);
      expect(sentEmails).toHaveLength(0);

      const onlinePaymentId: string = onlineInit.body.data.payment.id;
      const onlineRzpOrderId: string = onlineInit.body.data.razorpay.razorpayOrderId;
      const onlineRzpPayId = "pay_email_sf_002";

      const onlineVerify = await request(app)
        .post(`/api/v1/storefront/payments/${onlinePaymentId}/verify`)
        .set("x-forwarded-host", "kanchi-silks-studio.localhost")
        .send({
          razorpayOrderId: onlineRzpOrderId,
          razorpayPaymentId: onlineRzpPayId,
          razorpaySignature: signRazorpay(onlineRzpOrderId, onlineRzpPayId),
        });
      expect(onlineVerify.status).toBe(200);
      expect(sentEmails).toHaveLength(2);
      expect(sentEmails[0]?.to).toBe("karthik@shopper.test");
      expect(sentEmails[1]?.to).toBe("orders@kanchisilks.in");

      // 5. Storefront Contact Form -> emails directly to that store's support email
      sentEmails = [];
      const contactRes = await request(app)
        .post("/api/v1/storefront/contact")
        .set("x-forwarded-host", "kanchi-silks-studio.localhost")
        .send({
          senderName: "Lakshmi Priya",
          senderEmail: "lakshmi@buyer.test",
          senderPhone: "+919876500003",
          message: "Do you offer bridal saree customization for wedding orders?",
        });
      expect(contactRes.status).toBe(200);
      expect(contactRes.body.data.sent).toBe(true);
      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0]?.to).toBe("orders@kanchisilks.in");
      expect(sentEmails[0]?.replyTo).toBe("lakshmi@buyer.test");
    });
  },
);
