import type { Plan, PrismaClient, Subscription } from "@prisma/client";
import type {
  BillingCycle,
  ProvisionedClientResult,
  PublicSubscriptionCheckoutSession,
  StoreSubscriptionSummary,
  StoreSubscriptionUpgradeSession,
  SubscriptionPlan,
} from "@selvanta/shared-types";
import type {
  CreatePublicSubscriptionCheckoutInput,
  CreateStoreUpgradeCheckoutInput,
  VerifySubscriptionPaymentInput,
} from "@selvanta/validation";
import { env, getPlatformAdminEmails } from "../../config/env.js";
import {
  sendClientOnboardingWelcomeEmail,
  sendPlatformNewSubscriberAlertEmail,
  sendTransactionalEmail,
  type EmailSender,
} from "../../integrations/email/index.js";
import { getFirebaseAdminAuth } from "../../integrations/firebase/admin.js";
import {
  createRazorpayOrder,
  getRazorpayConfig,
  verifyRazorpayCheckoutSignature,
  type RazorpayOrderCreateParams,
  type RazorpayOrderResult,
} from "../../integrations/razorpay/index.js";
import { AppError } from "../../middleware/error-handler.js";

export interface ProvisionedAuthResult {
  firebaseUid: string;
  passwordSetupLink: string;
}

export interface SubscriptionServiceDeps {
  createRazorpayOrder?: (params: RazorpayOrderCreateParams) => Promise<RazorpayOrderResult>;
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  provisionAuthAccount?: (params: {
    email: string;
    name: string;
    redirectUrl: string;
  }) => Promise<ProvisionedAuthResult>;
  emailSender?: EmailSender;
  platformAdminEmails?: string[];
}

function serializePlan(plan: Plan): SubscriptionPlan {
  const features = Array.isArray(plan.features)
    ? plan.features.filter((f): f is string => typeof f === "string")
    : [];
  return {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    tagline: plan.tagline,
    monthlyPricePaise: plan.monthlyPricePaise.toString(),
    yearlyPricePaise: plan.yearlyPricePaise.toString(),
    maxStores: plan.maxStores,
    maxProducts: plan.maxProducts,
    maxStaff: plan.maxStaff,
    customDomainEnabled: plan.customDomainEnabled,
    features,
    isPopular: plan.isPopular,
    sortOrder: plan.sortOrder,
  };
}

function resolvePlanPricePaise(plan: Plan, billingCycle: BillingCycle): bigint {
  return billingCycle === "YEARLY" ? plan.yearlyPricePaise : plan.monthlyPricePaise;
}

function computePeriodEnd(start: Date, billingCycle: BillingCycle): Date {
  const days = billingCycle === "YEARLY" ? 365 : 30;
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
}

function buildStorefrontUrl(slug: string): string {
  if (env.NODE_ENV === "production") {
    return `https://${slug}.selvanta.in`;
  }
  const portMatch = env.STOREFRONT_URL.match(/:(\d+)/);
  const port = portMatch ? `:${portMatch[1]}` : ":3001";
  return `http://${slug}.localhost${port}`;
}

async function defaultProvisionFirebaseAccount(params: {
  email: string;
  name: string;
  redirectUrl: string;
}): Promise<ProvisionedAuthResult> {
  const auth = getFirebaseAdminAuth();
  if (!auth) {
    throw new AppError(
      503,
      "AUTH_NOT_CONFIGURED",
      "Firebase Authentication Admin SDK is not configured to provision new client accounts.",
    );
  }

  let firebaseUid: string;
  try {
    const existing = await auth.getUserByEmail(params.email);
    firebaseUid = existing.uid;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== "auth/user-not-found") {
      throw new AppError(502, "FIREBASE_PROVISION_ERROR", "Unable to look up Firebase account.");
    }
    const created = await auth.createUser({
      email: params.email,
      displayName: params.name,
      emailVerified: false,
    });
    firebaseUid = created.uid;
  }

  const passwordSetupLink = await auth.generatePasswordResetLink(params.email, {
    url: params.redirectUrl,
  });

  return { firebaseUid, passwordSetupLink };
}

export async function listActivePlans(db: PrismaClient): Promise<SubscriptionPlan[]> {
  const plans = await db.plan.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: "asc" },
  });
  return plans.map(serializePlan);
}

