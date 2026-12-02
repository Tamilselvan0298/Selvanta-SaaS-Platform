"use client";

import type { ApiResponse, CartView } from "@selvanta/shared-types";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

export function getCartStorageKey(storeSlug: string): string {
  return `selvanta_cart_${storeSlug}`;
}

export function notifyCartUpdated(count: number) {
  window.dispatchEvent(new CustomEvent("selvanta-cart-updated", { detail: { count } }));
}

export function CartBadgeLink({
  storeSlug,
  primaryColor,
}: {
  storeSlug: string;
  primaryColor: string;
}) {
  const [count, setCount] = useState(0);

  const loadCount = useCallback(async () => {
    const cartId = window.sessionStorage.getItem(getCartStorageKey(storeSlug));
    if (!cartId) {
      setCount(0);
      return;
    }
    try {
      const res = await fetch(`/api/storefront/cart/${encodeURIComponent(cartId)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setCount(0);
        return;
      }
      const json = (await res.json()) as ApiResponse<CartView>;
      setCount(json.data.itemCount);
    } catch {
      setCount(0);
    }
  }, [storeSlug]);

  useEffect(() => {
    void loadCount();
    const handler = (event: Event) => {
      const custom = event as CustomEvent<{ count?: number }>;
      if (typeof custom.detail?.count === "number") {
        setCount(custom.detail.count);
      } else {
        void loadCount();
      }
    };
    window.addEventListener("selvanta-cart-updated", handler);
    return () => window.removeEventListener("selvanta-cart-updated", handler);
  }, [loadCount]);

  return (
    <Link
      href="/cart"
      className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90"
      style={{ backgroundColor: primaryColor }}
    >
      <span>Cart</span>
      <span className="rounded-full bg-black/25 px-2 py-0.5 font-mono text-[11px]">{count}</span>
    </Link>
  );
}
