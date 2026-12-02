import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { isFirebaseAuthConfigured } from "../src/config/env.js";
import { createRateLimiter } from "../src/middleware/rate-limit.js";

describe("Authentication and security boundaries", () => {
  it("rejects missing Authorization headers across protected endpoints", async () => {
    const app = createApp();
    const endpoints = [
      { method: "get" as const, path: "/api/v1/auth/me" },
      { method: "post" as const, path: "/api/v1/auth/profile" },
      { method: "get" as const, path: "/api/v1/auth/permissions" },
      { method: "post" as const, path: "/api/v1/auth/logout" },
      { method: "get" as const, path: "/api/v1/stores" },
      { method: "post" as const, path: "/api/v1/stores" },
      {
        method: "get" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111",
      },
      {
        method: "patch" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111",
      },
      {
        method: "get" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111/settings",
      },
      {
        method: "patch" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111/settings",
      },
      {
        method: "get" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111/payment-methods",
      },
      {
        method: "patch" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111/payment-methods",
      },
      {
        method: "post" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111/uploads",
      },
      {
        method: "get" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111/subscription",
      },
      {
        method: "post" as const,
        path: "/api/v1/stores/11111111-1111-4111-8111-111111111111/subscription/upgrade",
      },
      {
        method: "get" as const,
        path: "/api/v1/admin/overview",
      },
      {
        method: "get" as const,
        path: "/api/v1/admin/stores",
      },
      {
        method: "get" as const,
        path: "/api/v1/admin/audit-logs",
      },
    ];

    for (const endpoint of endpoints) {
      const response = await request(app)[endpoint.method](endpoint.path);
      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe("UNAUTHORIZED");
    }
  });

  it("rejects malformed or empty Bearer headers with 401", async () => {
    const app = createApp();

    const basicHeader = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Basic abc123");
    expect(basicHeader.status).toBe(401);
    expect(basicHeader.body.error.code).toBe("UNAUTHORIZED");

    const emptyBearer = await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer   ");
    expect(emptyBearer.status).toBe(401);
    expect(emptyBearer.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects invalid or expired tokens with 401 INVALID_TOKEN", async () => {
    const app = createApp({
      verifyIdToken: async () => {
        throw new Error("Token expired");
      },
    });

    const response = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer expired-token");

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("INVALID_TOKEN");
  });

  it("fails closed on unverified Bearer tokens whether Firebase Admin is configured or not", async () => {
    const app = createApp();

    const response = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer some-invalid-token");

    expect(response.body.success).toBe(false);
    if (isFirebaseAuthConfigured()) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_TOKEN");
    } else {
      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe("AUTH_NOT_CONFIGURED");
    }
  });

  it("validates request payloads and returns structured 400 errors", async () => {
    const app = createApp({
      verifyIdToken: async () => ({
        firebaseUid: "uid-validation-test",
        email: "merchant@example.com",
      }),
    });

    const response = await request(app)
      .post("/api/v1/auth/profile")
      .set("Authorization", "Bearer valid-test-token")
      .send({ phone: "not-an-indian-phone" });

    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("enforces rate limits and returns 429 with Retry-After when exceeded", async () => {
    const limitedApp = express();
    limitedApp.use(createRateLimiter({ windowMs: 60_000, maxRequests: 2 }));
    limitedApp.get("/ping", (_req, res) => {
      res.status(200).json({ ok: true });
    });

    expect((await request(limitedApp).get("/ping")).status).toBe(200);
    expect((await request(limitedApp).get("/ping")).status).toBe(200);

    const blocked = await request(limitedApp).get("/ping");
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect(blocked.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("ignores forged X-Forwarded-For headers when TRUST_PROXY_HOPS is 0 (default)", async () => {
    const limitedApp = express();
    limitedApp.set("trust proxy", 0);
    limitedApp.use(createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: "no-proxy" }));
    limitedApp.get("/ping", (req, res) => {
      res.status(200).json({ ip: req.ip });
    });

    // Attacker rotates forged X-Forwarded-For values on every request
    expect(
      (await request(limitedApp).get("/ping").set("X-Forwarded-For", "198.51.100.1")).status,
    ).toBe(200);
    expect(
      (await request(limitedApp).get("/ping").set("X-Forwarded-For", "198.51.100.2")).status,
    ).toBe(200);

    // 3rd request from same TCP peer MUST still be blocked with 429
    const blocked = await request(limitedApp).get("/ping").set("X-Forwarded-For", "198.51.100.3");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("blocks attacker-prepended X-Forwarded-For spoofing under single trusted Cloud Run hop (trustProxyHops=1)", async () => {
    const limitedApp = express();
    limitedApp.set("trust proxy", 1);
    limitedApp.use(createRateLimiter({ windowMs: 60_000, maxRequests: 2, keyPrefix: "hop-1" }));
    limitedApp.get("/ping", (req, res) => {
      res.status(200).json({ ip: req.ip });
    });

    // Real proxy appends true client IP (203.0.113.10) as rightmost entry;
    // attacker prepends different spoofed leftmost IPs on each request.
    const r1 = await request(limitedApp)
      .get("/ping")
      .set("X-Forwarded-For", "1.1.1.1, 203.0.113.10");
    expect(r1.status).toBe(200);
    expect(r1.body.ip).toBe("203.0.113.10");

    const r2 = await request(limitedApp)
      .get("/ping")
      .set("X-Forwarded-For", "2.2.2.2, 203.0.113.10");
    expect(r2.status).toBe(200);

    const r3 = await request(limitedApp)
      .get("/ping")
      .set("X-Forwarded-For", "3.3.3.3, 203.0.113.10");
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe("RATE_LIMIT_EXCEEDED");

    // Distinct real client IP (203.0.113.99) gets its own independent bucket
    const otherClient = await request(limitedApp)
      .get("/ping")
      .set("X-Forwarded-For", "203.0.113.99");
    expect(otherClient.status).toBe(200);
  });

  it("applies stricter per-route rate limits on sensitive endpoints (e.g., storefront contact form)", async () => {
    const rateLimitedApp = createApp({ enableRateLimit: true, trustProxyHops: 0 });
    expect(rateLimitedApp.get("trust proxy")).toBe(0);

    for (let i = 0; i < 10; i += 1) {
      const res = await request(rateLimitedApp)
        .post("/api/v1/storefront/contact")
        .set("X-Forwarded-For", `10.0.0.${i + 1}`)
        .send({});
      // Validation fails (400), but requests 1..10 are below the 10-req rate limit
      expect(res.status).toBe(400);
    }

    // 11th request hits the stricter 10/15m contact rate limit even with a forged X-Forwarded-For
    const blocked = await request(rateLimitedApp)
      .post("/api/v1/storefront/contact")
      .set("X-Forwarded-For", "10.0.0.99")
      .send({});
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect(blocked.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
  });
});
