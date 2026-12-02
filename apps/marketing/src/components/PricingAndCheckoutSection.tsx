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
        theme: { color: "#7C3AED" },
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
    <section id="pricing" className="scroll-mt-24 py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-amber-300">
            Transparent Indian Pricing · 0% Order Commission
          </p>
          <h2 className="font-display mt-3 text-4xl font-semibold tracking-tight text-white sm:text-5xl">
            Pick Your Plan &amp; Launch Instantly
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-slate-300 sm:text-base">
            Every plan includes a complete luxury storefront, Merchant Dashboard, direct photo
            uploads, Cash on Delivery, and Razorpay UPI/GPay checkout. Pay online and receive your
            secure password-setup link immediately.
          </p>

          {/* Monthly / Yearly Toggle */}
          <div className="mt-8 inline-flex items-center rounded-full border border-violet-500/30 bg-[#14092E] p-1">
            <button
              type="button"
              onClick={() => setBillingCycle("MONTHLY")}
              className={`rounded-full px-5 py-2 text-xs font-semibold transition ${
                billingCycle === "MONTHLY"
                  ? "bg-gradient-to-r from-violet-600 to-purple-500 text-white shadow"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("YEARLY")}
              className={`flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold transition ${
                billingCycle === "YEARLY"
                  ? "bg-gradient-to-r from-violet-600 to-purple-500 text-white shadow"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span>Annual Billing</span>
              <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                2 Months Free
              </span>
            </button>
          </div>
        </div>

        {/* Plan Cards */}
        <div className="mt-12 grid gap-6 lg:grid-cols-3">
          {plans.map((plan) => {
            const displayPrice =
              billingCycle === "YEARLY" ? plan.yearlyPricePaise : plan.monthlyPricePaise;
            const periodLabel = billingCycle === "YEARLY" ? "/ year" : "/ month";

            return (
              <div
                key={plan.id}
                className={`relative flex flex-col justify-between rounded-3xl border p-8 transition duration-300 hover:-translate-y-1 ${
                  plan.isPopular
                    ? "border-amber-400/60 bg-gradient-to-b from-[#1D0D42] to-[#12072B] shadow-2xl shadow-violet-950/70 ring-1 ring-amber-400/30"
                    : "border-violet-500/20 bg-[#12072B]/90 hover:border-violet-400/40"
                }`}
              >
                {plan.isPopular && (
                  <span className="absolute -top-3.5 left-8 rounded-full bg-gradient-to-r from-amber-400 to-amber-500 px-3.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-950 shadow">
                    Most Popular for D2C Brands
                  </span>
                )}

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-3xl font-semibold text-white">{plan.name}</h3>
                    <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-3 py-0.5 text-[11px] font-bold text-amber-200">
                      {plan.maxStores === 1 ? "1 Store" : `Up to ${plan.maxStores} Stores`}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">{plan.tagline}</p>

                  <div className="mt-6 flex items-baseline gap-2 border-y border-white/10 py-5">
                    <span className="text-4xl font-bold tracking-tight text-white">
                      {formatPaiseInr(displayPrice)}
                    </span>
                    <span className="text-xs font-medium text-slate-400">{periodLabel}</span>
                  </div>

                  <ul className="mt-6 space-y-3 text-xs text-slate-200">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5">
                        <span className="mt-0.5 text-emerald-400">✓</span>
                        <span className="leading-relaxed">{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-8 pt-2">
                  <button
                    type="button"
                    onClick={() => openPurchaseModal(plan)}
                    className={`w-full rounded-full px-6 py-3.5 text-xs font-bold uppercase tracking-[0.14em] transition ${
                      plan.isPopular
                        ? "bg-gradient-to-r from-amber-400 to-amber-500 text-slate-950 shadow-lg hover:from-amber-300 hover:to-amber-400"
                        : "bg-gradient-to-r from-violet-600 to-purple-500 text-white hover:from-violet-500 hover:to-purple-400"
                    }`}
                  >
                    Purchase {plan.name} &amp; Launch Store →
                  </button>
                  <p className="mt-2.5 text-center text-[11px] text-slate-400">
                    Instant store setup · Secure UPI / GPay / Card checkout
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Integrated Store Purchase & Automated Provisioning Modal */}
      {selectedPlan && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="purchase-modal-title"
        >
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-violet-500/30 bg-[#12072B] p-6 shadow-2xl sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-300">
                  {provisioned ? "Store Provisioned Successfully" : "SELVANTA Instant Store Setup"}
                </p>
                <h3
                  id="purchase-modal-title"
                  className="font-display mt-1 text-2xl font-semibold text-white"
                >
                  {provisioned
                    ? `Welcome to SELVANTA, ${provisioned.storeName}!`
                    : `${selectedPlan.name} Plan — ${formatPaiseInr(
                        billingCycle === "YEARLY"
                          ? selectedPlan.yearlyPricePaise
                          : selectedPlan.monthlyPricePaise,
                      )} ${billingCycle === "YEARLY" ? "/ year" : "/ month"}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={closePurchaseModal}
                disabled={isSubmitting}
                className="rounded-lg border border-white/15 px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10 disabled:opacity-50"
              >
                Close
              </button>
            </div>

            {provisioned ? (
              <div className="mt-6 space-y-5">
                <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-4 text-xs text-emerald-100">
                  <p className="font-semibold text-emerald-300">
                    Payment verified &amp; your store workspace is live!
                  </p>
                  <p className="mt-1 leading-relaxed text-emerald-100/85">
                    {provisioned.welcomeEmailSent
                      ? `We have emailed your login username and one-time password-setup link to ${provisioned.ownerEmail}. You can also click the button below immediately.`
                      : "Your Firebase merchant account and PostgreSQL multi-tenant store have been created automatically. Use the one-time link below right now to choose your private password (add SMTP or Resend credentials in services/api/.env to also auto-email inboxes)."}
                  </p>
                </div>

                <div className="space-y-3 rounded-2xl border border-violet-500/25 bg-[#090418] p-4 text-xs">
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
                    <span className="font-mono text-violet-300">{provisioned.storefrontUrl}</span>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4">
                  <p className="text-xs font-semibold text-amber-200">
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
                      className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
                    >
                      Set Your Password Now ↗
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(provisioned.passwordSetupLink)}
                      className="rounded-xl border border-amber-300/40 px-4 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-400/15"
                    >
                      {copiedLink ? "Copied ✓" : "Copy Setup Link"}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <a
                    href={provisioned.merchantLoginUrl || `${merchantAppUrl}/login`}
                    className="rounded-full bg-gradient-to-r from-violet-600 to-purple-500 px-6 py-2.5 text-xs font-bold text-white transition hover:from-violet-500 hover:to-purple-400"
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
                      className="w-full rounded-xl border border-violet-500/25 bg-[#090418] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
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
                      className="w-full rounded-xl border border-violet-500/25 bg-[#090418] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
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
                    className="w-full rounded-xl border border-violet-500/25 bg-[#090418] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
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
                      className="w-full rounded-xl border border-violet-500/25 bg-[#090418] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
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
                      className="w-full rounded-xl border border-violet-500/25 bg-[#090418] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                    />
                  </div>
                </div>

                {storeSlug && (
                  <p className="rounded-xl border border-violet-500/20 bg-[#090418] px-3.5 py-2 text-xs text-slate-300">
                    Your storefront URL:{" "}
                    <span className="font-mono font-semibold text-amber-300">
                      https://{storeSlug}.selvanta.in
                    </span>
                  </p>
                )}

                <div className="rounded-2xl border border-white/10 bg-[#090418]/90 p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300">
                      {selectedPlan.name} Plan ({billingCycle === "YEARLY" ? "Annual" : "Monthly"})
                    </span>
                    <span className="text-base font-bold text-white">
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
                  <div className="mt-3 rounded-xl border border-sky-400/30 bg-sky-500/10 px-3 py-2 text-[11px] leading-relaxed text-sky-200">
                    <strong className="text-sky-100">Testing in Razorpay Sandbox?</strong> Do not
                    scan the test QR with your real phone app. Inside Razorpay, choose{" "}
                    <strong className="font-mono text-white">UPI ID</strong> → enter{" "}
                    <strong className="font-mono text-white">success@razorpay</strong> (or choose{" "}
                    <strong className="text-white">Netbanking → Success</strong>) to mark it Paid.
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full rounded-full bg-gradient-to-r from-amber-400 to-amber-500 px-6 py-3.5 text-xs font-bold uppercase tracking-[0.16em] text-slate-950 shadow-xl transition hover:from-amber-300 hover:to-amber-400 disabled:opacity-60"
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
