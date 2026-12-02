-- Migration 013 (Phase 1 Critical Fixes):
-- 1. Lock parent payment row (FOR UPDATE) inside validate_payment_refund_integrity() to serialize concurrent refunds.
-- 2. Add durable welcome/admin onboarding email recovery tracking columns on subscription_checkouts.
-- Strictly additive migration. Migrations 010, 011, and 012 are preserved completely untouched.

-- 1. Replace refund integrity trigger function to acquire FOR UPDATE row lock on parent payment
--    before checking cumulative non-FAILED refunds. All existing integrity & immutability rules preserved.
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
  -- Serialize concurrent refund inserts targeting the same parent payment row (Level 4 lock).
  SELECT p."order_id", p."amount", p."currency"
  INTO v_payment_order_id, v_payment_amount, v_payment_currency
  FROM "payments" p
  WHERE p."id" = NEW."payment_id"
    AND p."store_id" = NEW."store_id"
  FOR UPDATE;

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

-- 2. Durable subscription onboarding email delivery & retry tracking on subscription_checkouts
ALTER TABLE "subscription_checkouts"
  ADD COLUMN "requires_welcome_email" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "welcome_email_sent_at" TIMESTAMP(3),
  ADD COLUMN "admin_alert_sent_at" TIMESTAMP(3),
  ADD COLUMN "welcome_email_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "welcome_email_last_error" TEXT;

ALTER TABLE "subscription_checkouts"
  ADD CONSTRAINT "subscription_checkouts_welcome_email_attempts_chk"
  CHECK ("welcome_email_attempts" >= 0);

CREATE INDEX "subscription_checkouts_email_recovery_idx"
  ON "subscription_checkouts"("status", "requires_welcome_email", "welcome_email_sent_at");
