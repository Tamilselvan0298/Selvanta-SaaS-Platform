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
    emailVerified: true,
    name: "SELVANTA Founder",
  },
  "token-unverified-admin": {
    firebaseUid: "fb-uid-unverified-admin",
    email: "founder@selvanta.test",
    emailVerified: false,
    name: "Unverified Admin",
  },
  "token-regular-merchant": {
    firebaseUid: "fb-uid-regular-merchant",
    email: "seller@shop.test",
    emailVerified: true,
    name: "Regular Merchant",
  },
  "token-store-admin": {
    firebaseUid: "fb-uid-store-admin",
    email: "store-admin@shop.test",
    emailVerified: true,
    name: "Store Admin Member",
  },
};

const VALID_PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

async function cleanTestDatabase(db: PrismaClient): Promise<void> {
  // TRUNCATE resets the append-only audit table strictly in selvanta_test between test runs
  // without weakening the row-level BEFORE UPDATE OR DELETE immutability trigger.
  await db.$executeRawUnsafe(`TRUNCATE TABLE "admin_audit_logs"`);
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
}

describe.skipIf(!hasTestDatabase)(
  "Real PostgreSQL Platform Super-Admin governance, verified-email auth, immutable audit logs, and suspended-store protection",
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
      await cleanTestDatabase(db);
    });

    afterAll(async () => {
      await cleanTestDatabase(db);
      await db.$disconnect();
    });

    it("enforces verified-email Super-Admin access, records atomic immutable audit logs, and supports cursor pagination & filtering", async () => {
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Regular Merchant" });

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Trichy Handlooms", slug: "trichy-handlooms" });
      const storeId: string = storeRes.body.data.id;

      // Missing and invalid tokens rejected (401)
      expect((await request(app).get("/api/v1/admin/overview")).status).toBe(401);
      expect(
        (await request(app).get("/api/v1/admin/overview").set("Authorization", "Bearer bad-token"))
          .status,
      ).toBe(401);

      // Allowlisted email with emailVerified=false MUST be rejected (403 EMAIL_NOT_VERIFIED)
      const unverifiedRes = await request(app)
        .get("/api/v1/admin/overview")
        .set("Authorization", "Bearer token-unverified-admin");
      expect(unverifiedRes.status).toBe(403);
      expect(unverifiedRes.body.error.code).toBe("EMAIL_NOT_VERIFIED");

      const unverifiedLogs = await request(app)
        .get("/api/v1/admin/audit-logs")
        .set("Authorization", "Bearer token-unverified-admin");
      expect(unverifiedLogs.status).toBe(403);
      expect(unverifiedLogs.body.error.code).toBe("EMAIL_NOT_VERIFIED");

      // Non-allowlisted verified merchant MUST be rejected (403 PLATFORM_ADMIN_REQUIRED)
      const merchantOverview = await request(app)
        .get("/api/v1/admin/overview")
        .set("Authorization", "Bearer token-regular-merchant");
      expect(merchantOverview.status).toBe(403);
      expect(merchantOverview.body.error.code).toBe("PLATFORM_ADMIN_REQUIRED");

      const merchantLogs = await request(app)
        .get("/api/v1/admin/audit-logs")
        .set("Authorization", "Bearer token-regular-merchant");
      expect(merchantLogs.status).toBe(403);

      // Verified allowlisted Super-Admin reads overview & stores
      const overviewRes = await request(app)
        .get("/api/v1/admin/overview")
        .set("Authorization", "Bearer token-super-admin");
      expect(overviewRes.status).toBe(200);
      expect(overviewRes.body.data.totalStores).toBe(1);

      // Atomicity check: non-existent store returns 404 and writes ZERO audit logs
      const missingStoreRes = await request(app)
        .patch("/api/v1/admin/stores/11111111-1111-4111-8111-111111111111/status")
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "SUSPENDED" });
      expect(missingStoreRes.status).toBe(404);
      expect(await db.adminAuditLog.count()).toBe(0);

      // Super-Admin performs 3 status changes: DRAFT -> ACTIVE -> SUSPENDED -> ACTIVE
      const actRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "ACTIVE" });
      expect(actRes.status).toBe(200);
      expect(actRes.body.data.status).toBe("ACTIVE");

      const suspRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "SUSPENDED" });
      expect(suspRes.status).toBe(200);
      expect(suspRes.body.data.status).toBe("SUSPENDED");

      const reactRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "ACTIVE" });
      expect(reactRes.status).toBe(200);
      expect(reactRes.body.data.status).toBe("ACTIVE");

      // Audit logs endpoint: newest first, cursor pagination, max limit enforcement, filters
      const overLimitRes = await request(app)
        .get("/api/v1/admin/audit-logs?limit=51")
        .set("Authorization", "Bearer token-super-admin");
      expect(overLimitRes.status).toBe(400);

      const page1 = await request(app)
        .get("/api/v1/admin/audit-logs?limit=2")
        .set("Authorization", "Bearer token-super-admin");
      expect(page1.status).toBe(200);
      expect(page1.body.data.items).toHaveLength(2);
      expect(page1.body.data.hasMore).toBe(true);
      expect(page1.body.data.nextCursor).toBeTruthy();
      expect(page1.body.data.items[0].action).toBe("STORE_REACTIVATE");
      expect(page1.body.data.items[0].previousState).toEqual({ status: "SUSPENDED" });
      expect(page1.body.data.items[0].newState).toEqual({ status: "ACTIVE" });
      expect(page1.body.data.items[0].actorFirebaseUid).toBe("fb-uid-super-admin");
      expect(page1.body.data.items[0].actorEmail).toBe("founder@selvanta.test");
      expect(page1.body.data.items[1].action).toBe("STORE_SUSPEND");

      const page2 = await request(app)
        .get(`/api/v1/admin/audit-logs?limit=2&cursor=${page1.body.data.nextCursor as string}`)
        .set("Authorization", "Bearer token-super-admin");
      expect(page2.status).toBe(200);
      expect(page2.body.data.items).toHaveLength(1);
      expect(page2.body.data.hasMore).toBe(false);
      expect(page2.body.data.items[0].action).toBe("STORE_STATUS_CHANGE");

      // Filter by action, actor, and targetStoreId
      const filtered = await request(app)
        .get(
          `/api/v1/admin/audit-logs?action=STORE_SUSPEND&actor=founder@selvanta.test&targetStoreId=${storeId}`,
        )
        .set("Authorization", "Bearer token-super-admin");
      expect(filtered.status).toBe(200);
      expect(filtered.body.data.items).toHaveLength(1);
      expect(filtered.body.data.items[0].action).toBe("STORE_SUSPEND");

      // No edit/delete API endpoints exist for audit logs
      const auditId: string = filtered.body.data.items[0].id;
      const patchAudit = await request(app)
        .patch(`/api/v1/admin/audit-logs/${auditId}`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ action: "TAMPERED" });
      expect(patchAudit.status).toBe(404);

      const deleteAudit = await request(app)
        .delete(`/api/v1/admin/audit-logs/${auditId}`)
        .set("Authorization", "Bearer token-super-admin");
      expect(deleteAudit.status).toBe(404);

      // Database-level immutability trigger MUST block both UPDATE and DELETE
      await expect(
        db.$executeRawUnsafe(
          `UPDATE "admin_audit_logs" SET "action" = 'TAMPERED' WHERE "id" = '${auditId}'::uuid`,
        ),
      ).rejects.toThrow(/append-only and immutable/i);

      await expect(
        db.$executeRawUnsafe(`DELETE FROM "admin_audit_logs" WHERE "id" = '${auditId}'::uuid`),
      ).rejects.toThrow(/append-only and immutable/i);
    });

    it("blocks suspended-store self-reactivation, merchant mutations, and new orders while preserving read-only access and active-store behavior", async () => {
      // Sync OWNER and store ADMIN member
      const ownerProfile = await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Store Owner" });
      const adminProfile = await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-store-admin")
        .send({ name: "Store Admin" });
      expect(ownerProfile.status).toBe(201);
      expect(adminProfile.status).toBe(201);

      // Create store (starts DRAFT)
      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Salem Weaves", slug: "salem-weaves" });
      const storeId: string = storeRes.body.data.id;

      await db.storeMember.create({
        data: { storeId, userId: adminProfile.body.data.id, role: "ADMIN" },
      });

      // Ordinary PATCH /stores/:id MUST NOT change store status even when DRAFT
      const draftPatch = await request(app)
        .patch(`/api/v1/stores/${storeId}`)
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Salem Silk Weaves", status: "ACTIVE" });
      expect(draftPatch.status).toBe(200);
      expect(draftPatch.body.data.name).toBe("Salem Silk Weaves");
      expect(draftPatch.body.data.status).toBe("DRAFT");

      // Publish via official /publish route, add category + product + place 1 COD order while ACTIVE
      const pubRes = await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", "Bearer token-regular-merchant");
      expect(pubRes.status).toBe(200);
      expect(pubRes.body.data.status).toBe("ACTIVE");

      const catRes = await request(app)
        .post(`/api/v1/stores/${storeId}/categories`)
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ name: "Sarees", slug: "sarees" });
      expect(catRes.status).toBe(201);
      const categoryId: string = catRes.body.data.id;

      const prodRes = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", "Bearer token-regular-merchant")
        .send({
          name: "Salem Silk Saree",
          slug: "salem-silk-saree",
          pricePaise: "250000",
          status: "ACTIVE",
          stockQuantity: 5,
          categoryId,
        });
      expect(prodRes.status).toBe(201);
      const productId: string = prodRes.body.data.id;
      const variantId: string = prodRes.body.data.variants[0].id;

      // Active store accepts storefront cart + COD checkout
      const cartRes = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", "salem-weaves.localhost");
      await request(app)
        .post(`/api/v1/storefront/cart/${cartRes.body.data.id}/items`)
        .set("x-forwarded-host", "salem-weaves.localhost")
        .send({ variantId, quantity: 1 });
      const codRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", "salem-weaves.localhost")
        .set("Idempotency-Key", "admin-test-cod-key-0001")
        .send({
          cartId: cartRes.body.data.id,
          customerName: "Priya",
          customerPhone: "+919876543210",
          shippingAddressLine1: "12 Main Rd",
          shippingCity: "Salem",
          shippingState: "Tamil Nadu",
          shippingPostalCode: "636001",
          paymentMethod: "COD",
        });
      expect(codRes.status).toBe(201);
      const orderId: string = codRes.body.data.order.id;

      // Super-Admin SUSPENDS the store
      const suspendRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "SUSPENDED" });
      expect(suspendRes.status).toBe(200);
      expect(suspendRes.body.data.status).toBe("SUSPENDED");

      // Suspended OWNER cannot reactivate via PATCH /stores/:id or POST /publish
      const ownerPatchReactivate = await request(app)
        .patch(`/api/v1/stores/${storeId}`)
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ status: "ACTIVE", name: "Hacked" });
      expect(ownerPatchReactivate.status).toBe(403);
      expect(ownerPatchReactivate.body.error.code).toBe("STORE_SUSPENDED");

      const ownerPublish = await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", "Bearer token-regular-merchant");
      expect(ownerPublish.status).toBe(403);
      expect(ownerPublish.body.error.code).toBe("STORE_SUSPENDED");

      // Suspended store ADMIN cannot reactivate via PATCH /stores/:id or POST /publish
      const adminPatchReactivate = await request(app)
        .patch(`/api/v1/stores/${storeId}`)
        .set("Authorization", "Bearer token-store-admin")
        .send({ status: "ACTIVE" });
      expect(adminPatchReactivate.status).toBe(403);
      expect(adminPatchReactivate.body.error.code).toBe("STORE_SUSPENDED");

      const adminPublish = await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", "Bearer token-store-admin");
      expect(adminPublish.status).toBe(403);

      // Suspended merchant CANNOT create, edit, or delete products/categories
      expect(
        (
          await request(app)
            .post(`/api/v1/stores/${storeId}/products`)
            .set("Authorization", "Bearer token-regular-merchant")
            .send({ name: "Blocked Item", slug: "blocked-item", pricePaise: "10000" })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/stores/${storeId}/products/${productId}`)
            .set("Authorization", "Bearer token-regular-merchant")
            .send({ name: "Edited While Suspended" })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .delete(`/api/v1/stores/${storeId}/products/${productId}`)
            .set("Authorization", "Bearer token-regular-merchant")
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/v1/stores/${storeId}/categories`)
            .set("Authorization", "Bearer token-regular-merchant")
            .send({ name: "Blocked Cat", slug: "blocked-cat" })
        ).status,
      ).toBe(403);

      // Suspended merchant CANNOT change settings, orders, payment methods, or upload files
      expect(
        (
          await request(app)
            .patch(`/api/v1/stores/${storeId}/settings`)
            .set("Authorization", "Bearer token-regular-merchant")
            .send({ city: "Madurai" })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/stores/${storeId}/orders/${orderId}/status`)
            .set("Authorization", "Bearer token-regular-merchant")
            .send({ status: "PACKED", expectedStatus: "CONFIRMED" })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch(`/api/v1/stores/${storeId}/payment-methods`)
            .set("Authorization", "Bearer token-regular-merchant")
            .send({ codEnabled: false })
        ).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/v1/stores/${storeId}/uploads`)
            .set("Authorization", "Bearer token-regular-merchant")
            .set("Content-Type", "image/png")
            .send(VALID_PNG_BYTES)
        ).status,
      ).toBe(403);

      // Suspended store CANNOT accept new storefront visits or orders
      expect(
        (
          await request(app)
            .get("/api/v1/public/store")
            .set("x-forwarded-host", "salem-weaves.localhost")
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post("/api/v1/storefront/cart")
            .set("x-forwarded-host", "salem-weaves.localhost")
        ).status,
      ).toBe(404);

      // Suspended merchant RETAINS read-only access to store, settings, orders, and billing/subscription
      expect(
        (
          await request(app)
            .get(`/api/v1/stores/${storeId}`)
            .set("Authorization", "Bearer token-regular-merchant")
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/stores/${storeId}/settings`)
            .set("Authorization", "Bearer token-regular-merchant")
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/stores/${storeId}/orders`)
            .set("Authorization", "Bearer token-regular-merchant")
        ).status,
      ).toBe(200);
      expect(
        (
          await request(app)
            .get(`/api/v1/stores/${storeId}/subscription`)
            .set("Authorization", "Bearer token-regular-merchant")
        ).status,
      ).toBe(200);

      // Super-Admin REACTIVATES the store -> legitimate active-store edits resume working
      const reactivateRes = await request(app)
        .patch(`/api/v1/admin/stores/${storeId}/status`)
        .set("Authorization", "Bearer token-super-admin")
        .send({ status: "ACTIVE" });
      expect(reactivateRes.status).toBe(200);
      expect(reactivateRes.body.data.status).toBe("ACTIVE");

      const activeEdit = await request(app)
        .patch(`/api/v1/stores/${storeId}/settings`)
        .set("Authorization", "Bearer token-regular-merchant")
        .send({ city: "Salem" });
      expect(activeEdit.status).toBe(200);
      expect(activeEdit.body.data.city).toBe("Salem");
    });
  },
);
