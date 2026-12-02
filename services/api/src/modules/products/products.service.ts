import {
  Prisma,
  type Category,
  type Inventory,
  type PrismaClient,
  type Product as PrismaProduct,
  type ProductImage,
  type ProductVariant,
} from "@prisma/client";
import type { Product } from "@selvanta/shared-types";
import type { CreateProductInput, UpdateProductInput } from "@selvanta/validation";
import { AppError } from "../../middleware/error-handler.js";
import { jsonToPaise, paiseToJson } from "../../utils/money.js";
import { getExpiredActiveReservedMap } from "../inventory/reservations.service.js";

type ProductWithRelations = PrismaProduct & {
  category: Category | null;
  images: ProductImage[];
  variants: Array<ProductVariant & { inventory: Inventory | null }>;
};

const PRODUCT_INCLUDE = {
  category: true,
  images: { orderBy: { sortOrder: "asc" as const } },
  variants: {
    include: { inventory: true },
    orderBy: { createdAt: "asc" as const },
  },
};

export function serializeProduct(
  product: ProductWithRelations,
  expiredReservedByInventory?: Map<string, number>,
): Product {
  const variants = product.variants.map((variant) => {
    const quantity = variant.inventory?.quantity ?? 0;
    const rawReserved = variant.inventory?.reserved ?? 0;
    const expiredQty = variant.inventory
      ? (expiredReservedByInventory?.get(variant.inventory.id) ?? 0)
      : 0;
    const reserved = Math.max(0, rawReserved - expiredQty);
    const available = Math.max(0, quantity - reserved);
    const attrs =
      variant.attributes && typeof variant.attributes === "object"
        ? (variant.attributes as Record<string, string>)
        : {};
    return {
      id: variant.id,
      productId: variant.productId,
      title: variant.title,
      sku: variant.sku,
      attributes: attrs,
      pricePaise: paiseToJson(variant.price),
      quantity,
      reserved,
      available,
      createdAt: variant.createdAt.toISOString(),
    };
  });

  const totalAvailableStock = variants.reduce((sum, v) => sum + v.available, 0);

  return {
    id: product.id,
    storeId: product.storeId,
    categoryId: product.categoryId,
    categoryName: product.category?.name ?? null,
    categorySlug: product.category?.slug ?? null,
    name: product.name,
    slug: product.slug,
    sku: product.sku,
    description: product.description,
    pricePaise: paiseToJson(product.price),
    salePricePaise: product.salePrice !== null ? paiseToJson(product.salePrice) : null,
    status: product.status,
    images: product.images.map((img) => ({
      id: img.id,
      productId: img.productId,
      url: img.url,
      altText: img.altText,
      sortOrder: img.sortOrder,
    })),
    variants,
    totalAvailableStock,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  };
}

export async function listStoreProducts(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<Product[]> {
  const products = await db.product.findMany({
    where: { storeId: authorizedStoreId },
    include: PRODUCT_INCLUDE,
    orderBy: { createdAt: "desc" },
  });
  const inventoryIds = products.flatMap((p) =>
    p.variants.map((v) => v.inventory?.id).filter((id): id is string => Boolean(id)),
  );
  const expiredMap = await getExpiredActiveReservedMap(db, inventoryIds);
  return products.map((product) => serializeProduct(product, expiredMap));
}

export async function getStoreProduct(
  db: PrismaClient,
  authorizedStoreId: string,
  productId: string,
): Promise<Product> {
  const product = await db.product.findFirst({
    where: { id: productId, storeId: authorizedStoreId },
    include: PRODUCT_INCLUDE,
  });
  if (!product) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
  }
  const inventoryIds = product.variants
    .map((v) => v.inventory?.id)
    .filter((id): id is string => Boolean(id));
  const expiredMap = await getExpiredActiveReservedMap(db, inventoryIds);
  return serializeProduct(product, expiredMap);
}

export async function createStoreProduct(
  db: PrismaClient,
  authorizedStoreId: string,
  input: CreateProductInput,
): Promise<Product> {
  if (input.categoryId) {
    const category = await db.category.findFirst({
      where: { id: input.categoryId, storeId: authorizedStoreId },
    });
    if (!category) {
      throw new AppError(
        400,
        "INVALID_CATEGORY",
        "Selected category does not belong to this store.",
      );
    }
  }

  const priceBigInt = jsonToPaise(input.pricePaise);
  const salePriceBigInt =
    input.salePricePaise !== undefined && input.salePricePaise !== null
      ? jsonToPaise(input.salePricePaise)
      : null;

  if (salePriceBigInt !== null && salePriceBigInt > priceBigInt) {
    throw new AppError(400, "INVALID_SALE_PRICE", "Sale price cannot exceed regular price.");
  }

  try {
    const created = await db.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          storeId: authorizedStoreId,
          categoryId: input.categoryId ?? null,
          name: input.name,
          slug: input.slug,
          sku: input.sku ?? null,
          description: input.description ?? null,
          price: priceBigInt,
          salePrice: salePriceBigInt,
          status: input.status,
        },
      });

      if (input.imageUrl) {
        await tx.productImage.create({
          data: {
            productId: product.id,
            url: input.imageUrl,
            altText: product.name,
            sortOrder: 0,
          },
        });
      }

      const variant = await tx.productVariant.create({
        data: {
          productId: product.id,
          title: "Default",
          sku: input.sku ?? null,
          attributes: {},
          price: salePriceBigInt ?? priceBigInt,
        },
      });

      await tx.inventory.create({
        data: {
          variantId: variant.id,
          quantity: input.stockQuantity,
          reserved: 0,
        },
      });

      return tx.product.findUniqueOrThrow({
        where: { id: product.id },
        include: PRODUCT_INCLUDE,
      });
    });

    return serializeProduct(created);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(
        409,
        "PRODUCT_SLUG_TAKEN",
        "A product with this slug already exists in your store.",
      );
    }
    throw error;
  }
}

