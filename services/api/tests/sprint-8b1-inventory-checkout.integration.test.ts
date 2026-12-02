import "dotenv/config";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import {
  RazorpayApiError,
  type RazorpayOrderCreateParams,
  type RazorpayOrderResult,
} from "../src/integrations/razorpay/index.js";
import type { VerifiedAuthIdentity } from "../src/middleware/authenticate.js";
import { buildDeterministicRazorpayReceipt } from "../src/modules/carts/storefront-cart.service.js";
import {
  sweepExpiredInventoryReservations,
  withSerializableRetry,
} from "../src/modules/inventory/reservations.service.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const devDatabaseUrl = process.env.DATABASE_URL?.trim();
const hasTestDatabase = Boolean(testDatabaseUrl);

const TEST_KEY_SECRET = "rzp_test_8b1_secret_0001";

function assertSafeTestDatabase(url: string): string {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test") || dbName === "selvanta_dev" || url === devDatabaseUrl) {
    throw new Error(`Refusing destructive test run against "${dbName}".`);
  }
  return dbName;
}

const USERS: Record<string, VerifiedAuthIdentity> = {
  "token-8b1-owner-a": {
    firebaseUid: "fb-uid-8b1-owner-a",
    email: "owner-a@8b1.test",
    emailVerified: true,
    name: "Owner A",
  },
  "token-8b1-owner-b": {
    firebaseUid: "fb-uid-8b1-owner-b",
    email: "owner-b@8b1.test",
    emailVerified: true,
    name: "Owner B",
  },
};

