import { z } from "zod";
import { httpUrlSchema, paiseStringSchema, slugSchema, uuidSchema } from "./common.js";

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: slugSchema,
  description: z.string().trim().max(500).nullable().optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  slug: slugSchema.optional(),
  description: z.string().trim().max(500).nullable().optional(),
});

export const createProductSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(180),
  slug: slugSchema,
  sku: z.string().trim().max(64).nullable().optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  pricePaise: paiseStringSchema,
  salePricePaise: paiseStringSchema.nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).default("DRAFT"),
  stockQuantity: z.number().int().min(0).max(1_000_000).default(0),
  imageUrl: httpUrlSchema.nullable().optional(),
});

export const updateProductSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(180).optional(),
  slug: slugSchema.optional(),
  sku: z.string().trim().max(64).nullable().optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  pricePaise: paiseStringSchema.optional(),
  salePricePaise: paiseStringSchema.nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).optional(),
  stockQuantity: z.number().int().min(0).max(1_000_000).optional(),
  imageUrl: httpUrlSchema.nullable().optional(),
});

export const adjustInventorySchema = z.object({
  variantId: uuidSchema,
  delta: z.number().int(),
  reason: z.string().trim().min(2).max(200),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type AdjustInventoryInput = z.infer<typeof adjustInventorySchema>;
