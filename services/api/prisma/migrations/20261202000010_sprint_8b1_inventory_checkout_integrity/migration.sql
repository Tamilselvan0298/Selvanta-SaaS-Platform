-- Migration 010 (Sprint 8B-1): Inventory Reservations, Checkout Idempotency & Payment Tenant Integrity
-- Strictly additive (except strengthening payments_order_id_fkey into composite payments_order_id_store_id_fkey).

-- 1. New enums for Sprint 8B-1
CREATE TYPE "ProviderOrderState" AS ENUM (
  'NOT_STARTED',
  'REQUESTED_UNKNOWN',
  'CREATED',
  'FAILED',
  'RECONCILIATION_REQUIRED'
);

CREATE TYPE "InventoryReservationStatus" AS ENUM (
  'ACTIVE',
  'CONSUMED',
  'RELEASED',
  'EXPIRED'
);

CREATE TYPE "CheckoutIdempotencyStatus" AS ENUM (
  'IN_PROGRESS',
  'COMPLETED',
  'FAILED'
);

-- 2. Inventory bounds CHECK constraints + composite unique key for FK integrity
ALTER TABLE "inventories"
  ADD CONSTRAINT "inventories_quantity_non_negative_chk" CHECK ("quantity" >= 0),
  ADD CONSTRAINT "inventories_reserved_non_negative_chk" CHECK ("reserved" >= 0),
  ADD CONSTRAINT "inventories_reserved_lte_quantity_chk" CHECK ("reserved" <= "quantity");

CREATE UNIQUE INDEX "inventories_id_variant_id_key" ON "inventories"("id", "variant_id");

-- 3. Additive columns & composite unique keys on orders
ALTER TABLE "orders"
  ADD COLUMN "cart_id" UUID,
  ADD COLUMN "idempotency_key" TEXT,
  ADD COLUMN "cancelled_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "orders_id_store_id_key" ON "orders"("id", "store_id");
CREATE UNIQUE INDEX "orders_store_id_idempotency_key_key" ON "orders"("store_id", "idempotency_key");

-- 4. inventory_reservations table with 4-way store/order/variant/inventory integrity
CREATE TABLE "inventory_reservations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "inventory_id" UUID NOT NULL,
  "quantity" INTEGER NOT NULL,
  "status" "InventoryReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "released_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "inventory_reservations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inventory_reservations_quantity_positive_chk" CHECK ("quantity" > 0),
  CONSTRAINT "inventory_reservations_status_timestamps_chk" CHECK (
    ("status" = 'ACTIVE' AND "consumed_at" IS NULL AND "released_at" IS NULL) OR
    ("status" = 'CONSUMED' AND "consumed_at" IS NOT NULL AND "released_at" IS NULL) OR
    ("status" IN ('RELEASED', 'EXPIRED') AND "released_at" IS NOT NULL AND "consumed_at" IS NULL)
  ),
  CONSTRAINT "inventory_reservations_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_reservations_order_id_store_id_fkey"
    FOREIGN KEY ("order_id", "store_id") REFERENCES "orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_reservations_variant_id_fkey"
    FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_reservations_inventory_id_variant_id_fkey"
    FOREIGN KEY ("inventory_id", "variant_id") REFERENCES "inventories"("id", "variant_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "inventory_reservations_order_id_variant_id_key"
  ON "inventory_reservations"("order_id", "variant_id");
CREATE INDEX "inventory_reservations_inventory_id_status_expires_at_idx"
  ON "inventory_reservations"("inventory_id", "status", "expires_at");
CREATE INDEX "inventory_reservations_status_expires_at_idx"
  ON "inventory_reservations"("status", "expires_at");
CREATE INDEX "inventory_reservations_store_id_status_idx"
  ON "inventory_reservations"("store_id", "status");

-- Enforce store <-> variant ownership, order_items presence, immutability, and terminal-state protection
CREATE OR REPLACE FUNCTION validate_inventory_reservation_integrity()
RETURNS TRIGGER AS $$
DECLARE
  v_product_store_id UUID;
  v_order_item_exists BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT p."store_id" INTO v_product_store_id
    FROM "product_variants" pv
    JOIN "products" p ON p."id" = pv."product_id"
    WHERE pv."id" = NEW."variant_id";

    IF v_product_store_id IS NULL OR v_product_store_id <> NEW."store_id" THEN
      RAISE EXCEPTION 'inventory_reservations store_id (%) does not match variant product store_id (%)',
        NEW."store_id", v_product_store_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM "order_items" oi
      WHERE oi."order_id" = NEW."order_id" AND oi."variant_id" = NEW."variant_id"
    ) INTO v_order_item_exists;

    IF NOT v_order_item_exists THEN
      RAISE EXCEPTION 'inventory_reservations variant_id (%) is not present on order_id (%)',
        NEW."variant_id", NEW."order_id"
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW."store_id" <> OLD."store_id"
     OR NEW."order_id" <> OLD."order_id"
     OR NEW."variant_id" <> OLD."variant_id"
     OR NEW."inventory_id" <> OLD."inventory_id"
     OR NEW."quantity" <> OLD."quantity" THEN
    RAISE EXCEPTION 'inventory_reservations identity and quantity columns are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD."status" <> 'ACTIVE' AND NEW."status" <> OLD."status" THEN
    RAISE EXCEPTION 'inventory_reservations cannot transition from terminal status % to %',
      OLD."status", NEW."status"
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_inventory_reservations_integrity
BEFORE INSERT OR UPDATE ON "inventory_reservations"
FOR EACH ROW
EXECUTE FUNCTION validate_inventory_reservation_integrity();

