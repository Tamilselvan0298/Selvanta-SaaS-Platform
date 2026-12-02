import { z } from "zod";
import { indianPhoneSchema, slugSchema } from "./common.js";

export const billingCycleSchema = z.enum(["MONTHLY", "YEARLY"]);

export const createPublicSubscriptionCheckoutSchema = z.object({
  planCode: z.enum(["starter", "growth", "scale"]),
  billingCycle: billingCycleSchema.default("MONTHLY"),
  ownerName: z.string().trim().min(2, "Enter your full name.").max(120),
  ownerEmail: z.string().trim().toLowerCase().email("Enter a valid email address."),
  ownerPhone: indianPhoneSchema,
  storeName: z.string().trim().min(2, "Enter your business or store name.").max(120),
  storeSlug: slugSchema,
});

export const verifySubscriptionPaymentSchema = z.object({
  razorpayOrderId: z.string().trim().min(4).max(120),
  razorpayPaymentId: z.string().trim().min(4).max(120),
  razorpaySignature: z.string().trim().min(16).max(256),
});

export const createStoreUpgradeCheckoutSchema = z.object({
  planCode: z.enum(["starter", "growth", "scale"]),
  billingCycle: billingCycleSchema.default("MONTHLY"),
});

export type CreatePublicSubscriptionCheckoutInput = z.infer<
  typeof createPublicSubscriptionCheckoutSchema
>;
export type VerifySubscriptionPaymentInput = z.infer<typeof verifySubscriptionPaymentSchema>;
export type CreateStoreUpgradeCheckoutInput = z.infer<typeof createStoreUpgradeCheckoutSchema>;
