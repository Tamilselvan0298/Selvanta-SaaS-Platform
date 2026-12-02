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
  paymentMethod: z.enum(["COD"]).default("COD"),
});

export const updateOrderStatusSchema = z.object({
  status: orderStatusSchema,
  note: z.string().trim().max(500).optional(),
});

export type AddCartItemInput = z.infer<typeof addCartItemSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
export type CheckoutOrderInput = z.infer<typeof checkoutOrderSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
