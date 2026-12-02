import type { PaiseAmount } from "./catalog.js";

export type BillingCycle = "MONTHLY" | "YEARLY";

export type SubscriptionStatus =
  | "TRIALING"
  | "PENDING_PAYMENT"
  | "ACTIVE"
  | "PAST_DUE"
  | "CANCELLED"
  | "EXPIRED";

export type SubscriptionCheckoutStatus = "PENDING_PAYMENT" | "PAID" | "PROVISIONED" | "FAILED";

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  tagline: string;
  monthlyPricePaise: PaiseAmount;
  yearlyPricePaise: PaiseAmount;
  maxStores: number;
  maxProducts: number;
  maxStaff: number;
  customDomainEnabled: boolean;
  features: string[];
  isPopular: boolean;
  sortOrder: number;
}

export interface StoreSubscriptionSummary {
  id: string;
  storeId: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  amountPaise: PaiseAmount;
  currency: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  plan: SubscriptionPlan;
  usage: {
    storesOwnedCount: number;
    productsCount: number;
    staffCount: number;
  };
  availablePlans: SubscriptionPlan[];
  razorpayConfigured: boolean;
}

export interface CreatePublicSubscriptionCheckoutPayload {
  planCode: string;
  billingCycle: BillingCycle;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  storeName: string;
  storeSlug: string;
}

export interface PublicSubscriptionCheckoutSession {
  checkoutId: string;
  planCode: string;
  planName: string;
  billingCycle: BillingCycle;
  amountPaise: PaiseAmount;
  currency: string;
  storeName: string;
  storeSlug: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  razorpayOrderId: string;
  razorpayKeyId: string;
}

export interface VerifySubscriptionPaymentPayload {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export interface ProvisionedClientResult {
  checkoutId: string;
  status: SubscriptionCheckoutStatus;
  ownerEmail: string;
  ownerName: string;
  storeId: string;
  storeName: string;
  storeSlug: string;
  storefrontUrl: string;
  merchantLoginUrl: string;
  passwordSetupLink: string;
  welcomeEmailSent: boolean;
  planName: string;
  billingCycle: BillingCycle;
  amountPaise: PaiseAmount;
  currentPeriodEnd: string;
}

export interface StoreSubscriptionUpgradeSession {
  checkoutId: string;
  planCode: string;
  planName: string;
  billingCycle: BillingCycle;
  amountPaise: PaiseAmount;
  currency: string;
  razorpayOrderId: string;
  razorpayKeyId: string;
}
