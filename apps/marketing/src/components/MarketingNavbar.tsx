"use client";

import Link from "next/link";
import { useState } from "react";

interface MarketingNavbarProps {
  merchantAppUrl: string;
}

const NAV_LINKS = [
  { label: "Features", href: "/#features" },
  { label: "How It Works", href: "/#how-it-works" },
  { label: "Live Demo", href: "/#live-demo" },
  { label: "Pricing", href: "/#pricing" },
  { label: "FAQ", href: "/#faq" },
];

export function SelvantaLogoMark({ size = "md" }: { size?: "sm" | "md" }) {
  const dim = size === "sm" ? "h-8 w-8 rounded-lg" : "h-9 w-9 rounded-xl";
  return (
    <span
      className={`inline-flex ${dim} items-center justify-center bg-gradient-to-br from-[#A855F7] via-[#7E22CE] to-[#4C1D95] text-white shadow-lg shadow-purple-600/30 ring-1 ring-purple-300/35`}
    >
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M8 8V6.8C8 4.7 9.8 3 12 3s4 1.7 4 3.8V8"
          stroke="#FBBF24"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <rect
          x="4.5"
          y="8"
          width="15"
          height="12.5"
          rx="3"
          fill="currentColor"
          fillOpacity="0.16"
          stroke="currentColor"
          strokeWidth="1.7"
        />
        <path
          d="M9.6 15.8c.5.5 1.3.8 2.4.8 1.5 0 2.4-.7 2.4-1.7 0-.9-.6-1.4-2-1.7l-.9-.2c-.9-.2-1.4-.5-1.4-1.1 0-.7.7-1.2 1.8-1.2.9 0 1.6.2 2.1.6"
          stroke="#FFFFFF"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export function MarketingNavbar({ merchantAppUrl }: MarketingNavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 border-b border-purple-500/15 bg-[#080416]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-20 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-3">
          <SelvantaLogoMark />
          <div className="leading-none">
            <span className="block text-lg font-extrabold tracking-[0.14em] text-white sm:text-xl">
              SELVANTA
            </span>
            <span className="mt-0.5 block text-[9px] font-semibold uppercase tracking-[0.22em] text-purple-300/80">
              Commerce for India
            </span>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden items-center gap-7 text-xs font-medium text-slate-300 lg:flex">
          {NAV_LINKS.map((item) => (
            <Link key={item.href} href={item.href} className="transition hover:text-white">
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Desktop Actions */}
        <div className="hidden items-center gap-3 sm:flex">
          <a
            href={`${merchantAppUrl}/login`}
            className="rounded-full border border-purple-400/30 bg-white/[0.04] px-4 py-2 text-xs font-semibold text-purple-100 transition hover:border-purple-300/60 hover:bg-white/[0.08]"
          >
            Merchant Login
          </a>
          <Link
            href="/#pricing"
            className="rounded-full bg-gradient-to-r from-[#9333EA] via-[#A855F7] to-[#7C3AED] px-5 py-2 text-xs font-bold text-white shadow-lg shadow-purple-600/35 transition hover:brightness-110"
          >
            Launch Store →
          </Link>
        </div>

        {/* Mobile Hamburger */}
        <button
          type="button"
          aria-label="Toggle navigation menu"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((prev) => !prev)}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-purple-400/25 bg-white/[0.04] text-purple-100 lg:hidden"
        >
          {mobileOpen ? (
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          ) : (
            <svg
              className="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            </svg>
          )}
        </button>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div className="border-t border-purple-500/20 bg-[#0D0622]/98 px-4 pb-5 pt-3 backdrop-blur-xl lg:hidden">
          <div className="flex flex-col space-y-1">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-purple-500/15 hover:text-white"
              >
                {item.label}
              </Link>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:hidden">
            <a
              href={`${merchantAppUrl}/login`}
              className="rounded-full border border-purple-400/35 bg-white/[0.04] px-4 py-2.5 text-center text-xs font-semibold text-purple-100"
            >
              Merchant Login
            </a>
            <Link
              href="/#pricing"
              onClick={() => setMobileOpen(false)}
              className="rounded-full bg-gradient-to-r from-[#9333EA] to-[#A855F7] px-4 py-2.5 text-center text-xs font-bold text-white shadow-md shadow-purple-600/30"
            >
              Launch Store →
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
