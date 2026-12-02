import type { Product } from "@selvanta/shared-types";
import Link from "next/link";
import { formatPaiseInr } from "@/lib/money";
import type { ResolvedStoreTheme } from "@/lib/theme";

interface ProductCardProps {
  product: Product;
  theme: ResolvedStoreTheme;
}

export function ProductCard({ product, theme }: ProductCardProps) {
  const imageUrl = product.images[0]?.url;
  const inStock = product.totalAvailableStock > 0;

  return (
    <Link
      href={`/products/${encodeURIComponent(product.slug)}`}
      className="group flex flex-col overflow-hidden rounded-2xl border transition hover:-translate-y-0.5 hover:shadow-lg"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: theme.borderColor,
      }}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-200/20">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={product.name}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center text-xs font-medium"
            style={{ color: theme.mutedText }}
          >
            {product.name.slice(0, 2).toUpperCase()}
          </div>
        )}

        {product.salePricePaise && (
          <span
            className="absolute left-3 top-3 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white"
            style={{ backgroundColor: theme.accent }}
          >
            Sale
          </span>
        )}
        {!inStock && (
          <span className="absolute right-3 top-3 rounded-full bg-slate-900/80 px-2.5 py-0.5 text-[11px] font-semibold text-white">
            Out of Stock
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between p-4">
        <div>
          {product.categoryName && (
            <p
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: theme.mutedText }}
            >
              {product.categoryName}
            </p>
          )}
          <h3 className="mt-1 line-clamp-2 text-sm font-semibold">{product.name}</h3>
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          {product.salePricePaise ? (
            <>
              <span className="text-base font-bold" style={{ color: theme.primary }}>
                {formatPaiseInr(product.salePricePaise)}
              </span>
              <span className="text-xs line-through opacity-60">
                {formatPaiseInr(product.pricePaise)}
              </span>
            </>
          ) : (
            <span className="text-base font-bold" style={{ color: theme.primary }}>
              {formatPaiseInr(product.pricePaise)}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
