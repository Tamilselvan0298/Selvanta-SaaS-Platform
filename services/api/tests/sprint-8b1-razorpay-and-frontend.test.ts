import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearCheckoutIdempotencyKey,
  clearCheckoutReconciliationHoldOnBackendResolution,
  getCheckoutIdempotencyStorageKey,
  isReconciliationHoldError,
  markCheckoutReconciliationHold,
  readCheckoutIdempotencyState,
  resolveCheckoutIdempotencyKey,
  runWithSyncSubmitLock,
  shouldRotateIdempotencyKeyOnError,
  type MutableRefLike,
  type StorageLike,
  type StoredCheckoutIdempotency,
} from "../../../apps/storefront/src/app/checkout/checkout-idempotency.js";
import { SelvantaApiClient } from "../../../packages/api-client/src/client.js";
import {
  fetchRazorpayOrdersByReceipt,
  parseRazorpayOrderResult,
  RAZORPAY_MAX_LOOKUP_PAGES,
  RAZORPAY_ORDERS_PAGE_SIZE,
} from "../src/integrations/razorpay/index.js";

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe("Sprint 8B-1: Razorpay HTTP receipt lookup & storefront checkout idempotency unit tests", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("queries GET /v1/orders with count=100, paginates safely, rejects invalid shapes, and fails closed on truncation", async () => {
    const requestedUrls: string[] = [];

    // 1. Multi-page pagination (100 items on page 0 -> 1 item on page 1)
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes("skip=0")) {
        const items = Array.from({ length: RAZORPAY_ORDERS_PAGE_SIZE }, (_, idx) => ({
          id: `order_p0_${idx}`,
          amount: 150000,
          currency: "INR",
          receipt: "rcpt_paginated_001",
          status: "created",
        }));
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "order_p1_0",
              amount: 150000,
              currency: "INR",
              receipt: "rcpt_paginated_001",
              status: "created",
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const orders = await fetchRazorpayOrdersByReceipt("rcpt_paginated_001", {
      keyId: "rzp_test_key",
      keySecret: "rzp_test_secret",
    });

    expect(requestedUrls).toEqual([
      "https://api.razorpay.com/v1/orders?receipt=rcpt_paginated_001&count=100&skip=0",
      "https://api.razorpay.com/v1/orders?receipt=rcpt_paginated_001&count=100&skip=100",
    ]);
    expect(orders).toHaveLength(101);

    // 2. Truncation guard: hitting RAZORPAY_MAX_LOOKUP_PAGES full pages throws RAZORPAY_LOOKUP_TRUNCATED
    let pageCalls = 0;
    globalThis.fetch = vi.fn(async () => {
      pageCalls += 1;
      const items = Array.from({ length: RAZORPAY_ORDERS_PAGE_SIZE }, (_, idx) => ({
        id: `order_trunc_${pageCalls}_${idx}`,
        amount: 150000,
        currency: "INR",
        receipt: "rcpt_trunc_001",
        status: "created",
      }));
      return new Response(JSON.stringify({ items }), { status: 200 });
    }) as typeof fetch;

    await expect(
      fetchRazorpayOrdersByReceipt("rcpt_trunc_001", {
        keyId: "rzp_test_key",
        keySecret: "rzp_test_secret",
      }),
    ).rejects.toMatchObject({ code: "RAZORPAY_LOOKUP_TRUNCATED", statusCode: 503 });
    expect(pageCalls).toBe(RAZORPAY_MAX_LOOKUP_PAGES);

    // 3. Invalid response structure (missing items array or invalid item) rejected with RAZORPAY_INVALID_RESPONSE
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ unexpected: true }), { status: 200 }),
    ) as typeof fetch;
    await expect(
      fetchRazorpayOrdersByReceipt("rcpt_bad_001", {
        keyId: "rzp_test_key",
        keySecret: "rzp_test_secret",
      }),
    ).rejects.toMatchObject({ code: "RAZORPAY_INVALID_RESPONSE", statusCode: 503 });

    expect(() => parseRazorpayOrderResult({ id: "", amount: -5, currency: "I" })).toThrow(
      /missing required/i,
    );
  });

  it("reuses persisted sessionStorage key after reload, enforces persistent reconciliation hold, preserves key on timeout/UNKNOWN, rotates only on safe closure, and prevents double-submit", async () => {
    const storage = createMemoryStorage();
    const cartId = "11111111-1111-4111-8111-111111111111";
    const sig1 = JSON.stringify({ cartId, city: "Chennai", paymentMethod: "ONLINE" });
    const sig2 = JSON.stringify({ cartId, city: "Coimbatore", paymentMethod: "ONLINE" });

    let keySeq = 0;
    const genKey = () => {
      keySeq += 1;
      return `front-idemp-key-000${keySeq}`;
    };

    // 1. Initial submit creates & persists key in sessionStorage scoped to cartId
    const refBeforeReload: MutableRefLike<StoredCheckoutIdempotency | null> = { current: null };
    const r1 = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage,
      inMemoryRef: refBeforeReload,
      generateKey: genKey,
    });
    expect(r1).toEqual({ blocked: false, key: "front-idemp-key-0001" });
    expect(storage.getItem(getCheckoutIdempotencyStorageKey(cartId))).toContain(
      "front-idemp-key-0001",
    );

    // 2. Simulated page reload (fresh empty inMemoryRef) reuses the EXACT same key from sessionStorage
    const refAfterReload: MutableRefLike<StoredCheckoutIdempotency | null> = { current: null };
    const rAfterReload = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage,
      inMemoryRef: refAfterReload,
      generateKey: genKey,
    });
    expect(rAfterReload).toEqual({ blocked: false, key: "front-idemp-key-0001" });

    // 3. Network timeout / UNKNOWN / IN_PROGRESS preserve the existing key (never rotate)
    expect(shouldRotateIdempotencyKeyOnError(undefined)).toBe(false);
    expect(shouldRotateIdempotencyKeyOnError("CHECKOUT_PROVIDER_STATE_UNKNOWN")).toBe(false);
    expect(shouldRotateIdempotencyKeyOnError("CHECKOUT_IN_PROGRESS")).toBe(false);
    expect(shouldRotateIdempotencyKeyOnError("INTERNAL_ERROR")).toBe(false);

    const rAfterTimeout = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage,
      inMemoryRef: refAfterReload,
      generateKey: genKey,
    });
    expect(rAfterTimeout).toEqual({ blocked: false, key: "front-idemp-key-0001" });

    // 4. PAYMENT_RECONCILIATION_REQUIRED MUST NOT rotate key; MUST persist reconciliationBlocked: true
    expect(shouldRotateIdempotencyKeyOnError("PAYMENT_RECONCILIATION_REQUIRED")).toBe(false);
    expect(isReconciliationHoldError("PAYMENT_RECONCILIATION_REQUIRED")).toBe(true);

    const held = markCheckoutReconciliationHold({
      storage,
      cartId,
      inMemoryRef: refAfterReload,
      message: "Do not pay again until your existing payment is verified.",
    });
    expect(held).toMatchObject({
      key: "front-idemp-key-0001",
      signature: sig1,
      reconciliationBlocked: true,
    });

    // 5. Hold survives simulated page reload AND cannot be bypassed by editing checkout fields!
    const refReloadDuringHold: MutableRefLike<StoredCheckoutIdempotency | null> = { current: null };
    const hydratedState = readCheckoutIdempotencyState(storage, cartId, refReloadDuringHold);
    expect(hydratedState?.reconciliationBlocked).toBe(true);
    expect(hydratedState?.key).toBe("front-idemp-key-0001");

    const attemptSamePayload = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage,
      inMemoryRef: refReloadDuringHold,
      generateKey: genKey,
    });
    expect(attemptSamePayload).toEqual({
      blocked: true,
      key: "front-idemp-key-0001",
      message: "Do not pay again until your existing payment is verified.",
    });

    // Editing form fields (sig2 !== sig1) MUST NOT bypass hold or generate a new key!
    const attemptEditedPayload = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig2,
      storage,
      inMemoryRef: refReloadDuringHold,
      generateKey: genKey,
    });
    expect(attemptEditedPayload).toEqual({
      blocked: true,
      key: "front-idemp-key-0001",
      message: "Do not pay again until your existing payment is verified.",
    });
    expect(keySeq).toBe(1); // Zero new keys generated while hold exists!

    // 6. Hold is NOT cleared without explicit backend resolution; clears ONLY when backendConfirmedResolved === true
    expect(
      clearCheckoutReconciliationHoldOnBackendResolution({
        storage,
        cartId,
        inMemoryRef: refReloadDuringHold,
        backendConfirmedResolved: false,
      }),
    ).toBe(false);
    expect(
      readCheckoutIdempotencyState(storage, cartId, { current: null })?.reconciliationBlocked,
    ).toBe(true);

    expect(
      clearCheckoutReconciliationHoldOnBackendResolution({
        storage,
        cartId,
        inMemoryRef: refReloadDuringHold,
        backendConfirmedResolved: true,
      }),
    ).toBe(true);
    expect(storage.getItem(getCheckoutIdempotencyStorageKey(cartId))).toBeNull();

    // After explicit backend resolution, a fresh key can now be generated
    const afterResolution = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage,
      inMemoryRef: refReloadDuringHold,
      generateKey: genKey,
    });
    expect(afterResolution).toEqual({ blocked: false, key: "front-idemp-key-0002" });

    // 7. CHECKOUT_ORDER_CLOSED (safe terminal closure) still rotates the key cleanly
    expect(shouldRotateIdempotencyKeyOnError("CHECKOUT_ORDER_CLOSED")).toBe(true);
    clearCheckoutIdempotencyKey(storage, cartId, refReloadDuringHold);
    const afterClosed = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage,
      inMemoryRef: refReloadDuringHold,
      generateKey: genKey,
    });
    expect(afterClosed).toEqual({ blocked: false, key: "front-idemp-key-0003" });

    // 8. Genuinely new payload (when NOT under hold) generates a new key
    const forNewPayload = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig2,
      storage,
      inMemoryRef: refReloadDuringHold,
      generateKey: genKey,
    });
    expect(forNewPayload).toEqual({ blocked: false, key: "front-idemp-key-0004" });

    // 9. Successful confirmation clears the persisted key
    clearCheckoutIdempotencyKey(storage, cartId, refReloadDuringHold);
    expect(refReloadDuringHold.current).toBeNull();
    expect(storage.getItem(getCheckoutIdempotencyStorageKey(cartId))).toBeNull();

    // 10. Inaccessible / throwing sessionStorage handled safely (falls back to in-memory ref)
    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new Error("SecurityError: storage denied");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    const safeRef: MutableRefLike<StoredCheckoutIdempotency | null> = { current: null };
    const fallback1 = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage: brokenStorage,
      inMemoryRef: safeRef,
      generateKey: genKey,
    });
    const fallback2 = resolveCheckoutIdempotencyKey({
      cartId,
      payloadSignature: sig1,
      storage: brokenStorage,
      inMemoryRef: safeRef,
      generateKey: genKey,
    });
    expect(fallback1).toEqual(fallback2);

    // 11. Synchronous double-submit guard prevents two simultaneous calls in the same tick
    const submitLockRef = { current: false };
    let executions = 0;
    const [firstCall, secondCall] = await Promise.all([
      runWithSyncSubmitLock(submitLockRef, async () => {
        executions += 1;
        await new Promise((r) => setTimeout(r, 30));
        return "submitted";
      }),
      runWithSyncSubmitLock(submitLockRef, async () => {
        executions += 1;
        return "duplicate";
      }),
    ]);

    expect(executions).toBe(1);
    expect(firstCall).toEqual({ skipped: false, value: "submitted" });
    expect(secondCall).toEqual({ skipped: true });
    expect(submitLockRef.current).toBe(false);
  });

  it("enforces explicit caller-supplied idempotencyKey in SelvantaApiClient.checkoutStorefrontOrder", async () => {
    const client = new SelvantaApiClient({ baseUrl: "http://localhost:8080" });

    expect(() =>
      client.checkoutStorefrontOrder(
        {
          cartId: "11111111-1111-4111-8111-111111111111",
          customerName: "Test Buyer",
          customerPhone: "+919876543210",
          shippingAddressLine1: "12 Main Rd",
          shippingCity: "Chennai",
          shippingState: "Tamil Nadu",
          shippingPostalCode: "600001",
          paymentMethod: "COD",
        },
        "short",
      ),
    ).toThrow(/idempotencyKey/i);
  });
});
