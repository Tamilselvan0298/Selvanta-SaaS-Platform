"use client";

import type {
  ApiErrorResponse,
  ApiResponse,
  CartView,
  CheckoutResult,
  Order,
  PublicPaymentMethodsConfig,
} from "@selvanta/shared-types";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getCartStorageKey, notifyCartUpdated } from "@/components/CartBadgeLink";
import { formatPaiseInr } from "@/lib/money";
import {
  clearCheckoutIdempotencyKey,
  clearCheckoutReconciliationHoldOnBackendResolution,
  DEFAULT_RECONCILIATION_HOLD_MESSAGE,
  getSafeSessionStorage,
  isReconciliationHoldError,
  markCheckoutReconciliationHold,
  readCheckoutIdempotencyState,
  resolveCheckoutIdempotencyKey,
  shouldRotateIdempotencyKeyOnError,
  type StoredCheckoutIdempotency,
} from "./checkout-idempotency";

interface RazorpayCheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

interface CheckoutClientProps {
  storeName: string;
  storeSlug: string;
  paymentMethods: PublicPaymentMethodsConfig;
  primaryColor: string;
  cardBg: string;
  borderColor: string;
  mutedText: string;
  textColor: string;
}

export function CheckoutClient({
  storeName,
  storeSlug,
  paymentMethods,
  primaryColor,
  cardBg,
  borderColor,
  mutedText,
  textColor,
}: CheckoutClientProps) {
  const [cart, setCart] = useState<CartView | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reconciliationHoldMessage, setReconciliationHoldMessage] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  const [selectedMethod, setSelectedMethod] = useState<"COD" | "ONLINE">(
    paymentMethods.codEnabled ? "COD" : "ONLINE",
  );
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("Tamil Nadu");
  const [postalCode, setPostalCode] = useState("");
  const idempotencyRef = useRef<StoredCheckoutIdempotency | null>(null);
  const submitLockRef = useRef(false);

  useEffect(() => {
    const cartId = window.sessionStorage.getItem(getCartStorageKey(storeSlug));
    if (!cartId) {
      setLoading(false);
      return;
    }
    void fetch(`/api/storefront/cart/${encodeURIComponent(cartId)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        const json = (await res.json()) as ApiResponse<CartView>;
        return json.data;
      })
      .then((data) => {
        setCart(data);
        if (data) {
          const storage = getSafeSessionStorage();
          const existing = readCheckoutIdempotencyState(storage, data.id, idempotencyRef);
          if (data.hasUnresolvedReconciliation === true) {
            const backendMsg =
              data.reconciliationBlockMessage ?? DEFAULT_RECONCILIATION_HOLD_MESSAGE;
            if (existing) {
              markCheckoutReconciliationHold({
                storage,
                cartId: data.id,
                inMemoryRef: idempotencyRef,
                message: backendMsg,
              });
            }
            setReconciliationHoldMessage(backendMsg);
          } else if (data.hasUnresolvedReconciliation === false) {
            if (existing?.reconciliationBlocked) {
              clearCheckoutReconciliationHoldOnBackendResolution({
                storage,
                cartId: data.id,
                inMemoryRef: idempotencyRef,
                backendConfirmedResolved: true,
              });
            }
            setReconciliationHoldMessage(null);
          } else if (existing?.reconciliationBlocked) {
            setReconciliationHoldMessage(
              existing.reconciliationMessage ?? DEFAULT_RECONCILIATION_HOLD_MESSAGE,
            );
          }
        }
      })
      .finally(() => setLoading(false));
  }, [storeSlug]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!cart || submitLockRef.current || reconciliationHoldMessage) return;
    submitLockRef.current = true;
    setSubmitting(true);
    setError(null);

    const storage = getSafeSessionStorage();
    let keepLockForRazorpayModal = false;

    try {
      const requestPayload = {
        cartId: cart.id,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: customerEmail.trim() || null,
        shippingAddressLine1: addressLine1.trim(),
        shippingAddressLine2: addressLine2.trim() || null,
        shippingCity: city.trim(),
        shippingState: stateName.trim(),
        shippingPostalCode: postalCode.trim(),
        paymentMethod: selectedMethod,
        provider: selectedMethod === "ONLINE" ? "RAZORPAY" : "COD",
      };
      const payloadSignature = JSON.stringify(requestPayload);
      const resolvedKey = resolveCheckoutIdempotencyKey({
        cartId: cart.id,
        payloadSignature,
        storage,
        inMemoryRef: idempotencyRef,
      });

      if (resolvedKey.blocked) {
        setReconciliationHoldMessage(resolvedKey.message);
        setError(resolvedKey.message);
        return;
      }

      const res = await fetch("/api/storefront/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": resolvedKey.key,
        },
        body: JSON.stringify(requestPayload),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as Partial<ApiErrorResponse>;
        const errorCode = errBody.error?.code;
        const detailMsg = errBody.error?.details?.[0]?.message;
        const errMessage = detailMsg ?? errBody.error?.message ?? "Checkout failed.";

        if (isReconciliationHoldError(errorCode)) {
          const held = markCheckoutReconciliationHold({
            storage,
            cartId: cart.id,
            inMemoryRef: idempotencyRef,
            message: errMessage,
          });
          setReconciliationHoldMessage(
            held?.reconciliationMessage ?? DEFAULT_RECONCILIATION_HOLD_MESSAGE,
          );
        } else if (shouldRotateIdempotencyKeyOnError(errorCode)) {
          clearCheckoutIdempotencyKey(storage, cart.id, idempotencyRef);
        }
        throw new Error(errMessage);
      }

      const json = (await res.json()) as ApiResponse<CheckoutResult>;
      const checkout = json.data;

      if (selectedMethod === "COD" || !checkout.razorpay) {
        clearCheckoutIdempotencyKey(storage, cart.id, idempotencyRef);
        try {
          window.sessionStorage.removeItem(getCartStorageKey(storeSlug));
        } catch {
          // ignore inaccessible storage
        }
        notifyCartUpdated(0);
        setConfirmedOrder(checkout.order);
        return;
      }

      // Launch official Razorpay Checkout modal (GPay, PhonePe, UPI, Cards, NetBanking)
      const scriptLoaded = await loadRazorpayScript();
      if (!scriptLoaded || !window.Razorpay) {
        throw new Error("Could not load Razorpay Checkout SDK. Please try again.");
      }

      const rzp = new window.Razorpay({
        key: checkout.razorpay.keyId,
        amount: Number(checkout.razorpay.amountPaise),
        currency: checkout.razorpay.currency,
        name: storeName,
        description: `Order ${checkout.order.orderNumber}`,
        order_id: checkout.razorpay.razorpayOrderId,
        prefill: {
          name: customerName.trim(),
          email: customerEmail.trim() || undefined,
          contact: customerPhone.trim(),
        },
        theme: { color: primaryColor },
        handler: async (response: RazorpayCheckoutResponse) => {
          try {
            const verifyRes = await fetch(
              `/api/storefront/payments/${encodeURIComponent(checkout.payment.id)}/verify`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  razorpayOrderId: response.razorpay_order_id,
                  razorpayPaymentId: response.razorpay_payment_id,
                  razorpaySignature: response.razorpay_signature,
                }),
              },
            );
            if (!verifyRes.ok) {
              const verifyErr = (await verifyRes.json()) as Partial<ApiErrorResponse>;
              throw new Error(verifyErr.error?.message ?? "Payment signature verification failed.");
            }
            const verifiedJson = (await verifyRes.json()) as ApiResponse<{ order: Order }>;
            clearCheckoutIdempotencyKey(storage, cart.id, idempotencyRef);
            try {
              window.sessionStorage.removeItem(getCartStorageKey(storeSlug));
            } catch {
              // ignore inaccessible storage
            }
            notifyCartUpdated(0);
            setConfirmedOrder(verifiedJson.data.order);
          } catch (verifyError) {
            setError(
              verifyError instanceof Error ? verifyError.message : "Payment verification failed.",
            );
          } finally {
            submitLockRef.current = false;
            setSubmitting(false);
          }
        },
        modal: {
          ondismiss: () => {
            submitLockRef.current = false;
            setSubmitting(false);
            setError("Payment was cancelled. Your order remains pending payment.");
          },
        },
      });

      keepLockForRazorpayModal = true;
      rzp.open();
      return;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to place order.");
    } finally {
      if (!keepLockForRazorpayModal) {
        submitLockRef.current = false;
        setSubmitting(false);
      }
    }
  };

  if (confirmedOrder) {
    return (
      <section
        className="mx-auto max-w-2xl space-y-5 rounded-3xl border p-8"
        style={{ borderColor, backgroundColor: cardBg }}
      >
        <span className="inline-block rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-600">
          Order Confirmed (
          {confirmedOrder.paymentMethod === "ONLINE" ? "Paid Online" : "Cash on Delivery"})
        </span>
        <h1 className="text-2xl font-bold">Thank you, {confirmedOrder.customerName}!</h1>
        <p className="text-sm" style={{ color: mutedText }}>
          Order number:{" "}
          <strong className="font-mono" style={{ color: textColor }}>
            {confirmedOrder.orderNumber}
          </strong>
        </p>

        <div className="space-y-2 border-y py-4 text-sm" style={{ borderColor }}>
          {confirmedOrder.items.map((item) => (
            <div key={item.id} className="flex justify-between">
              <span>
                {item.productName} × {item.quantity}
              </span>
              <span className="font-mono font-semibold">{formatPaiseInr(item.lineTotalPaise)}</span>
            </div>
          ))}
          <div className="flex justify-between pt-2 text-base font-bold">
            <span>
              {confirmedOrder.paymentMethod === "ONLINE"
                ? "Amount Paid"
                : "Total Payable on Delivery"}
            </span>
            <span className="font-mono">{formatPaiseInr(confirmedOrder.totalPaise)}</span>
          </div>
        </div>

        <p className="text-xs" style={{ color: mutedText }}>
          Shipping to: {confirmedOrder.shippingAddressLine1}, {confirmedOrder.shippingCity},{" "}
          {confirmedOrder.shippingState} — {confirmedOrder.shippingPostalCode}
        </p>

        <Link
          href="/products"
          className="inline-flex rounded-full px-6 py-2.5 text-sm font-semibold text-white"
          style={{ backgroundColor: primaryColor }}
        >
          Continue Shopping
        </Link>
      </section>
    );
  }

  if (loading) {
    return (
      <div
        className="rounded-2xl border p-8 text-sm"
        style={{ borderColor, backgroundColor: cardBg }}
      >
        Preparing checkout...
      </div>
    );
  }

  if (!cart || cart.items.length === 0) {
    return (
      <div
        className="mx-auto max-w-xl rounded-2xl border p-10 text-center"
        style={{ borderColor, backgroundColor: cardBg }}
      >
        <h1 className="text-xl font-bold">Your cart is empty</h1>
        <Link
          href="/products"
          className="mt-5 inline-flex rounded-full px-6 py-2.5 text-sm font-semibold text-white"
          style={{ backgroundColor: primaryColor }}
        >
          Browse Products
        </Link>
      </div>
    );
  }

  const inputStyle = {
    borderColor,
    backgroundColor: "transparent",
    color: textColor,
  };

  return (
    <div className="grid gap-8 lg:grid-cols-3">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5 lg:col-span-2">
        <h1 className="text-2xl font-bold">Checkout</h1>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-500"
          >
            {error}
          </div>
        )}

        <div
          className="space-y-4 rounded-2xl border p-6"
          style={{ borderColor, backgroundColor: cardBg }}
        >
          <h2 className="text-sm font-bold">1. Customer &amp; Delivery Address</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium">Full name *</label>
              <input
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Arun Kumar"
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm"
                style={inputStyle}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">Indian mobile number *</label>
              <input
                required
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm"
                style={inputStyle}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium">Email (optional)</label>
            <input
              type="email"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              placeholder="customer@example.com"
              className="w-full rounded-xl border px-3.5 py-2.5 text-sm"
              style={inputStyle}
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium">Address line 1 *</label>
            <input
              required
              value={addressLine1}
              onChange={(e) => setAddressLine1(e.target.value)}
              placeholder="House / Flat, Street name"
              className="w-full rounded-xl border px-3.5 py-2.5 text-sm"
              style={inputStyle}
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium">Address line 2 (optional)</label>
            <input
              value={addressLine2}
              onChange={(e) => setAddressLine2(e.target.value)}
              placeholder="Area / Landmark"
              className="w-full rounded-xl border px-3.5 py-2.5 text-sm"
              style={inputStyle}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">City *</label>
              <input
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Chennai"
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm"
                style={inputStyle}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">State *</label>
              <input
                required
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                placeholder="Tamil Nadu"
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm"
                style={inputStyle}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium">6-digit PIN code *</label>
              <input
                required
                maxLength={6}
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                placeholder="600001"
                className="w-full rounded-xl border px-3.5 py-2.5 font-mono text-sm"
                style={inputStyle}
              />
            </div>
          </div>
        </div>

        <div
          className="space-y-3 rounded-2xl border p-6"
          style={{ borderColor, backgroundColor: cardBg }}
        >
          <h2 className="text-sm font-bold">2. Payment Method</h2>

          {paymentMethods.codEnabled && (
            <label
              className="flex cursor-pointer items-start gap-3 rounded-xl border p-4"
              style={{
                borderColor: selectedMethod === "COD" ? primaryColor : borderColor,
              }}
            >
              <input
                type="radio"
                name="paymentMethod"
                checked={selectedMethod === "COD"}
                onChange={() => setSelectedMethod("COD")}
                className="mt-0.5"
              />
              <div>
                <p className="text-sm font-semibold">Cash on Delivery (COD)</p>
                <p className="text-xs" style={{ color: mutedText }}>
                  Pay in cash or UPI when your order arrives at your doorstep.
                </p>
              </div>
            </label>
          )}

          {paymentMethods.razorpayEnabled && (
            <label
              className="flex cursor-pointer items-start gap-3 rounded-xl border p-4"
              style={{
                borderColor: selectedMethod === "ONLINE" ? primaryColor : borderColor,
              }}
            >
              <input
                type="radio"
                name="paymentMethod"
                checked={selectedMethod === "ONLINE"}
                onChange={() => setSelectedMethod("ONLINE")}
                className="mt-0.5"
              />
              <div>
                <p className="text-sm font-semibold">
                  Pay Online via Razorpay (UPI · GPay · PhonePe · Cards)
                </p>
                <p className="text-xs" style={{ color: mutedText }}>
                  {paymentMethods.supportedOnlineLabels.join(" · ")}
                </p>
                {paymentMethods.razorpayKeyId?.startsWith("rzp_test_") && (
                  <p className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-sky-800">
                    <strong>Test Mode Tip:</strong> Don&apos;t scan the dummy QR with your phone
                    app. Inside Razorpay, pick <strong>UPI ID</strong> and enter{" "}
                    <code className="font-mono font-bold">success@razorpay</code> (or pick{" "}
                    <strong>Netbanking → Success</strong>) to mark as Paid.
                  </p>
                )}
              </div>
            </label>
          )}

          {!paymentMethods.codEnabled && !paymentMethods.razorpayEnabled && (
            <p className="text-xs text-rose-500">
              No payment methods are currently enabled for this store.
            </p>
          )}

          {reconciliationHoldMessage && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-900">
              <strong>Payment Verification Required:</strong> {reconciliationHoldMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              Boolean(reconciliationHoldMessage) ||
              (!paymentMethods.codEnabled && !paymentMethods.razorpayEnabled)
            }
            className="w-full rounded-xl px-6 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            {reconciliationHoldMessage
              ? "Checkout Paused Pending Payment Verification"
              : submitting
                ? "Processing..."
                : selectedMethod === "ONLINE"
                  ? `Pay Online · ${formatPaiseInr(cart.subtotalPaise)}`
                  : `Place COD Order · ${formatPaiseInr(cart.subtotalPaise)}`}
          </button>
        </div>
      </form>

      <aside
        className="h-fit space-y-4 rounded-2xl border p-6"
        style={{ borderColor, backgroundColor: cardBg }}
      >
        <h2 className="text-base font-bold">Items ({cart.itemCount})</h2>
        <div className="space-y-2 text-xs">
          {cart.items.map((item) => (
            <div key={item.id} className="flex justify-between gap-2">
              <span>
                {item.productName} × {item.quantity}
              </span>
              <span className="font-mono font-semibold">{formatPaiseInr(item.lineTotalPaise)}</span>
            </div>
          ))}
        </div>
        <div
          className="flex justify-between border-t pt-3 text-base font-bold"
          style={{ borderColor }}
        >
          <span>Total</span>
          <span className="font-mono">{formatPaiseInr(cart.subtotalPaise)}</span>
        </div>
      </aside>
    </div>
  );
}
