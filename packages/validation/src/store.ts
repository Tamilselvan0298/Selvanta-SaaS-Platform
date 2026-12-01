import { z } from "zod";
import { indianPhoneSchema, slugSchema } from "./common.js";

export const createStoreSchema = z.object({
  businessName: z.string().trim().min(2).max(120).optional(),
  name: z.string().trim().min(2).max(100),
  slug: slugSchema,
  businessCategory: z.string().trim().min(2).max(80).optional(),
  contactEmail: z.string().trim().email().optional(),
  contactPhone: indianPhoneSchema.optional(),
  logoUrl: z.string().url().optional(),
  currency: z.string().length(3).default("INR"),
  timezone: z.string().min(3).max(64).default("Asia/Kolkata"),
});

export const updateStoreSchema = z.object({
  businessName: z.string().trim().min(2).max(120).optional(),
  name: z.string().trim().min(2).max(100).optional(),
  businessCategory: z.string().trim().min(2).max(80).optional(),
  contactEmail: z.string().trim().email().optional(),
  contactPhone: indianPhoneSchema.optional(),
  logoUrl: z.string().url().nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "SUSPENDED"]).optional(),
});

export type CreateStoreInput = z.infer<typeof createStoreSchema>;
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;
