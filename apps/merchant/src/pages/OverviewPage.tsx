import { StatusBadge } from "@selvanta/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { MERCHANT_STORES_QUERY_KEY, useMerchantStores } from "../hooks/useMerchantStores";
import { buildStorefrontUrl, formatStorefrontDisplay } from "../lib/storefront-url";
import { merchantApiClient } from "../services/api";

export function OverviewPage() {
  const { stores, activeStore, isLoading, isError, error } = useMerchantStores();
  const queryClient = useQueryClient();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const canPublish = activeStore?.role === "OWNER" || activeStore?.role === "ADMIN";

  const storeDetailQuery = useQuery({
    queryKey: ["merchant", "store", activeStore?.id],
    queryFn: async () => {
      if (!activeStore) return null;
      return (await merchantApiClient.getStore(activeStore.id)).data;
    },
    enabled: Boolean(activeStore?.id),
  });

  const productsQuery = useQuery({
    queryKey: ["merchant", "products", activeStore?.id],
    queryFn: async () =>
      activeStore ? (await merchantApiClient.listProducts(activeStore.id)).data : [],
    enabled: Boolean(activeStore?.id),
  });

  const ordersQuery = useQuery({
    queryKey: ["merchant", "orders", activeStore?.id],
    queryFn: async () =>
      activeStore ? (await merchantApiClient.listOrders(activeStore.id)).data : [],
    enabled: Boolean(activeStore?.id),
  });

  const subscriptionQuery = useQuery({
    queryKey: ["merchant", "subscription", activeStore?.id],
    queryFn: async () =>
      activeStore ? (await merchantApiClient.getStoreSubscription(activeStore.id)).data : null,
    enabled: Boolean(activeStore?.id),
  });

  const publishMutation = useMutation({
    mutationFn: async (action: "publish" | "unpublish") => {
      if (!activeStore) throw new Error("No store selected.");
      return action === "publish"
        ? (await merchantApiClient.publishStore(activeStore.id)).data
        : (await merchantApiClient.unpublishStore(activeStore.id)).data;
    },
    onSuccess: async (updated) => {
      setStatusMessage(
        updated.status === "ACTIVE"
          ? "Store is now LIVE! Customers can visit your storefront."
          : "Store switched back to DRAFT.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: MERCHANT_STORES_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["merchant", "store", updated.id] }),
      ]);
    },
  });

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading your stores from SELVANTA API...
      </div>
    );
  }

  if (isError) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6 text-sm text-rose-200"
      >
        Unable to load stores: {error instanceof Error ? error.message : "Unknown error"}
      </div>
    );
  }

  if (stores.length === 0 || !activeStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-8 text-center shadow-xl shadow-black/40">
        <StatusBadge tone="violet">Welcome to SELVANTA</StatusBadge>
        <h1 className="mt-4 text-2xl font-bold text-white">Launch your first online store</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-300">
          Your merchant account is verified and synced. Complete store onboarding to create your
          isolated store workspace.
        </p>
        <Link
          to="/onboarding"
          className="mt-6 inline-flex items-center rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:from-violet-500 hover:to-purple-400"
        >
          Start Store Onboarding
        </Link>
      </section>
    );
  }

  const store = storeDetailQuery.data ?? activeStore;
  const products = productsQuery.data ?? [];
  const activeProductsCount = products.filter((p) => p.status === "ACTIVE").length;
  const orders = ordersQuery.data ?? [];
  const sub = subscriptionQuery.data;
  const liveStorefrontUrl = buildStorefrontUrl(store.slug);
  const liveStorefrontDisplay = formatStorefrontDisplay(store.slug);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-white">{store.name}</h1>
            <StatusBadge tone={store.status === "ACTIVE" ? "emerald" : "amber"}>
              {store.status}
            </StatusBadge>
          </div>
          <p className="mt-1 text-xs text-slate-400 sm:text-sm">
            Role: <span className="font-medium text-violet-300">{store.role}</span> · Store URL:{" "}
            <span className="font-mono text-slate-200">{liveStorefrontDisplay}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {store.status === "ACTIVE" ? (
            <a
              href={liveStorefrontUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              Open Live Storefront ↗
            </a>
          ) : (
            canPublish && (
              <button
                type="button"
                disabled={publishMutation.isPending}
                onClick={() => publishMutation.mutate("publish")}
                className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-2 text-xs font-semibold text-white shadow transition hover:from-emerald-500 hover:to-teal-400 disabled:opacity-50"
              >
                {publishMutation.isPending ? "Publishing..." : "Publish Store Live"}
              </button>
            )
          )}
          <Link
            to="/onboarding"
            className="rounded-xl border border-violet-500/30 bg-[#150933] px-4 py-2 text-xs font-semibold text-violet-200 transition hover:border-violet-400 hover:text-white"
          >
            + New Store
          </Link>
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {statusMessage}
        </div>
      )}

      {/* Live Store KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/85 p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Live Products
          </p>
          <p className="mt-2 text-2xl font-bold text-white">{activeProductsCount}</p>
          <p className="mt-1 text-xs text-slate-400">{products.length} total in catalog</p>
        </div>

        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/85 p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Customer Orders
          </p>
          <p className="mt-2 text-2xl font-bold text-white">{orders.length}</p>
          <p className="mt-1 text-xs text-slate-400">COD &amp; Razorpay online</p>
        </div>

        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/85 p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Active Plan
          </p>
          <p className="mt-2 text-2xl font-bold text-amber-300">{sub?.plan.name ?? "Loading..."}</p>
          <p className="mt-1 text-xs text-slate-400">
            {sub
              ? `${sub.usage.storesOwnedCount} / ${sub.plan.maxStores} ${sub.plan.maxStores === 1 ? "store" : "stores"} used`
              : "Multi-tenant SaaS"}
          </p>
        </div>

        <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/85 p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Storefront Status
          </p>
          <p className="mt-2 text-2xl font-bold text-white">
            {store.status === "ACTIVE" ? "LIVE" : store.status}
          </p>
          <p className="mt-1 truncate text-xs text-slate-400">
            {store.businessCategory || store.currency}
          </p>
        </div>
      </div>

      {/* Quick Control Center */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          {
            to: "/design",
            title: "Store Design & Hero Banner",
            desc: "Upload your hero banner photo, choose a luxury theme, and publish or unpublish.",
          },
          {
            to: "/settings",
            title: "Logo, Brand Colors & GSTIN",
            desc: "Upload your store logo & favicon, set support phone/WhatsApp, and Indian address.",
          },
          {
            to: "/products",
            title: "Catalog & Photo Uploads",
            desc: "Add products with device photo uploads, INR paise pricing, and live inventory.",
          },
          {
            to: "/payments",
            title: "COD & Razorpay Payments",
            desc: "Enable Cash on Delivery and Razorpay UPI / GPay / PhonePe / Cards checkout.",
          },
          {
            to: "/orders",
            title: "Order Fulfillment",
            desc: "Track customer orders and advance status from Confirmed → Packed → Delivered.",
          },
          {
            to: "/subscription",
            title: "Plan & Multi-Store Limits",
            desc: "View product & store quotas (Starter 1, Growth 3, Scale 6) or upgrade anytime.",
          },
        ].map((card) => (
          <Link
            key={card.to}
            to={card.to}
            className="group rounded-2xl border border-violet-500/20 bg-[#150933]/80 p-5 transition hover:border-violet-400/50 hover:bg-[#190b3d]"
          >
            <p className="text-sm font-semibold text-white group-hover:text-violet-200">
              {card.title} →
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{card.desc}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
