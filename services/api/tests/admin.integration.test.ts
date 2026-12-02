import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-super-admin": {
    firebaseUid: "fb-uid-super-admin",
    email: "founder@selvanta.test",
    name: "SELVANTA Founder",
  },
  "token-regular-merchant": {
    firebaseUid: "fb-uid-regular-merchant",
    email: "seller@shop.test",
    name: "Regular Merchant",
  },
};

describe.skipIf(!hasTestDatabase)(
  "Real PostgreSQL Platform Super-Admin governance and RBAC",
  () => {
    let db: PrismaClient;
    let app: ReturnType<typeof createApp>;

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
          platformAdminEmails: ["founder@selvanta.test"],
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
      await db.paymentAccount.deleteMany();
      await db.storeDomain.deleteMany();
      await db.storeTheme.deleteMany();
      await db.storeSettings.deleteMany();
      await db.storeMember.deleteMany();
      await db.store.deleteMany();
      await db.user.deleteMany();
      await db.$disconnect();
    });

    it("blocks regular merchants with 403 and allows verified super-admins to view KPIs and govern stores", async () => {
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Regular Merchant" });

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Trichy Handlooms", slug: "trichy-handlooms" });
      const storeId: string = storeRes.body.data.id;

      // Regular merchant MUST be blocked (403 PLATFORM_ADMIN_REQUIRED)
      const blockedOverview = await request(app)
        .get("/api/v1/admin/overview")
        .set("Authorization", "Bearer token-regular-merchant");
      expect(blockedOverview.status).toBe(403);
      expect(blockedOverview.body.error.code).toBe("PLATFORM_ADMIN_REQUIRED");

      const blockedGovern = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ status: "SUSPENDED" });
      expect(blockedGovern.status).toBe(403);

      // Super-admin reads real KPIs & store list
      const overviewRes = await request(app)
        .get("/api/v1/admin/overview")
        .set("Authorization", "Bearer token-super-admin");
      expect(overviewRes.status).toBe(200);
      expect(overviewRes.body.data.totalStores).toBe(1);
      expect(overviewRes.body.data.draftStores).toBe(1);

      const storesRes = await request(app)
        .get("/api/v1/admin/stores")
        .set("Authorization", "Bearer token-super-admin");
      expect(storesRes.status).toBe(200);
      expect(storesRes.body.data).toHaveLength(1);
      expect(storesRes.body.data[0].slug).toBe("trichy-handlooms");

      // Super-admin governs store status DRAFT -> ACTIVE -> SUSPENDED
      const activateRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "ACTIVE" });
      expect(activateRes.status).toBe(200);
      expect(activateRes.body.data.status).toBe("ACTIVE");

      const suspendRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "SUSPENDED" });
      expect(suspendRes.status).toBe(200);
      expect(suspendRes.body.data.status).toBe("SUSPENDED");
    });
  },
);
