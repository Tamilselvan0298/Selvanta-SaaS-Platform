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

export type PaymentProvider = "COD" | "RAZORPAY" | "CASHFREE" | "STRIPE";

export type PaymentStatus = "CREATED" | "AUTHORIZED" | "CAPTURED" | "FAILED" | "REFUNDED";

export type PaymentRefundStatus = "INITIATED" | "PENDING" | "PROCESSED" | "FAILED";

export interface PaymentRefundRecord {
  id: string;
  storeId: string;
  orderId: string;
  paymentId: string;
  idempotencyKey: string;
  provider: PaymentProvider;
  providerRefundId: string | null;
  amountPaise: PaiseAmount;
  currency: string;
  status: PaymentRefundStatus;
  reason: string | null;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InitiatePaymentRefundPayload {
  amountPaise?: PaiseAmount;
  reason?: string;
}

export interface StorePaymentMethodsConfig {
  storeId: string;
  codEnabled: boolean;
  razorpayEnabled: boolean;
  razorpayMode: "test" | "live";
  razorpayKeyId: string | null;
  serverRazorpayConfigured: boolean;
}

export interface PublicPaymentMethodsConfig {
  codEnabled: boolean;
  razorpayEnabled: boolean;
  razorpayKeyId: string | null;
  supportedOnlineLabels: string[];
}

export interface UpdateStorePaymentMethodsPayload {
  codEnabled?: boolean;
  razorpayEnabled?: boolean;
  razorpayMode?: "test" | "live";
  razorpayKeyId?: string | null;
}

export interface PaymentRecord {
  id: string;
  storeId: string;
  orderId: string;
  provider: PaymentProvider;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: PaiseAmount;
  currency: string;
  status: PaymentStatus;
  verifiedAt: string | null;
  createdAt: string;
}

export interface CheckoutResult {
  order: Order;
  payment: PaymentRecord;
  razorpay?: {
    keyId: string;
    razorpayOrderId: string;
    amountPaise: PaiseAmount;
    currency: string;
  };
}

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

export type CartReconciliationBlockReason =
  | "LATE_CAPTURE_DETECTED"
  | "PROVIDER_STATE_UNKNOWN"
  | "RECONCILIATION_REQUIRED"
  | "ACTIVE_CHECKOUT_EXISTS";

export interface CartView {
  id: string;
  storeId: string;
  items: CartItemView[];
  itemCount: number;
  subtotalPaise: PaiseAmount;
  currency: string;
  hasUnresolvedReconciliation?: boolean;
  hasActiveCheckout?: boolean;
  reconciliationBlockReason?: CartReconciliationBlockReason | null;
  reconciliationBlockMessage?: string | null;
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
  paymentMethod?: PaymentMethod;
  provider?: "COD" | "RAZORPAY";
}
