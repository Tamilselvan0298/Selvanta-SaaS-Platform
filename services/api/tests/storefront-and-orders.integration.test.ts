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
  "token-sf-owner-a": {
    firebaseUid: "fb-uid-sf-owner-a",
    email: "sf-owner-a@selvanta.test",
    name: "Storefront Owner A",
  },
  "token-sf-owner-b": {
    firebaseUid: "fb-uid-sf-owner-b",
    email: "sf-owner-b@selvanta.test",
    name: "Storefront Owner B",
  },
};

describe.skipIf(!hasTestDatabase)(
  "Real PostgreSQL public storefront, cart, COD checkout, and orders",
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

    it("hides DRAFT stores, resolves ACTIVE store by hostname, completes COD checkout, decrements stock, and isolates merchant orders", async () => {
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-sf-owner-a")
        .send({ name: "Owner A" });
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-sf-owner-b")
        .send({ name: "Owner B" });

      const storeARes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-sf-owner-a")
        .send({ name: "Coimbatore Textiles", slug: "coimbatore-textiles" });
      const storeAId: string = storeARes.body.data.id;

      const storeBRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-sf-owner-b")
        .send({ name: "Other Shop", slug: "other-shop" });
      const storeBId: string = storeBRes.body.data.id;

      // DRAFT store MUST NOT resolve publicly (404)
      const draftResolve = await request(app)
        .get("/api/v1/public/store")
        .set("x-forwarded-host", "coimbatore-textiles.localhost");
      expect(draftResolve.status).toBe(404);

      // Publish Store A and add 1 ACTIVE + 1 DRAFT product
      await request(app)
        .post(`/api/v1/stores/${storeAId}/publish`)
        .set("Authorization", "Bearer token-sf-owner-a");

      const activeProd = await request(app)
        .post(`/api/v1/stores/${storeAId}/products`)
        .set("Authorization", "Bearer token-sf-owner-a")
        .send({
          name: "Cotton Veshti Set",
          slug: "cotton-veshti-set",
          pricePaise: "89900",
          status: "ACTIVE",
          stockQuantity: 5,
        });
      const variantId: string = activeProd.body.data.variants[0].id;

      await request(app)
        .post(`/api/v1/stores/${storeAId}/products`)
        .set("Authorization", "Bearer token-sf-owner-a")
        .send({
          name: "Hidden Draft Item",
          slug: "hidden-draft-item",
          pricePaise: "50000",
          status: "DRAFT",
          stockQuantity: 10,
        });

      // Public storefront resolves Store A and hides DRAFT products
      const pubStore = await request(app)
        .get("/api/v1/public/store")
        .set("x-forwarded-host", "coimbatore-textiles.localhost");
      expect(pubStore.status).toBe(200);
      expect(pubStore.body.data.slug).toBe("coimbatore-textiles");

      const pubProducts = await request(app)
        .get("/api/v1/public/products")
        .set("x-forwarded-host", "coimbatore-textiles.localhost");
      expect(pubProducts.status).toBe(200);
      expect(pubProducts.body.data).toHaveLength(1);
      expect(pubProducts.body.data[0].slug).toBe("cotton-veshti-set");

      // Create cart -> add 2 units -> checkout COD
      const cartRes = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", "coimbatore-textiles.localhost");
      expect(cartRes.status).toBe(201);
      const cartId: string = cartRes.body.data.id;

      const added = await request(app)
        .post(`/api/v1/storefront/cart/${cartId}/items`)
        .set("x-forwarded-host", "coimbatore-textiles.localhost")
        .send({ variantId, quantity: 2 });
      expect(added.status).toBe(200);
      expect(added.body.data.subtotalPaise).toBe("179800");

      // Reject adding beyond stock (5 available)
      const oversell = await request(app)
        .post(`/api/v1/storefront/cart/${cartId}/items`)
        .set("x-forwarded-host", "coimbatore-textiles.localhost")
        .send({ variantId, quantity: 4 });
      expect(oversell.status).toBe(409);
      expect(oversell.body.error.code).toBe("INSUFFICIENT_STOCK");

      const checkoutRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", "coimbatore-textiles.localhost")
        .set("Idempotency-Key", "sf-orders-cod-key-0001")
        .send({
          cartId,
          customerName: "Arun Kumar",
          customerPhone: "+919876543210",
          customerEmail: "arun@example.com",
          shippingAddressLine1: "18 RS Puram Main Road",
          shippingCity: "Coimbatore",
          shippingState: "Tamil Nadu",
          shippingPostalCode: "641002",
          paymentMethod: "COD",
        });
      expect(checkoutRes.status).toBe(201);
      expect(checkoutRes.body.data.order.status).toBe("CONFIRMED");
      expect(checkoutRes.body.data.order.totalPaise).toBe("179800");
      expect(checkoutRes.body.data.order.orderNumber).toMatch(/^SLV-/);
      expect(checkoutRes.body.data.payment.provider).toBe("COD");
      expect(checkoutRes.body.data.payment.status).toBe("CREATED");
      const orderId: string = checkoutRes.body.data.order.id;

      // Verify stock decremented from 5 -> 3
      const updatedProduct = await request(app)
        .get("/api/v1/public/products/cotton-veshti-set")
        .set("x-forwarded-host", "coimbatore-textiles.localhost");
      expect(updatedProduct.status).toBe(200);
      expect(updatedProduct.body.data.totalAvailableStock).toBe(3);

      // Owner A sees the order and updates status to PACKED
      const ownerOrders = await request(app)
        .get(`/api/v1/stores/${storeAId}/orders`)
        .set("Authorization", "Bearer token-sf-owner-a");
      expect(ownerOrders.status).toBe(200);
      expect(ownerOrders.body.data).toHaveLength(1);

      const packedRes = await request(app)
        .patch(`/api/v1/stores/${storeAId}/orders/${orderId}/status`)
        .set("Authorization", "Bearer token-sf-owner-a")
        .send({ status: "PACKED", expectedStatus: "CONFIRMED" });
      expect(packedRes.status).toBe(200);
      expect(packedRes.body.data.status).toBe("PACKED");

      // Owner B cannot view Store A's orders (403) and sees 0 orders in Store B
      const crossOrders = await request(app)
        .get(`/api/v1/stores/${storeAId}/orders`)
        .set("Authorization", "Bearer token-sf-owner-b");
      expect(crossOrders.status).toBe(403);

      const storeBOrders = await request(app)
        .get(`/api/v1/stores/${storeBId}/orders`)
        .set("Authorization", "Bearer token-sf-owner-b");
      expect(storeBOrders.status).toBe(200);
      expect(storeBOrders.body.data).toHaveLength(0);
    });
  },
);
