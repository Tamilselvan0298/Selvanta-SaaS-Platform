import { z } from "zod";
import { paiseStringSchema, slugSchema, uuidSchema } from "./common.js";

export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: slugSchema,
});

export const createProductSchema = z.object({
  categoryId: uuidSchema.nullable().optional(),
  name: z.string().trim().min(1).max(180),
  slug: slugSchema,
  sku: z.string().trim().max(64).optional(),
  description: z.string().max(5000).optional(),
  pricePaise: paiseStringSchema,
  salePricePaise: paiseStringSchema.nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).default("DRAFT"),
});

export const adjustInventorySchema = z.object({
  variantId: uuidSchema,
  delta: z.number().int(),
  reason: z.string().trim().min(2).max(200),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type AdjustInventoryInput = z.infer<typeof adjustInventorySchema>;
