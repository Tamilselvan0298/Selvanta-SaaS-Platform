import type { PaiseAmount } from "./catalog.js";

export type OrderStatus =
  | "PENDING_PAYMENT"
  | "CONFIRMED"
  | "PROCESSING"
  | "PACKED"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED"
  | "RETURN_REQUESTED"
  | "RETURNED"
  | "REFUNDED";

export type PaymentMethod = "COD" | "ONLINE";

export interface Customer {
  id: string;
  storeId: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
}

export interface CartItemView {
  id: string;
  variantId: string;
  productId: string;
  productName: string;
  productSlug: string;
  variantTitle: string;
  imageUrl: string | null;
  unitPricePaise: PaiseAmount;
  quantity: number;
  lineTotalPaise: PaiseAmount;
  availableStock: number;
}

export interface CartView {
  id: string;
  storeId: string;
  items: CartItemView[];
  itemCount: number;
  subtotalPaise: PaiseAmount;
  currency: string;
}

export interface OrderItemView {
  id: string;
  productId: string | null;
  variantId: string | null;
  productName: string;
  variantTitle: string;
  unitPricePaise: PaiseAmount;
  quantity: number;
  lineTotalPaise: PaiseAmount;
}

export interface Order {
  id: string;
  storeId: string;
  customerId: string | null;
  orderNumber: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  shippingAddressLine1: string;
  shippingAddressLine2: string | null;
  shippingCity: string;
  shippingState: string;
  shippingPostalCode: string;
  subtotalPaise: PaiseAmount;
  shippingPaise: PaiseAmount;
  discountPaise: PaiseAmount;
  totalPaise: PaiseAmount;
  currency: string;
  items: OrderItemView[];
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutOrderPayload {
  cartId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  shippingAddressLine1: string;
  shippingAddressLine2?: string | null;
  shippingCity: string;
  shippingState: string;
  shippingPostalCode: string;
  paymentMethod?: "COD";
}
