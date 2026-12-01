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
    throw new Error(
      `Refusing to run destructive integration tests against non-test database "${dbName}".`,
    );
  }
  return dbName;
}

const TEST_USERS: Record<string, VerifiedAuthIdentity> = {
  "token-owner-a": {
    firebaseUid: "fb-uid-owner-a",
    email: "owner-a@selvanta.test",
    name: "Ananya Silks Owner",
  },
  "token-owner-b": {
    firebaseUid: "fb-uid-owner-b",
    email: "owner-b@selvanta.test",
    name: "Kovai Crafts Owner",
  },
  "token-staff-c": {
    firebaseUid: "fb-uid-staff-c",
    email: "staff-c@selvanta.test",
    name: "Store Staff Member",
  },
  "token-dup-email": {
    firebaseUid: "fb-uid-dup-email",
    email: "owner-a@selvanta.test",
    name: "Duplicate Email Attempt",
  },
  "token-unsynced": {
    firebaseUid: "fb-uid-unsynced",
    email: "unsynced@selvanta.test",
    name: "Unsynced User",
  },
};

/**
 * Real PostgreSQL integration tests for Sprint 1:
 * - User synchronization & duplicate email protection
 * - Store creation & automatic OWNER membership
 * - Valid owner access
 * - Cross-tenant access rejection (403)
 * - Role-based access enforcement (OWNER/ADMIN vs STAFF)
 *
 * Requires TEST_DATABASE_URL pointing at a migrated PostgreSQL test database (selvanta_test).
 * Never uses a mock database: skips explicitly when TEST_DATABASE_URL is not configured.
 */