export async function updateStoreProduct(
  db: PrismaClient,
  authorizedStoreId: string,
  productId: string,
  input: UpdateProductInput,
): Promise<Product> {
  const existing = await db.product.findFirst({
    where: { id: productId, storeId: authorizedStoreId },
    include: PRODUCT_INCLUDE,
  });
  if (!existing) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
  }

  if (input.categoryId) {
    const category = await db.category.findFirst({
      where: { id: input.categoryId, storeId: authorizedStoreId },
    });
    if (!category) {
      throw new AppError(
        400,
        "INVALID_CATEGORY",
        "Selected category does not belong to this store.",
      );
    }
  }

  const nextPrice = input.pricePaise !== undefined ? jsonToPaise(input.pricePaise) : existing.price;
  const nextSalePrice =
    input.salePricePaise !== undefined
      ? input.salePricePaise === null
        ? null
        : jsonToPaise(input.salePricePaise)
      : existing.salePrice;

  if (nextSalePrice !== null && nextSalePrice > nextPrice) {
    throw new AppError(400, "INVALID_SALE_PRICE", "Sale price cannot exceed regular price.");
  }

  try {
    const updated = await db.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: existing.id },
        data: {
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.slug !== undefined ? { slug: input.slug } : {}),
          ...(input.sku !== undefined ? { sku: input.sku } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.pricePaise !== undefined ? { price: nextPrice } : {}),
          ...(input.salePricePaise !== undefined ? { salePrice: nextSalePrice } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });

      if (input.imageUrl !== undefined) {
        await tx.productImage.deleteMany({ where: { productId: existing.id } });
        if (input.imageUrl) {
          await tx.productImage.create({
            data: {
              productId: existing.id,
              url: input.imageUrl,
              altText: input.name ?? existing.name,
              sortOrder: 0,
            },
          });
        }
      }

      const defaultVariant = existing.variants[0];
      if (defaultVariant) {
        if (input.pricePaise !== undefined || input.salePricePaise !== undefined) {
          await tx.productVariant.update({
            where: { id: defaultVariant.id },
            data: { price: nextSalePrice ?? nextPrice },
          });
        }
        if (input.stockQuantity !== undefined) {
          const lockedInv = await tx.$queryRaw<
            Array<{ id: string; quantity: number; reserved: number }>
          >`
            SELECT "id", "quantity", "reserved"
            FROM "inventories"
            WHERE "variant_id" = ${defaultVariant.id}::uuid
            FOR UPDATE
          `;

          if (lockedInv[0]) {
            if (input.stockQuantity < lockedInv[0].reserved) {
              throw new AppError(
                409,
                "STOCK_BELOW_RESERVED",
                `Cannot set stock quantity (${input.stockQuantity}) below active reserved units (${lockedInv[0].reserved}).`,
              );
            }
            await tx.inventory.update({
              where: { id: lockedInv[0].id },
              data: { quantity: input.stockQuantity },
            });
          } else {
            await tx.inventory.create({
              data: { variantId: defaultVariant.id, quantity: input.stockQuantity, reserved: 0 },
            });
          }
        }
      }

      return tx.product.findUniqueOrThrow({
        where: { id: existing.id },
        include: PRODUCT_INCLUDE,
      });
    });

    return serializeProduct(updated);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(409, "PRODUCT_SLUG_TAKEN", "Product slug already exists in your store.");
    }
    throw error;
  }
}

export async function archiveStoreProduct(
  db: PrismaClient,
  authorizedStoreId: string,
  productId: string,
): Promise<Product> {
  const existing = await db.product.findFirst({
    where: { id: productId, storeId: authorizedStoreId },
  });
  if (!existing) {
    throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
  }

  const archived = await db.product.update({
    where: { id: existing.id },
    data: { status: "ARCHIVED" },
    include: PRODUCT_INCLUDE,
  });
  return serializeProduct(archived);
}
