"use client";

import type { ApiErrorResponse, ApiResponse, CartView } from "@selvanta/shared-types";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getCartStorageKey, notifyCartUpdated } from "@/components/CartBadgeLink";
import { formatPaiseInr } from "@/lib/money";

interface CartClientProps {
  storeSlug: string;
  primaryColor: string;
  cardBg: string;
  borderColor: string;
  mutedText: string;
}

export function CartClient({
  storeSlug,
  primaryColor,
  cardBg,
  borderColor,
  mutedText,
}: CartClientProps) {
  const [cart, setCart] = useState<CartView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCart = useCallback(async () => {
    setLoading(true);
    setError(null);
    const cartId = window.sessionStorage.getItem(getCartStorageKey(storeSlug));
    if (!cartId) {
      setCart(null);
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`/api/storefront/cart/${encodeURIComponent(cartId)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        window.sessionStorage.removeItem(getCartStorageKey(storeSlug));
        setCart(null);
        notifyCartUpdated(0);
        return;
      }
      const json = (await res.json()) as ApiResponse<CartView>;
      setCart(json.data);
      notifyCartUpdated(json.data.itemCount);
    } catch {
      setError("Could not load your cart.");
    } finally {
      setLoading(false);
    }
  }, [storeSlug]);

  useEffect(() => {
    void loadCart();
  }, [loadCart]);

  const updateQuantity = async (itemId: string, nextQty: number) => {
    if (!cart) return;
    setBusyItemId(itemId);
    setError(null);
    try {
      const res = await fetch(
        `/api/storefront/cart/${encodeURIComponent(cart.id)}/items/${encodeURIComponent(itemId)}`,
        {
          method: nextQty <= 0 ? "DELETE" : "PATCH",
          headers: nextQty <= 0 ? undefined : { "Content-Type": "application/json" },
          body: nextQty <= 0 ? undefined : JSON.stringify({ quantity: nextQty }),
        },
      );
      if (!res.ok) {
        const errBody = (await res.json()) as Partial<ApiErrorResponse>;
        throw new Error(errBody.error?.message ?? "Failed to update cart.");
      }
      const json = (await res.json()) as ApiResponse<CartView>;
      setCart(json.data);
      notifyCartUpdated(json.data.itemCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update cart.");
    } finally {
      setBusyItemId(null);
    }
  };

  if (loading) {
    return (
      <div
        className="rounded-2xl border p-8 text-sm"
        style={{ borderColor, backgroundColor: cardBg }}
      >
        Loading your shopping cart...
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
        <p className="mt-2 text-sm" style={{ color: mutedText }}>
          Browse products and add items to your cart to place an order.
        </p>
        <Link
          href="/products"
          className="mt-6 inline-flex rounded-full px-6 py-2.5 text-sm font-semibold text-white"
          style={{ backgroundColor: primaryColor }}
        >
          Browse Products
        </Link>
      </div>
    );
  }

  return (
    <div className="grid gap-8 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <h1 className="text-2xl font-bold">Shopping Cart ({cart.itemCount})</h1>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-500"
          >
            {error}
          </div>
        )}

        <div
          className="divide-y rounded-2xl border"
          style={{ borderColor, backgroundColor: cardBg }}
        >
          {cart.items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="flex items-center gap-4">
                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt={item.productName}
                    className="h-16 w-16 rounded-xl object-cover"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-slate-500/15 text-xs font-semibold">
                    {item.productName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <Link
                    href={`/products/${encodeURIComponent(item.productSlug)}`}
                    className="text-sm font-semibold hover:underline"
                  >
                    {item.productName}
                  </Link>
                  <p className="text-xs" style={{ color: mutedText }}>
                    {formatPaiseInr(item.unitPricePaise)} each
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="flex items-center rounded-xl border" style={{ borderColor }}>
                  <button
                    type="button"
                    disabled={busyItemId === item.id}
                    onClick={() => void updateQuantity(item.id, item.quantity - 1)}
                    className="px-3 py-1.5 text-xs font-bold"
                  >
                    −
                  </button>
                  <span className="min-w-[2rem] text-center font-mono text-xs font-semibold">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    disabled={busyItemId === item.id}
                    onClick={() => void updateQuantity(item.id, item.quantity + 1)}
                    className="px-3 py-1.5 text-xs font-bold"
                  >
                    +
                  </button>
                </div>

                <p className="min-w-[5rem] text-right font-mono text-sm font-bold">
                  {formatPaiseInr(item.lineTotalPaise)}
                </p>

                <button
                  type="button"
                  disabled={busyItemId === item.id}
                  onClick={() => void updateQuantity(item.id, 0)}
                  className="text-xs font-medium text-rose-500 hover:underline"
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <aside
        className="h-fit space-y-4 rounded-2xl border p-6"
        style={{ borderColor, backgroundColor: cardBg }}
      >
        <h2 className="text-base font-bold">Order Summary</h2>
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span style={{ color: mutedText }}>Subtotal</span>
            <span className="font-mono font-semibold">{formatPaiseInr(cart.subtotalPaise)}</span>
          </div>
          <div className="flex justify-between">
            <span style={{ color: mutedText }}>Shipping</span>
            <span className="font-medium text-emerald-600">Free</span>
          </div>
          <div
            className="flex justify-between border-t pt-3 text-base font-bold"
            style={{ borderColor }}
          >
            <span>Total</span>
            <span className="font-mono">{formatPaiseInr(cart.subtotalPaise)}</span>
          </div>
        </div>

        <Link
          href="/checkout"
          className="block w-full rounded-xl px-5 py-3 text-center text-sm font-semibold text-white transition hover:opacity-90"
          style={{ backgroundColor: primaryColor }}
        >
          Proceed to Checkout (COD)
        </Link>
      </aside>
    </div>
  );
}
