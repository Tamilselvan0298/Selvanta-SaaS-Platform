import { PLATFORM_NAME } from "@selvanta/configuration";
import type { ApiResponse, SubscriptionPlan } from "@selvanta/shared-types";
import Link from "next/link";
import { FaqAccordion } from "@/components/FaqAccordion";
import { MarketingNavbar, SelvantaLogoMark } from "@/components/MarketingNavbar";
import { PricingAndCheckoutSection } from "@/components/PricingAndCheckoutSection";

export const dynamic = "force-dynamic";

const FALLBACK_PLANS: SubscriptionPlan[] = [
  {
    id: "fallback-starter",
    code: "starter",
    name: "Starter",
    tagline: "Everything a solo boutique or Instagram seller needs to launch online.",
    monthlyPricePaise: "19900",
    yearlyPricePaise: "199000",
    maxStores: 1,
    maxProducts: 50,
    maxStaff: 1,
    customDomainEnabled: false,
    features: [
      "1 online store included",
      "Up to 50 products & categories",
      "Branded store URL included",
      "All 3 luxury editorial storefront themes",
      "Direct logo, banner & product photo uploads",
      "Cash on Delivery + Razorpay UPI/GPay/Cards",
      "0% SELVANTA commission per order",
    ],
    isPopular: false,
    sortOrder: 1,
  },
  {
    id: "fallback-growth",
    code: "growth",
    name: "Growth",
    tagline: "Built for growing Tamil Nadu & pan-India D2C brands scaling daily orders.",
    monthlyPricePaise: "49900",
    yearlyPricePaise: "499000",
    maxStores: 3,
    maxProducts: 500,
    maxStaff: 3,
    customDomainEnabled: true,
    features: [
      "Up to 3 online stores included",
      "Up to 500 products per store",
      "Connect your own custom domain (.in / .com)",
      "Up to 3 team staff accounts with RBAC roles",
      "Priority storefront theme & banner customization",
      "GSTIN-ready store profile & order tracking",
      "Priority WhatsApp & email onboarding support",
    ],
    isPopular: true,
    sortOrder: 2,
  },
  {
    id: "fallback-scale",
    code: "scale",
    name: "Scale",
    tagline: "High-volume commerce infrastructure for multi-outlet & festive catalog brands.",
    monthlyPricePaise: "79900",
    yearlyPricePaise: "799000",
    maxStores: 6,
    maxProducts: 10000,
    maxStaff: 15,
    customDomainEnabled: true,
    features: [
      "Up to 6 online stores included",
      "Up to 10,000 products per store & unlimited orders",
      "Custom domains + multi-store management",
      "Up to 15 team accounts (Owner, Admin, Manager, Staff)",
      "Dedicated Razorpay webhook & inventory sync",
      "Priority phone & concierge launch support",
      "0% SELVANTA transaction commission",
    ],
    isPopular: false,
    sortOrder: 3,
  },
];

