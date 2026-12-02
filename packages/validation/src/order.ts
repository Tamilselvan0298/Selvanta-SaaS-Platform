import { z } from "zod";
import { indianPhoneSchema, indianPinCodeSchema, uuidSchema } from "./common.js";

export const orderStatusSchema = z.enum([
  "PENDING_PAYMENT",
  "CONFIRMED",
  "PROCESSING",
  "PACKED",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
  "RETURN_REQUESTED",
  "RETURNED",
  "REFUNDED",
]);

export const addCartItemSchema = z.object({
  variantId: uuidSchema,
  quantity: z.number().int().min(1).max(99).default(1),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().min(1).max(99),
});

export const checkoutOrderSchema = z.object({
  cartId: uuidSchema,
  customerName: z.string().trim().min(2).max(120),
  customerPhone: indianPhoneSchema,
  customerEmail: z.string().trim().email().nullable().optional(),
  shippingAddressLine1: z.string().trim().min(4).max(180),
  shippingAddressLine2: z.string().trim().max(180).nullable().optional(),
  shippingCity: z.string().trim().min(2).max(80),
  shippingState: z.string().trim().min(2).max(80),
  shippingPostalCode: indianPinCodeSchema,
  paymentMethod: z.enum(["COD", "ONLINE"]).default("COD"),
  provider: z.enum(["COD", "RAZORPAY"]).optional(),
});

export const updateStorePaymentMethodsSchema = z.object({
  codEnabled: z.boolean().optional(),
  razorpayEnabled: z.boolean().optional(),
  razorpayMode: z.enum(["test", "live"]).optional(),
  razorpayKeyId: z
    .string()
    .trim()
    .regex(
      /^rzp_(test|live)_[A-Za-z0-9]+$/,
      "Must be a valid Razorpay Key ID (rzp_test_... or rzp_live_...)",
    )
    .nullable()
    .optional(),
});

export const verifyRazorpayPaymentSchema = z.object({
  razorpayOrderId: z.string().trim().min(4).max(120),
  razorpayPaymentId: z.string().trim().min(4).max(120),
  razorpaySignature: z.string().trim().min(16).max(256),
});

export const updateOrderStatusSchema = z.object({
  status: orderStatusSchema,
  expectedStatus: orderStatusSchema,
  note: z.string().trim().max(500).optional(),
});

export const initiatePaymentRefundSchema = z.object({
  amountPaise: z
    .union([
      z
        .string()
        .trim()
        .regex(/^[1-9]\d*$/, "Refund amount must be a positive integer paise string."),
      z.number().int().positive("Refund amount must be a positive integer in paise."),
    ])
    .transform((v) => String(v))
    .optional(),
  reason: z.string().trim().min(3).max(500).optional(),
});

export type AddCartItemInput = z.infer<typeof addCartItemSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
export type CheckoutOrderInput = z.infer<typeof checkoutOrderSchema>;
export type UpdateStorePaymentMethodsInput = z.infer<typeof updateStorePaymentMethodsSchema>;
export type VerifyRazorpayPaymentInput = z.infer<typeof verifyRazorpayPaymentSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
export type InitiatePaymentRefundInput = z.infer<typeof initiatePaymentRefundSchema>;
