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

export default async function StorefrontProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; q?: string; sort?: string }>;
}) {
  const hostname = await getRequestHostname();
  const store = await fetchPublicStore(hostname);

  if (!store) {
    const devStores = await fetchDevPublishedStores();
    return <StoreNotFoundView hostname={hostname} devStores={devStores} />;
  }

  const query = await searchParams;
  const [categories, products] = await Promise.all([
    fetchPublicCategories(hostname),
    fetchPublicProducts(hostname, {
      category: query.category,
      q: query.q,
      sort: query.sort,
    }),
  ]);

  const theme = resolveStoreTheme(store);

  return (
    <StorefrontShell store={store}>
      <div className="space-y-6">
        <div
          className="flex flex-wrap items-end justify-between gap-4 border-b pb-6"
          style={{ borderColor: theme.borderColor }}
        >
          <div>
            <p
              className="text-[11px] font-semibold uppercase tracking-[0.22em]"
              style={{ color: theme.primary }}
            >
              Curated Catalog
            </p>
            <h1 className="font-display mt-1 text-3xl font-semibold sm:text-5xl">
              Shop All Pieces
            </h1>
            <p className="mt-1.5 text-xs" style={{ color: theme.mutedText }}>
              {products.length} handcrafted piece{products.length === 1 ? "" : "s"} available
            </p>
          </div>

          <form method="GET" action="/products" className="flex flex-wrap items-center gap-2">
            {query.category && <input type="hidden" name="category" value={query.category} />}
            <input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Search products..."
              className="rounded-xl border px-3.5 py-2 text-xs focus:outline-none"
              style={{
                borderColor: theme.borderColor,
                backgroundColor: theme.cardBg,
                color: theme.text,
              }}
            />
            <select
              name="sort"
              defaultValue={query.sort ?? "newest"}
              className="rounded-xl border px-3 py-2 text-xs focus:outline-none"
              style={{
                borderColor: theme.borderColor,
                backgroundColor: theme.cardBg,
                color: theme.text,
              }}
            >
              <option value="newest">Newest</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
            </select>
            <button
              type="submit"
              className="rounded-xl px-4 py-2 text-xs font-semibold text-white"
              style={{ backgroundColor: theme.primary }}
            >
              Apply
            </button>
          </form>
        </div>

        {categories.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Link
              href="/products"
              className="rounded-full border px-3.5 py-1.5 text-xs font-semibold"
              style={{
                borderColor: !query.category ? theme.primary : theme.borderColor,
                backgroundColor: !query.category ? theme.primary : theme.cardBg,
                color: !query.category ? "#FFFFFF" : theme.text,
              }}
            >
              All
            </Link>
            {categories.map((cat) => {
              const active = query.category === cat.slug;
              return (
                <Link
                  key={cat.id}
                  href={`/products?category=${encodeURIComponent(cat.slug)}`}
                  className="rounded-full border px-3.5 py-1.5 text-xs font-semibold"
                  style={{
                    borderColor: active ? theme.primary : theme.borderColor,
                    backgroundColor: active ? theme.primary : theme.cardBg,
                    color: active ? "#FFFFFF" : theme.text,
                  }}
                >
                  {cat.name}
                </Link>
              );
            })}
          </div>
        )}

        {products.length === 0 ? (
          <div
            className="rounded-2xl border p-10 text-center text-sm"
            style={{
              borderColor: theme.borderColor,
              backgroundColor: theme.cardBg,
              color: theme.mutedText,
            }}
          >
            No matching products found.
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} theme={theme} />
            ))}
          </div>
        )}
      </div>
    </StorefrontShell>
  );
}
