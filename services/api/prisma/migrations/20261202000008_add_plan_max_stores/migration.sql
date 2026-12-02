-- Add per-plan store count limits: Starter (1 store), Growth (3 stores), Scale (6 stores)

ALTER TABLE "plans"
  ADD COLUMN "max_stores" INTEGER NOT NULL DEFAULT 1;

UPDATE "plans"
SET
  "max_stores" = 1,
  "features" = '["1 online store included","Up to 50 products & categories","Branded subdomain (yourstore.selvanta.in)","All 3 luxury editorial storefront themes","Direct logo, banner & product photo uploads","Cash on Delivery + Razorpay UPI/GPay/Cards","0% SELVANTA commission per order"]'::jsonb,
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'starter';

UPDATE "plans"
SET
  "max_stores" = 3,
  "features" = '["Up to 3 online stores included","Up to 500 products per store","Connect your own custom domain (.in / .com)","Up to 3 team staff accounts with RBAC roles","Priority storefront theme & banner customization","GSTIN-ready store profile & order tracking","Priority WhatsApp & email onboarding support"]'::jsonb,
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'growth';

UPDATE "plans"
SET
  "max_stores" = 6,
  "features" = '["Up to 6 online stores included","Up to 10,000 products per store & unlimited orders","Custom domains + multi-store management","Up to 15 team accounts (Owner, Admin, Manager, Staff)","Dedicated Razorpay webhook & inventory sync","Priority phone & concierge launch support","0% SELVANTA transaction commission"]'::jsonb,
  "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'scale';
