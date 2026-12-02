import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { validateRuntimeEnvironment } from "../src/config/env.js";
import { redactSensitiveString } from "../src/config/logger.js";
import {
  createMediaStorageAdapter,
  GcsMediaStorageAdapter,
  type GcsBucketLike,
} from "../src/integrations/storage/index.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";
import {
  RedisRateLimitStore,
  type RedisLikeClient,
} from "../src/middleware/redis-rate-limit-store.js";
import {
  claimPendingOutboxEvents,
  enqueueOutboxEvent,
  markOutboxEventFailed,
  markOutboxEventProcessed,
  processPendingOutboxEvents,
  requeueDeadLetterOutboxEvent,
} from "../src/modules/outbox/outbox.service.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

function createInMemoryGcsBucket(): {
  bucket: GcsBucketLike;
  objects: Map<string, { data: Buffer; contentType?: string }>;
} {
  const objects = new Map<string, { data: Buffer; contentType?: string }>();
  const bucket: GcsBucketLike = {
    file(objectKey: string) {
      return {
        async save(data: Buffer, options) {
          objects.set(objectKey, { data: Buffer.from(data), contentType: options?.contentType });
        },
        async download() {
          const item = objects.get(objectKey);
          if (!item) throw new Error("No such object");
          return [Buffer.from(item.data)];
        },
        async exists() {
          return [objects.has(objectKey)];
        },
        async delete() {
          objects.delete(objectKey);
        },
        async getSignedUrl(config) {
          return [
            `https://storage.googleapis.com/selvanta-test-bucket/${objectKey}?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Expires=${Math.floor((config.expires - Date.now()) / 1000)}`,
          ];
        },
      };
    },
  };
  return { bucket, objects };
}

function createMockRedisClient(options: { fail?: boolean } = {}): RedisLikeClient {
  const counts = new Map<string, { count: number; expiresAt: number }>();
  return {
    async eval(_script, _numkeys, key, windowMsStr) {
      if (options.fail) {
        throw new Error("ECONNREFUSED Redis Memorystore unreachable");
      }
      const now = Date.now();
      const windowMs = Number(windowMsStr);
      const current = counts.get(key);
      if (!current || current.expiresAt <= now) {
        counts.set(key, { count: 1, expiresAt: now + windowMs });
        return [1, windowMs];
      }
      current.count += 1;
      return [current.count, Math.max(0, current.expiresAt - now)];
    },
    async ping() {
      if (options.fail) throw new Error("Redis ping failed");
      return "PONG";
    },
    async quit() {
      return "OK";
    },
  };
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-p2-owner-a": {
    firebaseUid: "fb-uid-p2-owner-a",
    email: "owner-a@phase2.test",
    emailVerified: true,
    name: "Phase 2 Owner A",
  },
  "token-p2-owner-b": {
    firebaseUid: "fb-uid-p2-owner-b",
    email: "owner-b@phase2.test",
    emailVerified: true,
    name: "Phase 2 Owner B",
  },
};

async function cleanTestDb(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `TRUNCATE TABLE "outbox_events", "admin_audit_logs", "payment_reconciliation_logs", "payment_reconciliation_attestations", "payment_reconciliation_evidence_files", "payment_refunds", "payments", "payment_webhooks" CASCADE`,
  );
  await db.checkoutIdempotencyKey.deleteMany();
  await db.$transaction([
    db.inventoryReservation.deleteMany(),
    db.inventory.updateMany({ data: { reserved: 0 } }),
  ]);
  await db.subscriptionCheckout.deleteMany();
  await db.subscription.deleteMany();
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

