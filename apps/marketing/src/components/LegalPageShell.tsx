import { PLATFORM_NAME } from "@selvanta/configuration";
import Link from "next/link";
import type { ReactNode } from "react";
import { MarketingNavbar, SelvantaLogoMark } from "@/components/MarketingNavbar";

interface LegalPageShellProps {
  badge: string;
  title: string;
  subtitle: string;
  lastUpdated?: string;
  children: ReactNode;
}

export function LegalPageShell({
  badge,
  title,
  subtitle,
  lastUpdated = "December 2026",
  children,
}: LegalPageShellProps) {
  const merchantAppUrl = (process.env.NEXT_PUBLIC_MERCHANT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#080416] text-slate-100">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <img
          src="/images/cosmic-purple-bg.jpg"
          alt=""
          className="h-full w-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#080416]/65 via-[#080416]/85 to-[#060212]" />
      </div>

      <MarketingNavbar merchantAppUrl={merchantAppUrl} />

      <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-xs font-semibold text-purple-300 transition hover:text-white"
        >
          ← Back to {PLATFORM_NAME} Home
        </Link>

        <div className="mt-6">
          <span className="inline-flex rounded-full border border-purple-400/35 bg-purple-500/15 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.2em] text-purple-200">
            {badge}
          </span>
          <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
            {title}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">{subtitle}</p>
          <p className="mt-2 text-xs text-slate-500">Last updated: {lastUpdated}</p>
        </div>

        <article className="mt-10 space-y-8 rounded-3xl border border-purple-500/25 bg-[#12082A]/85 p-6 text-sm leading-relaxed text-slate-300 shadow-2xl shadow-purple-950/60 backdrop-blur-md sm:p-10 [&_a]:font-semibold [&_a]:text-amber-300 [&_a]:underline [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-white [&_strong]:text-white">
          {children}
        </article>
      </main>

      <footer className="border-t border-purple-500/20 bg-[#060212] py-12 text-xs text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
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

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <Link href="/privacy" className="transition hover:text-white">
                Privacy Policy
              </Link>
              <Link href="/terms" className="transition hover:text-white">
                Terms &amp; Conditions
              </Link>
              <Link href="/refund-policy" className="transition hover:text-white">
                Cancellation &amp; Refund Policy
              </Link>
              <Link href="/shipping-policy" className="transition hover:text-white">
                Shipping &amp; Delivery Policy
              </Link>
              <Link href="/contact" className="transition hover:text-white">
                Contact Us
              </Link>
            </div>
          </div>

          <div className="border-t border-purple-500/15 pt-5 text-[11px] text-slate-500">
            © {new Date().getFullYear()} {PLATFORM_NAME}. All rights reserved. Support:{" "}
            <a
              href="mailto:selvanta.official@gmail.com"
              className="text-purple-300 hover:text-white"
            >
              selvanta.official@gmail.com
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
