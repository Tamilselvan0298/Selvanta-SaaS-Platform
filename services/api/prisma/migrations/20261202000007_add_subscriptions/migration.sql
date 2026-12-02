-- Sprint 7: Subscription plans, active store subscriptions, and self-serve purchase checkouts

CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'YEARLY');

CREATE TYPE "SubscriptionStatus" AS ENUM (
  'TRIALING',
  'PENDING_PAYMENT',
  'ACTIVE',
  'PAST_DUE',
  'CANCELLED',
  'EXPIRED'
);

CREATE TYPE "SubscriptionCheckoutStatus" AS ENUM (
  'PENDING_PAYMENT',
  'PAID',
  'PROVISIONED',
  'FAILED'
);

CREATE TABLE "plans" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tagline" TEXT NOT NULL,
  "monthly_price_paise" BIGINT NOT NULL,
  "yearly_price_paise" BIGINT NOT NULL,
  "max_products" INTEGER NOT NULL,
  "max_staff" INTEGER NOT NULL,
  "custom_domain_enabled" BOOLEAN NOT NULL DEFAULT false,
  "features" JSONB NOT NULL,
  "is_popular" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

CREATE TABLE "subscriptions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "billing_cycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
  "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
  "amount_paise" BIGINT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "current_period_start" TIMESTAMP(3) NOT NULL,
  "current_period_end" TIMESTAMP(3) NOT NULL,
  "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscriptions_store_id_key" ON "subscriptions"("store_id");
CREATE INDEX "subscriptions_plan_id_idx" ON "subscriptions"("plan_id");
CREATE INDEX "subscriptions_status_idx" ON "subscriptions"("status");

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_store_id_fkey"
  FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_plan_id_fkey"
  FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "subscription_checkouts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "plan_id" UUID NOT NULL,
  "billing_cycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
  "amount_paise" BIGINT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "status" "SubscriptionCheckoutStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
  "owner_name" TEXT NOT NULL,
  "owner_email" TEXT NOT NULL,
  "owner_phone" TEXT NOT NULL,
  "store_name" TEXT NOT NULL,
  "store_slug" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'RAZORPAY',
  "provider_order_id" TEXT,
  "provider_payment_id" TEXT,
  "provisioned_store_id" UUID,
  "provisioned_user_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_checkouts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscription_checkouts_provider_order_id_key" ON "subscription_checkouts"("provider_order_id");
CREATE UNIQUE INDEX "subscription_checkouts_provider_payment_id_key" ON "subscription_checkouts"("provider_payment_id");
CREATE INDEX "subscription_checkouts_owner_email_idx" ON "subscription_checkouts"("owner_email");
CREATE INDEX "subscription_checkouts_store_slug_idx" ON "subscription_checkouts"("store_slug");
CREATE INDEX "subscription_checkouts_status_idx" ON "subscription_checkouts"("status");

ALTER TABLE "subscription_checkouts"
  ADD CONSTRAINT "subscription_checkouts_plan_id_fkey"
  FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "subscription_checkouts"
  ADD CONSTRAINT "subscription_checkouts_provisioned_store_id_fkey"
  FOREIGN KEY ("provisioned_store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "subscription_checkouts"
  ADD CONSTRAINT "subscription_checkouts_provisioned_user_id_fkey"
  FOREIGN KEY ("provisioned_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed the 3 official SELVANTA Indian seller subscription tiers
INSERT INTO "plans" (
  "code",
  "name",
  "tagline",
  "monthly_price_paise",
  "yearly_price_paise",
  "max_products",
  "max_staff",
  "custom_domain_enabled",
  "features",
  "is_popular",
  "is_active",
  "sort_order"
) VALUES
(
  'starter',
  'Starter',
  'Everything a solo boutique or Instagram seller needs to launch online.',
  19900,
  199000,
  50,
  1,
  false,
  '["Up to 50 products & categories","Branded subdomain (yourstore.selvanta.in)","All 3 luxury editorial storefront themes","Direct logo, banner & product photo uploads","Cash on Delivery + Razorpay UPI/GPay/Cards","0% SELVANTA commission per order"]'::jsonb,
  false,
  true,
  1
),
(
  'growth',
  'Growth',
  'Built for growing Tamil Nadu & pan-India D2C brands scaling daily orders.',
  49900,
  499000,
  500,
  3,
  true,
  '["Up to 500 products & collections","Connect your own custom domain (.in / .com)","Up to 3 team staff accounts with RBAC roles","Priority storefront theme & banner customization","GSTIN-ready store profile & order tracking","Priority WhatsApp & email onboarding support"]'::jsonb,
  true,
  true,
  2
),
(
  'scale',
  'Scale',
  'High-volume commerce infrastructure for multi-outlet & festive catalog brands.',
  79900,
  799000,
  10000,
  15,
  true,
  '["Up to 10,000 products & unlimited orders","Custom domain + multi-store management","Up to 15 team accounts (Owner, Admin, Manager, Staff)","Dedicated Razorpay webhook & inventory sync","Priority phone & concierge launch support","0% SELVANTA transaction commission"]'::jsonb,
  false,
  true,
  3
)
ON CONFLICT ("code") DO NOTHING;

-- Backfill an ACTIVE Growth subscription for any existing store created before Sprint 7
INSERT INTO "subscriptions" (
  "store_id",
  "plan_id",
  "billing_cycle",
  "status",
  "amount_paise",
  "currency",
  "current_period_start",
  "current_period_end"
)
SELECT
  s."id",
  p."id",
  'MONTHLY'::"BillingCycle",
  'ACTIVE'::"SubscriptionStatus",
  p."monthly_price_paise",
  'INR',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP + INTERVAL '30 days'
FROM "stores" s
CROSS JOIN "plans" p
WHERE p."code" = 'growth'
  AND NOT EXISTS (
    SELECT 1 FROM "subscriptions" sub WHERE sub."store_id" = s."id"
  );
