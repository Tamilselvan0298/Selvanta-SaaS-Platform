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
});
