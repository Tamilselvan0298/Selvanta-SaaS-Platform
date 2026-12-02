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
    "Shop curated products delivered across India.";
  const heroCta = store.theme?.heroCtaText || "Shop Collection";
  const heroBannerUrl = store.theme?.heroBannerUrl;

  return (
    <StorefrontShell store={store}>
      {/* Hero Banner */}
      <section
        className="relative overflow-hidden rounded-3xl border p-8 sm:p-14"
        style={{
          borderColor: theme.borderColor,
          background: heroBannerUrl
            ? `linear-gradient(to right, rgba(11,5,29,0.82), rgba(11,5,29,0.45)), url(${heroBannerUrl}) center/cover`
            : `linear-gradient(135deg, ${theme.primary}, ${theme.accent})`,
          color: "#FFFFFF",
        }}
      >
        <div className="max-w-2xl space-y-5">
          {store.settings?.businessCategory && (
            <span className="inline-block rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-wide backdrop-blur">
              {store.settings.businessCategory}
            </span>
          )}
          <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">{heroTitle}</h1>
          <p className="text-sm text-white/90 sm:text-base">{heroSubtitle}</p>
          <div className="pt-2">
            <Link
              href="/products"
              className="inline-flex items-center rounded-full bg-white px-6 py-3 text-sm font-semibold text-slate-950 shadow-lg transition hover:opacity-90"
            >
              {heroCta} →
            </Link>
          </div>
        </div>
      </section>

      {/* Categories Strip */}
      {categories.length > 0 && (
        <section className="mt-12 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold">Shop by Category</h2>
            <Link
              href="/products"
              className="text-xs font-semibold hover:underline"
              style={{ color: theme.primary }}
            >
              View all products →
            </Link>
          </div>
          <div className="flex flex-wrap gap-3">
            {categories.map((cat) => (
              <Link
                key={cat.id}
                href={`/collections/${encodeURIComponent(cat.slug)}`}
                className="rounded-full border px-4 py-2 text-xs font-semibold transition hover:opacity-80"
                style={{
                  borderColor: theme.borderColor,
                  backgroundColor: theme.cardBg,
                }}
              >
                {cat.name}
                {typeof cat.productCount === "number" ? ` (${cat.productCount})` : ""}
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Featured Products */}
      <section className="mt-12 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">Featured Products</h2>
          <Link
            href="/products"
            className="text-xs font-semibold hover:underline"
            style={{ color: theme.primary }}
          >
            Browse all ({products.length}) →
          </Link>
        </div>

        {products.length === 0 ? (
          <div
            className="rounded-2xl border p-10 text-center text-sm"
            style={{
              borderColor: theme.borderColor,
              backgroundColor: theme.cardBg,
              color: theme.mutedText,
            }}
          >
            Products are coming soon! Add and activate products from your SELVANTA Merchant
            Dashboard to display them here.
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {products.slice(0, 8).map((product) => (
              <ProductCard key={product.id} product={product} theme={theme} />
            ))}
          </div>
        )}
      </section>
    </StorefrontShell>
  );
}
