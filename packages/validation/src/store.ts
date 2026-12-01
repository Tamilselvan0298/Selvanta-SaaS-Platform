import { z } from "zod";
import { slugSchema } from "./common.js";

export const createStoreSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: slugSchema,
  currency: z.string().length(3).default("INR"),
  timezone: z.string().min(3).max(64).default("Asia/Kolkata"),
});

export const updateStoreSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "SUSPENDED"]).optional(),
});

export type CreateStoreInput = z.infer<typeof createStoreSchema>;
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;