describe("Phase 2A: Strict Production Environment Validation & Log Redaction", () => {
  const validProductionEnv: Record<string, string> = {
    NODE_ENV: "production",
    PORT: "8080",
    DATABASE_URL:
      "postgresql://selvanta_app:Str0ngSecr3tValue@localhost/selvanta_prod?host=/cloudsql/selvanta-prod:asia-south1:pg-main&connection_limit=10",
    FIREBASE_PROJECT_ID: "selvanta-prod-proj",
    MEDIA_STORAGE_DRIVER: "gcs",
    GOOGLE_CLOUD_STORAGE_BUCKET: "selvanta-prod-media",
    RAZORPAY_KEY_ID: "rzp_live_ProductionKey123",
    RAZORPAY_KEY_SECRET: "live_secret_value_abc",
    RAZORPAY_WEBHOOK_SECRET: "whsec_live_value_xyz",
    APP_URL: "https://selvanta.in",
    MERCHANT_APP_URL: "https://merchant.selvanta.in",
    ADMIN_APP_URL: "https://admin.selvanta.in",
    STOREFRONT_URL: "https://storefront.selvanta.in",
    PLATFORM_ADMIN_EMAILS: "founder@selvanta.in",
    TRUST_PROXY_HOPS: "1",
    RATE_LIMIT_STORE: "redis",
    REDIS_URL: "rediss://default:Red1sStr0ng@10.10.0.5:6379",
    INTERNAL_JOBS_OIDC_AUDIENCE: "https://api.selvanta.in",
    INTERNAL_JOBS_SERVICE_ACCOUNT_EMAIL:
      "selvanta-scheduler@selvanta-prod-proj.iam.gserviceaccount.com",
    ENABLE_IN_PROCESS_SWEEPER: "false",
  };

  it("accepts a complete, hardened production configuration with Cloud SQL Unix socket", () => {
    const res = validateRuntimeEnvironment(validProductionEnv);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it("rejects missing secrets, dev defaults, test Razorpay keys, local storage, memory rate-limiting, and proxy=0 in production", () => {
    const res = validateRuntimeEnvironment({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://postgres:postgres_dev_only@localhost:5432/selvanta_dev",
      FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
      MEDIA_STORAGE_DRIVER: "local",
      RAZORPAY_KEY_ID: "rzp_test_WrongModeInProd",
      TRUST_PROXY_HOPS: "0",
      RATE_LIMIT_STORE: "memory",
      ENABLE_IN_PROCESS_SWEEPER: "true",
    });

    expect(res.valid).toBe(false);
    const joined = res.errors.join("\n");
    expect(joined).toMatch(/DATABASE_URL cannot point to localhost/i);
    expect(joined).toMatch(/Secret Manager password/i);
    expect(joined).toMatch(/FIREBASE_AUTH_EMULATOR_HOST/i);
    expect(joined).toMatch(/FIREBASE_PROJECT_ID is required/i);
    expect(joined).toMatch(/rzp_live_\*/i);
    expect(joined).toMatch(/MEDIA_STORAGE_DRIVER must be "gcs"/i);
    expect(joined).toMatch(/TRUST_PROXY_HOPS must be >= 1/i);
    expect(joined).toMatch(/PLATFORM_ADMIN_EMAILS/i);
    expect(joined).toMatch(/RATE_LIMIT_STORE must be "redis"/i);
    expect(joined).toMatch(/INTERNAL_JOBS/i);
    expect(joined).toMatch(/ENABLE_IN_PROCESS_SWEEPER must be false/i);
  });

  it("rejects live Razorpay keys in staging environment", () => {
    const res = validateRuntimeEnvironment({
      ...validProductionEnv,
      NODE_ENV: "staging",
      RAZORPAY_KEY_ID: "rzp_live_ForbiddenInStaging",
    });
    expect(res.valid).toBe(false);
    expect(res.errors.join("\n")).toMatch(/rzp_test_\*.*staging/i);
  });

  it("scrubs database passwords, Redis credentials, Bearer tokens, and PEM keys from log text", () => {
    const raw =
      "Failed connecting to postgresql://selvanta_app:SuperSecret99@10.0.0.1:5432/db and rediss://user:MyRedisPass@10.0.0.2:6379 with Bearer eyJhbGciOiJSUzI1NiJ9.payload.sig and -----BEGIN PRIVATE KEY-----\nABC123\n-----END PRIVATE KEY-----";
    const redacted = redactSensitiveString(raw);
    expect(redacted).not.toContain("SuperSecret99");
    expect(redacted).not.toContain("MyRedisPass");
    expect(redacted).not.toContain("eyJhbGciOiJSUzI1NiJ9");
    expect(redacted).not.toContain("ABC123");
    expect(redacted).toContain("[REDACTED]");
    expect(redacted).toContain("[REDACTED_PRIVATE_KEY]");
  });
});

describe.skipIf(!hasTestDatabase)(
  "Phase 2C–2I: GCS Storage, Readiness, Internal Jobs, Outbox, Redis Rate Limit & Tenant CORS (Real PostgreSQL)",
  () => {
    let db: PrismaClient;

    beforeAll(async () => {
      assertSafeTestDatabase(testDatabaseUrl!);
      db = new PrismaClient({
        datasources: { db: { url: testDatabaseUrl } },
      });
      await db.$connect();
    });

    beforeEach(async () => {
      await cleanTestDb(db);
    });

    afterAll(async () => {
      await cleanTestDb(db);
      await db.$disconnect();
    });

    it("2C: uploads, validates MIME/extension/traversal, serves V4 signed URLs, and deletes media via GcsMediaStorageAdapter", async () => {
      expect(() => createMediaStorageAdapter({ nodeEnv: "production", driver: "local" })).toThrow(
        /Local filesystem media storage is forbidden in production/i,
      );

      const { bucket, objects } = createInMemoryGcsBucket();
      const gcsAdapter = new GcsMediaStorageAdapter({
        bucketName: "selvanta-test-bucket",
        bucket,
        signedUrlTtlSeconds: 600,
      });

      const app = createApp({
        db,
        verifyIdToken: async (token) => {
          const user = USERS[token];
          if (!user) throw new Error("Invalid token");
          return user;
        },
        paymentOptions: {
          mediaStorage: gcsAdapter,
        },
      });

      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-p2-owner-a")
        .send({ name: "Owner A" });
      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-p2-owner-b")
        .send({ name: "Owner B" });

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-p2-owner-a")
        .send({ businessName: "GCS Silks", name: "GCS Silks", slug: "gcs-silks" })
        .expect(201);
      const storeId: string = storeRes.body.data.id;

      // Rejects spoofed Content-Type (claims image/jpeg for PNG magic bytes)
      const spoofedMime = await request(app)
        .post(`/api/v1/stores/${storeId}/uploads`)
        .set("Authorization", "Bearer token-p2-owner-a")
        .set("Content-Type", "image/jpeg")
        .send(VALID_PNG_BYTES);
      expect(spoofedMime.status).toBe(400);
      expect(spoofedMime.body.error.code).toBe("MIME_TYPE_MISMATCH");

      // Rejects mismatched file extension
      const badExt = await request(app)
        .post(`/api/v1/stores/${storeId}/uploads`)
        .set("Authorization", "Bearer token-p2-owner-a")
        .set("Content-Type", "image/png")
        .set("x-upload-filename", "hero.jpg")
        .send(VALID_PNG_BYTES);
      expect(badExt.status).toBe(400);
      expect(badExt.body.error.code).toBe("INVALID_FILE_EXTENSION");

      // Rejects path traversal in filename
      const traversal = await request(app)
        .post(`/api/v1/stores/${storeId}/uploads`)
        .set("Authorization", "Bearer token-p2-owner-a")
        .set("Content-Type", "image/png")
        .set("x-upload-filename", "../../etc/passwd.png")
        .send(VALID_PNG_BYTES);
      expect(traversal.status).toBe(400);
      expect(traversal.body.error.code).toBe("INVALID_FILENAME");

      // Valid PNG upload stores privately in GCS and returns non-expiring /api/v1/media URL
      const uploaded = await request(app)
        .post(`/api/v1/stores/${storeId}/uploads`)
        .set("Authorization", "Bearer token-p2-owner-a")
        .set("Content-Type", "image/png")
        .set("x-upload-purpose", "banner")
        .set("x-upload-filename", "hero-banner.png")
        .send(VALID_PNG_BYTES)
        .expect(201);

      const filename: string = uploaded.body.data.filename;
      expect(uploaded.body.data.url).toContain(`/api/v1/media/${storeId}/${filename}`);
      expect(objects.has(`stores/${storeId}/${filename}`)).toBe(true);

      // GET /api/v1/media/:storeId/:filename issues 302 redirect to V4 signed URL
      const mediaGet = await request(app).get(`/api/v1/media/${storeId}/${filename}`).expect(302);
      expect(mediaGet.headers.location).toContain("X-Goog-Algorithm=GOOG4-RSA-SHA256");
      expect(mediaGet.headers["x-content-type-options"]).toBe("nosniff");
      expect(mediaGet.headers["cross-origin-resource-policy"]).toBe("cross-origin");

      // Cross-tenant delete is forbidden (403)
      await request(app)
        .delete(`/api/v1/stores/${storeId}/uploads/${filename}`)
        .set("Authorization", "Bearer token-p2-owner-b")
        .expect(403);

      // Owner delete removes object from GCS; subsequent GET returns 404
      await request(app)
        .delete(`/api/v1/stores/${storeId}/uploads/${filename}`)
        .set("Authorization", "Bearer token-p2-owner-a")
        .expect(200);
      expect(objects.has(`stores/${storeId}/${filename}`)).toBe(false);
      await request(app).get(`/api/v1/media/${storeId}/${filename}`).expect(404);
    });

    it("2D & 2G: enforces /ready checks (healthy, draining, broken Redis) and fail-closed distributed Redis rate limiting", async () => {
      let draining = false;
      const sharedRedisClient = createMockRedisClient();
      const sharedStore = new RedisRateLimitStore({ client: sharedRedisClient });

      // Simulate two Cloud Run instances sharing one Redis store
      const instance1 = createApp({
        db,
        enableRateLimit: true,
        failClosedRateLimit: true,
        rateLimitStore: sharedStore,
        isDraining: () => draining,
      });
      const instance2 = createApp({
        db,
        enableRateLimit: true,
        failClosedRateLimit: true,
        rateLimitStore: sharedStore,
      });

      // /health & /ready healthy
      await request(instance1).get("/health").expect(200);
      const readyOk = await request(instance1).get("/ready").expect(200);
      expect(readyOk.body.status).toBe("ready");
      expect(readyOk.body.checks).toEqual({ database: "ok", rateLimitStore: "ok" });

      // /ready returns 503 when draining on SIGTERM
      draining = true;
      const readyDraining = await request(instance1).get("/ready").expect(503);
      expect(readyDraining.body.status).toBe("draining");
      draining = false;

      // Shared limit across two Cloud Run instances on /api/v1/storefront/contact (limit = 10 per 15m)
      for (let i = 0; i < 6; i++) {
        await request(instance1).post("/api/v1/storefront/contact").send({});
      }
      for (let i = 0; i < 4; i++) {
        await request(instance2).post("/api/v1/storefront/contact").send({});
      }
      // 11th request hits instance 1 and MUST be rate-limited (429) because Redis counter is shared!
      const limited = await request(instance1).post("/api/v1/storefront/contact").send({});
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe("RATE_LIMIT_EXCEEDED");

      // Fail-closed production check: broken Redis returns 503 RATE_LIMIT_BACKEND_UNAVAILABLE and /ready = 503
      const brokenRedisStore = new RedisRateLimitStore({
        client: createMockRedisClient({ fail: true }),
      });
      const prodAppWithBrokenRedis = createApp({
        db,
        enableRateLimit: true,
        failClosedRateLimit: true,
        rateLimitStore: brokenRedisStore,
      });
      const notReady = await request(prodAppWithBrokenRedis).get("/ready").expect(503);
      expect(notReady.body.checks.rateLimitStore).toBe("error");

      const failClosedRes = await request(prodAppWithBrokenRedis).get("/api/v1/public/plans");
      expect(failClosedRes.status).toBe(503);
      expect(failClosedRes.body.error.code).toBe("RATE_LIMIT_BACKEND_UNAVAILABLE");
    });

    it("2E & 2F: authenticates internal jobs (shared token + OIDC), expires reservations safely, and processes fenced/deduped/dead-lettered outbox events", async () => {
      const JOB_TOKEN = "internal-job-secret-token-phase2-32chars-minimum";
      const OIDC_AUD = "https://api.staging.selvanta.in";
      const OIDC_SA = "selvanta-scheduler@staging.iam.gserviceaccount.com";

      const delivered: Array<{ to: string; subject: string }> = [];
      let failEmail = false;

      const app = createApp({
        db,
        verifyIdToken: async (token) => {
          const user = USERS[token];
          if (!user) throw new Error("Invalid token");
          return user;
        },
        paymentOptions: {
          internalJobsOptions: {
            authToken: JOB_TOKEN,
            oidcAudience: OIDC_AUD,
            oidcServiceAccountEmail: OIDC_SA,
            oidcVerifier: {
              async verifyIdToken(token, audience) {
                if (token === "valid-scheduler-jwt" && audience === OIDC_AUD) {
                  return { email: OIDC_SA, emailVerified: true };
                }
                if (token === "wrong-sa-jwt") {
                  return { email: "attacker@other.iam.gserviceaccount.com", emailVerified: true };
                }
                throw new Error("Invalid JWT");
              },
            },
            emailSender: async (msg) => {
              if (failEmail) {
                throw new Error("Simulated SMTP transient outage");
              }
              delivered.push({ to: msg.to, subject: msg.subject });
              return { sent: true, provider: "smtp" };
            },
          },
        },
      });

      // Unauthorized / invalid token / wrong OIDC service account are rejected
      await request(app).post("/api/v1/internal/jobs/expire-reservations").expect(401);
      await request(app)
        .post("/api/v1/internal/jobs/expire-reservations")
        .set("x-internal-job-token", "wrong-token")
        .expect(401);
      await request(app)
        .post("/api/v1/internal/jobs/expire-reservations")
        .set("Authorization", "Bearer wrong-sa-jwt")
        .expect(403);

      // Valid OIDC invocation runs expire-reservations cleanly and concurrently
      const [job1, job2] = await Promise.all([
        request(app)
          .post("/api/v1/internal/jobs/expire-reservations")
          .set("Authorization", "Bearer valid-scheduler-jwt")
          .send({ limit: 25 }),
        request(app)
          .post("/api/v1/internal/jobs/expire-reservations")
          .set("x-internal-job-token", JOB_TOKEN)
          .send({ limit: 25 }),
      ]);
      expect(job1.status).toBe(200);
      expect(job2.status).toBe(200);

      // 2F-1: Deduplication — duplicate enqueue with same dedupeKey creates only 1 outbox row
      const eq1 = await enqueueOutboxEvent(db, {
        eventType: "TRANSACTIONAL_EMAIL",
        dedupeKey: "phase2-welcome-dedupe-001",
        maxAttempts: 2,
        payload: {
          to: "merchant@phase2.test",
          subject: "Welcome to SELVANTA",
          text: "Welcome",
          html: "<p>Welcome</p>",
        },
      });
      const eq2 = await enqueueOutboxEvent(db, {
        eventType: "TRANSACTIONAL_EMAIL",
        dedupeKey: "phase2-welcome-dedupe-001",
        maxAttempts: 2,
        payload: {
          to: "merchant@phase2.test",
          subject: "Welcome to SELVANTA",
          text: "Welcome",
          html: "<p>Welcome</p>",
        },
      });
      expect(eq1.enqueued).toBe(true);
      expect(eq2.enqueued).toBe(false);

      // 2F-2: Worker fencing — Worker 1 claims, lease expires, Worker 2 reclaims & completes;
      //       Worker 1's stale completion/failure call is rejected and preserves PROCESSED!
      const claim1 = await claimPendingOutboxEvents(db, { eventId: eq1.id!, leaseMs: 5_000 });
      expect(claim1).toHaveLength(1);
      const staleToken = claim1[0]!.claim_token;

      // Expire lease so Worker 2 legitimately reclaims with a fresh claim_token
      await db.$executeRaw`
        UPDATE "outbox_events"
        SET "locked_until" = (NOW() AT TIME ZONE 'UTC') - INTERVAL '30 seconds'
        WHERE "id" = ${eq1.id!}::uuid
      `;
      const claim2 = await claimPendingOutboxEvents(db, { eventId: eq1.id!, leaseMs: 30_000 });
      expect(claim2).toHaveLength(1);
      expect(claim2[0]!.claim_token).not.toBe(staleToken);

      expect(await markOutboxEventProcessed(db, eq1.id!, claim2[0]!.claim_token)).toBe(true);
      // Stale worker cannot overwrite PROCESSED back to PENDING/DEAD_LETTER!
      const staleFail = await markOutboxEventFailed(db, {
        id: eq1.id!,
        claimToken: staleToken,
        attempts: 1,
        maxAttempts: 2,
        errorMessage: "Stale worker late error",
      });
      expect(staleFail.updated).toBe(false);
      const rowAfterStale = await db.outboxEvent.findUniqueOrThrow({ where: { id: eq1.id! } });
      expect(rowAfterStale.status).toBe("PROCESSED");
      expect(rowAfterStale.lastError).toBeNull();

      // 2F-3: Retry backoff -> DEAD_LETTER -> manual requeue -> delivery via internal job endpoint!
      const dlq = await enqueueOutboxEvent(db, {
        eventType: "TRANSACTIONAL_EMAIL",
        dedupeKey: "phase2-dlq-test-001",
        maxAttempts: 2,
        payload: {
          to: "dlq@phase2.test",
          subject: "Order #1001 Confirmed",
          text: "Confirmed",
          html: "<p>Confirmed</p>",
        },
      });
      failEmail = true;

      // Attempt 1 fails -> PENDING with future next_attempt_at backoff
      const pass1 = await processPendingOutboxEvents(db, {
        eventId: dlq.id!,
        baseBackoffMs: 5_000,
        emailSender: async () => {
          throw new Error("SMTP timeout 1");
        },
      });
      expect(pass1.retried).toBe(1);
      const afterRetry1 = await db.outboxEvent.findUniqueOrThrow({ where: { id: dlq.id! } });
      expect(afterRetry1.status).toBe("PENDING");
      expect(afterRetry1.attempts).toBe(1);
      expect(afterRetry1.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() - 500);

      // Advance next_attempt_at to simulate backoff elapsed; Attempt 2 fails -> DEAD_LETTER!
      await db.$executeRaw`
        UPDATE "outbox_events"
        SET "next_attempt_at" = (NOW() AT TIME ZONE 'UTC') - INTERVAL '5 seconds'
        WHERE "id" = ${dlq.id!}::uuid
      `;
      const pass2 = await processPendingOutboxEvents(db, {
        eventId: dlq.id!,
        emailSender: async () => {
          throw new Error("SMTP timeout 2");
        },
      });
      expect(pass2.deadLettered).toBe(1);
      const afterDlq = await db.outboxEvent.findUniqueOrThrow({ where: { id: dlq.id! } });
      expect(afterDlq.status).toBe("DEAD_LETTER");
      expect(afterDlq.deadLetteredAt).not.toBeNull();
      expect(afterDlq.lastError).toContain("SMTP timeout 2");

      // Requeue DEAD_LETTER and process cleanly via authenticated POST /api/v1/internal/jobs/process-outbox
      failEmail = false;
      expect(await requeueDeadLetterOutboxEvent(db, dlq.id!)).toBe(true);
      const outboxJobRes = await request(app)
        .post("/api/v1/internal/jobs/process-outbox")
        .set("Authorization", "Bearer valid-scheduler-jwt")
        .send({ limit: 10 })
        .expect(200);
      expect(outboxJobRes.body.data.processed).toBe(1);
      expect(delivered.filter((d) => d.to === "dlq@phase2.test")).toHaveLength(1);
    });

    it("2I: allows approved static origins and verified ACTIVE HTTPS store domains while rejecting unverified, HTTP, suspended, and arbitrary origins", async () => {
      const app = createApp({
        db,
        verifyIdToken: async (token) => {
          const user = USERS[token];
          if (!user) throw new Error("Invalid token");
          return user;
        },
        corsOptions: {
          nodeEnv: "production",
          staticAllowedOrigins: [
            "https://merchant.selvanta.in",
            "https://admin.selvanta.in",
            "https://selvanta.in",
          ],
          domainCacheTtlMs: 1_000,
        },
      });

      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-p2-owner-a")
        .send({ name: "Owner A" });

      const activeStoreRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-p2-owner-a")
        .send({ businessName: "Verified Brand", name: "Verified Brand", slug: "verified-brand" })
        .expect(201);
      const activeStoreId: string = activeStoreRes.body.data.id;
      await request(app)
        .post(`/api/v1/stores/${activeStoreId}/publish`)
        .set("Authorization", "Bearer token-p2-owner-a")
        .expect(200);

      await db.storeDomain.create({
        data: {
          storeId: activeStoreId,
          hostname: "shop.verifiedbrand.in",
          isPrimary: false,
          isVerified: true,
        },
      });
      await db.storeDomain.create({
        data: {
          storeId: activeStoreId,
          hostname: "unverified.verifiedbrand.in",
          isPrimary: false,
          isVerified: false,
        },
      });

      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", "Bearer token-p2-owner-b")
        .send({ name: "Owner B" });

      const suspendedStoreRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", "Bearer token-p2-owner-b")
        .send({ businessName: "Suspended Brand", name: "Suspended Brand", slug: "suspended-brand" })
        .expect(201);
      const suspendedStoreId: string = suspendedStoreRes.body.data.id;
      await db.store.update({
        where: { id: suspendedStoreId },
        data: { status: "SUSPENDED" },
      });
      await db.storeDomain.create({
        data: {
          storeId: suspendedStoreId,
          hostname: "shop.suspendedbrand.in",
          isPrimary: false,
          isVerified: true,
        },
      });

      // Approved static merchant dashboard origin -> allowed
      const merchantCors = await request(app)
        .get("/health")
        .set("Origin", "https://merchant.selvanta.in")
        .expect(200);
      expect(merchantCors.headers["access-control-allow-origin"]).toBe(
        "https://merchant.selvanta.in",
      );

      // Verified ACTIVE custom domain over HTTPS -> allowed
      const verifiedDomainCors = await request(app)
        .get("/health")
        .set("Origin", "https://shop.verifiedbrand.in")
        .expect(200);
      expect(verifiedDomainCors.headers["access-control-allow-origin"]).toBe(
        "https://shop.verifiedbrand.in",
      );

      // Non-HTTPS custom domain -> rejected
      const httpDomainCors = await request(app)
        .get("/health")
        .set("Origin", "http://shop.verifiedbrand.in")
        .expect(200);
      expect(httpDomainCors.headers["access-control-allow-origin"]).toBeUndefined();

      // Unverified domain -> rejected
      const unverifiedCors = await request(app)
        .get("/health")
        .set("Origin", "https://unverified.verifiedbrand.in")
        .expect(200);
      expect(unverifiedCors.headers["access-control-allow-origin"]).toBeUndefined();

      // Suspended store domain -> rejected
      const suspendedCors = await request(app)
        .get("/health")
        .set("Origin", "https://shop.suspendedbrand.in")
        .expect(200);
      expect(suspendedCors.headers["access-control-allow-origin"]).toBeUndefined();

      // Arbitrary origin -> rejected
      const evilCors = await request(app)
        .get("/health")
        .set("Origin", "https://evil.attacker.example")
        .expect(200);
      expect(evilCors.headers["access-control-allow-origin"]).toBeUndefined();
    });
  },
);
