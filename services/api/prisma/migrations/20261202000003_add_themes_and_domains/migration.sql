-- CreateTable
CREATE TABLE "themes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "preview_image_url" TEXT,
    "default_config" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "themes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_themes" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "theme_id" UUID NOT NULL,
    "hero_title" TEXT,
    "hero_subtitle" TEXT,
    "hero_cta_text" TEXT,
    "hero_banner_url" TEXT,
    "announcement_text" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_themes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_domains" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "hostname" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "is_verified" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_domains_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "themes_code_key" ON "themes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "store_themes_store_id_key" ON "store_themes"("store_id");

-- CreateIndex
CREATE INDEX "store_themes_theme_id_idx" ON "store_themes"("theme_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_domains_hostname_key" ON "store_domains"("hostname");

-- CreateIndex
CREATE INDEX "store_domains_store_id_idx" ON "store_domains"("store_id");

-- AddForeignKey
ALTER TABLE "store_themes" ADD CONSTRAINT "store_themes_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_themes" ADD CONSTRAINT "store_themes_theme_id_fkey" FOREIGN KEY ("theme_id") REFERENCES "themes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_domains" ADD CONSTRAINT "store_domains_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Seed 3 built-in SELVANTA storefront themes (idempotent)
INSERT INTO "themes" ("id", "code", "name", "description", "default_config", "is_active", "created_at", "updated_at")
VALUES
  (
    '10000000-0000-4000-8000-000000000001',
    'minimal-luxe',
    'Minimal Luxe',
    'Clean editorial storefront with generous whitespace, sharp product grids, and deep violet accents.',
    '{"surface":"#FFFFFF","text":"#0F172A","primary":"#7C3AED","accent":"#A855F7","heroStyle":"editorial"}'::jsonb,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    'tamil-heritage',
    'Tamil Heritage',
    'Warm festive silk-and-craft inspired palette tailored for Indian apparel, jewellery, and artisanal boutiques.',
    '{"surface":"#FFFBF5","text":"#291509","primary":"#9A3412","accent":"#D97706","heroStyle":"heritage"}'::jsonb,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  ),
  (
    '10000000-0000-4000-8000-000000000003',
    'modern-commerce',
    'Modern Commerce',
    'Bold dark-accented contemporary storefront built for electronics, lifestyle, and D2C brands.',
    '{"surface":"#0B051D","text":"#F8FAFC","primary":"#7C3AED","accent":"#38BDF8","heroStyle":"bold"}'::jsonb,
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
  )
ON CONFLICT ("code") DO NOTHING;

-- Backfill default theme for existing stores
INSERT INTO "store_themes" ("id", "store_id", "theme_id", "hero_title", "hero_subtitle", "hero_cta_text", "created_at", "updated_at")
SELECT
  gen_random_uuid(),
  s."id",
  '10000000-0000-4000-8000-000000000001'::uuid,
  s."name",
  'Shop authentic products crafted with care and delivered across India.',
  'Shop Collection',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "stores" s
ON CONFLICT ("store_id") DO NOTHING;

-- Backfill default platform subdomain for existing stores
INSERT INTO "store_domains" ("id", "store_id", "hostname", "is_primary", "is_verified", "created_at")
SELECT
  gen_random_uuid(),
  s."id",
  LOWER(s."slug") || '.selvanta.in',
  true,
  true,
  CURRENT_TIMESTAMP
FROM "stores" s
ON CONFLICT ("hostname") DO NOTHING;
