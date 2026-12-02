import { Prisma, type Category as PrismaCategory, type PrismaClient } from "@prisma/client";
import type { Category } from "@selvanta/shared-types";
import type { CreateCategoryInput, UpdateCategoryInput } from "@selvanta/validation";
import { AppError } from "../../middleware/error-handler.js";

export function serializeCategory(
  category: PrismaCategory & { _count?: { products: number } },
): Category {
  return {
    id: category.id,
    storeId: category.storeId,
    name: category.name,
    slug: category.slug,
    description: category.description,
    ...(category._count ? { productCount: category._count.products } : {}),
    createdAt: category.createdAt.toISOString(),
    updatedAt: category.updatedAt.toISOString(),
  };
}

export async function listStoreCategories(
  db: PrismaClient,
  authorizedStoreId: string,
): Promise<Category[]> {
  const categories = await db.category.findMany({
    where: { storeId: authorizedStoreId },
    include: { _count: { select: { products: true } } },
    orderBy: { name: "asc" },
  });
  return categories.map(serializeCategory);
}

export async function createStoreCategory(
  db: PrismaClient,
  authorizedStoreId: string,
  input: CreateCategoryInput,
): Promise<Category> {
  try {
    const created = await db.category.create({
      data: {
        storeId: authorizedStoreId,
        name: input.name,
        slug: input.slug,
        description: input.description ?? null,
      },
      include: { _count: { select: { products: true } } },
    });
    return serializeCategory(created);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(
        409,
        "CATEGORY_SLUG_TAKEN",
        "A category with this slug already exists in your store.",
      );
    }
    throw error;
  }
}

export async function updateStoreCategory(
  db: PrismaClient,
  authorizedStoreId: string,
  categoryId: string,
  input: UpdateCategoryInput,
): Promise<Category> {
  const existing = await db.category.findFirst({
    where: { id: categoryId, storeId: authorizedStoreId },
  });
  if (!existing) {
    throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found.");
  }

  try {
    const updated = await db.category.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
      include: { _count: { select: { products: true } } },
    });
    return serializeCategory(updated);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new AppError(409, "CATEGORY_SLUG_TAKEN", "Category slug already exists in your store.");
    }
    throw error;
  }
}

export async function deleteStoreCategory(
  db: PrismaClient,
  authorizedStoreId: string,
  categoryId: string,
): Promise<void> {
  const existing = await db.category.findFirst({
    where: { id: categoryId, storeId: authorizedStoreId },
  });
  if (!existing) {
    throw new AppError(404, "CATEGORY_NOT_FOUND", "Category not found.");
  }
  await db.category.delete({ where: { id: existing.id } });
}
