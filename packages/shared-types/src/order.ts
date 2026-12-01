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

export interface Customer {
  id: string;
  storeId: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
}

export interface Order {
  id: string;
  storeId: string;
  customerId: string | null;
  orderNumber: string;
  status: OrderStatus;
  subtotalPaise: PaiseAmount;
  shippingPaise: PaiseAmount;
  discountPaise: PaiseAmount;
  totalPaise: PaiseAmount;
  currency: string;
  createdAt: string;
  updatedAt: string;
}
