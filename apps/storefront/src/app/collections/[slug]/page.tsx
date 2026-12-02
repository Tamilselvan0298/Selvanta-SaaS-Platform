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

export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const hostname = await getRequestHostname();
  const store = await fetchPublicStore(hostname);

  if (!store) {
    const devStores = await fetchDevPublishedStores();
    return <StoreNotFoundView hostname={hostname} devStores={devStores} />;
  }

  const { slug } = await params;
  const [categories, products] = await Promise.all([
    fetchPublicCategories(hostname),
    fetchPublicProducts(hostname, { category: slug }),
  ]);

  const currentCategory = categories.find((c) => c.slug === slug);
  const theme = resolveStoreTheme(store);

  return (
    <StorefrontShell store={store}>
      <div className="space-y-6">
        <div className="border-b pb-6" style={{ borderColor: theme.borderColor }}>
          <Link
            href="/products"
            className="text-xs font-semibold uppercase tracking-[0.16em] hover:underline"
            style={{ color: theme.primary }}
          >
            ← All Collections
          </Link>
          <h1 className="font-display mt-3 text-3xl font-semibold sm:text-5xl">
            {currentCategory?.name ?? slug}
          </h1>
          {currentCategory?.description && (
            <p
              className="mt-2 max-w-2xl text-sm leading-relaxed"
              style={{ color: theme.mutedText }}
            >
              {currentCategory.description}
            </p>
          )}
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
            No active products in this collection yet.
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
