import "dotenv/config";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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

// Valid 1x1 transparent PNG
const VALID_PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex",
);

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-up-owner": {
    firebaseUid: "fb-uid-up-owner",
    email: "up-owner@selvanta.test",
    name: "Upload Owner",
  },
  "token-up-other": {
    firebaseUid: "fb-uid-up-other",
    email: "up-other@selvanta.test",
    name: "Other Tenant",
  },
};

describe.skipIf(!hasTestDatabase)(
  "Real PostgreSQL tenant media upload security and serving",
  () => {
    let db: PrismaClient;
    let app: ReturnType<typeof createApp>;
    let tempUploadsDir: string;

    beforeAll(async () => {
      expect(assertSafeTestDatabase(testDatabaseUrl!)).toBe("selvanta_test");
      tempUploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), "selvanta-uploads-test-"));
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
          uploadsRootDir: tempUploadsDir,
        },
      });
    });

    beforeEach(async () => {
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
      await fs.rm(tempUploadsDir, { recursive: true, force: true });
    });

    it("enforces tenant RBAC, rejects disguised SVG payloads by magic bytes, and serves verified uploaded photos", async () => {
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-up-owner")
        .send({ name: "Upload Owner" });
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-up-other")
        .send({ name: "Other Tenant" });

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-up-owner")
        .send({ name: "Madurai Silks", slug: "madurai-silks" });
      const storeId: string = storeRes.body.data.id;

      // Cross-tenant upload must be rejected (403)
      const crossTenantRes = await request(app)
        .post(`/api/v1/stores/${storeId}/uploads`)
        .set("Authorization", "Bearer token-up-other")
        .set("Content-Type", "image/png")
        .send(VALID_PNG_BYTES);
      expect(crossTenantRes.status).toBe(403);

      // Disguised SVG XSS payload pretending to be PNG must be rejected (400 INVALID_IMAGE)
      const fakePngSvg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      );
      const xssRes = await request(app)
        .post(`/api/v1/stores/${storeId}/uploads`)
        .set("Authorization", "Bearer token-up-owner")
        .set("Content-Type", "image/png")
        .set("x-upload-purpose", "logo")
        .send(fakePngSvg);
      expect(xssRes.status).toBe(400);
      expect(xssRes.body.error.code).toBe("INVALID_IMAGE");

      // Valid PNG upload succeeds and serves over /uploads with CORP cross-origin
      const uploadRes = await request(app)
        .post(`/api/v1/stores/${storeId}/uploads`)
        .set("Authorization", "Bearer token-up-owner")
        .set("Content-Type", "image/png")
        .set("x-upload-purpose", "logo")
        .send(VALID_PNG_BYTES);

      expect(uploadRes.status).toBe(201);
      expect(uploadRes.body.data.contentType).toBe("image/png");
      expect(uploadRes.body.data.purpose).toBe("logo");
      expect(uploadRes.body.data.url).toContain(`/uploads/${storeId}/logo-`);

      const assetPath = new URL(uploadRes.body.data.url as string).pathname;
      const served = await request(app).get(assetPath);
      expect(served.status).toBe(200);
      expect(served.headers["content-type"]).toContain("image/png");
      expect(served.headers["cross-origin-resource-policy"]).toBe("cross-origin");
      expect(served.headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.compare(served.body as Buffer, VALID_PNG_BYTES)).toBe(0);
    });
  },
);
