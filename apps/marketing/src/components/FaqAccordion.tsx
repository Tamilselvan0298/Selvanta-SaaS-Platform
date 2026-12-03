"use client";

import { useState } from "react";

interface FaqItem {
  q: string;
  a: string;
  icon: "cart" | "lock" | "wallet" | "photo" | "grid" | "upgrade";
}

const FAQ_ITEMS: FaqItem[] = [
  {
    icon: "cart",
    q: "Does SELVANTA charge any commission on my sales?",
    a: "No. You keep 100% of every order value. You only pay your flat monthly or annual plan fee (starting at ₹199/month) plus standard Razorpay gateway fees on online transactions.",
  },
  {
    icon: "lock",
    q: "How will I receive my login username and password after paying?",
    a: "Right after Razorpay verifies your payment, SELVANTA automatically provisions your merchant account and store and displays a secure one-time password-setup link immediately.",
  },
  {
    icon: "wallet",
    q: "Can my customers pay with Cash on Delivery and GPay / UPI?",
    a: "Yes. Every SELVANTA storefront supports Cash on Delivery out of the box plus full Razorpay online checkout (UPI, GPay, PhonePe, Cards, and NetBanking).",
  },
  {
    icon: "photo",
    q: "Can I upload my own logo, banner, and product photos from my phone?",
    a: "Yes. Your Merchant Dashboard supports direct drag-and-drop and mobile photo uploads (JPG, PNG, WebP) stored securely in private Google Cloud Storage, plus an image URL option.",
  },
  {
    icon: "grid",
    q: "Is this platform for one store or multiple independent businesses?",
    a: "SELVANTA is a true multi-tenant e-commerce SaaS platform. Every business gets its own isolated store URL, dashboard login, catalog, orders, and payment settings.",
  },
  {
    icon: "upgrade",
    q: "Can I upgrade my subscription plan later as my catalog grows?",
    a: "Yes. You can upgrade from Starter to Growth or Scale anytime directly from the Subscription page inside your Merchant Dashboard.",
  },
];

function FaqIcon({ kind }: { kind: FaqItem["icon"] }) {
  switch (kind) {
    case "cart":
      return (
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M6 6h15l-1.5 9h-12z" strokeLinejoin="round" />
          <path d="M6 6L5 3H2" strokeLinecap="round" />
          <circle cx="9.5" cy="19.5" r="1.2" fill="currentColor" />
          <circle cx="17.5" cy="19.5" r="1.2" fill="currentColor" />
        </svg>
      );
    case "lock":
      return (
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 118 0v3" strokeLinecap="round" />
        </svg>
      );
    case "wallet":
      return (
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="3" y="6" width="18" height="12" rx="2.5" />
          <path d="M3 10h18" />
        </svg>
      );
    case "photo":
      return (
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="3" y="5" width="18" height="14" rx="2.5" />
          <circle cx="9" cy="10" r="1.5" />
          <path d="M21 15l-5-4-6 6-3-2-4 3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "grid":
      return (
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
          <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
          <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
          <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
        </svg>
      );
    case "upgrade":
      return (
        <svg
          className="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

export function FaqAccordion() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <div className="mt-10 grid gap-4 md:grid-cols-2">
      {FAQ_ITEMS.map((item, idx) => {
        const isOpen = openIndex === idx;
        return (
          <div
            key={item.q}
            className={`rounded-2xl border transition duration-200 ${
              isOpen
                ? "border-purple-400/45 bg-[#160B33]/95 shadow-lg shadow-purple-950/60"
                : "border-purple-500/20 bg-[#120829]/80 hover:border-purple-400/35"
            }`}
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpenIndex(isOpen ? null : idx)}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left"
            >
              <div className="flex items-center gap-3.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-purple-500/30 to-fuchsia-600/20 text-purple-300 ring-1 ring-purple-400/30">
                  <FaqIcon kind={item.icon} />
                </span>
                <span className="text-xs font-semibold leading-snug text-white sm:text-sm">
                  {item.q}
                </span>
              </div>
              <svg
                className={`h-4 w-4 shrink-0 text-purple-300 transition-transform duration-200 ${
                  isOpen ? "rotate-180" : ""
                }`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>

            {isOpen && (
              <div className="border-t border-purple-500/15 px-5 pb-4 pt-3 text-xs leading-relaxed text-slate-300">
                {item.a}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
