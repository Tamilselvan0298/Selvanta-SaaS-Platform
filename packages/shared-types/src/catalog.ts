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
  createdAt: string;
}

export interface Product {
  id: string;
  storeId: string;
  categoryId: string | null;
  name: string;
  slug: string;
  sku: string | null;
  description: string | null;
  pricePaise: PaiseAmount;
  salePricePaise: PaiseAmount | null;
  status: ProductStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string | null;
  attributes: Record<string, string>;
  pricePaise: PaiseAmount;
  createdAt: string;
}

export interface InventoryRecord {
  id: string;
  variantId: string;
  quantity: number;
  reserved: number;
  updatedAt: string;
}
