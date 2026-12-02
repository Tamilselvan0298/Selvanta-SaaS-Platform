-- Migration 012 (Phase 1): Order Cancellation Stock Restoration, Refund Tracking & Retryable Webhook Ledger
-- Strictly additive migration. Migrations 010 and 011 are preserved completely untouched.

-- 1. New enums
CREATE TYPE "PaymentRefundStatus" AS ENUM (
  'INITIATED',
  'PENDING',
  'PROCESSED',
  'FAILED'
);

CREATE TYPE "PaymentWebhookStatus" AS ENUM (
  'PROCESSING',
  'PROCESSED',
  'FAILED'
);

-- 2. Additive cancellation & single-restoration tracking columns on orders
ALTER TABLE "orders"
  ADD COLUMN "cancellation_reason" TEXT,
  ADD COLUMN "stock_restored_at" TIMESTAMP(3);

CREATE OR REPLACE FUNCTION guard_order_stock_restored_once()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."stock_restored_at" IS NOT NULL
     AND NEW."stock_restored_at" IS DISTINCT FROM OLD."stock_restored_at" THEN
    RAISE EXCEPTION 'orders.stock_restored_at is immutable once set (prevents double stock restoration)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_orders_stock_restored_immutable"
  BEFORE UPDATE ON "orders"
  FOR EACH ROW EXECUTE FUNCTION guard_order_stock_restored_once();

-- 3. Additive retry-state columns on payment_webhooks
ALTER TABLE "payment_webhooks"
  ADD COLUMN "status" "PaymentWebhookStatus" NOT NULL DEFAULT 'PROCESSED',
  ADD COLUMN "attempt_count" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "last_error" TEXT,
  ADD COLUMN "completed_at" TIMESTAMP(3),
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "payment_webhooks"
  ADD CONSTRAINT "payment_webhooks_attempt_count_chk" CHECK ("attempt_count" >= 1);

CREATE INDEX "payment_webhooks_status_updated_at_idx"
  ON "payment_webhooks"("status", "updated_at");

-- 4. Tenant-scoped, idempotent payment_refunds table (integer paise BIGINT)
CREATE TABLE "payment_refunds" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "provider" "PaymentProvider" NOT NULL DEFAULT 'RAZORPAY',
  "provider_refund_id" TEXT,
  "amount" BIGINT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "status" "PaymentRefundStatus" NOT NULL DEFAULT 'INITIATED',
  "reason" TEXT,
  "failure_reason" TEXT,
  "initiated_by_user_id" UUID,
  "processed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "payment_refunds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_refunds_amount_positive_chk" CHECK ("amount" > 0),
  CONSTRAINT "payment_refunds_processed_at_chk" CHECK (
    ("status" = 'PROCESSED' AND "processed_at" IS NOT NULL)
    OR ("status" <> 'PROCESSED' AND "processed_at" IS NULL)
  ),
  CONSTRAINT "payment_refunds_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_refunds_order_id_store_id_fkey"
    FOREIGN KEY ("order_id", "store_id") REFERENCES "orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_refunds_payment_id_store_id_fkey"
    FOREIGN KEY ("payment_id", "store_id") REFERENCES "payments"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_refunds_initiated_by_user_id_fkey"
    FOREIGN KEY ("initiated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payment_refunds_provider_refund_id_key"
  ON "payment_refunds"("provider_refund_id");
CREATE UNIQUE INDEX "payment_refunds_store_id_idempotency_key_key"
  ON "payment_refunds"("store_id", "idempotency_key");
CREATE INDEX "payment_refunds_store_id_order_id_created_at_idx"
  ON "payment_refunds"("store_id", "order_id", "created_at");
CREATE INDEX "payment_refunds_payment_id_status_idx"
  ON "payment_refunds"("payment_id", "status");

-- Enforce payment<->order match, immutable financial fields, terminal-state protection,
-- and cumulative non-FAILED refund cap (SUM <= payments.amount) directly in PostgreSQL.
CREATE OR REPLACE FUNCTION validate_payment_refund_integrity()
RETURNS TRIGGER AS $$
DECLARE
  v_payment_order_id UUID;
  v_payment_amount BIGINT;
  v_payment_currency TEXT;
  v_committed_total BIGINT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment_refunds records cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW."store_id" <> OLD."store_id"
       OR NEW."order_id" <> OLD."order_id"
       OR NEW."payment_id" <> OLD."payment_id"
       OR NEW."idempotency_key" <> OLD."idempotency_key"
       OR NEW."amount" <> OLD."amount"
       OR NEW."currency" <> OLD."currency" THEN
      RAISE EXCEPTION 'payment_refunds financial and identity columns are immutable'
        USING ERRCODE = 'restrict_violation';
    END IF;

    IF OLD."status" IN ('PROCESSED', 'FAILED') AND NEW."status" <> OLD."status" THEN
      RAISE EXCEPTION 'payment_refunds cannot transition out of terminal status %', OLD."status"
        USING ERRCODE = 'check_violation';
    END IF;

    IF OLD."provider_refund_id" IS NOT NULL
       AND NEW."provider_refund_id" IS DISTINCT FROM OLD."provider_refund_id" THEN
      RAISE EXCEPTION 'payment_refunds.provider_refund_id is immutable once assigned'
        USING ERRCODE = 'restrict_violation';
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'INSERT'
  SELECT p."order_id", p."amount", p."currency"
  INTO v_payment_order_id, v_payment_amount, v_payment_currency
  FROM "payments" p
  WHERE p."id" = NEW."payment_id"
    AND p."store_id" = NEW."store_id";

  IF v_payment_order_id IS NULL OR v_payment_order_id <> NEW."order_id" THEN
    RAISE EXCEPTION 'payment_refunds payment_id (%) does not belong to order_id (%)',
      NEW."payment_id", NEW."order_id"
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF UPPER(NEW."currency") <> UPPER(v_payment_currency) THEN
    RAISE EXCEPTION 'payment_refunds currency (%) does not match payment currency (%)',
      NEW."currency", v_payment_currency
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW."status" <> 'FAILED' THEN
    SELECT COALESCE(SUM(r."amount"), 0)::bigint
    INTO v_committed_total
    FROM "payment_refunds" r
    WHERE r."payment_id" = NEW."payment_id"
      AND r."status" <> 'FAILED';

    IF (v_committed_total + NEW."amount") > v_payment_amount THEN
      RAISE EXCEPTION 'Cumulative refund amount (% + %) exceeds payment amount (%)',
        v_committed_total, NEW."amount", v_payment_amount
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_payment_refunds_integrity"
  BEFORE INSERT OR UPDATE OR DELETE ON "payment_refunds"
  FOR EACH ROW EXECUTE FUNCTION validate_payment_refund_integrity();
