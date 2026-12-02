import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const slugSchema = z
  .string()
  .min(2)
  .max(63)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Must be a lowercase alphanumeric slug");

export const paiseStringSchema = z
  .string()
  .regex(/^\d+$/, "Amount must be a non-negative integer string in paise");

export const indianPhoneSchema = z
  .string()
  .trim()
  .regex(/^(\+91)?[6-9]\d{9}$/, "Must be a valid Indian mobile number");

export const indianPinCodeSchema = z
  .string()
  .trim()
  .regex(/^[1-9]\d{5}$/, "Must be a valid 6-digit Indian PIN code");

export const indianGstinSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(
    z
      .string()
      .regex(
        /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
        "Must be a valid 15-character Indian GSTIN",
      ),
  );

export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Must be a valid 6-digit hex color (e.g. #7C3AED)");

export const httpUrlSchema = z
  .string()
  .trim()
  .url("Must be a valid URL")
  .refine((value) => /^https?:\/\//i.test(value), {
    message: "URL must use http:// or https://",
  });

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