describe.skipIf(!hasTestDatabase)("Real PostgreSQL tenant isolation and RBAC", () => {
  let db: PrismaClient;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const dbName = assertSafeTestDatabase(testDatabaseUrl!);
    expect(dbName).toBe("selvanta_test");

    db = new PrismaClient({
      datasources: {
        db: { url: testDatabaseUrl },
      },
    });
    await db.$connect();

    app = createApp({
      db,
      verifyIdToken: async (token) => {
        const identity = TEST_USERS[token];
        if (!identity) {
          throw new Error("Invalid test token");
        }
        return identity;
      },
    });
  });

  beforeEach(async () => {
    await db.storeMember.deleteMany();
    await db.store.deleteMany();
    await db.user.deleteMany();
  });

  afterAll(async () => {
    await db.storeMember.deleteMany();
    await db.store.deleteMany();
    await db.user.deleteMany();
    await db.$disconnect();
  });

  it("syncs Firebase identities into PostgreSQL and blocks duplicate emails", async () => {
    const firstSync = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-owner-a")
      .send({ name: "Ananya", phone: "+919876543210" });

    expect(firstSync.status).toBe(201);
    expect(firstSync.body.data.firebaseUid).toBe("fb-uid-owner-a");
    expect(firstSync.body.data.email).toBe("owner-a@selvanta.test");

    const secondSync = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-owner-a")
      .send({ name: "Ananya Updated" });

    expect(secondSync.status).toBe(200);
    expect(secondSync.body.data.id).toBe(firstSync.body.data.id);
    expect(secondSync.body.data.name).toBe("Ananya Updated");

    const duplicateEmail = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-dup-email")
      .send({ name: "Attacker" });

    expect(duplicateEmail.status).toBe(409);
    expect(duplicateEmail.body.error.code).toBe("EMAIL_ALREADY_IN_USE");
  });

  it("blocks store operations until the user profile is synced in PostgreSQL", async () => {
    const response = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-unsynced")
      .send({ name: "Unsynced Store", slug: "unsynced-store" });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("USER_PROFILE_NOT_SYNCED");
  });

  it("enforces owner membership, store isolation, cross-tenant 403 rejection, and role checks", async () => {
    const ownerASync = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-owner-a")
      .send({ name: "Owner A" });
    const ownerBSync = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-owner-b")
      .send({ name: "Owner B" });
    const staffCSync = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-staff-c")
      .send({ name: "Staff C" });

    expect(ownerASync.status).toBe(201);
    expect(ownerBSync.status).toBe(201);
    expect(staffCSync.status).toBe(201);

    // Owner A creates Store A (forged ownerId/role in payload must be ignored)
    const createStoreA = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-owner-a")
      .send({
        businessName: "Ananya Silks Pvt Ltd",
        name: "Ananya Silks",
        slug: "ananya-silks",
        businessCategory: "Apparel",
        contactEmail: "hello@ananyasilks.in",
        contactPhone: "+919876543210",
        ownerId: ownerBSync.body.data.id,
        role: "STAFF",
      });

    expect(createStoreA.status).toBe(201);
    expect(createStoreA.body.data.ownerId).toBe(ownerASync.body.data.id);
    expect(createStoreA.body.data.role).toBe("OWNER");
    const storeAId: string = createStoreA.body.data.id;

    // Duplicate slug rejected with 409
    const duplicateSlug = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-owner-b")
      .send({ name: "Duplicate Store", slug: "ananya-silks" });
    expect(duplicateSlug.status).toBe(409);
    expect(duplicateSlug.body.error.code).toBe("STORE_SLUG_TAKEN");

    // Owner B creates Store B
    const createStoreB = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-owner-b")
      .send({ name: "Kovai Crafts", slug: "kovai-crafts" });
    expect(createStoreB.status).toBe(201);
    const storeBId: string = createStoreB.body.data.id;

    // Each merchant only sees their own stores in GET /api/v1/stores
    const ownerAList = await request(app)
      .get("/api/v1/stores")
      .set("Authorization", "Bearer token-owner-a");
    expect(ownerAList.status).toBe(200);
    expect(ownerAList.body.data).toHaveLength(1);
    expect(ownerAList.body.data[0].id).toBe(storeAId);

    const ownerBList = await request(app)
      .get("/api/v1/stores")
      .set("Authorization", "Bearer token-owner-b");
    expect(ownerBList.status).toBe(200);
    expect(ownerBList.body.data).toHaveLength(1);
    expect(ownerBList.body.data[0].id).toBe(storeBId);

    // Valid owner access to Store A succeeds
    const ownerAGet = await request(app)
      .get(`/api/v1/stores/${storeAId}`)
      .set("Authorization", "Bearer token-owner-a");
    expect(ownerAGet.status).toBe(200);
    expect(ownerAGet.body.data.id).toBe(storeAId);
    expect(ownerAGet.body.data.role).toBe("OWNER");

    const ownerAPatch = await request(app)
      .patch(`/api/v1/stores/${storeAId}`)
      .set("Authorization", "Bearer token-owner-a")
      .send({ name: "Ananya Handloom Silks" });
    expect(ownerAPatch.status).toBe(200);
    expect(ownerAPatch.body.data.name).toBe("Ananya Handloom Silks");

    // Cross-tenant access: Owner B MUST be denied access to Store A even with forged headers/body
    const crossTenantRead = await request(app)
      .get(`/api/v1/stores/${storeAId}`)
      .set("Authorization", "Bearer token-owner-b")
      .set("x-store-role", "OWNER");
    expect(crossTenantRead.status).toBe(403);
    expect(crossTenantRead.body.error.code).toBe("STORE_ACCESS_DENIED");

    const crossTenantPatch = await request(app)
      .patch(`/api/v1/stores/${storeAId}`)
      .set("Authorization", "Bearer token-owner-b")
      .set("x-store-role", "OWNER")
      .send({ name: "Hijacked Store", role: "OWNER" });
    expect(crossTenantPatch.status).toBe(403);
    expect(crossTenantPatch.body.error.code).toBe("STORE_ACCESS_DENIED");

    // Role enforcement: STAFF member can read Store A, but cannot PATCH Store A
    await db.storeMember.create({
      data: {
        storeId: storeAId,
        userId: staffCSync.body.data.id,
        role: "STAFF",
      },
    });

    const staffRead = await request(app)
      .get(`/api/v1/stores/${storeAId}`)
      .set("Authorization", "Bearer token-staff-c");
    expect(staffRead.status).toBe(200);
    expect(staffRead.body.data.role).toBe("STAFF");

    const staffPatch = await request(app)
      .patch(`/api/v1/stores/${storeAId}`)
      .set("Authorization", "Bearer token-staff-c")
      .set("x-store-role", "OWNER")
      .send({ name: "Unauthorized Staff Edit" });
    expect(staffPatch.status).toBe(403);
    expect(staffPatch.body.error.code).toBe("INSUFFICIENT_STORE_ROLE");

    // Malformed store UUID returns 400
    const badId = await request(app)
      .get("/api/v1/stores/not-a-uuid")
      .set("Authorization", "Bearer token-owner-a");
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe("INVALID_STORE_ID");

    // Permissions endpoint reflects server-verified PostgreSQL roles
    const ownerPerms = await request(app)
      .get("/api/v1/auth/permissions")
      .set("Authorization", "Bearer token-owner-a");
    expect(ownerPerms.status).toBe(200);
    expect(ownerPerms.body.data[0].role).toBe("OWNER");
    expect(ownerPerms.body.data[0].permissions).toContain("store:update");

    const staffPerms = await request(app)
      .get("/api/v1/auth/permissions")
      .set("Authorization", "Bearer token-staff-c");
    expect(staffPerms.status).toBe(200);
    expect(staffPerms.body.data[0].role).toBe("STAFF");
    expect(staffPerms.body.data[0].permissions).not.toContain("store:update");
  });
});
