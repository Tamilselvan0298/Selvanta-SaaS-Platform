import type { BillingCycle, SubscriptionPlan } from "@selvanta/shared-types";
import { StatusBadge } from "@selvanta/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMerchantStores } from "../hooks/useMerchantStores";
import { merchantApiClient } from "../services/api";
import { formatPaiseInr } from "../utils/money";

interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayModalOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  theme?: { color?: string };
  handler: (response: RazorpaySuccessResponse) => void;
  modal?: { ondismiss?: () => void };
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayModalOptions) => { open: () => void };
  }
}

async function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (window.Razorpay) return true;
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function SubscriptionPage() {
  const { activeStore, isLoading: storesLoading } = useMerchantStores();
  const queryClient = useQueryClient();
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("MONTHLY");
  const [upgradingCode, setUpgradingCode] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const canManage = activeStore?.role === "OWNER" || activeStore?.role === "ADMIN";

  const subQuery = useQuery({
    queryKey: ["merchant", "subscription", activeStore?.id],
    queryFn: async () => {
      if (!activeStore) return null;
      return (await merchantApiClient.getStoreSubscription(activeStore.id)).data;
    },
    enabled: Boolean(activeStore?.id),
  });

  const handleUpgrade = async (plan: SubscriptionPlan) => {
    if (!activeStore || !canManage) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setUpgradingCode(plan.code);

    try {
      const sessionRes = await merchantApiClient.createStoreSubscriptionUpgrade(activeStore.id, {
        planCode: plan.code,
        billingCycle,
      });
      const session = sessionRes.data;

      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        setErrorMessage("Unable to load Razorpay Checkout script.");
        setUpgradingCode(null);
        return;
      }

      const rzp = new window.Razorpay({
        key: session.razorpayKeyId,
        amount: Number(session.amountPaise),
        currency: session.currency,
        name: "SELVANTA Subscription",
        description: `Switch to ${session.planName} (${session.billingCycle})`,
        order_id: session.razorpayOrderId,
        theme: { color: "#7C3AED" },
        modal: {
          ondismiss: () => setUpgradingCode(null),
        },
        handler: (rzpResponse: RazorpaySuccessResponse) => {
          void (async () => {
            try {
              const updated = await merchantApiClient.verifyStoreSubscriptionUpgrade(
                activeStore.id,
                session.checkoutId,
                {
                  razorpayOrderId: rzpResponse.razorpay_order_id,
                  razorpayPaymentId: rzpResponse.razorpay_payment_id,
                  razorpaySignature: rzpResponse.razorpay_signature,
                },
              );
              queryClient.setQueryData(["merchant", "subscription", activeStore.id], updated.data);
              setStatusMessage(
                `Plan updated to ${updated.data.plan.name} (${updated.data.billingCycle})!`,
              );
              setUpgradingCode(null);
            } catch (err) {
              setErrorMessage(
                err instanceof Error ? err.message : "Failed to verify plan upgrade payment.",
              );
              setUpgradingCode(null);
            }
          })();
        },
      });
      rzp.open();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to start plan upgrade.");
      setUpgradingCode(null);
    }
  };

  if (storesLoading || subQuery.isLoading) {
    return (
      <div className="rounded-2xl border border-violet-500/20 bg-[#150933]/70 p-8 text-sm text-slate-300">
        Loading subscription details...
      </div>
    );
  }

  if (!activeStore) {
    return (
      <section className="mx-auto max-w-2xl rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-8 text-center">
        <StatusBadge tone="violet">Subscription</StatusBadge>
        <h1 className="mt-4 text-xl font-bold text-white">No store selected</h1>
        <Link
          to="/onboarding"
          className="mt-5 inline-flex rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Create Store
        </Link>
      </section>
    );
  }

  const sub = subQuery.data;
  if (!sub) {
    return (
      <div className="rounded-2xl border border-rose-400/30 bg-rose-500/10 p-6 text-sm text-rose-200">
        Unable to load subscription details.
      </div>
    );
  }

  const storesPct = Math.min(
    100,
    Math.round((sub.usage.storesOwnedCount / sub.plan.maxStores) * 100),
  );
  const productPct = Math.min(
    100,
    Math.round((sub.usage.productsCount / sub.plan.maxProducts) * 100),
  );
  const staffPct = Math.min(100, Math.round((sub.usage.staffCount / sub.plan.maxStaff) * 100));
  const renewDate = new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <StatusBadge tone="violet">Plan &amp; Billing</StatusBadge>
            <StatusBadge tone={sub.status === "ACTIVE" ? "emerald" : "amber"}>
              {sub.status}
            </StatusBadge>
          </div>
          <h1 className="mt-3 text-2xl font-bold text-white">Subscription &amp; Usage</h1>
          <p className="mt-1 text-sm text-slate-400">
            Manage your SELVANTA plan, track store limits, and upgrade anytime for{" "}
            {activeStore.name}.
          </p>
        </div>

        <a
          href="http://localhost:3000/#pricing"
          target="_blank"
          rel="noreferrer"
          className="rounded-xl border border-violet-500/30 bg-[#150933] px-4 py-2 text-xs font-semibold text-violet-200 hover:border-violet-400"
        >
          View Public Pricing Page ↗
        </a>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
        >
          {statusMessage}
        </div>
      )}

      {/* Active Plan Summary + Usage Bars */}
      <div className="grid gap-6 md:grid-cols-12">
        <div className="rounded-2xl border border-violet-500/25 bg-[#150933]/90 p-6 md:col-span-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
            Current Plan
          </p>
          <p className="mt-2 text-3xl font-bold text-white">{sub.plan.name}</p>
          <p className="mt-1 text-sm text-slate-300">
            {formatPaiseInr(sub.amountPaise)} ·{" "}
            <span className="text-slate-400">
              {sub.billingCycle === "YEARLY" ? "Annual" : "Monthly"}
            </span>
          </p>
          <p className="mt-4 text-xs text-slate-400">
            Current period ends: <span className="font-medium text-white">{renewDate}</span>
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Custom domain:{" "}
            <span className="font-medium text-white">
              {sub.plan.customDomainEnabled ? "Included" : "Upgrade to Growth or Scale"}
            </span>
          </p>
        </div>

        <div className="space-y-5 rounded-2xl border border-violet-500/20 bg-[#150933]/90 p-6 md:col-span-7">
          <h2 className="text-sm font-semibold text-white">Live Store Usage</h2>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Online Stores Owned</span>
              <span className="font-mono text-white">
                {sub.usage.storesOwnedCount} / {sub.plan.maxStores}{" "}
                {sub.plan.maxStores === 1 ? "store" : "stores"}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#0b051d]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 to-amber-500"
                style={{ width: `${storesPct}%` }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Active &amp; Draft Products</span>
              <span className="font-mono text-white">
                {sub.usage.productsCount} / {sub.plan.maxProducts.toLocaleString("en-IN")}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#0b051d]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 to-purple-400"
                style={{ width: `${productPct}%` }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Team Members</span>
              <span className="font-mono text-white">
                {sub.usage.staffCount} / {sub.plan.maxStaff}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[#0b051d]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
                style={{ width: `${staffPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Available Plans for Upgrade */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-white">Change or Upgrade Plan</h2>
          <div className="inline-flex rounded-full border border-violet-500/25 bg-[#150933] p-1 text-xs">
            <button
              type="button"
              onClick={() => setBillingCycle("MONTHLY")}
              className={`rounded-full px-4 py-1.5 font-semibold transition ${
                billingCycle === "MONTHLY" ? "bg-violet-600 text-white" : "text-slate-400"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("YEARLY")}
              className={`rounded-full px-4 py-1.5 font-semibold transition ${
                billingCycle === "YEARLY" ? "bg-violet-600 text-white" : "text-slate-400"
              }`}
            >
              Yearly (2 Months Free)
            </button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {sub.availablePlans.map((plan) => {
            const isCurrent = plan.code === sub.plan.code && billingCycle === sub.billingCycle;
            const price =
              billingCycle === "YEARLY" ? plan.yearlyPricePaise : plan.monthlyPricePaise;
            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-2xl border p-5 ${
                  isCurrent
                    ? "border-emerald-400/40 bg-emerald-500/5"
                    : "border-violet-500/20 bg-[#150933]/90"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-white">{plan.name}</h3>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge tone="amber">
                        {plan.maxStores === 1 ? "1 Store" : `Up to ${plan.maxStores} Stores`}
                      </StatusBadge>
                      {isCurrent && <StatusBadge tone="emerald">Current</StatusBadge>}
                    </div>
                  </div>
                  <p className="mt-2 text-2xl font-bold text-white">
                    {formatPaiseInr(price)}
                    <span className="text-xs font-normal text-slate-400">
                      {" "}
                      / {billingCycle === "YEARLY" ? "yr" : "mo"}
                    </span>
                  </p>
                  <ul className="mt-4 space-y-1.5 text-xs text-slate-300">
                    {plan.features.slice(0, 4).map((f) => (
                      <li key={f}>✓ {f}</li>
                    ))}
                  </ul>
                </div>

                {canManage && (
                  <button
                    type="button"
                    disabled={isCurrent || upgradingCode === plan.code}
                    onClick={() => void handleUpgrade(plan)}
                    className="mt-5 w-full rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 px-4 py-2 text-xs font-semibold text-white transition hover:from-violet-500 hover:to-purple-400 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isCurrent
                      ? "Active Plan"
                      : upgradingCode === plan.code
                        ? "Opening Razorpay..."
                        : `Switch to ${plan.name}`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
