import Link from "next/link";
import { ProductCard } from "@/components/ProductCard";
import { StorefrontShell } from "@/components/StorefrontShell";
import { StoreNotFoundView } from "@/components/StoreNotFoundView";
import { getRequestHostname } from "@/lib/tenant";
import { resolveStoreTheme } from "@/lib/theme";
import {
  fetchDevPublishedStores,
  fetchPublicCategories,
  fetchPublicProducts,
  fetchPublicStore,
} from "@/services/storefront-api";

export const dynamic = "force-dynamic";

export default async function StorefrontHomePage() {
  const hostname = await getRequestHostname();
  const store = await fetchPublicStore(hostname);

  if (!store) {
    const devStores = await fetchDevPublishedStores();
    return <StoreNotFoundView hostname={hostname} devStores={devStores} />;
  }

  const [categories, products] = await Promise.all([
    fetchPublicCategories(hostname),
    fetchPublicProducts(hostname),
  ]);

  const theme = resolveStoreTheme(store);
  const heroTitle = store.theme?.heroTitle || store.name;
  const heroSubtitle =
    store.theme?.heroSubtitle ||
    store.settings?.storeDescription ||
    "Curated artisanal pieces crafted for timeless celebrations, delivered across India.";
  const heroCta = store.theme?.heroCtaText || "Explore Collection";
  const heroBannerUrl = store.theme?.heroBannerUrl;

  // Map each category to its first active product photo for visual collection cards
  const categoryCoverMap = new Map<string, string>();
  for (const prod of products) {
    if (prod.categoryId && !categoryCoverMap.has(prod.categoryId) && prod.images[0]?.url) {
      categoryCoverMap.set(prod.categoryId, prod.images[0].url);
    }
  }

  const brandLocation = [store.settings?.city, store.settings?.state].filter(Boolean).join(", ");

  return (
    <StorefrontShell store={store}>
      {/* 1. Cinematic Editorial Hero Banner */}
      <section
        className="relative flex min-h-[460px] flex-col justify-between overflow-hidden rounded-[28px] border p-7 shadow-2xl sm:min-h-[540px] sm:p-12 lg:p-16"
        style={{
          borderColor: theme.borderColor,
          background: heroBannerUrl
            ? `linear-gradient(96deg, rgba(22, 7, 19, 0.90) 0%, rgba(22, 7, 19, 0.65) 48%, rgba(22, 7, 19, 0.18) 100%), url(${heroBannerUrl}) center/cover no-repeat`
            : `radial-gradient(circle at 80% 25%, ${theme.accent} 0%, ${theme.primary} 55%, #1A0818 100%)`,
          color: "#FFFFFF",
        }}
      >
        <div className="max-w-2xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-200 backdrop-blur-md">
            <span>✦</span>
            <span>{store.settings?.businessCategory || "Signature Boutique Edit"}</span>
          </div>

          <h1 className="font-display text-4xl font-semibold leading-[1.06] tracking-tight sm:text-6xl lg:text-[64px]">
            {heroTitle}
          </h1>

          <p className="max-w-xl text-sm leading-relaxed text-white/85 sm:text-base">
            {heroSubtitle}
          </p>

          <div className="flex flex-wrap items-center gap-3.5 pt-2">
            <Link
              href="/products"
              className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-3.5 text-xs font-bold uppercase tracking-[0.16em] text-slate-950 shadow-xl transition hover:-translate-y-0.5 hover:bg-amber-50"
            >
              {heroCta} <span aria-hidden="true">→</span>
            </Link>
            <Link
              href="/policies"
              className="inline-flex items-center rounded-full border border-white/30 bg-white/10 px-6 py-3.5 text-xs font-semibold uppercase tracking-[0.14em] text-white backdrop-blur-md transition hover:bg-white/20"
            >
              Our Promise
            </Link>
          </div>
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-white/15 pt-5 text-[11px] font-medium tracking-wide text-white/80">
          <span>✓ 100% Quality Inspected</span>
          <span>✓ Pan-India Express Delivery</span>
          <span>✓ Cash on Delivery &amp; UPI / GPay</span>
        </div>
      </section>

      {/* 2. Luxury Trust Pillars */}
      <section className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            eyebrow: "01",
            title: "Authentic Craftsmanship",
            desc: "Handpicked weaves and studio-verified fabrics directly from our boutique.",
          },
          {
            eyebrow: "02",
            title: "Express Pan-India Dispatch",
            desc: "Carefully packed heirloom parcels delivered reliably to every PIN code.",
          },
          {
            eyebrow: "03",
            title: "Flexible Payments",
            desc: "Pay seamlessly via Cash on Delivery, UPI, GPay, PhonePe, or Cards.",
          },
          {
            eyebrow: "04",
            title: "Dedicated Concierge",
            desc: "Personal assistance on styling, sizing, and order updates.",
          },
        ].map((item) => (
          <div
            key={item.eyebrow}
            className="rounded-2xl border p-5 transition hover:shadow-md"
            style={{
              backgroundColor: theme.cardBg,
              borderColor: theme.borderColor,
            }}
          >
            <span
              className="font-display text-sm font-bold tracking-widest"
              style={{ color: theme.primary }}
            >
              {item.eyebrow}
            </span>
            <h2 className="mt-1.5 text-sm font-bold">{item.title}</h2>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: theme.mutedText }}>
              {item.desc}
            </p>
          </div>
        ))}
      </section>

      {/* 3. Editorial Category Showcase */}
      {categories.length > 0 && (
        <section className="mt-16 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p
                className="text-[11px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: theme.primary }}
              >
                Curated Departments
              </p>
              <h2 className="font-display mt-1 text-3xl font-semibold sm:text-4xl">
                Shop by Collection
              </h2>
            </div>
            <Link
              href="/products"
              className="text-xs font-semibold uppercase tracking-[0.14em] hover:underline"
              style={{ color: theme.primary }}
            >
              View All Products →
            </Link>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((cat) => {
              const coverUrl = categoryCoverMap.get(cat.id);
              return (
                <Link
                  key={cat.id}
                  href={`/collections/${encodeURIComponent(cat.slug)}`}
                  className="group relative flex aspect-[4/3] flex-col justify-end overflow-hidden rounded-3xl border p-6 text-white shadow-md transition duration-300 hover:-translate-y-1 hover:shadow-xl"
                  style={{
                    borderColor: theme.borderColor,
                    background: coverUrl
                      ? "#1A0A17"
                      : `linear-gradient(135deg, ${theme.primary}, ${theme.accent})`,
                  }}
                >
                  {coverUrl && (
                    <img
                      src={coverUrl}
                      alt={cat.name}
                      className="absolute inset-0 h-full w-full object-cover transition duration-700 ease-out group-hover:scale-105"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-black/10" />
                  <div className="relative z-10 space-y-1.5">
                    <span className="inline-block rounded-full bg-white/15 px-3 py-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-200 backdrop-blur-sm">
                      {typeof cat.productCount === "number"
                        ? `${cat.productCount} ${cat.productCount === 1 ? "Piece" : "Pieces"}`
                        : "Collection"}
                    </span>
                    <h3 className="font-display text-2xl font-semibold tracking-wide sm:text-3xl">
                      {cat.name}
                    </h3>
                    {cat.description && (
                      <p className="line-clamp-1 text-xs text-white/75">{cat.description}</p>
                    )}
                    <p className="pt-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/90 transition group-hover:translate-x-1">
                      Explore Collection →
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Signature Products Grid */}
      <section className="mt-16 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p
              className="text-[11px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: theme.primary }}
            >
              Handpicked For You
            </p>
            <h2 className="font-display mt-1 text-3xl font-semibold sm:text-4xl">
              Signature Collection
            </h2>
          </div>
          <Link
            href="/products"
            className="rounded-full border px-5 py-2 text-xs font-semibold uppercase tracking-[0.14em] transition hover:opacity-80"
            style={{ borderColor: theme.borderColor, color: theme.primary }}
          >
            Browse All ({products.length}) →
          </Link>
        </div>

        {products.length === 0 ? (
          <div
            className="rounded-3xl border p-12 text-center text-sm"
            style={{
              borderColor: theme.borderColor,
              backgroundColor: theme.cardBg,
              color: theme.mutedText,
            }}
          >
            New pieces are arriving soon. Add and activate products from your SELVANTA Merchant
            Dashboard to showcase them here.
          </div>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {products.slice(0, 8).map((product) => (
              <ProductCard key={product.id} product={product} theme={theme} />
            ))}
          </div>
        )}
      </section>

      {/* 5. Editorial Brand Story Banner */}
      <section
        className="mt-20 overflow-hidden rounded-[28px] border p-8 sm:p-12 lg:p-14"
        style={{
          borderColor: theme.borderColor,
          backgroundColor: theme.subtleBg,
        }}
      >
        <div className="grid items-center gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <p
              className="text-[11px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: theme.primary }}
            >
              The House of {store.name}
            </p>
            <h2 className="font-display text-3xl font-semibold leading-tight sm:text-4xl">
              Crafted with Heritage, Delivered to Your Doorstep
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: theme.mutedText }}>
              {store.settings?.storeDescription ||
                `Every piece at ${store.name} is selected for richness of detail, lasting comfort, and timeless elegance. Shop directly from our studio with transparent pricing and personal customer care.`}
            </p>
            {brandLocation && (
              <p
                className="text-xs font-semibold uppercase tracking-[0.16em]"
                style={{ color: theme.primary }}
              >
                Origin: {brandLocation}, India
              </p>
            )}
          </div>

          <div
            className="flex flex-col justify-between gap-4 rounded-2xl border p-6 lg:col-span-5"
            style={{
              backgroundColor: theme.cardBg,
              borderColor: theme.borderColor,
            }}
          >
            <div className="space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-[0.16em]">
                Need Personal Styling?
              </p>
              <p className="text-xs leading-relaxed" style={{ color: theme.mutedText }}>
                Reach out to our team for fabric drape details, bulk festive orders, or sizing help.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/products"
                className="rounded-full px-5 py-2.5 text-xs font-semibold text-white transition hover:opacity-90"
                style={{ backgroundColor: theme.primary }}
              >
                Shop Collection
              </Link>
              <Link
                href="/policies"
                className="rounded-full border px-5 py-2.5 text-xs font-semibold transition hover:opacity-80"
                style={{ borderColor: theme.borderColor }}
              >
                Contact Boutique
              </Link>
            </div>
          </div>
        </div>
      </section>
    </StorefrontShell>
  );
}
