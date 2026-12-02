import { PLATFORM_NAME } from "@selvanta/configuration";
import type { ApiResponse, SubscriptionPlan } from "@selvanta/shared-types";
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
      "Branded subdomain (yourstore.selvanta.in)",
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
    const res = await fetch(`${apiBase}/api/v1/public/plans`, { cache: "no-store" });
    if (!res.ok) return FALLBACK_PLANS;
    const json = (await res.json()) as ApiResponse<SubscriptionPlan[]>;
    if (json.success && Array.isArray(json.data) && json.data.length > 0) {
      return json.data;
    }
    return FALLBACK_PLANS;
  } catch {
    return FALLBACK_PLANS;
  }
}

const FEATURES = [
  {
    badge: "Storefront",
    title: "Luxury Boutique Storefronts",
    desc: "Switch between Tamil Heritage, Minimal Luxe, and Modern Commerce themes with serif editorial typography and mobile-first layouts.",
  },
  {
    badge: "Media",
    title: "Direct Photo Uploads + URL Option",
    desc: "Upload your logo, wide hero banner, and product photography straight from your phone or computer — or paste an image URL anytime.",
  },
  {
    badge: "Payments",
    title: "Built for Indian Checkout",
    desc: "Accept Cash on Delivery alongside Razorpay GPay, PhonePe, UPI, Credit/Debit Cards, and NetBanking with server-side HMAC verification.",
  },
  {
    badge: "Inventory",
    title: "Exact INR Pricing & Zero Overselling",
    desc: "Every rupee is stored as exact integer paise in PostgreSQL with atomic stock protection so you never oversell limited festive pieces.",
  },
  {
    badge: "Multi-Tenant",
    title: "Isolated Branded Storefronts",
    desc: "Launch on yourstore.selvanta.in instantly and connect your custom .in or .com domain on Growth and Scale tiers.",
  },
  {
    badge: "Security",
    title: "Automated Secure Onboarding",
    desc: "Right after subscription payment, SELVANTA provisions your store and issues a one-time Firebase password-setup link — no plain-text passwords.",
  },
];

const HOW_IT_WORKS = [
  {
    step: "01",
    title: "Choose Your Plan",
    desc: "Select Starter (₹199/mo), Growth (₹499/mo), or Scale (₹799/mo) with monthly or annual billing.",
  },
  {
    step: "02",
    title: "Enter Store Details & Pay",
    desc: "Claim your store URL slug and complete payment securely via Razorpay UPI, GPay, PhonePe, or Card.",
  },
  {
    step: "03",
    title: "Set Your Private Password",
    desc: "Receive your username (email) and one-time secure Firebase password-setup link immediately on confirmation.",
  },
  {
    step: "04",
    title: "Upload Products & Go Live",
    desc: "Sign into your Merchant Dashboard, upload your logo, banner, and products, and click Publish Store.",
  },
];

const FAQS = [
  {
    q: "Does SELVANTA charge any commission on my sales?",
    a: "Never. You keep 100% of your revenue. You only pay your predictable flat monthly or annual plan fee (starting at ₹199/month).",
  },
  {
    q: "How will I receive my login username and password after paying?",
    a: "As soon as Razorpay confirms your payment, SELVANTA creates your Firebase account using your email as username and generates a secure one-time password-setup link so only you know your password.",
  },
  {
    q: "Can my customers pay with Cash on Delivery and GPay / UPI?",
    a: "Yes! Every store includes Cash on Delivery out of the box, plus one-click Razorpay Online Payments supporting GPay, PhonePe, UPI, Cards, and NetBanking.",
  },
  {
    q: "Can I upload my own logo, banner, and product photos from my phone?",
    a: "Yes. Your Merchant Dashboard supports direct drag-and-drop / device photo uploads (JPG, PNG, WebP) with live previews, plus an optional Image URL mode.",
  },
  {
    q: "Is this platform for one store or multiple independent businesses?",
    a: "SELVANTA is a true multi-tenant e-commerce SaaS platform. Every business gets its own isolated store URL, dashboard login, catalog, orders, and payment settings.",
  },
  {
    q: "Can I upgrade my subscription plan later as my catalog grows?",
    a: "Yes. You can upgrade from Starter to Growth or Scale anytime directly from the Subscription page inside your Merchant Dashboard.",
  },
];

