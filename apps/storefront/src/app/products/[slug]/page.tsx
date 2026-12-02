import Link from "next/link";
import { notFound } from "next/navigation";
import { AddToCartControl } from "@/components/AddToCartControl";
import { StorefrontShell } from "@/components/StorefrontShell";
import { StoreNotFoundView } from "@/components/StoreNotFoundView";
import { formatPaiseInr } from "@/lib/money";
import { getRequestHostname } from "@/lib/tenant";
import { resolveStoreTheme } from "@/lib/theme";
import {
  fetchDevPublishedStores,
  fetchPublicProduct,
  fetchPublicStore,
} from "@/services/storefront-api";

export const dynamic = "force-dynamic";

export default async function ProductDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const hostname = await getRequestHostname();
  const store = await fetchPublicStore(hostname);

  if (!store) {
    const devStores = await fetchDevPublishedStores();
    return <StoreNotFoundView hostname={hostname} devStores={devStores} />;
  }

  const { slug } = await params;
  const product = await fetchPublicProduct(hostname, slug);
  if (!product) {
    notFound();
  }

  const theme = resolveStoreTheme(store);
  const primaryVariant = product.variants[0];
  const imageUrl = product.images[0]?.url;

  return (
    <StorefrontShell store={store}>
      <div className="mb-6 text-xs" style={{ color: theme.mutedText }}>
        <Link href="/" className="hover:underline">
          Home
        </Link>{" "}
        /{" "}
        <Link href="/products" className="hover:underline">
          Products
        </Link>{" "}
        / <span>{product.name}</span>
      </div>

      <div className="grid gap-10 lg:grid-cols-2">
        <div
          className="overflow-hidden rounded-3xl border"
          style={{ borderColor: theme.borderColor, backgroundColor: theme.cardBg }}
        >
          {imageUrl ? (
            <img src={imageUrl} alt={product.name} className="aspect-square w-full object-cover" />
          ) : (
            <div
              className="flex aspect-square w-full items-center justify-center text-2xl font-bold"
              style={{ color: theme.mutedText }}
            >
              {product.name.slice(0, 2).toUpperCase()}
            </div>
          )}
        </div>

        <div className="space-y-6">
          <div>
            {product.categoryName && (
              <p
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: theme.primary }}
              >
                {product.categoryName}
              </p>
            )}
            <h1 className="mt-2 text-3xl font-bold tracking-tight">{product.name}</h1>
            {product.sku && (
              <p className="mt-1 font-mono text-xs" style={{ color: theme.mutedText }}>
                SKU: {product.sku}
              </p>
            )}
          </div>

          <div className="flex items-baseline gap-3">
            {product.salePricePaise ? (
              <>
                <span className="text-3xl font-bold" style={{ color: theme.primary }}>
                  {formatPaiseInr(product.salePricePaise)}
                </span>
                <span className="text-base line-through opacity-55">
                  {formatPaiseInr(product.pricePaise)}
                </span>
              </>
            ) : (
              <span className="text-3xl font-bold" style={{ color: theme.primary }}>
                {formatPaiseInr(product.pricePaise)}
              </span>
            )}
            <span className="text-xs" style={{ color: theme.mutedText }}>
              Inclusive of all taxes · Cash on Delivery available
            </span>
          </div>

          <p className="text-xs font-medium">
            {product.totalAvailableStock > 0 ? (
              <span className="text-emerald-600">
                In stock ({product.totalAvailableStock} available)
              </span>
            ) : (
              <span className="text-rose-500">Out of stock</span>
            )}
          </p>

          {primaryVariant && (
            <AddToCartControl
              storeSlug={store.slug}
              variantId={primaryVariant.id}
              availableStock={primaryVariant.available}
              primaryColor={theme.primary}
            />
          )}

          {product.description && (
            <div className="border-t pt-6" style={{ borderColor: theme.borderColor }}>
              <h2 className="text-sm font-semibold">Product Details</h2>
              <p
                className="mt-2 whitespace-pre-line text-sm leading-relaxed"
                style={{ color: theme.mutedText }}
              >
                {product.description}
              </p>
            </div>
          )}
        </div>
      </div>
    </StorefrontShell>
  );
}
