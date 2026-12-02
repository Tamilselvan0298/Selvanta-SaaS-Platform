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
  "token-cat-owner-a": {
    firebaseUid: "fb-uid-cat-owner-a",
    email: "cat-owner-a@selvanta.test",
    name: "Catalog Owner A",
  },
  "token-cat-owner-b": {
    firebaseUid: "fb-uid-cat-owner-b",
    email: "cat-owner-b@selvanta.test",
    name: "Catalog Owner B",
  },
  "token-cat-staff": {
    firebaseUid: "fb-uid-cat-staff",
    email: "cat-staff@selvanta.test",
    name: "Catalog Staff",
  },
};

describe.skipIf(!hasTestDatabase)("Real PostgreSQL catalog and inventory", () => {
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

  it("manages categories, products (BigInt paise + inventory), and blocks cross-tenant access", async () => {
    await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-cat-owner-a")
      .send({ name: "Owner A" });
    await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-cat-owner-b")
      .send({ name: "Owner B" });
    const staff = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-cat-staff")
      .send({ name: "Staff" });

    const storeA = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-cat-owner-a")
      .send({ name: "Store A", slug: "store-a-cat" });
    const storeB = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-cat-owner-b")
      .send({ name: "Store B", slug: "store-b-cat" });

    const storeAId: string = storeA.body.data.id;
    const storeBId: string = storeB.body.data.id;

    await db.storeMember.create({
      data: { storeId: storeAId, userId: staff.body.data.id, role: "STAFF" },
    });

    const catA = await request(app)
      .post(`/api/v1/stores/${storeAId}/categories`)
      .set("Authorization", "Bearer token-cat-owner-a")
      .send({ name: "Sarees", slug: "sarees" });
    expect(catA.status).toBe(201);

    const catB = await request(app)
      .post(`/api/v1/stores/${storeBId}/categories`)
      .set("Authorization", "Bearer token-cat-owner-b")
      .send({ name: "Other Cat", slug: "other-cat" });
    expect(catB.status).toBe(201);

    // Cross-tenant categoryId injection into Store A product must be rejected (400)
    const injected = await request(app)
      .post(`/api/v1/stores/${storeAId}/products`)
      .set("Authorization", "Bearer token-cat-owner-a")
      .send({
        categoryId: catB.body.data.id,
        name: "Injected Cat Product",
        slug: "injected-cat-product",
        pricePaise: "149900",
        stockQuantity: 5,
      });
    expect(injected.status).toBe(400);
    expect(injected.body.error.code).toBe("INVALID_CATEGORY");

    // Valid product creation with BigInt paise & stock
    const prodA = await request(app)
      .post(`/api/v1/stores/${storeAId}/products`)
      .set("Authorization", "Bearer token-cat-owner-a")
      .send({
        categoryId: catA.body.data.id,
        name: "Kanchipuram Silk",
        slug: "kanchipuram-silk",
        pricePaise: "499900",
        salePricePaise: "449900",
        status: "ACTIVE",
        stockQuantity: 12,
        imageUrl: "https://example.com/saree.jpg",
      });
    expect(prodA.status).toBe(201);
    expect(prodA.body.data.pricePaise).toBe("499900");
    expect(prodA.body.data.salePricePaise).toBe("449900");
    expect(prodA.body.data.totalAvailableStock).toBe(12);
    expect(prodA.body.data.variants).toHaveLength(1);
    expect(prodA.body.data.images).toHaveLength(1);

    // Owner B cannot read or mutate Store A products (403)
    const crossRead = await request(app)
      .get(`/api/v1/stores/${storeAId}/products`)
      .set("Authorization", "Bearer token-cat-owner-b");
    expect(crossRead.status).toBe(403);

    // STAFF can read products (200) but cannot create (403)
    const staffRead = await request(app)
      .get(`/api/v1/stores/${storeAId}/products`)
      .set("Authorization", "Bearer token-cat-staff");
    expect(staffRead.status).toBe(200);
    expect(staffRead.body.data).toHaveLength(1);

    const staffWrite = await request(app)
      .post(`/api/v1/stores/${storeAId}/products`)
      .set("Authorization", "Bearer token-cat-staff")
      .send({ name: "Blocked", slug: "blocked", pricePaise: "10000" });
    expect(staffWrite.status).toBe(403);
    expect(staffWrite.body.error.code).toBe("INSUFFICIENT_STORE_ROLE");

    // Archive product
    const archived = await request(app)
      .delete(`/api/v1/stores/${storeAId}/products/${prodA.body.data.id}`)
      .set("Authorization", "Bearer token-cat-owner-a");
    expect(archived.status).toBe(200);
    expect(archived.body.data.status).toBe("ARCHIVED");
  });
});
