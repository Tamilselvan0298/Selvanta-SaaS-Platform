import type { PublicStoreSummary } from "@selvanta/shared-types";
import Link from "next/link";
import type { ReactNode } from "react";
import { resolveStoreTheme } from "@/lib/theme";
import { CartBadgeLink } from "./CartBadgeLink";

interface StorefrontShellProps {
  store: PublicStoreSummary;
  children: ReactNode;
}

export function StorefrontShell({ store, children }: StorefrontShellProps) {
  const theme = resolveStoreTheme(store);
  const settings = store.settings;
  const announcement =
    store.theme?.announcementText ||
    "Complimentary pan-India shipping on festive orders · Cash on Delivery & UPI accepted";

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ backgroundColor: theme.surface, color: theme.text }}
    >
      {/* Top Announcement Strip */}
      <div
        className="px-4 py-2 text-center text-[11px] font-medium tracking-[0.14em] text-white/95 uppercase"
        style={{
          background: `linear-gradient(90deg, ${theme.primary}, ${theme.accent}, ${theme.primary})`,
        }}
      >
        {announcement}
      </div>

      {/* Glassmorphic Editorial Header */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          borderColor: theme.borderColor,
          backgroundColor: theme.headerBg,
        }}
      >
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link href="/" className="group flex items-center gap-3.5">
            {settings?.logoUrl ? (
              <div
                className="h-11 w-11 overflow-hidden rounded-full border shadow-sm transition group-hover:scale-105"
                style={{ borderColor: theme.borderColor }}
              >
                <img
                  src={settings.logoUrl}
                  alt={store.name}
                  className="h-full w-full object-cover"
                />
              </div>
            ) : (
              <span
                className="font-display flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold text-white shadow-sm"
                style={{ backgroundColor: theme.primary }}
              >
                {store.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="leading-tight">
              <span className="font-display block text-xl font-bold tracking-wide sm:text-2xl">
                {store.name}
              </span>
              {settings?.businessCategory && (
                <span
                  className="hidden text-[10px] font-medium uppercase tracking-[0.2em] sm:block"
                  style={{ color: theme.mutedText }}
                >
                  {settings.businessCategory}
                </span>
              )}
            </div>
          </Link>

          <nav className="hidden items-center gap-8 text-xs font-semibold uppercase tracking-[0.16em] md:flex">
            <Link href="/" className="transition hover:opacity-70">
              Home
            </Link>
            <Link href="/products" className="transition hover:opacity-70">
              Shop All
            </Link>
            <Link href="/policies" className="transition hover:opacity-70">
              Policies &amp; Contact
            </Link>
          </nav>

          <div className="flex items-center gap-3">
            <Link
              href="/products"
              className="hidden rounded-full border px-3.5 py-2 text-xs font-medium transition hover:opacity-80 sm:inline-flex"
              style={{ borderColor: theme.borderColor }}
            >
              Search
            </Link>
            <CartBadgeLink storeSlug={store.slug} primaryColor={theme.primary} />
          </div>
        </div>

        {/* Mobile Quick Navigation Strip */}
        <nav
          aria-label="Mobile navigation"
          className="flex items-center justify-around border-t px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] md:hidden"
          style={{ borderColor: theme.borderColor }}
        >
          <Link href="/" className="py-1 transition hover:opacity-70">
            Home
          </Link>
          <Link href="/products" className="py-1 transition hover:opacity-70">
            Shop All
          </Link>
          <Link href="/policies" className="py-1 transition hover:opacity-70">
            Contact &amp; Policies
          </Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-10 lg:px-8">
        {children}
      </main>

      {/* Luxury Dark Editorial Footer */}
      <footer
        className="mt-20 border-t text-white/85"
        style={{
          backgroundColor: theme.footerBg,
          borderColor: "rgba(255, 255, 255, 0.1)",
        }}
      >
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="grid gap-10 md:grid-cols-12">
            <div className="space-y-4 md:col-span-5">
              <div className="flex items-center gap-3">
                {settings?.logoUrl ? (
                  <img
                    src={settings.logoUrl}
                    alt={store.name}
                    className="h-11 w-11 rounded-full border border-white/20 object-cover"
                  />
                ) : (
                  <span
                    className="font-display flex h-11 w-11 items-center justify-center rounded-full text-lg font-bold text-white"
                    style={{ backgroundColor: theme.primary }}
                  >
                    {store.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div>
                  <p className="font-display text-2xl font-bold tracking-wide text-white">
                    {settings?.legalBusinessName || store.name}
                  </p>
                  {settings?.businessCategory && (
                    <p className="text-[10px] uppercase tracking-[0.2em] text-white/55">
                      {settings.businessCategory}
                    </p>
                  )}
                </div>
              </div>
              {settings?.storeDescription && (
                <p className="max-w-md text-xs leading-relaxed text-white/70">
                  {settings.storeDescription}
                </p>
              )}
              {settings?.gstin && (
                <p className="font-mono text-[11px] text-white/55">GSTIN: {settings.gstin}</p>
              )}
            </div>

            <div className="space-y-3 md:col-span-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white">
                Boutique Concierge
              </p>
              <div className="space-y-1.5 text-xs text-white/70">
                {settings?.supportEmail && <p>Email: {settings.supportEmail}</p>}
                {settings?.supportPhone && <p>Phone: {settings.supportPhone}</p>}
                {settings?.whatsappNumber && <p>WhatsApp: {settings.whatsappNumber}</p>}
                {(settings?.addressLine1 || settings?.city) && (
                  <p className="pt-1 leading-relaxed text-white/60">
                    {[
                      settings?.addressLine1,
                      settings?.addressLine2,
                      settings?.city,
                      settings?.state,
                      settings?.postalCode,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-3 md:col-span-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white">
                Explore
              </p>
              <div className="flex flex-col gap-2 text-xs text-white/70">
                <Link href="/products" className="transition hover:text-white">
                  Browse Full Catalog
                </Link>
                <Link href="/cart" className="transition hover:text-white">
                  Shopping Bag
                </Link>
                <Link href="/policies" className="transition hover:text-white">
                  Shipping &amp; Returns
                </Link>
                {settings?.instagramUrl && (
                  <a
                    href={settings.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="transition hover:text-white"
                  >
                    Instagram ↗
                  </a>
                )}
                {settings?.facebookUrl && (
                  <a
                    href={settings.facebookUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="transition hover:text-white"
                  >
                    Facebook ↗
                  </a>
                )}
              </div>
            </div>
          </div>

          <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-6 text-[11px] text-white/55">
            <p>
              © {new Date().getFullYear()} {store.name}. Powered by SELVANTA Commerce Platform.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {["Cash on Delivery", "UPI / GPay", "PhonePe", "Visa / Mastercard"].map((badge) => (
                <span
                  key={badge}
                  className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10px] font-medium text-white/75"
                >
                  {badge}
                </span>
              ))}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
