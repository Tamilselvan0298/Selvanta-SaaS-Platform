"use client";

import type { ApiErrorResponse, ApiResponse, CartView } from "@selvanta/shared-types";
import Link from "next/link";
import { useState } from "react";
import { getCartStorageKey, notifyCartUpdated } from "./CartBadgeLink";

interface AddToCartControlProps {
  storeSlug: string;
  variantId: string;
  availableStock: number;
  primaryColor: string;
}

export function AddToCartControl({
  storeSlug,
  variantId,
  availableStock,
  primaryColor,
}: AddToCartControlProps) {
  const [quantity, setQuantity] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async () => {
    setSubmitting(true);
    setError(null);
    setAdded(false);

    try {
      const storageKey = getCartStorageKey(storeSlug);
      let cartId = window.sessionStorage.getItem(storageKey);

      if (!cartId) {
        const createRes = await fetch("/api/storefront/cart", { method: "POST" });
        if (!createRes.ok) {
          throw new Error("Unable to initialize shopping cart.");
        }
        const created = (await createRes.json()) as ApiResponse<CartView>;
        cartId = created.data.id;
        window.sessionStorage.setItem(storageKey, cartId);
      }

      let addRes = await fetch(`/api/storefront/cart/${encodeURIComponent(cartId)}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variantId, quantity }),
      });

      // If previous session cart expired or belonged to a reset DB, create a fresh cart once
      if (addRes.status === 404) {
        const freshRes = await fetch("/api/storefront/cart", { method: "POST" });
        if (!freshRes.ok) throw new Error("Unable to create cart.");
        const fresh = (await freshRes.json()) as ApiResponse<CartView>;
        cartId = fresh.data.id;
        window.sessionStorage.setItem(storageKey, cartId);
        addRes = await fetch(`/api/storefront/cart/${encodeURIComponent(cartId)}/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ variantId, quantity }),
        });
      }

      if (!addRes.ok) {
        const errBody = (await addRes.json()) as Partial<ApiErrorResponse>;
        throw new Error(errBody.error?.message ?? "Unable to add product to cart.");
      }

      const updated = (await addRes.json()) as ApiResponse<CartView>;
      notifyCartUpdated(updated.data.itemCount);
      setAdded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add to cart.");
    } finally {
      setSubmitting(false);
    }
  };

  if (availableStock <= 0) {
    return (
      <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-500">
        Currently out of stock
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center overflow-hidden rounded-xl border border-slate-400/30">
          <button
            type="button"
            onClick={() => setQuantity((q) => Math.max(1, q - 1))}
            className="px-3.5 py-2.5 text-sm font-semibold hover:bg-black/5"
            aria-label="Decrease quantity"
          >
            −
          </button>
          <span className="min-w-[2.5rem] text-center font-mono text-sm font-semibold">
            {quantity}
          </span>
          <button
            type="button"
            onClick={() => setQuantity((q) => Math.min(availableStock, q + 1))}
            className="px-3.5 py-2.5 text-sm font-semibold hover:bg-black/5"
            aria-label="Increase quantity"
          >
            +
          </button>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleAdd()}
          className="flex-1 rounded-xl px-6 py-3 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          style={{ backgroundColor: primaryColor }}
        >
          {submitting ? "Adding..." : "Add to Cart"}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs font-medium text-rose-500">
          {error}
        </p>
      )}

      {added && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <span>Added to your shopping cart!</span>
          <Link href="/cart" className="font-bold underline">
            View Cart &amp; Checkout →
          </Link>
        </div>
      )}
    </div>
  );
}
