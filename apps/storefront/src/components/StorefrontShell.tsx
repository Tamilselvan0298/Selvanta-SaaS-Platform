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
  const announcement = store.theme?.announcementText;

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ backgroundColor: theme.surface, color: theme.text }}
    >
      {announcement && (
        <div
          className="px-4 py-2 text-center text-xs font-medium text-white"
          style={{ backgroundColor: theme.primary }}
        >
          {announcement}
        </div>
      )}

      <header
        className="sticky top-0 z-30 border-b backdrop-blur"
        style={{
          borderColor: theme.borderColor,
          backgroundColor: theme.isDark ? "rgba(11, 5, 29, 0.9)" : "rgba(255, 255, 255, 0.92)",
        }}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-3">
            {settings?.logoUrl ? (
              <img
                src={settings.logoUrl}
                alt={store.name}
                className="h-9 w-9 rounded-lg object-cover"
              />
            ) : (
              <span
                className="flex h-9 w-9 items-center justify-center rounded-lg text-sm font-bold text-white"
                style={{ backgroundColor: theme.primary }}
              >
                {store.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="text-base font-bold tracking-tight">{store.name}</span>
          </Link>

          <nav className="hidden items-center gap-6 text-sm font-medium sm:flex">
            <Link href="/" className="hover:opacity-75">
              Home
            </Link>
            <Link href="/products" className="hover:opacity-75">
              Shop All
            </Link>
            <Link href="/policies" className="hover:opacity-75">
              Contact &amp; Policies
            </Link>
          </nav>

          <CartBadgeLink storeSlug={store.slug} primaryColor={theme.primary} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">{children}</main>

      <footer className="mt-16 border-t" style={{ borderColor: theme.borderColor }}>
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-xs sm:grid-cols-3 sm:px-6">
          <div className="space-y-2">
            <p className="text-sm font-bold">{settings?.legalBusinessName || store.name}</p>
            {settings?.storeDescription && (
              <p style={{ color: theme.mutedText }}>{settings.storeDescription}</p>
            )}
            {settings?.gstin && (
              <p className="font-mono" style={{ color: theme.mutedText }}>
                GSTIN: {settings.gstin}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="font-semibold">Contact &amp; Address</p>
            {settings?.supportEmail && (
              <p style={{ color: theme.mutedText }}>Email: {settings.supportEmail}</p>
            )}
            {settings?.supportPhone && (
              <p style={{ color: theme.mutedText }}>Phone: {settings.supportPhone}</p>
            )}
            {settings?.whatsappNumber && (
              <p style={{ color: theme.mutedText }}>WhatsApp: {settings.whatsappNumber}</p>
            )}
            {(settings?.addressLine1 || settings?.city) && (
              <p style={{ color: theme.mutedText }}>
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

          <div className="space-y-2">
            <p className="font-semibold">Quick Links</p>
            <div className="flex flex-col gap-1" style={{ color: theme.mutedText }}>
              <Link href="/products" className="hover:underline">
                Browse Catalog
              </Link>
              <Link href="/cart" className="hover:underline">
                Shopping Cart
              </Link>
              <Link href="/policies" className="hover:underline">
                Shipping &amp; Return Policies
              </Link>
              {settings?.instagramUrl && (
                <a
                  href={settings.instagramUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  Instagram ↗
                </a>
              )}
              {settings?.facebookUrl && (
                <a
                  href={settings.facebookUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:underline"
                >
                  Facebook ↗
                </a>
              )}
            </div>
            <p className="pt-3 text-[11px] opacity-60">Powered by SELVANTA Commerce Platform</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
