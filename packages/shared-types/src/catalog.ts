/**
 * Financial values are stored as BigInt paise in PostgreSQL and serialized as
 * base-10 integer strings across JSON API boundaries to avoid floating-point drift.
 */
export type PaiseAmount = string;

export type ProductStatus = "DRAFT" | "ACTIVE" | "ARCHIVED";

export interface Category {
  id: string;
  storeId: string;
  name: string;
  slug: string;
  description: string | null;
  productCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductImage {
  id: string;
  productId: string;
  url: string;
  altText: string | null;
  sortOrder: number;
}

export interface ProductVariantWithInventory {
  id: string;
  productId: string;
  title: string;
  sku: string | null;
  attributes: Record<string, string>;
  pricePaise: PaiseAmount;
  quantity: number;
  reserved: number;
  available: number;
  createdAt: string;
}

export interface Product {
  id: string;
  storeId: string;
  categoryId: string | null;
  categoryName?: string | null;
  categorySlug?: string | null;
  name: string;
  slug: string;
  sku: string | null;
  description: string | null;
  pricePaise: PaiseAmount;
  salePricePaise: PaiseAmount | null;
  status: ProductStatus;
  images: ProductImage[];
  variants: ProductVariantWithInventory[];
  totalAvailableStock: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCategoryPayload {
  name: string;
  slug: string;
  description?: string | null;
}

export interface CreateProductPayload {
  categoryId?: string | null;
  name: string;
  slug: string;
  sku?: string | null;
  description?: string | null;
  pricePaise: PaiseAmount;
  salePricePaise?: PaiseAmount | null;
  status?: ProductStatus;
  stockQuantity?: number;
  imageUrl?: string | null;
}

export interface UpdateProductPayload {
  categoryId?: string | null;
  name?: string;
  slug?: string;
  sku?: string | null;
  description?: string | null;
  pricePaise?: PaiseAmount;
  salePricePaise?: PaiseAmount | null;
  status?: ProductStatus;
  stockQuantity?: number;
  imageUrl?: string | null;
}
