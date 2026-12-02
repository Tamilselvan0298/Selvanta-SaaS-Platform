import { z } from "zod";
import {
  hexColorSchema,
  httpUrlSchema,
  indianGstinSchema,
  indianPhoneSchema,
  indianPinCodeSchema,
  slugSchema,
} from "./common.js";

export const createStoreSchema = z.object({
  businessName: z.string().trim().min(2).max(120).optional(),
  name: z.string().trim().min(2).max(100),
  slug: slugSchema,
  businessCategory: z.string().trim().min(2).max(80).optional(),
  contactEmail: z.string().trim().email().optional(),
  contactPhone: indianPhoneSchema.optional(),
  logoUrl: httpUrlSchema.optional(),
  currency: z.string().length(3).default("INR"),
  timezone: z.string().min(3).max(64).default("Asia/Kolkata"),
});

export const updateStoreSchema = z.object({
  businessName: z.string().trim().min(2).max(120).optional(),
  name: z.string().trim().min(2).max(100).optional(),
  businessCategory: z.string().trim().min(2).max(80).optional(),
  contactEmail: z.string().trim().email().optional(),
  contactPhone: indianPhoneSchema.optional(),
  logoUrl: httpUrlSchema.nullable().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "SUSPENDED"]).optional(),
});

export const updateStoreSettingsSchema = z.object({
  legalBusinessName: z.string().trim().min(2).max(120).nullable().optional(),
  businessCategory: z.string().trim().min(2).max(80).nullable().optional(),
  storeDescription: z.string().trim().max(1000).nullable().optional(),
  gstin: indianGstinSchema.nullable().optional(),
  supportEmail: z.string().trim().email("Must be a valid email address").nullable().optional(),
  supportPhone: indianPhoneSchema.nullable().optional(),
  whatsappNumber: indianPhoneSchema.nullable().optional(),
  addressLine1: z.string().trim().max(160).nullable().optional(),
  addressLine2: z.string().trim().max(160).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  state: z.string().trim().max(80).nullable().optional(),
  postalCode: indianPinCodeSchema.nullable().optional(),
  country: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2}$/, "Country must be a 2-letter ISO code"))
    .optional(),
  logoUrl: httpUrlSchema.nullable().optional(),
  faviconUrl: httpUrlSchema.nullable().optional(),
  primaryColor: hexColorSchema.nullable().optional(),
  accentColor: hexColorSchema.nullable().optional(),
  instagramUrl: httpUrlSchema.nullable().optional(),
  facebookUrl: httpUrlSchema.nullable().optional(),
  youtubeUrl: httpUrlSchema.nullable().optional(),
});

export const updateStoreThemeSchema = z.object({
  themeCode: slugSchema.optional(),
  heroTitle: z.string().trim().min(2).max(140).nullable().optional(),
  heroSubtitle: z.string().trim().max(320).nullable().optional(),
  heroCtaText: z.string().trim().min(1).max(50).nullable().optional(),
  heroBannerUrl: httpUrlSchema.nullable().optional(),
  announcementText: z.string().trim().max(180).nullable().optional(),
});

export type CreateStoreInput = z.infer<typeof createStoreSchema>;
export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;
export type UpdateStoreSettingsInput = z.infer<typeof updateStoreSettingsSchema>;
export type UpdateStoreThemeInput = z.infer<typeof updateStoreThemeSchema>;