async function cleanTestDb(db: PrismaClient): Promise<void> {
  await db.$executeRawUnsafe(
    `TRUNCATE TABLE "admin_audit_logs", "payment_reconciliation_logs", "payment_reconciliation_attestations", "payment_reconciliation_evidence_files", "payments" CASCADE`,
  );
  await db.checkoutIdempotencyKey.deleteMany();
  await db.$transaction([
    db.inventoryReservation.deleteMany(),
    db.inventory.updateMany({ data: { reserved: 0 } }),
  ]);
  await db.subscriptionCheckout.deleteMany();
  await db.subscription.deleteMany();
  await db.paymentWebhook.deleteMany();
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

/**
 * Verifies hard inventory accounting invariants across ALL inventories in selvanta_test:
 *   1. quantity >= 0
 *   2. reserved >= 0
 *   3. reserved <= quantity
 *   4. inventories.reserved === SUM(quantity of ACTIVE reservations for that inventory)
 */
async function assertInventoryAccountingInvariant(db: PrismaClient): Promise<void> {
  const rows = await db.$queryRaw<
    Array<{ id: string; quantity: number; reserved: number; active_sum: number }>
  >`
    SELECT
      i."id",
      i."quantity",
      i."reserved",
      COALESCE(SUM(CASE WHEN r."status" = 'ACTIVE' THEN r."quantity" ELSE 0 END), 0)::int AS "active_sum"
    FROM "inventories" i
    LEFT JOIN "inventory_reservations" r ON r."inventory_id" = i."id"
    GROUP BY i."id", i."quantity", i."reserved"
  `;

  for (const row of rows) {
    expect(row.quantity).toBeGreaterThanOrEqual(0);
    expect(row.reserved).toBeGreaterThanOrEqual(0);
    expect(row.reserved).toBeLessThanOrEqual(row.quantity);
    expect(row.reserved).toBe(row.active_sum);
  }
}

function makeCheckoutBody(cartId: string, overrides: Record<string, unknown> = {}) {
  return {
    cartId,
    customerName: "Ananya Krishnan",
    customerPhone: "+919876543210",
    customerEmail: "ananya@example.test",
    shippingAddressLine1: "45 Cathedral Road",
    shippingCity: "Chennai",
    shippingState: "Tamil Nadu",
    shippingPostalCode: "600086",
    paymentMethod: "COD",
    ...overrides,
  };
}

describe.skipIf(!hasTestDatabase)(
  "Sprint 8B-1: Real PostgreSQL inventory reservations, checkout idempotency, locking, and Razorpay recovery",
  () => {
    let db: PrismaClient;
    let createOrderImpl: (params: RazorpayOrderCreateParams) => Promise<RazorpayOrderResult>;
    let fetchOrdersImpl: (receipt: string) => Promise<RazorpayOrderResult[]>;
    let app: ReturnType<typeof createApp>;
    let orderSeq = 0;

    async function setupActiveStoreWithProduct(params: {
      ownerToken?: string;
      slug?: string;
      stockQuantity: number;
      enableCod?: boolean;
      enableRazorpay?: boolean;
    }) {
      const ownerToken = params.ownerToken ?? "token-8b1-owner-a";
      const slug = params.slug ?? "madurai-handloom";

      await request(app)
        .post("/api/v1/auth/profile")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ name: "Merchant" });

      const storeRes = await request(app)
        .post("/api/v1/stores")
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({ name: `Store ${slug}`, slug });
      expect(storeRes.status).toBe(201);
      const storeId: string = storeRes.body.data.id;

      await request(app)
        .post(`/api/v1/stores/${storeId}/publish`)
        .set("Authorization", `Bearer ${ownerToken}`);

      await request(app)
        .patch(`/api/v1/stores/${storeId}/payment-methods`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          codEnabled: params.enableCod ?? true,
          razorpayEnabled: params.enableRazorpay ?? true,
          razorpayMode: "test",
          razorpayKeyId: "rzp_test_8b1Key0001",
        });

      const prodRes = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", `Bearer ${ownerToken}`)
        .send({
          name: "Madurai Sungudi Saree",
          slug: "madurai-sungudi-saree",
          pricePaise: "150000",
          status: "ACTIVE",
          stockQuantity: params.stockQuantity,
        });
      expect(prodRes.status).toBe(201);

      return {
        storeId,
        host: `${slug}.localhost`,
        productId: prodRes.body.data.id as string,
        variantId: prodRes.body.data.variants[0].id as string,
      };
    }

    async function createCartWithItem(host: string, variantId: string, quantity: number) {
      const cartRes = await request(app)
        .post("/api/v1/storefront/cart")
        .set("x-forwarded-host", host);
      expect(cartRes.status).toBe(201);
      const cartId: string = cartRes.body.data.id;

      const addRes = await request(app)
        .post(`/api/v1/storefront/cart/${cartId}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId, quantity });
      expect(addRes.status).toBe(200);
      return cartId;
    }

    beforeAll(async () => {
      expect(assertSafeTestDatabase(testDatabaseUrl!)).toBe("selvanta_test");
      db = new PrismaClient({ datasources: { db: { url: testDatabaseUrl } } });
      await db.$connect();

      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        orderSeq += 1;
        return {
          id: `order_8b1_${orderSeq}`,
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
        };
      };
      fetchOrdersImpl = async () => [];

      app = createApp({
        db,
        verifyIdToken: async (token) => {
          const identity = USERS[token];
          if (!identity) throw new Error("Invalid token");
          return identity;
        },
        paymentOptions: {
          storefrontPaymentDeps: {
            createRazorpayOrder: (params) => createOrderImpl(params),
            fetchRazorpayOrdersByReceipt: (receipt) => fetchOrdersImpl(receipt),
            razorpayKeySecret: TEST_KEY_SECRET,
            checkoutHeartbeatIntervalMs: 500,
          },
        },
      });
    });

    beforeEach(async () => {
      orderSeq = 0;
      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        orderSeq += 1;
        return {
          id: `order_8b1_${orderSeq}`,
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
        };
      };
      fetchOrdersImpl = async () => [];
      await cleanTestDb(db);
    });

    afterAll(async () => {
      await cleanTestDb(db);
      await db.$disconnect();
    });

    it("protects the last item under concurrent COD vs COD, ONLINE vs ONLINE, and COD vs ONLINE checkouts", async () => {
      // 1. Concurrent COD vs COD on stock = 1
      const s1 = await setupActiveStoreWithProduct({ slug: "race-cod", stockQuantity: 1 });
      const cartA = await createCartWithItem(s1.host, s1.variantId, 1);
      const cartB = await createCartWithItem(s1.host, s1.variantId, 1);

      const codRace = await Promise.all([
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", s1.host)
          .set("Idempotency-Key", "race-cod-buyer-a-001")
          .send(makeCheckoutBody(cartA, { paymentMethod: "COD" })),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", s1.host)
          .set("Idempotency-Key", "race-cod-buyer-b-001")
          .send(makeCheckoutBody(cartB, { paymentMethod: "COD" })),
      ]);

      const codStatuses = codRace.map((r) => r.status).sort();
      expect(codStatuses).toEqual([201, 409]);
      const codInv = await db.inventory.findUniqueOrThrow({ where: { variantId: s1.variantId } });
      expect(codInv.quantity).toBe(0);
      expect(codInv.reserved).toBe(0);
      await assertInventoryAccountingInvariant(db);

      // 2. Concurrent ONLINE vs ONLINE on stock = 1
      const s2 = await setupActiveStoreWithProduct({
        ownerToken: "token-8b1-owner-b",
        slug: "race-online",
        stockQuantity: 1,
      });
      const cartC = await createCartWithItem(s2.host, s2.variantId, 1);
      const cartD = await createCartWithItem(s2.host, s2.variantId, 1);

      const onlineRace = await Promise.all([
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", s2.host)
          .set("Idempotency-Key", "race-online-buyer-c-001")
          .send(makeCheckoutBody(cartC, { paymentMethod: "ONLINE" })),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", s2.host)
          .set("Idempotency-Key", "race-online-buyer-d-001")
          .send(makeCheckoutBody(cartD, { paymentMethod: "ONLINE" })),
      ]);

      expect(onlineRace.map((r) => r.status).sort()).toEqual([201, 409]);
      const onlineInv = await db.inventory.findUniqueOrThrow({
        where: { variantId: s2.variantId },
      });
      expect(onlineInv.quantity).toBe(1);
      expect(onlineInv.reserved).toBe(1);
      expect(await db.inventoryReservation.count({ where: { status: "ACTIVE" } })).toBe(1);
      await assertInventoryAccountingInvariant(db);

      // 3. Concurrent COD vs ONLINE on stock = 1
      await cleanTestDb(db);
      const s3 = await setupActiveStoreWithProduct({ slug: "race-mixed", stockQuantity: 1 });
      const cartE = await createCartWithItem(s3.host, s3.variantId, 1);
      const cartF = await createCartWithItem(s3.host, s3.variantId, 1);

      const mixedRace = await Promise.all([
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", s3.host)
          .set("Idempotency-Key", "race-mixed-cod-001")
          .send(makeCheckoutBody(cartE, { paymentMethod: "COD" })),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", s3.host)
          .set("Idempotency-Key", "race-mixed-online-001")
          .send(makeCheckoutBody(cartF, { paymentMethod: "ONLINE" })),
      ]);

      expect(mixedRace.map((r) => r.status).sort()).toEqual([201, 409]);
      const winner = mixedRace.find((r) => r.status === 201)!;
      const mixedInv = await db.inventory.findUniqueOrThrow({ where: { variantId: s3.variantId } });
      if (winner.body.data.order.paymentMethod === "COD") {
        expect(mixedInv.quantity).toBe(0);
        expect(mixedInv.reserved).toBe(0);
      } else {
        expect(mixedInv.quantity).toBe(1);
        expect(mixedInv.reserved).toBe(1);
      }
      await assertInventoryAccountingInvariant(db);
    });

    it("blocks COD from stealing reserved online stock, blocks merchant lowering stock below reserved, and consumes reservation + clears cart on capture", async () => {
      const { storeId, host, productId, variantId } = await setupActiveStoreWithProduct({
        slug: "reserve-lock-shop",
        stockQuantity: 2,
      });

      const onlineCart = await createCartWithItem(host, variantId, 2);
      const codCart = await createCartWithItem(host, variantId, 1);

      // Online buyer reserves both units
      const onlineRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "reserve-online-2units-001")
        .send(makeCheckoutBody(onlineCart, { paymentMethod: "ONLINE" }));
      expect(onlineRes.status).toBe(201);
      expect(onlineRes.body.data.order.status).toBe("PENDING_PAYMENT");

      // Public API immediately reflects 0 available stock
      const pubProd = await request(app)
        .get("/api/v1/public/products/madurai-sungudi-saree")
        .set("x-forwarded-host", host);
      expect(pubProd.status).toBe(200);
      expect(pubProd.body.data.totalAvailableStock).toBe(0);

      // COD buyer cannot steal reserved stock
      const blockedCod = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "reserve-cod-steal-001")
        .send(makeCheckoutBody(codCart, { paymentMethod: "COD" }));
      expect(blockedCod.status).toBe(409);
      expect(blockedCod.body.error.code).toBe("INSUFFICIENT_STOCK");

      // Merchant cannot lower stock quantity below active reserved (2)
      const badStockEdit = await request(app)
        .patch(`/api/v1/stores/${storeId}/products/${productId}`)
        .set("Authorization", "Bearer token-8b1-owner-a")
        .send({ stockQuantity: 1 });
      expect(badStockEdit.status).toBe(409);
      expect(badStockEdit.body.error.code).toBe("STOCK_BELOW_RESERVED");

      await assertInventoryAccountingInvariant(db);

      // Verify Razorpay payment -> consumes reservation, decrements quantity & reserved to 0, clears cart_items
      const paymentId: string = onlineRes.body.data.payment.id;
      const rzpOrderId: string = onlineRes.body.data.razorpay.razorpayOrderId;
      const rzpPayId = "pay_8b1_capture_001";
      const sig = crypto
        .createHmac("sha256", TEST_KEY_SECRET)
        .update(`${rzpOrderId}|${rzpPayId}`)
        .digest("hex");

      const verifyRes = await request(app)
        .post(`/api/v1/storefront/payments/${paymentId}/verify`)
        .set("x-forwarded-host", host)
        .send({
          razorpayOrderId: rzpOrderId,
          razorpayPaymentId: rzpPayId,
          razorpaySignature: sig,
        });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.order.status).toBe("CONFIRMED");

      const invAfter = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(invAfter.quantity).toBe(0);
      expect(invAfter.reserved).toBe(0);
      expect(await db.cartItem.count({ where: { cartId: onlineCart } })).toBe(0);
      const resRow = await db.inventoryReservation.findFirstOrThrow({
        where: { orderId: onlineRes.body.data.order.id },
      });
      expect(resRow.status).toBe("CONSUMED");
      expect(resRow.consumedAt).not.toBeNull();
      await assertInventoryAccountingInvariant(db);
    });

    it("keeps public availability accurate upon expiry, reaps expired reservations in canonical order on next checkout, and sweeps via background sweeper", async () => {
      const { host, variantId } = await setupActiveStoreWithProduct({
        slug: "expiry-shop",
        stockQuantity: 1,
      });

      const cart1 = await createCartWithItem(host, variantId, 1);
      const cart2 = await createCartWithItem(host, variantId, 1);

      // Buyer 1 reserves the single unit
      const online1 = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "expiry-online-buyer1-001")
        .send(makeCheckoutBody(cart1, { paymentMethod: "ONLINE" }));
      expect(online1.status).toBe(201);
      const expiredOrderId: string = online1.body.data.order.id;

      // Backdate expires_at into the past WITHOUT running sweeper yet
      await db.inventoryReservation.updateMany({
        where: { orderId: expiredOrderId },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      // Read-time accuracy: public storefront immediately reports available = 1
      const pubProd = await request(app)
        .get("/api/v1/public/products/madurai-sungudi-saree")
        .set("x-forwarded-host", host);
      expect(pubProd.status).toBe(200);
      expect(pubProd.body.data.totalAvailableStock).toBe(1);

      // Buyer 2 COD checkout reaps expired reservation in canonical pre-step and succeeds!
      const cod2 = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "expiry-cod-buyer2-001")
        .send(makeCheckoutBody(cart2, { paymentMethod: "COD" }));
      expect(cod2.status).toBe(201);
      expect(cod2.body.data.order.status).toBe("CONFIRMED");

      const expiredOrder = await db.order.findUniqueOrThrow({ where: { id: expiredOrderId } });
      expect(expiredOrder.status).toBe("CANCELLED");
      expect(expiredOrder.cancelledAt).not.toBeNull();
      const expiredRes = await db.inventoryReservation.findFirstOrThrow({
        where: { orderId: expiredOrderId },
      });
      expect(expiredRes.status).toBe("EXPIRED");
      await assertInventoryAccountingInvariant(db);

      // Direct sweeper test on a fresh store
      const s2 = await setupActiveStoreWithProduct({
        ownerToken: "token-8b1-owner-b",
        slug: "sweeper-shop",
        stockQuantity: 2,
      });
      const cart3 = await createCartWithItem(s2.host, s2.variantId, 2);
      const online3 = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", s2.host)
        .set("Idempotency-Key", "sweeper-online-001")
        .send(makeCheckoutBody(cart3, { paymentMethod: "ONLINE" }));
      expect(online3.status).toBe(201);

      await db.inventoryReservation.updateMany({
        where: { orderId: online3.body.data.order.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      const sweepRes = await sweepExpiredInventoryReservations(db);
      expect(sweepRes.reapedReservations).toBe(1);
      expect(sweepRes.cancelledOrders).toBe(1);

      const inv3 = await db.inventory.findUniqueOrThrow({ where: { variantId: s2.variantId } });
      expect(inv3.quantity).toBe(2);
      expect(inv3.reserved).toBe(0);
      await assertInventoryAccountingInvariant(db);
    });

    it("enforces required Idempotency-Key, deduplicates concurrent duplicate checkouts, and rejects fingerprint conflicts", async () => {
      const { host, variantId } = await setupActiveStoreWithProduct({
        slug: "idemp-shop",
        stockQuantity: 5,
      });

      const codCart = await createCartWithItem(host, variantId, 2);

      // 1. Missing Idempotency-Key rejected 400
      const noKey = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .send(makeCheckoutBody(codCart, { paymentMethod: "COD" }));
      expect(noKey.status).toBe(400);
      expect(noKey.body.error.code).toBe("MISSING_IDEMPOTENCY_KEY");

      // 2. Concurrent duplicate COD checkouts return the exact same order & deduct stock once
      const codBody = makeCheckoutBody(codCart, { paymentMethod: "COD" });
      const [cod1, cod2] = await Promise.all([
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "idemp-cod-same-key-001")
          .send(codBody),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "idemp-cod-same-key-001")
          .send(codBody),
      ]);

      expect([cod1.status, cod2.status].sort()).toEqual([200, 201]);
      expect(cod1.body.data.order.id).toBe(cod2.body.data.order.id);
      expect(await db.order.count()).toBe(1);
      const invAfterCod = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(invAfterCod.quantity).toBe(3);

      // 3. Reusing the same Idempotency-Key with a modified payload returns 409 conflict
      const conflictRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "idemp-cod-same-key-001")
        .send(makeCheckoutBody(codCart, { paymentMethod: "COD", shippingCity: "Madurai" }));
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.code).toBe("IDEMPOTENCY_KEY_CONFLICT");

      // 4. Concurrent duplicate ONLINE checkouts create 1 Razorpay order & reserve stock once
      let rzpCreateCalls = 0;
      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        rzpCreateCalls += 1;
        await new Promise((r) => setTimeout(r, 80));
        return {
          id: `order_idemp_rzp_${rzpCreateCalls}`,
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
        };
      };

      const onlineCart = await createCartWithItem(host, variantId, 2);
      const onlineBody = makeCheckoutBody(onlineCart, { paymentMethod: "ONLINE" });
      const [on1, on2] = await Promise.all([
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "idemp-online-same-key-001")
          .send(onlineBody),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "idemp-online-same-key-001")
          .send(onlineBody),
      ]);

      expect([on1.status, on2.status].sort()).toEqual([200, 201]);
      expect(on1.body.data.order.id).toBe(on2.body.data.order.id);
      expect(on1.body.data.razorpay.razorpayOrderId).toBe(on2.body.data.razorpay.razorpayOrderId);
      expect(rzpCreateCalls).toBe(1);
      const invAfterOnline = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(invAfterOnline.quantity).toBe(3);
      expect(invAfterOnline.reserved).toBe(2);
      await assertInventoryAccountingInvariant(db);
    });

    it("handles definitive Razorpay failure compensation, lease-expiry fencing recovery via deterministic receipt, UNKNOWN state preservation, and duplicate provider order rejection", async () => {
      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "rzp-recovery-shop",
        stockQuantity: 5,
      });

      // --- Scenario A: Definitive Razorpay 422 rejection releases reservation cleanly ---
      createOrderImpl = async () => {
        throw new RazorpayApiError({
          statusCode: 502,
          code: "RAZORPAY_ORDER_FAILED",
          message: "Invalid currency code",
          providerHttpStatus: 422,
          isDefinitiveRejection: true,
        });
      };

      const cartDef = await createCartWithItem(host, variantId, 2);
      const defFail = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "rzp-definitive-fail-001")
        .send(makeCheckoutBody(cartDef, { paymentMethod: "ONLINE" }));
      expect(defFail.status).toBe(502);

      const invDef = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(invDef.quantity).toBe(5);
      expect(invDef.reserved).toBe(0);
      await assertInventoryAccountingInvariant(db);

      // --- Scenario B: Worker A stalls past lease expiry; Worker B adopts via deterministic receipt; stale Worker A is fenced out ---
      const idempKeyB = "rzp-fencing-recover-001";
      const expectedReceiptB = buildDeterministicRazorpayReceipt(storeId, idempKeyB);
      let createCallsB = 0;
      let releaseWorkerA!: () => void;
      const workerAGate = new Promise<void>((resolve) => {
        releaseWorkerA = resolve;
      });
      let workerAEntered!: () => void;
      const workerAEnteredPromise = new Promise<void>((resolve) => {
        workerAEntered = resolve;
      });

      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        createCallsB += 1;
        expect(receipt).toBe(expectedReceiptB);
        workerAEntered();
        await workerAGate;
        // Worker A wakes up late with a stale Razorpay order response
        return {
          id: "order_rzp_stale_worker_a",
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
        };
      };

      // Mock Razorpay GET /v1/orders?receipt=... returns the existing provider order
      fetchOrdersImpl = async (receipt) => {
        expect(receipt).toBe(expectedReceiptB);
        return [
          {
            id: "order_rzp_adopted_by_b",
            amount: 150000,
            currency: "INR",
            receipt,
            status: "created",
          },
        ];
      };

      const cartB = await createCartWithItem(host, variantId, 1);
      const bodyB = makeCheckoutBody(cartB, { paymentMethod: "ONLINE" });

      // Fire Worker A immediately (.then triggers Supertest execution before awaiting workerAEnteredPromise)
      const workerAPromise = request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", idempKeyB)
        .send(bodyB)
        .then((res) => res);

      await workerAEnteredPromise;

      // Expire Worker A's lease in PostgreSQL while Worker A is paused in Razorpay API
      await db.checkoutIdempotencyKey.update({
        where: { storeId_idempotencyKey: { storeId, idempotencyKey: idempKeyB } },
        data: { leaseExpiresAt: new Date(Date.now() - 5_000) },
      });

      // Worker B reclaims the key (claim_version -> 2), inspects via GET receipt lookup without calling createRazorpayOrder again.
      // Under Migration 011 safety policy, discovering an order from REQUESTED_UNKNOWN NEVER auto-adopts:
      // it preserves providerOrderId evidence, sets RECONCILIATION_REQUIRED, releases local reservation, and blocks the cart.
      const workerBRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", idempKeyB)
        .send(bodyB);

      expect(workerBRes.status).toBe(503);
      expect(workerBRes.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");
      expect(createCallsB).toBe(1); // Worker B NEVER issued a 2nd POST /v1/orders!

      // Now wake up stale Worker A -> MUST fail fencing and NEVER overwrite DB!
      releaseWorkerA();
      const workerARes = await workerAPromise;
      expect(workerARes.status).toBe(409);
      expect(workerARes.body.error.code).toBe("CHECKOUT_LEASE_LOST");

      const finalPaymentB = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: expectedReceiptB },
      });
      expect(finalPaymentB.providerOrderId).toBe("order_rzp_adopted_by_b");
      expect(finalPaymentB.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      expect(finalPaymentB.providerOrderReceipt).toBe(expectedReceiptB);
      const keyRowB = await db.checkoutIdempotencyKey.findUniqueOrThrow({
        where: { storeId_idempotencyKey: { storeId, idempotencyKey: idempKeyB } },
      });
      expect(keyRowB.status).toBe("FAILED");
      expect(keyRowB.lastError).toBe("PAYMENT_RECONCILIATION_REQUIRED");
      expect(Number(keyRowB.claimVersion)).toBe(2);
      await assertInventoryAccountingInvariant(db);

      // --- Scenario C: Uncertain timeout + 0 lookup items preserves REQUESTED_UNKNOWN, then reconciles on retry without 2nd POST ---
      const idempKeyC = "rzp-unknown-reconcile-001";
      const expectedReceiptC = buildDeterministicRazorpayReceipt(storeId, idempKeyC);
      let createCallsC = 0;
      let lookupCallsC = 0;

      createOrderImpl = async () => {
        createCallsC += 1;
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_TIMEOUT",
          message: "Simulated Razorpay timeout",
          isDefinitiveRejection: false,
        });
      };

      fetchOrdersImpl = async (receipt) => {
        lookupCallsC += 1;
        expect(receipt).toBe(expectedReceiptC);
        if (lookupCallsC === 1) {
          return []; // Provider outcome cannot be established yet
        }
        return [
          {
            id: "order_rzp_reconciled_later",
            amount: 150000,
            currency: "INR",
            receipt,
            status: "created",
          },
        ];
      };

      const cartC = await createCartWithItem(host, variantId, 1);
      const bodyC = makeCheckoutBody(cartC, { paymentMethod: "ONLINE" });

      const attempt1C = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", idempKeyC)
        .send(bodyC);
      expect(attempt1C.status).toBe(503);
      expect(attempt1C.body.error.code).toBe("CHECKOUT_PROVIDER_STATE_UNKNOWN");
      expect(createCallsC).toBe(1);

      // Payment MUST preserve REQUESTED_UNKNOWN (never falsely marked FAILED!)
      const unknownPayment = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: expectedReceiptC },
      });
      expect(unknownPayment.providerOrderState).toBe("REQUESTED_UNKNOWN");
      expect(unknownPayment.providerOrderId).toBeNull();

      // Retry with same Idempotency-Key checks via GET receipt lookup with ZERO 2nd POST,
      // discovers the order, preserves providerOrderId evidence, and enters RECONCILIATION_REQUIRED (no auto-adoption)!
      const attempt2C = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", idempKeyC)
        .send(bodyC);
      expect(attempt2C.status).toBe(503);
      expect(attempt2C.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");
      expect(createCallsC).toBe(1);
      expect(lookupCallsC).toBe(2);
      const reconciledPaymentC = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: expectedReceiptC },
      });
      expect(reconciledPaymentC.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      expect(reconciledPaymentC.providerOrderId).toBe("order_rzp_reconciled_later");
      await assertInventoryAccountingInvariant(db);

      // --- Scenario D: >1 Razorpay orders for same receipt rejected & flagged RECONCILIATION_REQUIRED ---
      const idempKeyD = "rzp-duplicate-provider-001";
      const expectedReceiptD = buildDeterministicRazorpayReceipt(storeId, idempKeyD);
      createOrderImpl = async () => {
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_DUPLICATE_RECEIPT",
          message: "Duplicate receipt",
          providerHttpStatus: 400,
          isDefinitiveRejection: false,
          isDuplicateReceipt: true,
        });
      };
      fetchOrdersImpl = async (receipt) => [
        { id: "order_dup_1", amount: 150000, currency: "INR", receipt, status: "created" },
        { id: "order_dup_2", amount: 150000, currency: "INR", receipt, status: "created" },
      ];

      const cartD = await createCartWithItem(host, variantId, 1);
      const dupRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", idempKeyD)
        .send(makeCheckoutBody(cartD, { paymentMethod: "ONLINE" }));
      expect(dupRes.status).toBe(503);
      expect(dupRes.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      const dupPay = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: expectedReceiptD },
      });
      expect(dupPay.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      await assertInventoryAccountingInvariant(db);
    });

    it("enforces database-level cross-store composite FKs, inventory CHECKs, reservation immutability, and deferred accounting triggers", async () => {
      const storeA = await setupActiveStoreWithProduct({
        ownerToken: "token-8b1-owner-a",
        slug: "tenant-fk-a",
        stockQuantity: 3,
      });
      const storeB = await setupActiveStoreWithProduct({
        ownerToken: "token-8b1-owner-b",
        slug: "tenant-fk-b",
        stockQuantity: 3,
      });

      const cartB = await createCartWithItem(storeB.host, storeB.variantId, 1);
      const orderBRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", storeB.host)
        .set("Idempotency-Key", "tenant-fk-order-b-001")
        .send(makeCheckoutBody(cartB, { paymentMethod: "ONLINE" }));
      expect(orderBRes.status).toBe(201);
      const orderBId: string = orderBRes.body.data.order.id;

      const invA = await db.inventory.findUniqueOrThrow({ where: { variantId: storeA.variantId } });
      const invB = await db.inventory.findUniqueOrThrow({ where: { variantId: storeB.variantId } });

      // 1. Cross-store payments(order_id, store_id) composite FK MUST reject Store A payment -> Store B order
      await expect(
        db.$executeRaw`
          INSERT INTO "payments" (
            "id", "store_id", "order_id", "provider", "amount", "currency", "status", "created_at", "updated_at"
          )
          VALUES (
            gen_random_uuid(), ${storeA.storeId}::uuid, ${orderBId}::uuid,
            'COD'::"PaymentProvider", 150000, 'INR', 'CREATED'::"PaymentStatus", NOW(), NOW()
          )
        `,
      ).rejects.toThrow(/payments_order_id_store_id_fkey|foreign key/i);

      // 2. Cross-store checkout_idempotency_keys(order_id, store_id) composite FK MUST reject Store A key -> Store B order
      await expect(
        db.$executeRaw`
          INSERT INTO "checkout_idempotency_keys" (
            "id", "store_id", "idempotency_key", "request_fingerprint", "status",
            "order_id", "claim_version", "claimed_at", "created_at", "updated_at"
          )
          VALUES (
            gen_random_uuid(), ${storeA.storeId}::uuid, 'cross-store-key-001', 'fp-123',
            'COMPLETED'::"CheckoutIdempotencyStatus", ${orderBId}::uuid, 1, NOW(), NOW(), NOW()
          )
        `,
      ).rejects.toThrow(/checkout_idempotency_keys_order_id_store_id_fkey|foreign key/i);

      // 3. Cross-store variant in inventory_reservations rejected by trg_inventory_reservations_integrity
      await expect(
        db.$executeRaw`
          INSERT INTO "inventory_reservations" (
            "id", "store_id", "order_id", "variant_id", "inventory_id",
            "quantity", "status", "expires_at", "created_at", "updated_at"
          )
          VALUES (
            gen_random_uuid(), ${storeB.storeId}::uuid, ${orderBId}::uuid,
            ${storeA.variantId}::uuid, ${invA.id}::uuid,
            1, 'ACTIVE'::"InventoryReservationStatus", NOW() + INTERVAL '15 minutes', NOW(), NOW()
          )
        `,
      ).rejects.toThrow(/does not match variant product store_id|foreign/i);

      // 4. Mismatched (inventory_id, variant_id) rejected by composite FK (use a fresh COD order with no existing reservation)
      const cartB2 = await createCartWithItem(storeB.host, storeB.variantId, 1);
      const orderB2Res = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", storeB.host)
        .set("Idempotency-Key", "tenant-fk-order-b2-cod-001")
        .send(makeCheckoutBody(cartB2, { paymentMethod: "COD" }));
      expect(orderB2Res.status).toBe(201);
      const orderB2Id: string = orderB2Res.body.data.order.id;

      await expect(
        db.$executeRaw`
          INSERT INTO "inventory_reservations" (
            "id", "store_id", "order_id", "variant_id", "inventory_id",
            "quantity", "status", "expires_at", "created_at", "updated_at"
          )
          VALUES (
            gen_random_uuid(), ${storeB.storeId}::uuid, ${orderB2Id}::uuid,
            ${storeB.variantId}::uuid, ${invA.id}::uuid,
            1, 'ACTIVE'::"InventoryReservationStatus", NOW() + INTERVAL '15 minutes', NOW(), NOW()
          )
        `,
      ).rejects.toThrow(/inventory_reservations_inventory_id_variant_id_fkey|foreign key/i);

      // 5. Inventory CHECK constraints reject quantity < 0, reserved < 0, reserved > quantity
      await expect(
        db.$executeRaw`UPDATE "inventories" SET "quantity" = -1 WHERE "id" = ${invA.id}::uuid`,
      ).rejects.toThrow(/inventories_quantity_non_negative_chk|check constraint/i);

      await expect(
        db.$executeRaw`UPDATE "inventories" SET "reserved" = -1 WHERE "id" = ${invA.id}::uuid`,
      ).rejects.toThrow(/inventories_reserved_non_negative_chk|check constraint/i);

      await expect(
        db.$executeRaw`UPDATE "inventories" SET "reserved" = 99 WHERE "id" = ${invA.id}::uuid`,
      ).rejects.toThrow(/inventories_reserved_lte_quantity_chk|check constraint/i);

      // 6. Deferred accounting trigger rejects inventories.reserved != SUM(ACTIVE reservations)
      await expect(
        db.$executeRaw`UPDATE "inventories" SET "reserved" = 1 WHERE "id" = ${invA.id}::uuid`,
      ).rejects.toThrow(/Inventory reservation accounting mismatch/i);

      // 7. Terminal reservation status cannot transition again (double-release / double-consume protection)
      await db.inventoryReservation.updateMany({
        where: { orderId: orderBId },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      await sweepExpiredInventoryReservations(db);
      const expiredRes = await db.inventoryReservation.findFirstOrThrow({
        where: { orderId: orderBId },
      });
      expect(expiredRes.status).toBe("EXPIRED");

      await expect(
        db.$executeRaw`
          UPDATE "inventory_reservations"
          SET "status" = 'RELEASED'::"InventoryReservationStatus"
          WHERE "id" = ${expiredRes.id}::uuid
        `,
      ).rejects.toThrow(/cannot transition from terminal status/i);

      expect(invB.id).toBeTruthy();
      await assertInventoryAccountingInvariant(db);
    });

    it("handles concurrent multi-item checkout + expiry + capture without deadlocks and retries synthetic PostgreSQL 40P01", async () => {
      const {
        storeId,
        host,
        variantId: v1,
      } = await setupActiveStoreWithProduct({
        slug: "deadlock-stress",
        stockQuantity: 3,
      });

      const prod2 = await request(app)
        .post(`/api/v1/stores/${storeId}/products`)
        .set("Authorization", "Bearer token-8b1-owner-a")
        .send({
          name: "Kanchipuram Dupatta",
          slug: "kanchipuram-dupatta",
          pricePaise: "90000",
          status: "ACTIVE",
          stockQuantity: 3,
        });
      const v2: string = prod2.body.data.variants[0].id;

      // Create an expired reservation on v1+v2, an active reservation on v1+v2, and two carts in opposite item order!
      const expCart = await createCartWithItem(host, v1, 1);
      await request(app)
        .post(`/api/v1/storefront/cart/${expCart}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId: v2, quantity: 1 });
      const expOnline = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "stress-expired-001")
        .send(makeCheckoutBody(expCart, { paymentMethod: "ONLINE" }));
      expect(expOnline.status).toBe(201);

      const capCart = await createCartWithItem(host, v2, 1);
      await request(app)
        .post(`/api/v1/storefront/cart/${capCart}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId: v1, quantity: 1 });
      const capOnline = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", "stress-capture-001")
        .send(makeCheckoutBody(capCart, { paymentMethod: "ONLINE" }));
      expect(capOnline.status).toBe(201);

      // Expire the first reservation
      await db.inventoryReservation.updateMany({
        where: { orderId: expOnline.body.data.order.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      // Two new carts adding v1/v2 in OPPOSITE order
      const cartForward = await createCartWithItem(host, v1, 1);
      await request(app)
        .post(`/api/v1/storefront/cart/${cartForward}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId: v2, quantity: 1 });

      const cartReverse = await createCartWithItem(host, v2, 1);
      await request(app)
        .post(`/api/v1/storefront/cart/${cartReverse}/items`)
        .set("x-forwarded-host", host)
        .send({ variantId: v1, quantity: 1 });

      const capPaymentId: string = capOnline.body.data.payment.id;
      const capRzpOrderId: string = capOnline.body.data.razorpay.razorpayOrderId;
      const capRzpPayId = "pay_stress_capture_001";
      const capSig = crypto
        .createHmac("sha256", TEST_KEY_SECRET)
        .update(`${capRzpOrderId}|${capRzpPayId}`)
        .digest("hex");

      // Fire capture, sweeper, forward COD checkout, and reverse ONLINE checkout simultaneously!
      const [capRes, sweepRes, fwdRes, revRes] = await Promise.all([
        request(app)
          .post(`/api/v1/storefront/payments/${capPaymentId}/verify`)
          .set("x-forwarded-host", host)
          .send({
            razorpayOrderId: capRzpOrderId,
            razorpayPaymentId: capRzpPayId,
            razorpaySignature: capSig,
          }),
        sweepExpiredInventoryReservations(db),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "stress-fwd-cod-001")
          .send(makeCheckoutBody(cartForward, { paymentMethod: "COD" })),
        request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", "stress-rev-online-001")
          .send(makeCheckoutBody(cartReverse, { paymentMethod: "ONLINE" })),
      ]);

      expect(capRes.status).toBe(200);
      expect(fwdRes.status).toBe(201);
      expect(revRes.status).toBe(201);
      expect(sweepRes.reapedReservations).toBeGreaterThanOrEqual(0);
      await assertInventoryAccountingInvariant(db);

      // Verify withSerializableRetry recovers from synthetic PostgreSQL 40P01 deadlock error
      let retryAttempts = 0;
      const retryResult = await withSerializableRetry(async () => {
        retryAttempts += 1;
        if (retryAttempts === 1) {
          const deadlockErr = Object.assign(new Error("deadlock detected"), { code: "40P01" });
          throw deadlockErr;
        }
        return "recovered";
      });
      expect(retryResult).toBe("recovered");
      expect(retryAttempts).toBe(2);
    });

    it("prevents a cancelled or expired order from ever receiving a payable Razorpay session during finalization race (H1)", async () => {
      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "expiry-finalize-race",
        stockQuantity: 2,
      });

      const idempKey = "h1-expiry-finalize-race-001";
      const expectedReceipt = buildDeterministicRazorpayReceipt(storeId, idempKey);
      let enteredRazorpay!: () => void;
      const enteredPromise = new Promise<void>((r) => {
        enteredRazorpay = r;
      });
      let resumeRazorpay!: () => void;
      const resumeGate = new Promise<void>((r) => {
        resumeRazorpay = r;
      });

      createOrderImpl = async ({ amountPaise, currency, receipt }) => {
        expect(receipt).toBe(expectedReceipt);
        enteredRazorpay();
        await resumeGate;
        return {
          id: "order_rzp_after_expiry_001",
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
        };
      };

      const cart1 = await createCartWithItem(host, variantId, 2);
      const body1 = makeCheckoutBody(cart1, { paymentMethod: "ONLINE" });

      const workerPromise = request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", idempKey)
        .send(body1)
        .then((r) => r);

      await enteredPromise;

      // Expire & reap the reservation BEFORE Razorpay createOrder returns!
      const pendingOrder = await db.order.findFirstOrThrow({ where: { storeId } });
      await db.inventoryReservation.updateMany({
        where: { orderId: pendingOrder.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      const swept = await sweepExpiredInventoryReservations(db);
      expect(swept.reapedReservations).toBe(1);
      expect(swept.cancelledOrders).toBe(1);

      // Now let Razorpay createOrder finish and enter finalizeRazorpayOrderFenced
      resumeRazorpay();
      const workerRes = await workerPromise;

      // MUST NEVER return a payable Razorpay session for a CANCELLED order!
      expect(workerRes.status).toBe(503);
      expect(workerRes.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");
      expect(workerRes.body.data).toBeUndefined();

      // Payment preserves providerOrderId evidence & sets RECONCILIATION_REQUIRED; stock stays released!
      const paymentRow = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: expectedReceipt },
      });
      expect(paymentRow.providerOrderId).toBe("order_rzp_after_expiry_001");
      expect(paymentRow.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      expect(paymentRow.status).toBe("FAILED");

      const invRow = await db.inventory.findUniqueOrThrow({ where: { variantId } });
      expect(invRow.quantity).toBe(2);
      expect(invRow.reserved).toBe(0);
      await assertInventoryAccountingInvariant(db);

      // Re-trying with the same Idempotency-Key MUST stay blocked in reconciliation, never returning a payable session
      const retryClosed = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", idempKey)
        .send(body1);
      expect(retryClosed.status).toBe(503);
      expect(retryClosed.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");
    });

    it("rolls back stale worker via DB-level fencing without heartbeat short-circuiting AND renews active lease via heartbeat", async () => {
      // --- Part 1: DB-level fencing rollback with heartbeat disabled (60s interval > test duration) ---
      let dbFenceCreateImpl: (
        params: RazorpayOrderCreateParams,
      ) => Promise<RazorpayOrderResult> = async () => {
        throw new Error("unconfigured");
      };
      let dbFenceFetchImpl: (receipt: string) => Promise<RazorpayOrderResult[]> = async () => [];

      const dbFenceApp = createApp({
        db,
        verifyIdToken: async (token) => {
          const identity = USERS[token];
          if (!identity) throw new Error("Invalid token");
          return identity;
        },
        paymentOptions: {
          storefrontPaymentDeps: {
            createRazorpayOrder: (p) => dbFenceCreateImpl(p),
            fetchRazorpayOrdersByReceipt: (r) => dbFenceFetchImpl(r),
            razorpayKeySecret: TEST_KEY_SECRET,
            checkoutLeaseTtlMs: 60_000,
            checkoutHeartbeatIntervalMs: 60_000, // Heartbeat NEVER fires during test!
          },
        },
      });

      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "db-fence-no-hb",
        stockQuantity: 3,
      });

      const fenceKey = "db-fence-only-key-001";
      const fenceReceipt = buildDeterministicRazorpayReceipt(storeId, fenceKey);
      let workerAInRzp!: () => void;
      const workerAInRzpP = new Promise<void>((r) => {
        workerAInRzp = r;
      });
      let resumeWorkerA!: () => void;
      const workerAResumeP = new Promise<void>((r) => {
        resumeWorkerA = r;
      });

      dbFenceCreateImpl = async ({ amountPaise, currency, receipt }) => {
        workerAInRzp();
        await workerAResumeP;
        return {
          id: "order_rzp_stale_db_only",
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
        };
      };
      dbFenceFetchImpl = async (receipt) => [
        {
          id: "order_rzp_winner_b",
          amount: 150000,
          currency: "INR",
          receipt,
          status: "created",
        },
      ];

      const cart1 = await createCartWithItem(host, variantId, 1);
      const body1 = makeCheckoutBody(cart1, { paymentMethod: "ONLINE" });

      const workerAP = request(dbFenceApp)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", fenceKey)
        .send(body1)
        .then((r) => r);

      await workerAInRzpP;

      await db.checkoutIdempotencyKey.update({
        where: { storeId_idempotencyKey: { storeId, idempotencyKey: fenceKey } },
        data: { leaseExpiresAt: new Date(Date.now() - 5_000) },
      });

      // Worker B reclaims (claim_version -> 2), discovers order_rzp_winner_b via receipt lookup,
      // and transitions payment to RECONCILIATION_REQUIRED (no auto-adopt under Migration 011)
      const workerBRes = await request(dbFenceApp)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", fenceKey)
        .send(body1);
      expect(workerBRes.status).toBe(503);
      expect(workerBRes.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      // Worker A wakes up with heartbeat.isLeaseLost() === false -> DB-level SQL fencing MUST reject it!
      resumeWorkerA();
      const workerARes = await workerAP;
      expect(workerARes.status).toBe(409);
      expect(workerARes.body.error.code).toBe("CHECKOUT_LEASE_LOST");

      const payFinal = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: fenceReceipt },
      });
      expect(payFinal.providerOrderId).toBe("order_rzp_winner_b");
      expect(payFinal.providerOrderState).toBe("RECONCILIATION_REQUIRED");

      // --- Part 2: Active lease heartbeat renewal prevents premature hijack while Worker A is alive ---
      let hbCreateCalls = 0;
      const hbApp = createApp({
        db,
        verifyIdToken: async (token) => {
          const identity = USERS[token];
          if (!identity) throw new Error("Invalid token");
          return identity;
        },
        paymentOptions: {
          storefrontPaymentDeps: {
            createRazorpayOrder: async ({ amountPaise, currency, receipt }) => {
              hbCreateCalls += 1;
              // Longer than initial 500ms lease; 100ms heartbeat keeps lease alive!
              await new Promise((r) => setTimeout(r, 850));
              return {
                id: "order_rzp_heartbeat_alive",
                amount: Number(amountPaise),
                currency,
                receipt,
                status: "created",
              };
            },
            fetchRazorpayOrdersByReceipt: async () => [],
            razorpayKeySecret: TEST_KEY_SECRET,
            checkoutLeaseTtlMs: 500,
            checkoutHeartbeatIntervalMs: 100,
          },
        },
      });

      const hbKey = "active-heartbeat-key-001";
      const cart2 = await createCartWithItem(host, variantId, 1);
      const body2 = makeCheckoutBody(cart2, { paymentMethod: "ONLINE" });

      const hbWorkerA = request(hbApp)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", hbKey)
        .send(body2)
        .then((r) => r);

      // Wait past the initial 500ms lease (to 600ms) -> heartbeat should have extended lease so Worker B cannot hijack!
      await new Promise((r) => setTimeout(r, 600));

      const hbWorkerB = await request(hbApp)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", hbKey)
        .send(body2);
      const hbResA = await hbWorkerA;

      expect(hbResA.status).toBe(201);
      expect(hbWorkerB.status).toBe(200);
      expect(hbWorkerB.body.data.order.id).toBe(hbResA.body.data.order.id);
      expect(hbWorkerB.body.data.razorpay.razorpayOrderId).toBe("order_rzp_heartbeat_alive");
      expect(hbCreateCalls).toBe(1);

      const hbKeyRow = await db.checkoutIdempotencyKey.findUniqueOrThrow({
        where: { storeId_idempotencyKey: { storeId, idempotencyKey: hbKey } },
      });
      expect(Number(hbKeyRow.claimVersion)).toBe(1); // Never reclaimed!
      await assertInventoryAccountingInvariant(db);
    });

    it("preserves REQUESTED_UNKNOWN on lookup network failure, flags paid provider orders, and rejects malformed or mismatched Razorpay responses (H3)", async () => {
      const { storeId, host, variantId } = await setupActiveStoreWithProduct({
        slug: "h3-lookup-validation",
        stockQuantity: 10,
      });

      // 1. Lookup network failure preserves REQUESTED_UNKNOWN (never falsely marks FAILED)
      const netKey = "h3-lookup-net-fail-001";
      const netReceipt = buildDeterministicRazorpayReceipt(storeId, netKey);
      let netCreateCalls = 0;
      createOrderImpl = async () => {
        netCreateCalls += 1;
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_TIMEOUT",
          message: "Timed out",
          isDefinitiveRejection: false,
        });
      };
      fetchOrdersImpl = async () => {
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_ORDER_LOOKUP_FAILED",
          message: "Network failure during lookup",
          isDefinitiveRejection: false,
        });
      };

      const c1 = await createCartWithItem(host, variantId, 1);
      const netRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", netKey)
        .send(makeCheckoutBody(c1, { paymentMethod: "ONLINE" }));
      expect(netRes.status).toBe(503);
      expect(netRes.body.error.code).toBe("CHECKOUT_PROVIDER_STATE_UNKNOWN");
      expect(netCreateCalls).toBe(1);

      const netPay = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: netReceipt },
      });
      expect(netPay.providerOrderState).toBe("REQUESTED_UNKNOWN");
      expect(netPay.providerOrderId).toBeNull();

      // 2. Razorpay status === 'paid' on lookup is NOT adopted as an unpaid checkout -> RECONCILIATION_REQUIRED
      const paidKey = "h3-paid-status-001";
      const paidReceipt = buildDeterministicRazorpayReceipt(storeId, paidKey);
      createOrderImpl = async () => {
        throw new RazorpayApiError({
          statusCode: 503,
          code: "RAZORPAY_TIMEOUT",
          message: "Timed out",
          isDefinitiveRejection: false,
        });
      };
      fetchOrdersImpl = async (receipt) => [
        {
          id: "order_rzp_already_paid",
          amount: 150000,
          currency: "INR",
          receipt,
          status: "paid",
        },
      ];

      const c2 = await createCartWithItem(host, variantId, 1);
      const paidRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", paidKey)
        .send(makeCheckoutBody(c2, { paymentMethod: "ONLINE" }));
      expect(paidRes.status).toBe(503);
      expect(paidRes.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");

      const paidPay = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: paidReceipt },
      });
      expect(paidPay.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      expect(paidPay.providerOrderId).toBe("order_rzp_already_paid");

      // 3. Invalid response structure from createRazorpayOrder & lookup preserves REQUESTED_UNKNOWN
      const badShapeKey = "h3-bad-shape-001";
      const badShapeReceipt = buildDeterministicRazorpayReceipt(storeId, badShapeKey);
      createOrderImpl = async () => ({ bad: "object" }) as unknown as RazorpayOrderResult;
      fetchOrdersImpl = async () => [{ broken: true }] as unknown as RazorpayOrderResult[];

      const c3 = await createCartWithItem(host, variantId, 1);
      const badShapeRes = await request(app)
        .post("/api/v1/storefront/checkout")
        .set("x-forwarded-host", host)
        .set("Idempotency-Key", badShapeKey)
        .send(makeCheckoutBody(c3, { paymentMethod: "ONLINE" }));
      expect(badShapeRes.status).toBe(503);
      expect(badShapeRes.body.error.code).toBe("CHECKOUT_PROVIDER_STATE_UNKNOWN");
      const badShapePay = await db.payment.findUniqueOrThrow({
        where: { providerOrderReceipt: badShapeReceipt },
      });
      expect(badShapePay.providerOrderState).toBe("REQUESTED_UNKNOWN");

      // 4. Receipt mismatch, amount mismatch, and currency mismatch rejected -> RECONCILIATION_REQUIRED
      const mismatchCases: Array<{
        key: string;
        override: Partial<RazorpayOrderResult>;
      }> = [
        { key: "h3-mismatch-receipt-001", override: { receipt: "rcpt_completely_wrong" } },
        { key: "h3-mismatch-amount-001", override: { amount: 99900 } },
        { key: "h3-mismatch-currency-001", override: { currency: "USD" } },
      ];

      for (const tc of mismatchCases) {
        const expectedRcpt = buildDeterministicRazorpayReceipt(storeId, tc.key);
        createOrderImpl = async ({ amountPaise, currency, receipt }) => ({
          id: `order_mismatch_${tc.key}`,
          amount: Number(amountPaise),
          currency,
          receipt,
          status: "created",
          ...tc.override,
        });
        const cartM = await createCartWithItem(host, variantId, 1);
        const resM = await request(app)
          .post("/api/v1/storefront/checkout")
          .set("x-forwarded-host", host)
          .set("Idempotency-Key", tc.key)
          .send(makeCheckoutBody(cartM, { paymentMethod: "ONLINE" }));
        expect(resM.status).toBe(503);
        expect(resM.body.error.code).toBe("PAYMENT_RECONCILIATION_REQUIRED");
        const payM = await db.payment.findUniqueOrThrow({
          where: { providerOrderReceipt: expectedRcpt },
        });
        expect(payM.providerOrderState).toBe("RECONCILIATION_REQUIRED");
      }

      await assertInventoryAccountingInvariant(db);
    });
  },
);
