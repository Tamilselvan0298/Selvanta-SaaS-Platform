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

const TEST_IDENTITIES: Record<string, VerifiedAuthIdentity> = {
  "token-settings-owner": {
    firebaseUid: "fb-uid-settings-owner",
    email: "settings-owner@selvanta.test",
    name: "Settings Owner",
  },
  "token-settings-admin": {
    firebaseUid: "fb-uid-settings-admin",
    email: "settings-admin@selvanta.test",
    name: "Settings Admin",
  },
  "token-settings-manager": {
    firebaseUid: "fb-uid-settings-manager",
    email: "settings-manager@selvanta.test",
    name: "Settings Manager",
  },
  "token-settings-staff": {
    firebaseUid: "fb-uid-settings-staff",
    email: "settings-staff@selvanta.test",
    name: "Settings Staff",
  },
  "token-settings-outsider": {
    firebaseUid: "fb-uid-settings-outsider",
    email: "settings-outsider@selvanta.test",
    name: "Other Merchant",
  },
};

describe.skipIf(!hasTestDatabase)("Real PostgreSQL store settings and RBAC", () => {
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
        const identity = TEST_IDENTITIES[token];
        if (!identity) {
          throw new Error("Invalid test token");
        }
        return identity;
      },
    });
  });

  beforeEach(async () => {
    await db.storeSettings.deleteMany();
    await db.storeMember.deleteMany();
    await db.store.deleteMany();
    await db.user.deleteMany();
  });

  afterAll(async () => {
    await db.storeSettings.deleteMany();
    await db.storeMember.deleteMany();
    await db.store.deleteMany();
    await db.user.deleteMany();
    await db.$disconnect();
  });

  it("initializes store_settings on store creation, persists updates, and dual-syncs summary fields", async () => {
    await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-settings-owner")
      .send({ name: "Owner" });

    const created = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-settings-owner")
      .send({
        businessName: "Madurai Looms Pvt Ltd",
        name: "Madurai Looms",
        slug: "madurai-looms",
        businessCategory: "Apparel & Textiles",
        contactEmail: "support@madurailooms.in",
        contactPhone: "+919876543210",
      });

    expect(created.status).toBe(201);
    const storeId: string = created.body.data.id;

    // Initial settings row should already exist and inherit onboarding fields
    const initialGet = await request(app)
      .get(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-owner");

    expect(initialGet.status).toBe(200);
    expect(initialGet.body.data.storeId).toBe(storeId);
    expect(initialGet.body.data.legalBusinessName).toBe("Madurai Looms Pvt Ltd");
    expect(initialGet.body.data.businessCategory).toBe("Apparel & Textiles");
    expect(initialGet.body.data.supportEmail).toBe("support@madurailooms.in");
    expect(initialGet.body.data.supportPhone).toBe("+919876543210");
    expect(initialGet.body.data.country).toBe("IN");

    // OWNER updates business info, GSTIN, Indian address, branding, social links; forged storeId/ownerId/role ignored
    const patched = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-owner")
      .send({
        storeId: "99999999-9999-4999-8999-999999999999",
        ownerId: "99999999-9999-4999-8999-999999999999",
        role: "STAFF",
        legalBusinessName: "Madurai Heritage Looms LLP",
        storeDescription: "Authentic Tamil Nadu handloom sarees shipped pan-India.",
        gstin: "33aabcu9603r1zm",
        supportEmail: "care@madurailooms.in",
        supportPhone: "+919840123456",
        whatsappNumber: "+919840123456",
        addressLine1: "42 West Masi Street",
        city: "Madurai",
        state: "Tamil Nadu",
        postalCode: "625001",
        primaryColor: "#7C3AED",
        accentColor: "#A855F7",
        instagramUrl: "https://instagram.com/madurailooms",
      });

    expect(patched.status).toBe(200);
    expect(patched.body.data.storeId).toBe(storeId);
    expect(patched.body.data.legalBusinessName).toBe("Madurai Heritage Looms LLP");
    expect(patched.body.data.gstin).toBe("33AABCU9603R1ZM");
    expect(patched.body.data.postalCode).toBe("625001");
    expect(patched.body.data.primaryColor).toBe("#7C3AED");

    // Verify summary fields dual-synced back to stores table
    const storeAfter = await request(app)
      .get(`/api/v1/stores/${storeId}`)
      .set("Authorization", "Bearer token-settings-owner");

    expect(storeAfter.status).toBe(200);
    expect(storeAfter.body.data.businessName).toBe("Madurai Heritage Looms LLP");
    expect(storeAfter.body.data.contactEmail).toBe("care@madurailooms.in");
    expect(storeAfter.body.data.contactPhone).toBe("+919840123456");

    // Clearing nullable field with null persists cleanly
    const cleared = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-owner")
      .send({ gstin: null, instagramUrl: null });

    expect(cleared.status).toBe(200);
    expect(cleared.body.data.gstin).toBeNull();
    expect(cleared.body.data.instagramUrl).toBeNull();
  });

  it("rejects invalid GSTIN, PIN code, hex color, and javascript: XSS URLs with 400", async () => {
    await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-settings-owner")
      .send({ name: "Owner" });

    const created = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-settings-owner")
      .send({ name: "Validation Store", slug: "validation-store" });
    const storeId: string = created.body.data.id;

    const badGstin = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-owner")
      .send({ gstin: "INVALID-GSTIN" });
    expect(badGstin.status).toBe(400);
    expect(badGstin.body.error.code).toBe("VALIDATION_ERROR");

    const badPin = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-owner")
      .send({ postalCode: "012345" });
    expect(badPin.status).toBe(400);
    expect(badPin.body.error.code).toBe("VALIDATION_ERROR");

    const badHex = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-owner")
      .send({ primaryColor: "purple" });
    expect(badHex.status).toBe(400);
    expect(badHex.body.error.code).toBe("VALIDATION_ERROR");

    const xssUrl = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-owner")
      .send({ logoUrl: "javascript:alert(1)" });
    expect(xssUrl.status).toBe(400);
    expect(xssUrl.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("enforces cross-tenant 403 denial and OWNER/ADMIN vs MANAGER/STAFF role authorization", async () => {
    const ownerRes = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-settings-owner")
      .send({ name: "Owner" });
    const adminRes = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-settings-admin")
      .send({ name: "Admin" });
    const managerRes = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-settings-manager")
      .send({ name: "Manager" });
    const staffRes = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-settings-staff")
      .send({ name: "Staff" });
    await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-settings-outsider")
      .send({ name: "Outsider" });

    expect(ownerRes.status).toBe(201);

    const created = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-settings-owner")
      .send({ name: "Chennai Crafts", slug: "chennai-crafts" });
    const storeId: string = created.body.data.id;

    await db.storeMember.createMany({
      data: [
        { storeId, userId: adminRes.body.data.id, role: "ADMIN" },
        { storeId, userId: managerRes.body.data.id, role: "MANAGER" },
        { storeId, userId: staffRes.body.data.id, role: "STAFF" },
      ],
    });

    // Cross-tenant outsider denied on both GET and PATCH (even with forged headers/body)
    const outsiderGet = await request(app)
      .get(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-outsider")
      .set("x-store-role", "OWNER");
    expect(outsiderGet.status).toBe(403);
    expect(outsiderGet.body.error.code).toBe("STORE_ACCESS_DENIED");

    const outsiderPatch = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-outsider")
      .set("x-store-role", "OWNER")
      .send({ city: "Hijacked", role: "OWNER" });
    expect(outsiderPatch.status).toBe(403);
    expect(outsiderPatch.body.error.code).toBe("STORE_ACCESS_DENIED");

    // ADMIN can GET and PATCH
    const adminPatch = await request(app)
      .patch(`/api/v1/stores/${storeId}/settings`)
      .set("Authorization", "Bearer token-settings-admin")
      .send({ city: "Chennai", state: "Tamil Nadu" });
    expect(adminPatch.status).toBe(200);
    expect(adminPatch.body.data.city).toBe("Chennai");

    // MANAGER and STAFF can GET (200), but PATCH is rejected with 403 INSUFFICIENT_STORE_ROLE
    for (const token of ["token-settings-manager", "token-settings-staff"]) {
      const readRes = await request(app)
        .get(`/api/v1/stores/${storeId}/settings`)
        .set("Authorization", `Bearer ${token}`);
      expect(readRes.status).toBe(200);

      const writeRes = await request(app)
        .patch(`/api/v1/stores/${storeId}/settings`)
        .set("Authorization", `Bearer ${token}`)
        .set("x-store-role", "OWNER")
        .send({ city: "Unauthorized Edit" });
      expect(writeRes.status).toBe(403);
      expect(writeRes.body.error.code).toBe("INSUFFICIENT_STORE_ROLE");
    }
  });
});
