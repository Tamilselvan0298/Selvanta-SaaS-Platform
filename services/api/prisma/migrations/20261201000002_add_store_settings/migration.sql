-- CreateTable
CREATE TABLE "store_settings" (
    "id" UUID NOT NULL,
    "store_id" UUID NOT NULL,
    "legal_business_name" TEXT,
    "business_category" TEXT,
    "store_description" TEXT,
    "gstin" TEXT,
    "support_email" TEXT,
    "support_phone" TEXT,
    "whatsapp_number" TEXT,
    "address_line_1" TEXT,
    "address_line_2" TEXT,
    "city" TEXT,
    "state" TEXT,
    "postal_code" TEXT,
    "country" TEXT NOT NULL DEFAULT 'IN',
    "logo_url" TEXT,
    "favicon_url" TEXT,
    "primary_color" TEXT,
    "accent_color" TEXT,
    "instagram_url" TEXT,
    "facebook_url" TEXT,
    "youtube_url" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "store_settings_store_id_key" ON "store_settings"("store_id");

-- AddForeignKey
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill store_settings for any existing stores without breaking existing data
INSERT INTO "store_settings" (
    "id",
    "store_id",
    "legal_business_name",
    "business_category",
    "support_email",
    "support_phone",
    "logo_url",
    "country",
    "created_at",
    "updated_at"
)
SELECT
    gen_random_uuid(),
    s."id",
    s."business_name",
    s."business_category",
    s."contact_email",
    s."contact_phone",
    s."logo_url",
    'IN',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "stores" s
ON CONFLICT ("store_id") DO NOTHING;