export async function createPublicSubscriptionCheckout(
  db: PrismaClient,
  input: CreatePublicSubscriptionCheckoutInput,
  deps: SubscriptionServiceDeps = {},
): Promise<PublicSubscriptionCheckoutSession> {
  const plan = await db.plan.findUnique({
    where: { code: input.planCode },
  });
  if (!plan || !plan.isActive) {
    throw new AppError(404, "PLAN_NOT_FOUND", "Selected subscription plan is not available.");
  }

  const existingStore = await db.store.findUnique({
    where: { slug: input.storeSlug },
    select: { id: true },
  });
  if (existingStore) {
    throw new AppError(
      409,
      "SLUG_TAKEN",
      `Store address "${input.storeSlug}" is already taken. Please choose another store slug.`,
    );
  }

  const config = getRazorpayConfig();
  const keyId = deps.razorpayKeyId ?? config?.keyId;
  const createOrderFn = deps.createRazorpayOrder ?? createRazorpayOrder;

  if (!keyId && !deps.createRazorpayOrder) {
    throw new AppError(
      503,
      "RAZORPAY_NOT_CONFIGURED",
      "Online subscription checkout requires Razorpay Test or Live API keys in services/api/.env (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET).",
    );
  }

  const amountPaise = resolvePlanPricePaise(plan, input.billingCycle);

  const checkout = await db.subscriptionCheckout.create({
    data: {
      planId: plan.id,
      billingCycle: input.billingCycle,
      amountPaise,
      currency: "INR",
      status: "PENDING_PAYMENT",
      ownerName: input.ownerName,
      ownerEmail: input.ownerEmail,
      ownerPhone: input.ownerPhone,
      storeName: input.storeName,
      storeSlug: input.storeSlug,
      provider: "RAZORPAY",
    },
  });

  const rzOrder = await createOrderFn({
    amountPaise,
    currency: "INR",
    receipt: `sub_${checkout.id.slice(0, 28)}`,
    notes: {
      checkoutId: checkout.id,
      planCode: plan.code,
      storeSlug: input.storeSlug,
    },
  });

  await db.subscriptionCheckout.update({
    where: { id: checkout.id },
    data: { providerOrderId: rzOrder.id },
  });

  return {
    checkoutId: checkout.id,
    planCode: plan.code,
    planName: plan.name,
    billingCycle: input.billingCycle,
    amountPaise: amountPaise.toString(),
    currency: "INR",
    storeName: input.storeName,
    storeSlug: input.storeSlug,
    ownerName: input.ownerName,
    ownerEmail: input.ownerEmail,
    ownerPhone: input.ownerPhone,
    razorpayOrderId: rzOrder.id,
    razorpayKeyId: keyId ?? "rzp_test_injected",
  };
}

