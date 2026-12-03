"use client";

import type {
  ApiErrorResponse,
  ApiResponse,
  BillingCycle,
  ProvisionedClientResult,
  PublicSubscriptionCheckoutSession,
  SubscriptionPlan,
} from "@selvanta/shared-types";
import { useState, type FormEvent } from "react";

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
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  theme?: { color?: string };
  handler: (response: RazorpaySuccessResponse) => void;
  modal?: { ondismiss?: () => void };
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayModalOptions) => { open: () => void };
  }
}

function formatPaiseInr(paiseString: string): string {
  try {
    const paise = BigInt(paiseString);
    const rupees = paise / 100n;
    return `₹${rupees.toLocaleString("en-IN")}`;
  } catch {
    return "₹0";
  }
}

function toSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

async function loadRazorpayCheckoutScript(): Promise<boolean> {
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

interface PricingAndCheckoutSectionProps {
  plans: SubscriptionPlan[];
  merchantAppUrl: string;
}

export function PricingAndCheckoutSection({
  plans,
  merchantAppUrl,
}: PricingAndCheckoutSectionProps) {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("MONTHLY");
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan | null>(null);

  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("+91");
  const [storeName, setStoreName] = useState("");
  const [storeSlug, setStoreSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [provisioned, setProvisioned] = useState<ProvisionedClientResult | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const openPurchaseModal = (plan: SubscriptionPlan) => {
    setSelectedPlan(plan);
    setErrorMessage(null);
    setProvisioned(null);
    setCopiedLink(false);
  };

  const closePurchaseModal = () => {
    if (isSubmitting) return;
    setSelectedPlan(null);
    setErrorMessage(null);
  };

  const handleCopyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setCopiedLink(false);
    }
  };

  const handlePurchaseSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedPlan) return;

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const checkoutRes = await fetch("/api/marketing/subscriptions/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planCode: selectedPlan.code,
          billingCycle,
          ownerName: ownerName.trim(),
          ownerEmail: ownerEmail.trim().toLowerCase(),
          ownerPhone: ownerPhone.trim(),
          storeName: storeName.trim(),
          storeSlug: storeSlug.trim().toLowerCase(),
        }),
      });

      const checkoutJson = (await checkoutRes.json()) as
        | ApiResponse<PublicSubscriptionCheckoutSession>
        | ApiErrorResponse;

      if (!checkoutRes.ok || !checkoutJson.success) {
        const msg =
          !checkoutJson.success && checkoutJson.error?.message
            ? checkoutJson.error.message
            : "Unable to initiate subscription payment.";
        setErrorMessage(msg);
        setIsSubmitting(false);
        return;
      }

      const session = checkoutJson.data;
      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        setErrorMessage(
          "Could not load Razorpay Checkout. Check your internet connection and retry.",
        );
        setIsSubmitting(false);
        return;
      }

      const rzp = new window.Razorpay({
        key: session.razorpayKeyId,
        amount: Number(session.amountPaise),
        currency: session.currency,
        name: "SELVANTA Commerce Platform",
        description: `${session.planName} Plan (${session.billingCycle === "YEARLY" ? "Annual" : "Monthly"}) — ${session.storeName}`,
        order_id: session.razorpayOrderId,
        prefill: {
          name: session.ownerName,
          email: session.ownerEmail,
          contact: session.ownerPhone,
        },
        theme: { color: "#9333EA" },
        modal: {
          ondismiss: () => {
            setIsSubmitting(false);
          },
        },
        handler: (rzpResponse: RazorpaySuccessResponse) => {
          void (async () => {
            try {
              const verifyRes = await fetch(
                `/api/marketing/subscriptions/checkout/${encodeURIComponent(session.checkoutId)}/verify`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    razorpayOrderId: rzpResponse.razorpay_order_id,
                    razorpayPaymentId: rzpResponse.razorpay_payment_id,
                    razorpaySignature: rzpResponse.razorpay_signature,
                  }),
                },
              );
              const verifyJson = (await verifyRes.json()) as
                | ApiResponse<ProvisionedClientResult>
                | ApiErrorResponse;

              if (!verifyRes.ok || !verifyJson.success) {
                setErrorMessage(
                  !verifyJson.success && verifyJson.error?.message
                    ? verifyJson.error.message
                    : "Payment verification failed.",
                );
                setIsSubmitting(false);
                return;
              }

              setProvisioned(verifyJson.data);
              setIsSubmitting(false);
            } catch (err) {
              setErrorMessage(
                err instanceof Error ? err.message : "Failed to verify subscription payment.",
              );
              setIsSubmitting(false);
            }
          })();
        },
      });

      rzp.open();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to start checkout.");
      setIsSubmitting(false);
    }
  };

  return (
    <section id="pricing" className="scroll-mt-24 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-amber-300">
            Transparent Indian Pricing · 0% Order Commission
          </p>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            Pick Your Plan &amp; Launch Instantly
          </h2>
          <p className="mt-3 text-xs leading-relaxed text-slate-300 sm:text-sm">
            Every plan includes a complete luxury storefront, Merchant Dashboard, direct photo
            uploads, Cash on Delivery, and Razorpay UPI/GPay checkout.
          </p>

          {/* Monthly / Annual Toggle */}
          <div className="mt-7 inline-flex flex-wrap items-center justify-center gap-1 rounded-full border border-purple-400/30 bg-[#13082D] p-1.5 shadow-inner">
            <button
              type="button"
              onClick={() => setBillingCycle("MONTHLY")}
              className={`rounded-full px-5 py-2 text-xs font-bold transition ${
                billingCycle === "MONTHLY"
                  ? "bg-gradient-to-r from-[#9333EA] to-[#A855F7] text-white shadow-md shadow-purple-700/40"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("YEARLY")}
              className={`flex items-center gap-2 rounded-full px-5 py-2 text-xs font-bold transition ${
                billingCycle === "YEARLY"
                  ? "bg-gradient-to-r from-[#9333EA] to-[#A855F7] text-white shadow-md shadow-purple-700/40"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span>Annual Billing</span>
              <span className="rounded-full bg-gradient-to-r from-amber-400 to-amber-500 px-2.5 py-0.5 text-[10px] font-extrabold text-[#160A2D]">
                Save up to 17%
              </span>
            </button>
          </div>
        </div>

        {/* 3 Responsive Plan Cards */}
        <div className="mt-12 grid items-stretch gap-6 lg:grid-cols-3">
          {plans.map((plan) => {
            const displayPrice =
              billingCycle === "YEARLY" ? plan.yearlyPricePaise : plan.monthlyPricePaise;
            const periodLabel = billingCycle === "YEARLY" ? "/year" : "/month";
            const isPopular = Boolean(plan.isPopular);

            return (
              <div
                key={plan.id}
                className={`relative flex flex-col justify-between rounded-3xl border p-7 transition duration-300 hover:-translate-y-1 ${
                  isPopular
                    ? "border-purple-300/60 bg-gradient-to-b from-[#4C1D95] via-[#34116B] to-[#1D0A45] shadow-[0_24px_70px_-15px_rgba(147,51,234,0.6)] ring-1 ring-purple-300/35"
                    : "border-purple-500/25 bg-[#12082A]/85 backdrop-blur-md hover:border-purple-400/45"
                }`}
              >
                {isPopular && (
                  <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-yellow-300 px-4 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[#160A2D] shadow-lg">
                    Most Popular for D2C Brands
                  </span>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-2xl font-extrabold text-white">{plan.name}</h3>
                    <span className="rounded-full bg-gradient-to-r from-amber-400 to-amber-500 px-3 py-0.5 text-[10px] font-extrabold text-[#160A2D]">
                      {plan.maxStores === 1 ? "1 Store" : `Up to ${plan.maxStores} Stores`}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300/90">{plan.tagline}</p>

                  <div className="mt-6 flex items-baseline gap-1.5 border-y border-white/15 py-5">
                    <span className="text-4xl font-extrabold tracking-tight text-white">
                      {formatPaiseInr(displayPrice)}
                    </span>
                    <span className="text-xs font-medium text-purple-200/80">{periodLabel}</span>
                  </div>

                  <ul className="mt-6 space-y-2.5 text-xs text-slate-200">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5">
                        <span
                          className={`mt-0.5 font-bold ${
                            isPopular ? "text-amber-300" : "text-purple-400"
                          }`}
                        >
                          ✓
                        </span>
                        <span className="leading-relaxed">{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-8 pt-2">
                  <button
                    type="button"
                    onClick={() => openPurchaseModal(plan)}
                    className={`w-full rounded-full px-5 py-3.5 text-xs font-bold transition ${
                      isPopular
                        ? "bg-white text-[#1C0B42] shadow-xl hover:bg-purple-50"
                        : "border border-purple-400/50 bg-purple-600/20 text-white hover:bg-gradient-to-r hover:from-[#9333EA] hover:to-[#A855F7] hover:border-transparent"
                    }`}
                  >
                    Purchase {plan.name} &amp; Launch Store →
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Integrated Store Purchase & Automated Provisioning Modal */}
      {selectedPlan && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purchase-modal-title"
        >
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-purple-400/35 bg-[#12082B] p-6 text-slate-100 shadow-2xl shadow-purple-950/80 sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300">
                  {provisioned ? "Store Provisioned Successfully" : "SELVANTA Instant Store Setup"}
                </p>
                <h3
                  id="purchase-modal-title"
                  className="mt-1 text-xl font-extrabold text-white sm:text-2xl"
                >
                  {provisioned
                    ? `Welcome to SELVANTA, ${provisioned.storeName}!`
                    : `${selectedPlan.name} Plan — ${formatPaiseInr(
                        billingCycle === "YEARLY"
                          ? selectedPlan.yearlyPricePaise
                          : selectedPlan.monthlyPricePaise,
                      )} ${billingCycle === "YEARLY" ? "/year" : "/month"}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={closePurchaseModal}
                disabled={isSubmitting}
                className="rounded-full border border-purple-400/30 px-3.5 py-1 text-xs font-semibold text-slate-300 hover:bg-white/10 disabled:opacity-50"
              >
                Close
              </button>
            </div>

            {provisioned ? (
              <div className="mt-6 space-y-5">
                <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-4 text-xs text-emerald-100">
                  <p className="font-bold text-emerald-300">
                    Payment verified &amp; your store workspace is live!
                  </p>
                  <p className="mt-1 leading-relaxed text-emerald-100/85">
                    {provisioned.welcomeEmailSent
                      ? `We have emailed your login username and one-time password-setup link to ${provisioned.ownerEmail}. You can also click the button below immediately.`
                      : "Your merchant account and isolated multi-tenant store have been created automatically. Use the one-time secure link below right now to choose your private password."}
                  </p>
                </div>

                <div className="space-y-3 rounded-2xl border border-purple-500/25 bg-[#080416] p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Login Email (Username)</span>
                    <span className="font-mono font-semibold text-white">
                      {provisioned.ownerEmail}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Active Subscription</span>
                    <span className="font-semibold text-amber-300">
                      {provisioned.planName} ({provisioned.billingCycle})
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Your Storefront Address</span>
                    <span className="font-mono text-purple-300">{provisioned.storefrontUrl}</span>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4">
                  <p className="text-xs font-bold text-amber-200">
                    Step 1 — Set Your Private Password (One-Time Secure Link)
                  </p>
                  <p className="text-[11px] leading-relaxed text-amber-100/80">
                    For your security, SELVANTA never generates or emails plain-text passwords.
                    Click below to set your own password directly via Firebase Authentication.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <a
                      href={provisioned.passwordSetupLink}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
                    >
                      Set Your Password Now ↗
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(provisioned.passwordSetupLink)}
                      className="rounded-full border border-amber-300/40 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-400/15"
                    >
                      {copiedLink ? "Copied ✓" : "Copy Setup Link"}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <a
                    href={provisioned.merchantLoginUrl || `${merchantAppUrl}/login`}
                    className="rounded-full bg-gradient-to-r from-[#9333EA] to-[#A855F7] px-6 py-2.5 text-xs font-bold text-white transition hover:brightness-110"
                  >
                    Step 2: Open Merchant Dashboard →
                  </a>
                  <button
                    type="button"
                    onClick={closePurchaseModal}
                    className="text-xs text-slate-400 hover:text-white"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handlePurchaseSubmit(e)} className="mt-5 space-y-4">
                {errorMessage && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-xs leading-relaxed text-rose-200"
                  >
                    {errorMessage}
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="sub-name" className="block text-xs font-medium text-slate-300">
                      Your Full Name <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="sub-name"
                      type="text"
                      required
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="Priya Sundaram"
                      className="w-full rounded-xl border border-purple-500/30 bg-[#080416] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="sub-phone" className="block text-xs font-medium text-slate-300">
                      Mobile / WhatsApp (India) <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="sub-phone"
                      type="tel"
                      required
                      value={ownerPhone}
                      onChange={(e) => setOwnerPhone(e.target.value)}
                      placeholder="+919876543210"
                      className="w-full rounded-xl border border-purple-500/30 bg-[#080416] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="sub-email" className="block text-xs font-medium text-slate-300">
                    Business Email <span className="text-slate-500">(your login username)</span>{" "}
                    <span className="text-rose-400">*</span>
                  </label>
                  <input
                    id="sub-email"
                    type="email"
                    required
                    value={ownerEmail}
                    onChange={(e) => setOwnerEmail(e.target.value)}
                    placeholder="owner@yourboutique.in"
                    className="w-full rounded-xl border border-purple-500/30 bg-[#080416] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="sub-store" className="block text-xs font-medium text-slate-300">
                      Store / Brand Name <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="sub-store"
                      type="text"
                      required
                      value={storeName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setStoreName(val);
                        if (!slugTouched) {
                          setStoreSlug(toSlug(val));
                        }
                      }}
                      placeholder="Madurai Heritage Silks"
                      className="w-full rounded-xl border border-purple-500/30 bg-[#080416] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="sub-slug" className="block text-xs font-medium text-slate-300">
                      Store Address Slug <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="sub-slug"
                      type="text"
                      required
                      value={storeSlug}
                      onChange={(e) => {
                        setSlugTouched(true);
                        setStoreSlug(toSlug(e.target.value));
                      }}
                      placeholder="madurai-heritage-silks"
                      className="w-full rounded-xl border border-purple-500/30 bg-[#080416] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
                    />
                  </div>
                </div>

                {storeSlug && (
                  <p className="rounded-xl border border-purple-500/25 bg-[#080416] px-3.5 py-2 text-xs text-slate-300">
                    Your storefront URL:{" "}
                    <span className="font-mono font-semibold text-amber-300">
                      https://store.selvanta.in/s/{storeSlug}
                    </span>
                  </p>
                )}

                <div className="rounded-2xl border border-white/10 bg-[#080416]/90 p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300">
                      {selectedPlan.name} Plan ({billingCycle === "YEARLY" ? "Annual" : "Monthly"})
                    </span>
                    <span className="text-base font-extrabold text-white">
                      {formatPaiseInr(
                        billingCycle === "YEARLY"
                          ? selectedPlan.yearlyPricePaise
                          : selectedPlan.monthlyPricePaise,
                      )}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    Secured by Razorpay · Supports UPI, GPay, PhonePe, Credit/Debit Cards &amp;
                    NetBanking. Your login + password-setup link are generated right after payment
                    verification.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full rounded-full bg-gradient-to-r from-[#9333EA] via-[#A855F7] to-[#7C3AED] px-6 py-3.5 text-xs font-bold uppercase tracking-[0.14em] text-white shadow-xl shadow-purple-700/40 transition hover:brightness-110 disabled:opacity-60"
                >
                  {isSubmitting
                    ? "Opening Razorpay Checkout..."
                    : `Pay ${formatPaiseInr(
                        billingCycle === "YEARLY"
                          ? selectedPlan.yearlyPricePaise
                          : selectedPlan.monthlyPricePaise,
                      )} & Provision Store →`}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
