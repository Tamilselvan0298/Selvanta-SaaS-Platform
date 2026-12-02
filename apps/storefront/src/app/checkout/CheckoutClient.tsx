"use client";

import type { ApiErrorResponse, ApiResponse, CartView, Order } from "@selvanta/shared-types";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { getCartStorageKey, notifyCartUpdated } from "@/components/CartBadgeLink";
import { formatPaiseInr } from "@/lib/money";

interface CheckoutClientProps {
  storeSlug: string;
  primaryColor: string;
  cardBg: string;
  borderColor: string;
  mutedText: string;
  textColor: string;
}

export function CheckoutClient({
  storeSlug,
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
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("Tamil Nadu");
  const [postalCode, setPostalCode] = useState("");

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
      .then((data) => setCart(data))
      .finally(() => setLoading(false));
  }, [storeSlug]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!cart) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/storefront/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cartId: cart.id,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim() || null,
          shippingAddressLine1: addressLine1.trim(),
          shippingAddressLine2: addressLine2.trim() || null,
          shippingCity: city.trim(),
          shippingState: stateName.trim(),
          shippingPostalCode: postalCode.trim(),
          paymentMethod: "COD",
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json()) as Partial<ApiErrorResponse>;
        const detailMsg = errBody.error?.details?.[0]?.message;
        throw new Error(detailMsg ?? errBody.error?.message ?? "Checkout failed.");
      }

      const json = (await res.json()) as ApiResponse<Order>;
      window.sessionStorage.removeItem(getCartStorageKey(storeSlug));
      notifyCartUpdated(0);
      setConfirmedOrder(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to place order.");
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmedOrder) {
    return (
      <section
        className="mx-auto max-w-2xl space-y-5 rounded-3xl border p-8"
        style={{ borderColor, backgroundColor: cardBg }}
      >
        <span className="inline-block rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-600">
          Order Confirmed (Cash on Delivery)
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
            <span>Total Payable on Delivery</span>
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
        <h1 className="text-2xl font-bold">Checkout — Cash on Delivery (COD)</h1>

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
          <h2 className="text-sm font-bold">Customer &amp; Delivery Address</h2>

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

          <div className="rounded-xl border p-3 text-xs" style={{ borderColor }}>
            <strong>Payment method:</strong> Cash on Delivery (COD). Online Razorpay/Cashfree
            checkout will be enabled in Sprint 6 after gateway approval.
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl px-6 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            {submitting
              ? "Placing Order..."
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
