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
  "token-theme-owner": {
    firebaseUid: "fb-uid-theme-owner",
    email: "theme-owner@selvanta.test",
    name: "Theme Owner",
  },
  "token-theme-staff": {
    firebaseUid: "fb-uid-theme-staff",
    email: "theme-staff@selvanta.test",
    name: "Theme Staff",
  },
  "token-theme-outsider": {
    firebaseUid: "fb-uid-theme-outsider",
    email: "theme-outsider@selvanta.test",
    name: "Theme Outsider",
  },
};

describe.skipIf(!hasTestDatabase)("Real PostgreSQL themes and store publishing", () => {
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
    await db.storeDomain.deleteMany();
    await db.storeTheme.deleteMany();
    await db.storeSettings.deleteMany();
    await db.storeMember.deleteMany();
    await db.store.deleteMany();
    await db.user.deleteMany();
  });

  afterAll(async () => {
    await db.storeDomain.deleteMany();
    await db.storeTheme.deleteMany();
    await db.storeSettings.deleteMany();
    await db.storeMember.deleteMany();
    await db.store.deleteMany();
    await db.user.deleteMany();
    await db.$disconnect();
  });

  it("lists seeded themes, updates store theme, publishes/unpublishes, and enforces RBAC", async () => {
    await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-theme-owner")
      .send({ name: "Owner" });
    const staffUser = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-theme-staff")
      .send({ name: "Staff" });
    await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer token-theme-outsider")
      .send({ name: "Outsider" });

    const themesRes = await request(app)
      .get("/api/v1/themes")
      .set("Authorization", "Bearer token-theme-owner");
    expect(themesRes.status).toBe(200);
    expect(themesRes.body.data.length).toBeGreaterThanOrEqual(3);

    const storeRes = await request(app)
      .post("/api/v1/stores")
      .set("Authorization", "Bearer token-theme-owner")
      .send({ name: "Kanchipuram Looms", slug: "kanchipuram-looms" });
    expect(storeRes.status).toBe(201);
    const storeId: string = storeRes.body.data.id;

    await db.storeMember.create({
      data: { storeId, userId: staffUser.body.data.id, role: "STAFF" },
    });

    // Switch theme to tamil-heritage
    const updateTheme = await request(app)
      .patch(`/api/v1/stores/${storeId}/theme`)
      .set("Authorization", "Bearer token-theme-owner")
      .send({
        themeCode: "tamil-heritage",
        heroTitle: "Pure Kanchipuram Silk Sarees",
        announcementText: "Festive free shipping across India",
      });
    expect(updateTheme.status).toBe(200);
    expect(updateTheme.body.data.theme.code).toBe("tamil-heritage");
    expect(updateTheme.body.data.heroTitle).toBe("Pure Kanchipuram Silk Sarees");

    // Publish store -> ACTIVE
    const pubRes = await request(app)
      .post(`/api/v1/stores/${storeId}/publish`)
      .set("Authorization", "Bearer token-theme-owner");
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.status).toBe("ACTIVE");

    // Unpublish -> DRAFT
    const unpubRes = await request(app)
      .post(`/api/v1/stores/${storeId}/unpublish`)
      .set("Authorization", "Bearer token-theme-owner");
    expect(unpubRes.status).toBe(200);
    expect(unpubRes.body.data.status).toBe("DRAFT");

    // STAFF cannot modify theme or publish (403)
    const staffTheme = await request(app)
      .patch(`/api/v1/stores/${storeId}/theme`)
      .set("Authorization", "Bearer token-theme-staff")
      .send({ themeCode: "modern-commerce" });
    expect(staffTheme.status).toBe(403);
    expect(staffTheme.body.error.code).toBe("INSUFFICIENT_STORE_ROLE");

    const staffPub = await request(app)
      .post(`/api/v1/stores/${storeId}/publish`)
      .set("Authorization", "Bearer token-theme-staff");
    expect(staffPub.status).toBe(403);

    // Outsider cannot read or write theme (403)
    const outsiderRead = await request(app)
      .get(`/api/v1/stores/${storeId}/theme`)
      .set("Authorization", "Bearer token-theme-outsider");
    expect(outsiderRead.status).toBe(403);
    expect(outsiderRead.body.error.code).toBe("STORE_ACCESS_DENIED");
  });
});