-- Enforce inventories.reserved = SUM(quantity of ACTIVE inventory_reservations) at COMMIT
CREATE OR REPLACE FUNCTION enforce_inventory_reserved_accounting()
RETURNS TRIGGER AS $$
DECLARE
  v_inventory_id UUID;
  v_reserved INTEGER;
  v_active_sum INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'inventories' THEN
    v_inventory_id := NEW."id";
  ELSIF TG_OP = 'DELETE' THEN
    v_inventory_id := OLD."inventory_id";
  ELSE
    v_inventory_id := NEW."inventory_id";
  END IF;

  SELECT i."reserved" INTO v_reserved
  FROM "inventories" i
  WHERE i."id" = v_inventory_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(r."quantity"), 0)::INTEGER INTO v_active_sum
  FROM "inventory_reservations" r
  WHERE r."inventory_id" = v_inventory_id
    AND r."status" = 'ACTIVE';

  IF v_reserved <> v_active_sum THEN
    RAISE EXCEPTION 'Inventory reservation accounting mismatch for inventory_id=%: reserved=% != active_reservations_sum=%',
      v_inventory_id, v_reserved, v_active_sum
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_inventories_reserved_accounting
AFTER INSERT OR UPDATE OF "reserved" ON "inventories"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_inventory_reserved_accounting();

CREATE CONSTRAINT TRIGGER trg_reservations_reserved_accounting
AFTER INSERT OR UPDATE OF "status", "quantity" OR DELETE ON "inventory_reservations"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_inventory_reserved_accounting();

-- 5. checkout_idempotency_keys table with durable lease, fencing & composite tenant FK
CREATE TABLE "checkout_idempotency_keys" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "request_fingerprint" TEXT NOT NULL,
  "status" "CheckoutIdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  "claim_token" UUID,
  "claim_version" BIGINT NOT NULL DEFAULT 1,
  "claimed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lease_expires_at" TIMESTAMP(3),
  "order_id" UUID,
  "response_payload" JSONB,
  "last_error" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "checkout_idempotency_keys_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "checkout_idempotency_keys_claim_version_positive_chk" CHECK ("claim_version" >= 1),
  CONSTRAINT "checkout_idempotency_keys_in_progress_lease_chk" CHECK (
    ("status" = 'IN_PROGRESS' AND "claim_token" IS NOT NULL AND "lease_expires_at" IS NOT NULL) OR
    ("status" <> 'IN_PROGRESS' AND "claim_token" IS NULL AND "lease_expires_at" IS NULL)
  ),
  CONSTRAINT "checkout_idempotency_keys_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "checkout_idempotency_keys_order_id_store_id_fkey"
    FOREIGN KEY ("order_id", "store_id") REFERENCES "orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "checkout_idempotency_keys_store_id_idempotency_key_key"
  ON "checkout_idempotency_keys"("store_id", "idempotency_key");
CREATE INDEX "checkout_idempotency_keys_status_lease_expires_at_idx"
  ON "checkout_idempotency_keys"("status", "lease_expires_at");
CREATE INDEX "checkout_idempotency_keys_order_id_idx"
  ON "checkout_idempotency_keys"("order_id");

-- 6. External provider order tracking & composite tenant FK on payments
ALTER TABLE "payments"
  ADD COLUMN "provider_order_receipt" TEXT,
  ADD COLUMN "provider_order_state" "ProviderOrderState" NOT NULL DEFAULT 'NOT_STARTED';

UPDATE "payments"
SET "provider_order_state" = 'CREATED'
WHERE "provider_order_id" IS NOT NULL;

CREATE UNIQUE INDEX "payments_provider_order_receipt_key" ON "payments"("provider_order_receipt");
CREATE INDEX "payments_order_id_store_id_idx" ON "payments"("order_id", "store_id");

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_order_id_store_id_fkey"
    FOREIGN KEY ("order_id", "store_id") REFERENCES "orders"("id", "store_id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payments"
  DROP CONSTRAINT "payments_order_id_fkey";