export default async function MarketingHomePage() {
  const plans = await fetchPublicPlans();
  const merchantAppUrl = (process.env.NEXT_PUBLIC_MERCHANT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
  const demoStorefrontUrl =
    process.env.NEXT_PUBLIC_DEMO_STOREFRONT_URL || "http://tascreations.localhost:3001";

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#090418] text-slate-100">
      {/* Ambient Radial Aura */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[640px] bg-[radial-gradient(ellipse_at_top,_rgba(124,58,237,0.28),_rgba(180,83,9,0.08)_45%,_transparent_75%)]"
      />

      {/* Sticky Glassmorphic Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#090418]/85 backdrop-blur-md">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a href="#" className="flex items-center gap-3">
            <span className="font-display flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 via-purple-600 to-amber-500 text-xl font-bold text-white shadow-lg">
              S
            </span>
            <div className="leading-tight">
              <span className="font-display block text-2xl font-bold tracking-wider text-white">
                {PLATFORM_NAME}
              </span>
              <span className="hidden text-[10px] font-medium uppercase tracking-[0.22em] text-amber-300/90 sm:block">
                Indian Commerce SaaS
              </span>
            </div>
          </a>

          <nav className="hidden items-center gap-7 text-xs font-semibold uppercase tracking-[0.14em] text-slate-300 md:flex">
            <a href="#features" className="transition hover:text-white">
              Features
            </a>
            <a href="#how-it-works" className="transition hover:text-white">
              How It Works
            </a>
            <a href="#live-demo" className="transition hover:text-white">
              Live Demo
            </a>
            <a href="#pricing" className="transition hover:text-white">
              Pricing
            </a>
            <a href="#faq" className="transition hover:text-white">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <a
              href={`${merchantAppUrl}/login`}
              className="hidden rounded-full border border-white/15 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-violet-400/60 hover:text-white sm:inline-flex"
            >
              Merchant Login
            </a>
            <a
              href="#pricing"
              className="rounded-full bg-gradient-to-r from-amber-400 to-amber-500 px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-950 shadow-lg transition hover:from-amber-300 hover:to-amber-400"
            >
              Launch Store
            </a>
          </div>
        </div>

        {/* Mobile Quick Navigation Strip */}
        <nav
          aria-label="Mobile sections"
          className="flex items-center gap-5 overflow-x-auto border-t border-white/10 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-300 md:hidden"
        >
          <a href="#features" className="shrink-0 hover:text-white">
            Features
          </a>
          <a href="#how-it-works" className="shrink-0 hover:text-white">
            How It Works
          </a>
          <a href="#live-demo" className="shrink-0 hover:text-white">
            Demo
          </a>
          <a href="#pricing" className="shrink-0 text-amber-300 hover:text-amber-200">
            Pricing
          </a>
          <a href="#faq" className="shrink-0 hover:text-white">
            FAQ
          </a>
          <a href={`${merchantAppUrl}/login`} className="shrink-0 text-violet-300 hover:text-white">
            Login
          </a>
        </nav>
      </header>

      <main>
        {/* 1. Flagship Hero Section */}
        <section className="relative py-16 sm:py-24">
          <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
            <div className="space-y-7 lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/35 bg-amber-500/10 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-300">
                <span>✦</span>
                <span>Built for Tamil Nadu &amp; Indian D2C Brands · 0% Commission</span>
              </div>

              <h1 className="font-display text-5xl font-semibold leading-[1.04] tracking-tight text-white sm:text-6xl lg:text-7xl">
                Launch Your Luxury Online Store in{" "}
                <span className="bg-gradient-to-r from-amber-300 via-amber-200 to-violet-300 bg-clip-text text-transparent">
                  5 Minutes
                </span>
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
                Everything Indian boutiques, saree houses, home brands, and D2C sellers need to sell
                online — editorial storefronts, direct photo uploads, Cash on Delivery + Razorpay
                UPI/GPay, and an easy Merchant Dashboard starting at just{" "}
                <strong className="text-white">₹199/month</strong>.
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <a
                  href="#pricing"
                  className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-amber-400 to-amber-500 px-8 py-4 text-xs font-bold uppercase tracking-[0.16em] text-slate-950 shadow-2xl shadow-amber-500/20 transition hover:-translate-y-0.5 hover:from-amber-300 hover:to-amber-400"
                >
                  Choose Plan &amp; Start — ₹199/mo →
                </a>
                <a
                  href={demoStorefrontUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-full border border-violet-400/40 bg-violet-600/15 px-7 py-4 text-xs font-semibold uppercase tracking-[0.14em] text-violet-100 backdrop-blur transition hover:bg-violet-600/25"
                >
                  View Live Demo Store ↗
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-xs text-slate-400">
                <span>✓ Instant automated store setup</span>
                <span>✓ COD + GPay / PhonePe / UPI</span>
                <span>✓ No coding required</span>
              </div>
            </div>

            {/* Interactive Platform Preview Showcase Card */}
            <div className="lg:col-span-5">
              <div className="relative rounded-3xl border border-violet-500/30 bg-gradient-to-b from-[#1A0C3C] to-[#100626] p-5 shadow-2xl shadow-violet-950/80">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
                  </div>
                  <span className="rounded-full bg-[#090418] px-3 py-1 font-mono text-[11px] text-amber-300">
                    yourbrand.selvanta.in
                  </span>
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                    LIVE
                  </span>
                </div>

                <div className="mt-4 space-y-4">
                  {/* Mock Hero inside browser preview */}
                  <div className="rounded-2xl border border-amber-400/25 bg-gradient-to-br from-[#5B142C] via-[#310C26] to-[#160726] p-5">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-300">
                      ✦ Tamil Heritage Editorial Theme
                    </p>
                    <p className="font-display mt-2 text-2xl font-semibold text-white">
                      Your Brand Name &amp; Custom Banner
                    </p>
                    <p className="mt-1.5 text-xs text-white/75">
                      Upload your logo &amp; hero photo directly from your device. Published in one
                      click.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <span className="rounded-full bg-white px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-950">
                        Explore Collection →
                      </span>
                      <span className="rounded-full border border-white/25 px-3 py-1.5 text-[10px] font-medium text-white">
                        COD &amp; UPI Enabled
                      </span>
                    </div>
                  </div>

                  {/* Mock Live Merchant Metrics */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-white/10 bg-[#090418]/80 p-3.5">
                      <p className="text-[10px] uppercase tracking-wider text-slate-400">
                        New Order Verified
                      </p>
                      <p className="mt-1 text-lg font-bold text-emerald-300">₹8,999</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        Razorpay UPI · Stock synced
                      </p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-[#090418]/80 p-3.5">
                      <p className="text-[10px] uppercase tracking-wider text-slate-400">
                        Platform Commission
                      </p>
                      <p className="mt-1 text-lg font-bold text-amber-300">₹0 (0%)</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">Flat ₹199–₹799/mo only</p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-violet-400/25 bg-violet-500/10 p-3.5 text-xs text-violet-100">
                    <span className="font-semibold text-white">Instant Client Provisioning:</span>{" "}
                    Pay subscription → Receive username &amp; one-time Firebase password-setup link
                    automatically.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Key Metrics Strip */}
        <section className="border-y border-white/10 bg-[#0F0626]/70 py-10">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-6 px-4 text-center sm:px-6 lg:grid-cols-4 lg:px-8">
            {[
              { value: "0%", label: "Commission on Your Orders" },
              { value: "₹199", label: "Starting Monthly Plan" },
              { value: "3 Themes", label: "Editorial Luxury Storefronts" },
              { value: "5 Mins", label: "Payment to Live Storefront" },
            ].map((stat) => (
              <div key={stat.label}>
                <p className="font-display text-3xl font-bold text-amber-300 sm:text-4xl">
                  {stat.value}
                </p>
                <p className="mt-1 text-xs font-medium text-slate-300">{stat.label}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Platform Features */}
        <section id="features" className="scroll-mt-24 py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-violet-300">
                Complete Commerce Stack
              </p>
              <h2 className="font-display mt-3 text-4xl font-semibold text-white sm:text-5xl">
                Everything You Need to Sell Like a Flagship Brand
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-slate-300 sm:text-base">
                Stop taking messy orders on WhatsApp DMs. Give your customers a fast, trustworthy
                branded storefront while managing inventory and payments from one dashboard.
              </p>
            </div>

            <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feat) => (
                <div
                  key={feat.title}
                  className="rounded-3xl border border-violet-500/20 bg-[#12072B]/85 p-7 transition hover:border-violet-400/45"
                >
                  <span className="inline-block rounded-full border border-violet-400/30 bg-violet-500/15 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-violet-200">
                    {feat.badge}
                  </span>
                  <h3 className="font-display mt-4 text-2xl font-semibold text-white">
                    {feat.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">{feat.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 4. How It Works (Client Purchase -> Password Link -> Go Live) */}
        <section
          id="how-it-works"
          className="scroll-mt-24 border-y border-white/10 bg-[#0E0524] py-20"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-amber-300">
                Zero Technical Setup
              </p>
              <h2 className="font-display mt-3 text-4xl font-semibold text-white sm:text-5xl">
                How SELVANTA Works
              </h2>
              <p className="mt-3 text-sm text-slate-300 sm:text-base">
                From choosing a package to publishing your first collection in four guided steps.
              </p>
            </div>

            <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {HOW_IT_WORKS.map((item) => (
                <div
                  key={item.step}
                  className="relative rounded-3xl border border-white/10 bg-[#150933]/80 p-6"
                >
                  <span className="font-display text-4xl font-bold text-amber-300/90">
                    {item.step}
                  </span>
                  <h3 className="mt-3 text-base font-bold text-white">{item.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 5. Live Demo Showcase Banner */}
        <section id="live-demo" className="scroll-mt-24 pt-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="overflow-hidden rounded-[32px] border border-amber-400/35 bg-gradient-to-r from-[#2D0D27] via-[#1B0933] to-[#110626] p-8 shadow-2xl sm:p-12">
              <div className="grid items-center gap-8 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-8">
                  <span className="inline-block rounded-full border border-amber-300/35 bg-amber-400/15 px-3.5 py-1 text-[10px] font-bold uppercase tracking-[0.2em] text-amber-200">
                    ✦ Live Customer Storefront Demo
                  </span>
                  <h2 className="font-display text-3xl font-semibold text-white sm:text-5xl">
                    Experience a Real SELVANTA Boutique Before You Buy
                  </h2>
                  <p className="max-w-2xl text-sm leading-relaxed text-slate-200/85">
                    Explore <strong>Tas Creations</strong> — a live multi-tenant storefront powered
                    by SELVANTA featuring custom hero banner photography, editorial logo emblem,
                    curated silk saree collections, cart, and COD + Razorpay checkout.
                  </p>
                </div>
                <div className="flex flex-wrap gap-3 lg:col-span-4 lg:justify-end">
                  <a
                    href={demoStorefrontUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full bg-white px-7 py-3.5 text-xs font-bold uppercase tracking-[0.14em] text-slate-950 shadow-xl transition hover:bg-amber-50"
                  >
                    Open Live Demo Store ↗
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 6. Live Subscription Pricing & Purchase Modal */}
        <PricingAndCheckoutSection plans={plans} merchantAppUrl={merchantAppUrl} />

        {/* 7. FAQ Section */}
        <section id="faq" className="scroll-mt-24 border-t border-white/10 bg-[#0D0522] py-20">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
            <div className="text-center">
              <p className="text-xs font-semibold uppercase tracking-[0.24em] text-violet-300">
                Questions Answered
              </p>
              <h2 className="font-display mt-3 text-4xl font-semibold text-white sm:text-5xl">
                Frequently Asked Questions
              </h2>
            </div>

            <div className="mt-12 grid gap-5 md:grid-cols-2">
              {FAQS.map((item) => (
                <div
                  key={item.q}
                  className="rounded-2xl border border-violet-500/20 bg-[#14092E]/85 p-6"
                >
                  <h3 className="text-sm font-bold text-white">{item.q}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">{item.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/10 bg-[#060211] py-12">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 px-4 text-xs text-slate-400 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <span className="font-display flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-amber-500 text-sm font-bold text-white">
              S
            </span>
            <div>
              <p className="font-semibold text-white">{PLATFORM_NAME} Commerce Platform</p>
              <p className="text-[11px] text-slate-500">
                Engineered in Tamil Nadu for Indian Online Sellers
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <a href="#features" className="hover:text-white">
              Features
            </a>
            <a href="#pricing" className="hover:text-white">
              Pricing
            </a>
            <a
              href={demoStorefrontUrl}
              target="_blank"
              rel="noreferrer"
              className="hover:text-white"
            >
              Live Demo ↗
            </a>
            <a href={`${merchantAppUrl}/login`} className="hover:text-white">
              Merchant Login
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
