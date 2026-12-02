import type { Product } from "@selvanta/shared-types";
import Link from "next/link";
import { formatPaiseInr } from "@/lib/money";
import type { ResolvedStoreTheme } from "@/lib/theme";

interface ProductCardProps {
  product: Product;
  theme: ResolvedStoreTheme;
}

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

export function ProductCard({ product, theme }: ProductCardProps) {
  const imageUrl = product.images[0]?.url;
  const inStock = product.totalAvailableStock > 0;
  const discountPct = computeDiscountPercent(product.pricePaise, product.salePricePaise);

  return (
    <Link
      href={`/products/${encodeURIComponent(product.slug)}`}
      className="group flex flex-col overflow-hidden rounded-2xl border transition duration-300 hover:-translate-y-1 hover:shadow-xl"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: theme.borderColor,
      }}
    >
      <div
        className="relative aspect-[3/4] w-full overflow-hidden"
        style={{ backgroundColor: theme.subtleBg }}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={product.name}
            className="h-full w-full object-cover transition duration-700 ease-out group-hover:scale-105"
          />
        ) : (
          <div
            className="font-display flex h-full w-full items-center justify-center text-3xl font-semibold"
            style={{ color: theme.mutedText }}
          >
            {product.name.slice(0, 2).toUpperCase()}
          </div>
        )}

        {/* Top badges */}
        <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          {discountPct ? (
            <span
              className="rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white shadow-sm"
              style={{ backgroundColor: theme.primary }}
            >
              {discountPct}% Off
            </span>
          ) : (
            <span />
          )}

          {!inStock && (
            <span className="rounded-full bg-black/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white backdrop-blur-sm">
              Sold Out
            </span>
          )}
        </div>

        {/* Subtle editorial hover strip */}
        <div className="absolute inset-x-0 bottom-0 translate-y-2 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-4 pb-3.5 pt-10 opacity-0 transition duration-300 group-hover:translate-y-0 group-hover:opacity-100">
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white">
            Explore Piece →
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
        <div>
          {product.categoryName && (
            <p
              className="text-[10px] font-semibold uppercase tracking-[0.18em]"
              style={{ color: theme.mutedText }}
            >
              {product.categoryName}
            </p>
          )}
          <h3 className="font-display mt-1.5 line-clamp-2 text-lg font-semibold leading-snug sm:text-xl">
            {product.name}
          </h3>
        </div>

        <div
          className="mt-4 flex items-center justify-between gap-2 border-t pt-3"
          style={{ borderColor: theme.borderColor }}
        >
          <div className="flex items-baseline gap-2">
            {product.salePricePaise ? (
              <>
                <span className="text-base font-bold" style={{ color: theme.primary }}>
                  {formatPaiseInr(product.salePricePaise)}
                </span>
                <span className="text-xs line-through opacity-55">
                  {formatPaiseInr(product.pricePaise)}
                </span>
              </>
            ) : (
              <span className="text-base font-bold" style={{ color: theme.primary }}>
                {formatPaiseInr(product.pricePaise)}
              </span>
            )}
          </div>

          <span className="flex items-center gap-1 text-[11px]" style={{ color: theme.mutedText }}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${inStock ? "bg-emerald-500" : "bg-rose-400"}`}
            />
            {inStock ? "In Stock" : "Restocking"}
          </span>
        </div>
      </div>
    </Link>
  );
}
