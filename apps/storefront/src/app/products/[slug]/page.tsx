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

function computeDiscountPercent(pricePaise: string, salePricePaise: string | null): number | null {
  if (!salePricePaise) return null;
  try {
    const price = BigInt(pricePaise);
    const sale = BigInt(salePricePaise);
    if (price <= 0n || sale >= price) return null;
    return Number(((price - sale) * 100n) / price);
  } catch {
    return null;
  }
}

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
  const discountPct = computeDiscountPercent(product.pricePaise, product.salePricePaise);

  return (
    <StorefrontShell store={store}>
      <nav
        aria-label="Breadcrumb"
        className="mb-8 flex flex-wrap items-center gap-2 text-xs"
        style={{ color: theme.mutedText }}
      >
        <Link href="/" className="hover:underline">
          Home
        </Link>
        <span>/</span>
        <Link href="/products" className="hover:underline">
          Collection
        </Link>
        <span>/</span>
        <span style={{ color: theme.text }}>{product.name}</span>
      </nav>

      <div className="grid gap-10 lg:grid-cols-12 lg:gap-14">
        <div className="lg:col-span-6">
          <div
            className="relative overflow-hidden rounded-[28px] border shadow-lg"
            style={{ borderColor: theme.borderColor, backgroundColor: theme.cardBg }}
          >
            {imageUrl ? (
              <img src={imageUrl} alt={product.name} className="aspect-[4/5] w-full object-cover" />
            ) : (
              <div
                className="font-display flex aspect-[4/5] w-full items-center justify-center text-4xl font-semibold"
                style={{ color: theme.mutedText }}
              >
                {product.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            {discountPct && (
              <span
                className="absolute left-4 top-4 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider text-white shadow"
                style={{ backgroundColor: theme.primary }}
              >
                Save {discountPct}%
              </span>
            )}
          </div>
        </div>

        <div className="space-y-6 lg:col-span-6">
          <div>
            {product.categoryName && (
              <p
                className="text-[11px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: theme.primary }}
              >
                {product.categoryName}
              </p>
            )}
            <h1 className="font-display mt-2 text-3xl font-semibold leading-tight sm:text-5xl">
              {product.name}
            </h1>
            {product.sku && (
              <p className="mt-2 font-mono text-xs" style={{ color: theme.mutedText }}>
                SKU: {product.sku}
              </p>
            )}
          </div>

          <div
            className="flex flex-wrap items-baseline gap-3 border-y py-5"
            style={{ borderColor: theme.borderColor }}
          >
            {product.salePricePaise ? (
              <>
                <span className="text-3xl font-bold" style={{ color: theme.primary }}>
                  {formatPaiseInr(product.salePricePaise)}
                </span>
                <span className="text-base line-through opacity-50">
                  {formatPaiseInr(product.pricePaise)}
                </span>
              </>
            ) : (
              <span className="text-3xl font-bold" style={{ color: theme.primary }}>
                {formatPaiseInr(product.pricePaise)}
              </span>
            )}
            <span className="text-xs" style={{ color: theme.mutedText }}>
              MRP inclusive of all taxes
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold">
            <span
              className={`h-2 w-2 rounded-full ${
                product.totalAvailableStock > 0 ? "bg-emerald-500" : "bg-rose-500"
              }`}
            />
            {product.totalAvailableStock > 0 ? (
              <span className="text-emerald-700">
                Ready to ship ({product.totalAvailableStock} in stock)
              </span>
            ) : (
              <span className="text-rose-600">Currently out of stock</span>
            )}
          </div>

          {primaryVariant && (
            <AddToCartControl
              storeSlug={store.slug}
              variantId={primaryVariant.id}
              availableStock={primaryVariant.available}
              primaryColor={theme.primary}
            />
          )}

          {/* Trust assurances */}
          <div
            className="grid gap-3 rounded-2xl border p-4 text-xs sm:grid-cols-2"
            style={{
              borderColor: theme.borderColor,
              backgroundColor: theme.subtleBg,
            }}
          >
            <p>✓ Cash on Delivery &amp; UPI / GPay / Cards</p>
            <p>✓ Express Pan-India Dispatch (24–48 hrs)</p>
            <p>✓ Authentic Quality Inspected Piece</p>
            <p>✓ Dedicated Boutique Support</p>
          </div>

          {product.description && (
            <div className="border-t pt-6" style={{ borderColor: theme.borderColor }}>
              <h2 className="text-xs font-bold uppercase tracking-[0.18em]">
                Craft &amp; Product Details
              </h2>
              <p
                className="mt-3 whitespace-pre-line text-sm leading-relaxed"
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