export async function verifyAndProvisionSubscriptionCheckout(
  db: PrismaClient,
  checkoutId: string,
  payload: VerifySubscriptionPaymentInput,
  deps: SubscriptionServiceDeps = {},
): Promise<ProvisionedClientResult> {
  const checkout = await db.subscriptionCheckout.findUnique({
    where: { id: checkoutId },
    include: { plan: true },
  });

  if (!checkout) {
    throw new AppError(404, "CHECKOUT_NOT_FOUND", "Subscription checkout session was not found.");
  }

  if (checkout.providerOrderId !== payload.razorpayOrderId) {
    throw new AppError(
      400,
      "ORDER_MISMATCH",
      "Razorpay order ID does not match this subscription checkout.",
    );
  }

  const secret = deps.razorpayKeySecret ?? getRazorpayConfig()?.keySecret;
  if (!secret) {
    throw new AppError(
      503,
      "RAZORPAY_NOT_CONFIGURED",
      "Razorpay credentials are not configured on the server.",
    );
  }

  const signatureOk = verifyRazorpayCheckoutSignature({
    razorpayOrderId: payload.razorpayOrderId,
    razorpayPaymentId: payload.razorpayPaymentId,
    razorpaySignature: payload.razorpaySignature,
    keySecret: secret,
  });

  if (!signatureOk) {
    throw new AppError(
      401,
      "INVALID_PAYMENT_SIGNATURE",
      "Payment verification failed. Invalid Razorpay HMAC signature.",
    );
  }

  const merchantLoginUrl = `${env.MERCHANT_APP_URL.replace(/\/+$/, "")}/login`;
  const provisionAuthFn = deps.provisionAuthAccount ?? defaultProvisionFirebaseAccount;

  // Idempotent return if already provisioned
  if (checkout.status === "PROVISIONED" && checkout.provisionedStoreId) {
    const existingSub = await db.subscription.findUnique({
      where: { storeId: checkout.provisionedStoreId },
    });
    const authResult = await provisionAuthFn({
      email: checkout.ownerEmail,
      name: checkout.ownerName,
      redirectUrl: merchantLoginUrl,
    });
    return {
      checkoutId: checkout.id,
      status: "PROVISIONED",
      ownerEmail: checkout.ownerEmail,
      ownerName: checkout.ownerName,
      storeId: checkout.provisionedStoreId,
      storeName: checkout.storeName,
      storeSlug: checkout.storeSlug,
      storefrontUrl: buildStorefrontUrl(checkout.storeSlug),
      merchantLoginUrl,
      passwordSetupLink: authResult.passwordSetupLink,
      welcomeEmailSent: false,
      planName: checkout.plan.name,
      billingCycle: checkout.billingCycle,
      amountPaise: checkout.amountPaise.toString(),
      currentPeriodEnd: (existingSub?.currentPeriodEnd ?? new Date()).toISOString(),
    };
  }

  // Provision real Firebase Auth account & generate one-time password setup link
  const authResult = await provisionAuthFn({
    email: checkout.ownerEmail,
    name: checkout.ownerName,
    redirectUrl: merchantLoginUrl,
  });

  const now = new Date();
  const periodEnd = computePeriodEnd(now, checkout.billingCycle);

  const provisioned = await db.$transaction(async (tx) => {
    const existingSlug = await tx.store.findUnique({
      where: { slug: checkout.storeSlug },
      select: { id: true },
    });
    if (existingSlug) {
      throw new AppError(
        409,
        "SLUG_TAKEN",
        `Store address "${checkout.storeSlug}" was claimed before payment completed.`,
      );
    }

    // Find or create PostgreSQL user synced to the Firebase UID
    let user = await tx.user.findFirst({
      where: {
        OR: [{ firebaseUid: authResult.firebaseUid }, { email: checkout.ownerEmail }],
      },
    });
    if (!user) {
      user = await tx.user.create({
        data: {
          firebaseUid: authResult.firebaseUid,
          name: checkout.ownerName,
          email: checkout.ownerEmail,
          phone: checkout.ownerPhone,
        },
      });
    } else if (user.firebaseUid !== authResult.firebaseUid) {
      user = await tx.user.update({
        where: { id: user.id },
        data: {
          firebaseUid: authResult.firebaseUid,
          name: user.name ?? checkout.ownerName,
          phone: user.phone ?? checkout.ownerPhone,
        },
      });
    }

    const defaultTheme =
      (await tx.theme.findUnique({ where: { code: "tamil-heritage" } })) ??
      (await tx.theme.findFirst({ orderBy: { createdAt: "asc" } }));

    const store = await tx.store.create({
      data: {
        ownerId: user.id,
        businessName: checkout.storeName,
        name: checkout.storeName,
        slug: checkout.storeSlug,
        contactEmail: checkout.ownerEmail,
        contactPhone: checkout.ownerPhone,
        status: "DRAFT",
        currency: "INR",
        timezone: "Asia/Kolkata",
      },
    });

    await tx.storeMember.create({
      data: {
        storeId: store.id,
        userId: user.id,
        role: "OWNER",
      },
    });

    await tx.storeSettings.create({
      data: {
        storeId: store.id,
        legalBusinessName: checkout.storeName,
        supportEmail: checkout.ownerEmail,
        supportPhone: checkout.ownerPhone,
        country: "IN",
      },
    });

    if (defaultTheme) {
      await tx.storeTheme.create({
        data: {
          storeId: store.id,
          themeId: defaultTheme.id,
          heroTitle: checkout.storeName,
          heroCtaText: "Explore Collection",
        },
      });
    }

    await tx.storeDomain.create({
      data: {
        storeId: store.id,
        hostname: `${checkout.storeSlug.toLowerCase()}.selvanta.in`,
        isPrimary: true,
        isVerified: true,
      },
    });

    await tx.paymentAccount.createMany({
      data: [
        { storeId: store.id, provider: "COD", isEnabled: true, mode: "live" },
        { storeId: store.id, provider: "RAZORPAY", isEnabled: false, mode: "test" },
      ],
    });

    const subscription = await tx.subscription.create({
      data: {
        storeId: store.id,
        planId: checkout.planId,
        billingCycle: checkout.billingCycle,
        status: "ACTIVE",
        amountPaise: checkout.amountPaise,
        currency: checkout.currency,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
    });

    await tx.subscriptionCheckout.update({
      where: { id: checkout.id },
      data: {
        status: "PROVISIONED",
        providerPaymentId: payload.razorpayPaymentId,
        provisionedStoreId: store.id,
        provisionedUserId: user.id,
      },
    });

    return { store, subscription };
  });

  const storefrontUrl = buildStorefrontUrl(provisioned.store.slug);
  const emailSender = deps.emailSender ?? sendTransactionalEmail;

  const welcomeRes = await sendClientOnboardingWelcomeEmail(
    {
      ownerName: checkout.ownerName,
      ownerEmail: checkout.ownerEmail,
      storeName: provisioned.store.name,
      planName: checkout.plan.name,
      billingCycle: checkout.billingCycle,
      amountPaise: checkout.amountPaise.toString(),
      storefrontUrl,
      merchantLoginUrl,
      passwordSetupLink: authResult.passwordSetupLink,
    },
    emailSender,
  );

  // Notify platform super-admin(s) about the new paying subscriber
  const adminEmails =
    deps.platformAdminEmails && deps.platformAdminEmails.length > 0
      ? deps.platformAdminEmails
      : Array.from(getPlatformAdminEmails());
  for (const adminEmail of adminEmails) {
    await sendPlatformNewSubscriberAlertEmail(
      {
        adminEmail,
        ownerName: checkout.ownerName,
        ownerEmail: checkout.ownerEmail,
        ownerPhone: checkout.ownerPhone,
        storeName: provisioned.store.name,
        storeSlug: provisioned.store.slug,
        planName: checkout.plan.name,
        billingCycle: checkout.billingCycle,
        amountPaise: checkout.amountPaise.toString(),
      },
      emailSender,
    );
  }

  return {
    checkoutId: checkout.id,
    status: "PROVISIONED",
    ownerEmail: checkout.ownerEmail,
    ownerName: checkout.ownerName,
    storeId: provisioned.store.id,
    storeName: provisioned.store.name,
    storeSlug: provisioned.store.slug,
    storefrontUrl,
    merchantLoginUrl,
    passwordSetupLink: authResult.passwordSetupLink,
    welcomeEmailSent: welcomeRes.sent,
    planName: checkout.plan.name,
    billingCycle: checkout.billingCycle,
    amountPaise: checkout.amountPaise.toString(),
    currentPeriodEnd: provisioned.subscription.currentPeriodEnd.toISOString(),
  };
}

export async function getStoreSubscriptionSummary(
  db: PrismaClient,
  storeId: string,
): Promise<StoreSubscriptionSummary> {
  const [plans, productsCount, staffCount, storeRecord] = await Promise.all([
    db.plan.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    db.product.count({ where: { storeId, status: { not: "ARCHIVED" } } }),
    db.storeMember.count({ where: { storeId } }),
    db.store.findUnique({ where: { id: storeId }, select: { ownerId: true } }),
  ]);

  const storesOwnedCount = storeRecord
    ? await db.store.count({ where: { ownerId: storeRecord.ownerId } })
    : 1;

  let subscription: (Subscription & { plan: Plan }) | null = await db.subscription.findUnique({
    where: { storeId },
    include: { plan: true },
  });

  if (!subscription) {
    const starterPlan = plans.find((p) => p.code === "starter") ?? plans[0];
    if (!starterPlan) {
      throw new AppError(500, "PLANS_NOT_SEEDED", "Subscription plans are not seeded.");
    }
    const now = new Date();
    subscription = await db.subscription.create({
      data: {
        storeId,
        planId: starterPlan.id,
        billingCycle: "MONTHLY",
        status: "TRIALING",
        amountPaise: starterPlan.monthlyPricePaise,
        currency: "INR",
        currentPeriodStart: now,
        currentPeriodEnd: computePeriodEnd(now, "MONTHLY"),
      },
      include: { plan: true },
    });
  }

  return {
    id: subscription.id,
    storeId: subscription.storeId,
    billingCycle: subscription.billingCycle,
    status: subscription.status,
    amountPaise: subscription.amountPaise.toString(),
    currency: subscription.currency,
    currentPeriodStart: subscription.currentPeriodStart.toISOString(),
    currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    plan: serializePlan(subscription.plan),
    usage: {
      storesOwnedCount,
      productsCount,
      staffCount,
    },
    availablePlans: plans.map(serializePlan),
    razorpayConfigured: Boolean(getRazorpayConfig()),
  };
}

export async function createStoreSubscriptionUpgradeCheckout(
  db: PrismaClient,
  storeId: string,
  input: CreateStoreUpgradeCheckoutInput,
  deps: SubscriptionServiceDeps = {},
): Promise<StoreSubscriptionUpgradeSession> {
  const [store, plan] = await Promise.all([
    db.store.findUnique({ where: { id: storeId }, include: { owner: true } }),
    db.plan.findUnique({ where: { code: input.planCode } }),
  ]);

  if (!store) {
    throw new AppError(404, "STORE_NOT_FOUND", "Store was not found.");
  }
  if (!plan || !plan.isActive) {
    throw new AppError(404, "PLAN_NOT_FOUND", "Selected plan is not available.");
  }

  const config = getRazorpayConfig();
  const keyId = deps.razorpayKeyId ?? config?.keyId;
  const createOrderFn = deps.createRazorpayOrder ?? createRazorpayOrder;

  if (!keyId && !deps.createRazorpayOrder) {
    throw new AppError(
      503,
      "RAZORPAY_NOT_CONFIGURED",
      "Online plan upgrades require Razorpay Test or Live API keys in services/api/.env.",
    );
  }

  const amountPaise = resolvePlanPricePaise(plan, input.billingCycle);

  const checkout = await db.subscriptionCheckout.create({
    data: {
      planId: plan.id,
      billingCycle: input.billingCycle,
      amountPaise,
      currency: "INR",
      status: "PENDING_PAYMENT",
      ownerName: store.owner.name ?? store.name,
      ownerEmail: store.owner.email ?? store.contactEmail ?? "merchant@selvanta.in",
      ownerPhone: store.owner.phone ?? store.contactPhone ?? "+919000000000",
      storeName: store.name,
      storeSlug: store.slug,
      provider: "RAZORPAY",
      provisionedStoreId: store.id,
      provisionedUserId: store.ownerId,
    },
  });

  const rzOrder = await createOrderFn({
    amountPaise,
    currency: "INR",
    receipt: `upg_${checkout.id.slice(0, 28)}`,
    notes: {
      checkoutId: checkout.id,
      storeId: store.id,
      planCode: plan.code,
    },
  });

  await db.subscriptionCheckout.update({
    where: { id: checkout.id },
    data: { providerOrderId: rzOrder.id },
  });

  return {
    checkoutId: checkout.id,
    planCode: plan.code,
    planName: plan.name,
    billingCycle: input.billingCycle,
    amountPaise: amountPaise.toString(),
    currency: "INR",
    razorpayOrderId: rzOrder.id,
    razorpayKeyId: keyId ?? "rzp_test_injected",
  };
}

export async function verifyStoreSubscriptionUpgrade(
  db: PrismaClient,
  storeId: string,
  checkoutId: string,
  payload: VerifySubscriptionPaymentInput,
  deps: SubscriptionServiceDeps = {},
): Promise<StoreSubscriptionSummary> {
  const checkout = await db.subscriptionCheckout.findUnique({
    where: { id: checkoutId },
  });

  if (!checkout || checkout.provisionedStoreId !== storeId) {
    throw new AppError(404, "CHECKOUT_NOT_FOUND", "Upgrade checkout session not found for store.");
  }

  if (checkout.providerOrderId !== payload.razorpayOrderId) {
    throw new AppError(400, "ORDER_MISMATCH", "Razorpay order ID mismatch.");
  }

  const secret = deps.razorpayKeySecret ?? getRazorpayConfig()?.keySecret;
  if (!secret) {
    throw new AppError(503, "RAZORPAY_NOT_CONFIGURED", "Razorpay credentials not configured.");
  }

  const signatureOk = verifyRazorpayCheckoutSignature({
    razorpayOrderId: payload.razorpayOrderId,
    razorpayPaymentId: payload.razorpayPaymentId,
    razorpaySignature: payload.razorpaySignature,
    keySecret: secret,
  });

  if (!signatureOk) {
    throw new AppError(
      401,
      "INVALID_PAYMENT_SIGNATURE",
      "Payment verification failed. Invalid Razorpay HMAC signature.",
    );
  }

  const now = new Date();
  const periodEnd = computePeriodEnd(now, checkout.billingCycle);

  await db.$transaction(async (tx) => {
    await tx.subscription.upsert({
      where: { storeId },
      create: {
        storeId,
        planId: checkout.planId,
        billingCycle: checkout.billingCycle,
        status: "ACTIVE",
        amountPaise: checkout.amountPaise,
        currency: checkout.currency,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
      update: {
        planId: checkout.planId,
        billingCycle: checkout.billingCycle,
        status: "ACTIVE",
        amountPaise: checkout.amountPaise,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
      },
    });

    await tx.subscriptionCheckout.update({
      where: { id: checkout.id },
      data: {
        status: "PROVISIONED",
        providerPaymentId: payload.razorpayPaymentId,
      },
    });
  });

  return getStoreSubscriptionSummary(db, storeId);
}