async function fetchPublicPlans(): Promise<SubscriptionPlan[]> {
  const apiBase = (process.env.API_BASE_URL || "http://localhost:8080").replace(/\/+$/, "");
  try {
    const res = await fetch(`${apiBase}/api/v1/public/plans`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return FALLBACK_PLANS;
    const json = (await res.json()) as ApiResponse<SubscriptionPlan[]>;
    return Array.isArray(json.data) && json.data.length > 0 ? json.data : FALLBACK_PLANS;
  } catch {
    return FALLBACK_PLANS;
  }
}

const FEATURES = [
  {
    title: "Luxury Boutique Storefronts",
    desc: "Sleek, modern, mobile-ready storefronts engineered for Indian apparel, jewellery, and D2C brands.",
    icon: "store",
  },
  {
    title: "Direct Photo Uploads + URL Option",
    desc: "Upload your logo, hero banner, and product photos straight from your phone or laptop to private cloud storage.",
    icon: "upload",
  },
  {
    title: "Built for Indian Checkout",
    desc: "Accept Cash on Delivery, Razorpay UPI, GPay, PhonePe, Cards, and NetBanking with verified webhooks.",
    icon: "card",
  },
  {
    title: "Exact INR Pricing & Zero Overselling",
    desc: "Show exact INR pricing, protect stock with atomic reservation locks, and sync inventory in real time.",
    icon: "tag",
  },
  {
    title: "Isolated Branded Storefronts",
    desc: "Launch an independent, custom-branded storefront with your own logo, theme, catalog, and staff roles.",
    icon: "layers",
  },
  {
    title: "Automated Secure Onboarding",
    desc: "Choose a plan, complete checkout, and launch your Merchant Dashboard in minutes with guided setup.",
    icon: "shield",
  },
] as const;

const STEPS = [
  {
    num: "01",
    title: "Choose Your Plan",
    desc: "Select Starter, Growth, or Scale based on your catalog and business needs.",
    icon: "cart",
  },
  {
    num: "02",
    title: "Enter Store Details & Pay",
    desc: "Add your store name and brand email, then complete a secure Razorpay payment.",
    icon: "store",
  },
  {
    num: "03",
    title: "Set Your Private Password",
    desc: "Activate your merchant login via a one-time secure Firebase Authentication link.",
    icon: "lock",
  },
  {
    num: "04",
    title: "Upload Products & Go Live",
    desc: "Add product photos, prices, and stock — then publish your store in one click.",
    icon: "cloud",
  },
] as const;

function FeatureIcon({ kind }: { kind: (typeof FEATURES)[number]["icon"] }) {
  switch (kind) {
    case "store":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M4 9l1.5-4.5h13L20 9" strokeLinejoin="round" />
          <path d="M4 9a2.5 2.5 0 005 0 2.5 2.5 0 005 0 2.5 2.5 0 006 0" />
          <path d="M6 12v7h12v-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "upload":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="3" y="5" width="18" height="14" rx="2.5" />
          <circle cx="9" cy="10" r="1.5" />
          <path d="M21 15l-4.5-4-5.5 5.5-2.5-2L3 18" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "card":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
          <path d="M3 10h18M7 14.5h4" strokeLinecap="round" />
        </svg>
      );
    case "tag":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M20 12l-8 8-8-8V4h8l8 8z" strokeLinejoin="round" />
          <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" />
        </svg>
      );
    case "layers":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M12 4l8 4.5-8 4.5-8-4.5L12 4z" strokeLinejoin="round" />
          <path
            d="M4 13l8 4.5 8-4.5M4 17l8 4.5 8-4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "shield":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" strokeLinejoin="round" />
          <path d="M9 12l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

function StepIcon({ kind }: { kind: (typeof STEPS)[number]["icon"] }) {
  switch (kind) {
    case "cart":
      return (
        <svg
          className="h-5 w-5"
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
    case "store":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M4 9l1.5-4.5h13L20 9" strokeLinejoin="round" />
          <path d="M6 12v7h12v-7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "lock":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 118 0v3" strokeLinecap="round" />
        </svg>
      );
    case "cloud":
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path
            d="M7 18h10a4 4 0 00.7-7.9A5.5 5.5 0 007 8.5 3.5 3.5 0 007 18z"
            strokeLinejoin="round"
          />
          <path d="M12 15v-5m-2.5 2.5L12 10l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}

export default async function MarketingHomePage() {
  const plans = await fetchPublicPlans();
  const merchantAppUrl = (process.env.NEXT_PUBLIC_MERCHANT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
  const demoStorefrontUrl =
    process.env.NEXT_PUBLIC_DEMO_STOREFRONT_URL || "http://tascreations.localhost:3001";

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#080416] text-slate-100">
      {/* Ambient Flowing Cosmic Silk Purple Background */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <img
          src="/images/cosmic-purple-bg.jpg"
          alt=""
          className="h-full w-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#080416]/55 via-[#080416]/75 to-[#060211]" />
      </div>

      <MarketingNavbar merchantAppUrl={merchantAppUrl} />

      <main>
        {/* 1. Split Hero with Sleek Laptop + Smartphone Storefront Mockup */}
        <section className="relative pb-12 pt-10 sm:pt-16 lg:pb-16 lg:pt-20">
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:gap-8 lg:px-8">
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-purple-400/25 bg-[#150A33]/85 px-3.5 py-1.5 text-[11px] font-medium text-purple-200 shadow-sm backdrop-blur">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                Built for Indian Brands, Boutiques &amp; D2C Sellers
              </div>

              <h1 className="mt-5 text-4xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[3.5rem]">
                Launch Your Luxury Online Store in{" "}
                <span className="bg-gradient-to-r from-[#C084FC] via-[#A855F7] to-[#E879F9] bg-clip-text text-transparent">
                  5 Minutes
                </span>
              </h1>

              <p className="mt-5 max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
                Everything Indian boutiques, saree houses, home brands, and D2C sellers need to sell
                online — branded storefronts, direct photo uploads, Cash on Delivery, Razorpay
                UPI/GPay, and a powerful Merchant Dashboard.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3.5">
                <a
                  href="#pricing"
                  className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#9333EA] via-[#A855F7] to-[#7C3AED] px-6 py-3.5 text-xs font-bold text-white shadow-xl shadow-purple-700/40 transition hover:-translate-y-0.5 hover:brightness-110 sm:text-sm"
                >
                  Choose Plan &amp; Start →
                </a>
                <a
                  href={demoStorefrontUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-full border border-purple-400/30 bg-[#140A30]/80 px-6 py-3.5 text-xs font-semibold text-purple-100 backdrop-blur transition hover:border-purple-300/60 hover:bg-purple-500/15 sm:text-sm"
                >
                  <span className="text-purple-300">▶</span> View Live Demo
                </a>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="text-purple-400">✓</span> No Technical Setup
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="text-purple-400">✓</span> COD + UPI + Cards
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="text-purple-400">✓</span> No Coding Required
                </span>
              </div>
            </div>

            {/* Laptop + Smartphone Product Render */}
            <div className="relative lg:col-span-6">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-4 rounded-full bg-purple-600/20 blur-3xl"
              />
              <div className="relative overflow-hidden rounded-3xl border border-purple-400/25 bg-[#0A051B] shadow-[0_25px_70px_-15px_rgba(147,51,234,0.4)]">
                <img
                  src="/images/hero-devices-mockup.jpg"
                  alt="SELVANTA Luxury Online Storefront on Laptop and Mobile"
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* 2. 4-Column Glowing Stats Strip */}
        <section className="border-y border-purple-500/15 bg-[#0D0622]/75 backdrop-blur">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-6 px-4 py-8 sm:px-6 md:grid-cols-4 lg:px-8">
            <div className="flex flex-col items-center text-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-purple-500/15 text-purple-300 ring-1 ring-purple-400/30">
                %
              </span>
              <p className="mt-2.5 text-2xl font-extrabold text-white">0%</p>
              <p className="mt-0.5 text-[11px] text-slate-400">Commission on Orders</p>
            </div>

            <div className="flex flex-col items-center text-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30">
                ₹
              </span>
              <p className="mt-2.5 text-2xl font-extrabold text-amber-300">₹199</p>
              <p className="mt-0.5 text-[11px] text-slate-400">Starting Monthly Plan</p>
            </div>

            <div className="flex flex-col items-center text-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-purple-500/15 text-purple-300 ring-1 ring-purple-400/30">
                ◈
              </span>
              <p className="mt-2.5 text-2xl font-extrabold text-white">3 Themes</p>
              <p className="mt-0.5 text-[11px] text-slate-400">Editorial Luxury Storefronts</p>
            </div>

            <div className="flex flex-col items-center text-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-fuchsia-500/15 text-fuchsia-300 ring-1 ring-fuchsia-400/30">
                ⚡
              </span>
              <p className="mt-2.5 text-2xl font-extrabold text-white">5 Minutes</p>
              <p className="mt-0.5 text-[11px] text-slate-400">Go Live with Your Store</p>
            </div>
          </div>
        </section>

        {/* 3. Complete Commerce Stack — 2x3 Glass Feature Grid */}
        <section id="features" className="scroll-mt-24 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-purple-300">
                Complete Commerce Stack
              </p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                Everything You Need to Sell Like a{" "}
                <span className="bg-gradient-to-r from-[#C084FC] to-[#A855F7] bg-clip-text text-transparent">
                  Flagship Brand
                </span>
              </h2>
              <p className="mt-3 text-xs leading-relaxed text-slate-300 sm:text-sm">
                Stop taking messy orders on WhatsApp DMs. Give your customers a fast, trustworthy
                branded storefront while managing inventory and payments from one dashboard.
              </p>
            </div>

            <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((item) => (
                <div
                  key={item.title}
                  className="group flex items-start gap-4 rounded-2xl border border-purple-500/20 bg-[#13092D]/80 p-5 backdrop-blur-md transition duration-300 hover:-translate-y-0.5 hover:border-purple-400/45 hover:bg-[#190D3A]/90 hover:shadow-xl hover:shadow-purple-950/60"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-purple-600/35 to-fuchsia-600/20 text-purple-200 shadow-inner ring-1 ring-purple-400/35 transition group-hover:from-purple-500/50 group-hover:text-white">
                    <FeatureIcon kind={item.icon} />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-white">{item.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300/90">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 4. Live Customer Storefront Demo Banner (with 3D Purple Bag & Gold Gift Box) */}
        <section id="live-demo" className="scroll-mt-24 py-6 sm:py-10">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="relative overflow-hidden rounded-3xl border border-purple-400/30 bg-gradient-to-r from-[#1A0B3C] via-[#261152] to-[#170A35] p-6 shadow-2xl shadow-purple-950/70 sm:p-8 lg:flex lg:items-center lg:justify-between lg:gap-8">
              <div className="flex flex-col items-center gap-6 sm:flex-row">
                <div className="h-32 w-40 shrink-0 overflow-hidden rounded-2xl border border-purple-400/25 bg-[#110826] shadow-lg shadow-purple-900/50">
                  <img
                    src="/images/demo-bag-gift.jpg"
                    alt="Luxury SELVANTA Boutique Shopping Bag and Gift Box"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="text-center sm:text-left">
                  <span className="inline-flex rounded-full border border-purple-300/30 bg-purple-500/20 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-purple-200">
                    A Live Customer Storefront Demo
                  </span>
                  <h2 className="mt-2.5 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                    Experience a Real SELVANTA{" "}
                    <span className="text-purple-300">Boutique Before You Buy</span>
                  </h2>
                  <p className="mt-2 max-w-xl text-xs leading-relaxed text-slate-300 sm:text-sm">
                    Explore a live multi-tenant storefront powered by SELVANTA — featuring custom
                    hero banners, product collections, persistent cart, and Razorpay checkout.
                  </p>
                </div>
              </div>

              <div className="mt-6 flex justify-center lg:mt-0 lg:shrink-0">
                <a
                  href={demoStorefrontUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3.5 text-xs font-bold text-[#14072B] shadow-xl transition hover:-translate-y-0.5 hover:bg-purple-50"
                >
                  Open Live Demo Store →
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Zero Technical Setup — Connected 4-Step Glowing Timeline */}
        <section id="how-it-works" className="scroll-mt-24 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-purple-300">
                Zero Technical Setup
              </p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                How SELVANTA Works
              </h2>
              <p className="mt-2.5 text-xs text-slate-300 sm:text-sm">
                From choosing a package to publishing your first collection in four simple steps.
              </p>
            </div>

            <div className="relative mt-12">
              {/* Connecting Horizontal Glowing Line (Desktop) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-[12%] right-[12%] top-7 hidden h-px bg-gradient-to-r from-purple-500/20 via-purple-400/70 to-purple-500/20 lg:block"
              />

              <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
                {STEPS.map((step) => (
                  <div key={step.num} className="relative flex flex-col items-center text-center">
                    <span className="relative z-10 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-[#9333EA] to-[#6B21A8] text-white shadow-lg shadow-purple-600/40 ring-4 ring-[#080416]">
                      <StepIcon kind={step.icon} />
                    </span>
                    <span className="mt-4 font-mono text-xs font-bold text-purple-300">
                      {step.num}
                    </span>
                    <h3 className="mt-1 text-sm font-bold text-white">{step.title}</h3>
                    <p className="mt-1.5 max-w-[230px] text-xs leading-relaxed text-slate-400">
                      {step.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 6. Transparent Indian Pricing & Razorpay Instant Checkout */}
        <PricingAndCheckoutSection plans={plans} merchantAppUrl={merchantAppUrl} />

        {/* 7. Interactive 2-Column FAQ Accordion */}
        <section id="faq" className="scroll-mt-24 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="text-center">
              <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-purple-300">
                Questions Answered
              </p>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                Frequently Asked Questions
              </h2>
            </div>

            <FaqAccordion />
          </div>
        </section>
      </main>

      {/* 8. 4-Column Responsive Footer with All 5 Razorpay Compliance Links */}
      <footer className="border-t border-purple-500/20 bg-[#060212] pt-14 pb-10 text-xs text-slate-400">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
            {/* Col 1 — Brand */}
            <div className="space-y-4">
              <Link href="/" className="flex items-center gap-3">
                <SelvantaLogoMark size="sm" />
                <div className="leading-none">
                  <span className="block text-base font-extrabold tracking-[0.14em] text-white">
                    {PLATFORM_NAME}
                  </span>
                  <span className="mt-0.5 block text-[9px] font-semibold uppercase tracking-[0.2em] text-purple-300/80">
                    Commerce for India
                  </span>
                </div>
              </Link>
              <p className="leading-relaxed text-slate-400">
                Launch, manage, and grow your branded online store with a powerful, India-first
                multi-tenant commerce platform.
              </p>
            </div>

            {/* Col 2 — Quick Links */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">Quick Links</h3>
              <ul className="mt-3.5 space-y-2.5">
                <li>
                  <a href="#features" className="transition hover:text-purple-300">
                    Features
                  </a>
                </li>
                <li>
                  <a href="#pricing" className="transition hover:text-purple-300">
                    Pricing
                  </a>
                </li>
                <li>
                  <a href="#how-it-works" className="transition hover:text-purple-300">
                    How It Works
                  </a>
                </li>
                <li>
                  <a
                    href={demoStorefrontUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="transition hover:text-purple-300"
                  >
                    Live Demo ↗
                  </a>
                </li>
                <li>
                  <a href="#faq" className="transition hover:text-purple-300">
                    FAQ
                  </a>
                </li>
              </ul>
            </div>

            {/* Col 3 — Support & Legal (Razorpay Compliance) */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                Support &amp; Policies
              </h3>
              <ul className="mt-3.5 space-y-2.5">
                <li>
                  <a href={`${merchantAppUrl}/login`} className="transition hover:text-purple-300">
                    Merchant Login
                  </a>
                </li>
                <li>
                  <Link href="/contact" className="transition hover:text-purple-300">
                    Contact Us
                  </Link>
                </li>
                <li>
                  <Link href="/privacy" className="transition hover:text-purple-300">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link href="/terms" className="transition hover:text-purple-300">
                    Terms &amp; Conditions
                  </Link>
                </li>
                <li>
                  <Link href="/refund-policy" className="transition hover:text-purple-300">
                    Cancellation &amp; Refund Policy
                  </Link>
                </li>
                <li>
                  <Link href="/shipping-policy" className="transition hover:text-purple-300">
                    Shipping &amp; Delivery Policy
                  </Link>
                </li>
              </ul>
            </div>

            {/* Col 4 — Stay in Touch */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                Stay in Touch
              </h3>
              <p className="mt-3.5 leading-relaxed text-slate-400">
                Questions about onboarding, custom domains, or Razorpay setup? Reach our support
                desk directly.
              </p>
              <a
                href="mailto:selvanta.official@gmail.com"
                className="mt-4 inline-flex items-center gap-2 rounded-full border border-purple-400/35 bg-purple-500/15 px-4 py-2 text-xs font-semibold text-purple-200 transition hover:bg-purple-500/25 hover:text-white"
              >
                selvanta.official@gmail.com →
              </a>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-center justify-between gap-4 border-t border-purple-500/15 pt-6 text-[11px] text-slate-500 sm:flex-row">
            <p>
              © {new Date().getFullYear()} {PLATFORM_NAME}. All rights reserved.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-5 text-slate-400">
              <span>✦ Built for Indian Brands</span>
              <span>✦ 0% Commission</span>
              <span>✦ Secure &amp; Scalable</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
