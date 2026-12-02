-- Migration 011 (Sprint 8B-1): Cart-Level Reconciliation Enforcement, Retained Evidence & Four-Eyes Approval
-- Strictly additive migration. Migration 010 is preserved completely untouched.

-- 1. New enums for reconciliation outcomes, retained evidence, four-eyes attestations, and audit logs
CREATE TYPE "ReconciliationResolutionOutcome" AS ENUM (
  'CAPTURED_AND_REFUND_CONFIRMED',
  'DUPLICATE_ORDERS_ALL_RESOLVED'
);

CREATE TYPE "ReconciliationEvidenceSource" AS ENUM (
  'RAZORPAY_DASHBOARD_EXPORT',
  'RAZORPAY_SUPPORT_CONFIRMATION'
);

CREATE TYPE "ReconciliationAttestationStatus" AS ENUM (
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED'
);

CREATE TYPE "ReconciliationLogEventType" AS ENUM (
  'ATTESTATION_SUBMITTED',
  'EVIDENCE_INSPECTED',
  'VERIFICATION_FAILED',
  'ATTESTATION_REJECTED',
  'ATTESTATION_APPROVED',
  'LATE_CAPTURE_DETECTED'
);

-- 2. Lookup index on orders(store_id, cart_id) for cart-level checkout hold enforcement
-- Note: orders(id, store_id) unique constraint ("orders_id_store_id_key") already exists from Migration 010.
CREATE INDEX "orders_store_id_cart_id_idx" ON "orders"("store_id", "cart_id");

-- 3. Composite unique index on payments(id, store_id) required for composite FKs from reconciliation tables
CREATE UNIQUE INDEX "payments_id_store_id_key" ON "payments"("id", "store_id");

-- 4. Immutable retained original evidence table (append-only; UPDATE and DELETE forbidden by trigger)
CREATE TABLE "payment_reconciliation_evidence_files" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID NOT NULL,
  "original_filename" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "byte_size" INTEGER NOT NULL,
  "sha256_hex" TEXT NOT NULL,
  "content_bytes" BYTEA NOT NULL,
  "uploaded_by_firebase_uid" TEXT NOT NULL,
  "uploaded_by_email" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "payment_reconciliation_evidence_files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_reconciliation_evidence_files_size_chk" CHECK (
    octet_length("content_bytes") BETWEEN 1 AND 5242880
    AND "byte_size" = octet_length("content_bytes")
  ),
  CONSTRAINT "payment_reconciliation_evidence_files_sha256_chk" CHECK (
    "sha256_hex" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "payment_reconciliation_evidence_files_mime_chk" CHECK (
    "mime_type" IN ('text/csv', 'application/json', 'application/pdf', 'message/rfc822')
  ),
  CONSTRAINT "payment_reconciliation_evidence_files_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payment_reconciliation_evidence_files_id_store_id_key"
  ON "payment_reconciliation_evidence_files"("id", "store_id");
CREATE INDEX "payment_reconciliation_evidence_files_store_id_created_at_idx"
  ON "payment_reconciliation_evidence_files"("store_id", "created_at");

CREATE OR REPLACE FUNCTION forbid_payment_reconciliation_evidence_file_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'payment_reconciliation_evidence_files is append-only and immutable'
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_payment_reconciliation_evidence_files_immutable"
  BEFORE UPDATE OR DELETE ON "payment_reconciliation_evidence_files"
  FOR EACH ROW EXECUTE FUNCTION forbid_payment_reconciliation_evidence_file_mutation();

-- 5. Four-eyes reconciliation attestations table
CREATE TABLE "payment_reconciliation_attestations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "evidence_file_id" UUID NOT NULL,
  "evidence_source" "ReconciliationEvidenceSource" NOT NULL,
  "external_reference_id" TEXT NOT NULL,
  "evidence_sha256" TEXT NOT NULL,
  "evidence_submitted_metadata" JSONB NOT NULL,
  "proposed_outcome" "ReconciliationResolutionOutcome" NOT NULL,
  "attested_provider_order_ids" JSONB NOT NULL,
  "attested_no_other_orders_exist" BOOLEAN NOT NULL,
  "submission_note" TEXT NOT NULL,
  "submitted_by_firebase_uid" TEXT NOT NULL,
  "submitted_by_email" TEXT NOT NULL,
  "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" "ReconciliationAttestationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "reviewed_by_firebase_uid" TEXT,
  "reviewed_by_email" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "reviewer_inspected_evidence_at" TIMESTAMP(3),
  "reviewer_confirmed_authentic" BOOLEAN,
  "reviewer_confirmed_complete" BOOLEAN,
  "reviewer_verification_checklist" JSONB,
  "review_note" TEXT,
  "api_verification_snapshot" JSONB,

  CONSTRAINT "payment_reconciliation_attestations_pkey" PRIMARY KEY ("id"),
  -- Safe CASE-based JSONB array constraint: never relies on AND evaluation order
  CONSTRAINT "payment_reconciliation_attestations_order_ids_chk" CHECK (
    CASE
      WHEN jsonb_typeof("attested_provider_order_ids") = 'array'
        THEN jsonb_array_length("attested_provider_order_ids") >= 1
      ELSE FALSE
    END
  ),
  CONSTRAINT "payment_reconciliation_attestations_submitted_meta_obj_chk" CHECK (
    CASE
      WHEN jsonb_typeof("evidence_submitted_metadata") = 'object' THEN TRUE
      ELSE FALSE
    END
  ),
  CONSTRAINT "payment_reconciliation_attestations_reviewer_checklist_obj_chk" CHECK (
    "reviewer_verification_checklist" IS NULL
    OR CASE
      WHEN jsonb_typeof("reviewer_verification_checklist") = 'object' THEN TRUE
      ELSE FALSE
    END
  ),
  CONSTRAINT "payment_reconciliation_attestations_api_snapshot_obj_chk" CHECK (
    "api_verification_snapshot" IS NULL
    OR CASE
      WHEN jsonb_typeof("api_verification_snapshot") = 'object' THEN TRUE
      ELSE FALSE
    END
  ),
  CONSTRAINT "payment_reconciliation_attestations_sha256_chk" CHECK (
    "evidence_sha256" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "payment_reconciliation_attestations_completeness_claim_chk" CHECK (
    "attested_no_other_orders_exist" = TRUE
  ),
  CONSTRAINT "payment_reconciliation_attestations_submission_note_chk" CHECK (
    LENGTH(BTRIM("submission_note")) >= 20
  ),
  CONSTRAINT "payment_reconciliation_attestations_four_eyes_chk" CHECK (
    "reviewed_by_firebase_uid" IS NULL
    OR (
      "reviewed_by_firebase_uid" <> "submitted_by_firebase_uid"
      AND LOWER("reviewed_by_email") <> LOWER("submitted_by_email")
    )
  ),
  CONSTRAINT "payment_reconciliation_attestations_status_fields_chk" CHECK (
    (
      "status" = 'PENDING_REVIEW'
      AND "reviewed_by_firebase_uid" IS NULL
      AND "reviewed_by_email" IS NULL
      AND "reviewed_at" IS NULL
      AND "reviewer_inspected_evidence_at" IS NULL
      AND "reviewer_confirmed_authentic" IS NULL
      AND "reviewer_confirmed_complete" IS NULL
      AND "reviewer_verification_checklist" IS NULL
      AND "review_note" IS NULL
    ) OR (
      "status" = 'APPROVED'
      AND "reviewed_by_firebase_uid" IS NOT NULL
      AND "reviewed_by_email" IS NOT NULL
      AND "reviewed_at" IS NOT NULL
      AND "reviewer_inspected_evidence_at" IS NOT NULL
      AND "reviewer_inspected_evidence_at" <= "reviewed_at"
      AND "reviewer_confirmed_authentic" = TRUE
      AND "reviewer_confirmed_complete" = TRUE
      AND "reviewer_verification_checklist" IS NOT NULL
      AND "api_verification_snapshot" IS NOT NULL
      AND LENGTH(BTRIM(COALESCE("review_note", ''))) >= 20
    ) OR (
      "status" = 'REJECTED'
      AND "reviewed_by_firebase_uid" IS NOT NULL
      AND "reviewed_by_email" IS NOT NULL
      AND "reviewed_at" IS NOT NULL
      AND "reviewer_confirmed_authentic" IS NOT NULL
      AND "reviewer_confirmed_complete" IS NOT NULL
      AND LENGTH(BTRIM(COALESCE("review_note", ''))) >= 10
    )
  ),
  CONSTRAINT "payment_reconciliation_attestations_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_reconciliation_attestations_order_id_store_id_fkey"
    FOREIGN KEY ("order_id", "store_id") REFERENCES "orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_reconciliation_attestations_payment_id_store_id_fkey"
    FOREIGN KEY ("payment_id", "store_id") REFERENCES "payments"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_reconciliation_attestations_evidence_file_id_store_id_fkey"
    FOREIGN KEY ("evidence_file_id", "store_id") REFERENCES "payment_reconciliation_evidence_files"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "payment_reconciliation_attestations_evidence_file_id_key"
  ON "payment_reconciliation_attestations"("evidence_file_id");
CREATE UNIQUE INDEX "payment_reconciliation_attestations_id_store_id_key"
  ON "payment_reconciliation_attestations"("id", "store_id");
CREATE UNIQUE INDEX "payment_reconciliation_attestations_evidence_file_id_store_id_key"
  ON "payment_reconciliation_attestations"("evidence_file_id", "store_id");
CREATE INDEX "payment_reconciliation_attestations_store_id_payment_id_status_idx"
  ON "payment_reconciliation_attestations"("store_id", "payment_id", "status");

CREATE OR REPLACE FUNCTION validate_payment_reconciliation_attestation_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_evidence_sha TEXT;
  v_payment_order_id UUID;
  v_elem JSONB;
  v_order_id TEXT;
  v_seen TEXT[] := ARRAY[]::TEXT[];
  v_count INTEGER := 0;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment_reconciliation_attestations rows cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT ef."sha256_hex" INTO v_evidence_sha
    FROM "payment_reconciliation_evidence_files" ef
    WHERE ef."id" = NEW."evidence_file_id"
      AND ef."store_id" = NEW."store_id";

    IF v_evidence_sha IS NULL OR v_evidence_sha <> NEW."evidence_sha256" THEN
      RAISE EXCEPTION 'Attestation evidence_sha256 does not match retained evidence file'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT p."order_id" INTO v_payment_order_id
    FROM "payments" p
    WHERE p."id" = NEW."payment_id"
      AND p."store_id" = NEW."store_id";

    IF v_payment_order_id IS NULL OR v_payment_order_id <> NEW."order_id" THEN
      RAISE EXCEPTION 'Attestation payment_id (%) does not belong to order_id (%)',
        NEW."payment_id", NEW."order_id"
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    -- Only inspect array elements when attested_provider_order_ids is a non-empty JSON array;
    -- non-array and empty-array values fall through cleanly to payment_reconciliation_attestations_order_ids_chk (23514).
    IF jsonb_typeof(NEW."attested_provider_order_ids") = 'array'
       AND jsonb_array_length(NEW."attested_provider_order_ids") >= 1 THEN
      FOR v_elem IN SELECT jsonb_array_elements(NEW."attested_provider_order_ids") LOOP
        IF jsonb_typeof(v_elem) <> 'string' THEN
          RAISE EXCEPTION 'attested_provider_order_ids must contain only non-empty Razorpay order ID strings'
            USING ERRCODE = 'check_violation';
        END IF;

        v_order_id := btrim(v_elem #>> '{}');
        IF v_order_id !~ '^order_[A-Za-z0-9]+$' THEN
          RAISE EXCEPTION 'Invalid Razorpay provider order ID in attested_provider_order_ids: %', v_order_id
            USING ERRCODE = 'check_violation';
        END IF;

        IF v_order_id = ANY(v_seen) THEN
          RAISE EXCEPTION 'Duplicate Razorpay provider order ID in attested_provider_order_ids: %', v_order_id
            USING ERRCODE = 'check_violation';
        END IF;

        v_seen := array_append(v_seen, v_order_id);
        v_count := v_count + 1;
      END LOOP;

      IF NEW."proposed_outcome" = 'CAPTURED_AND_REFUND_CONFIRMED' AND v_count <> 1 THEN
        RAISE EXCEPTION 'CAPTURED_AND_REFUND_CONFIRMED requires exactly 1 attested provider order ID'
          USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."proposed_outcome" = 'DUPLICATE_ORDERS_ALL_RESOLVED' AND v_count < 2 THEN
        RAISE EXCEPTION 'DUPLICATE_ORDERS_ALL_RESOLVED requires at least 2 attested provider order IDs'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF OLD."status" IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Terminal reconciliation attestation (%) is immutable', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."store_id" <> OLD."store_id"
     OR NEW."order_id" <> OLD."order_id"
     OR NEW."payment_id" <> OLD."payment_id"
     OR NEW."evidence_file_id" <> OLD."evidence_file_id"
     OR NEW."evidence_source" <> OLD."evidence_source"
     OR NEW."external_reference_id" <> OLD."external_reference_id"
     OR NEW."evidence_sha256" <> OLD."evidence_sha256"
     OR NEW."evidence_submitted_metadata" <> OLD."evidence_submitted_metadata"
     OR NEW."proposed_outcome" <> OLD."proposed_outcome"
     OR NEW."attested_provider_order_ids" <> OLD."attested_provider_order_ids"
     OR NEW."attested_no_other_orders_exist" <> OLD."attested_no_other_orders_exist"
     OR NEW."submission_note" <> OLD."submission_note"
     OR NEW."submitted_by_firebase_uid" <> OLD."submitted_by_firebase_uid"
     OR NEW."submitted_by_email" <> OLD."submitted_by_email"
     OR NEW."submitted_at" <> OLD."submitted_at" THEN
    RAISE EXCEPTION 'Submitted attestation evidence and metadata columns are immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW."status" NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'PENDING_REVIEW attestation may only transition to APPROVED or REJECTED'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_payment_reconciliation_attestations_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "payment_reconciliation_attestations"
  FOR EACH ROW EXECUTE FUNCTION validate_payment_reconciliation_attestation_guard();

-- 6. Immutable append-only reconciliation audit log table
CREATE TABLE "payment_reconciliation_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "store_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "attestation_id" UUID,
  "event_type" "ReconciliationLogEventType" NOT NULL,
  "actor_firebase_uid" TEXT NOT NULL,
  "actor_email" TEXT NOT NULL,
  "evidence_sha256" TEXT,
  "outcome" "ReconciliationResolutionOutcome",
  "error_code" TEXT,
  "details" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "payment_reconciliation_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payment_reconciliation_logs_details_obj_chk" CHECK (
    CASE
      WHEN jsonb_typeof("details") = 'object' THEN TRUE
      ELSE FALSE
    END
  ),
  CONSTRAINT "payment_reconciliation_logs_store_id_fkey"
    FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_reconciliation_logs_order_id_store_id_fkey"
    FOREIGN KEY ("order_id", "store_id") REFERENCES "orders"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_reconciliation_logs_payment_id_store_id_fkey"
    FOREIGN KEY ("payment_id", "store_id") REFERENCES "payments"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "payment_reconciliation_logs_attestation_id_store_id_fkey"
    FOREIGN KEY ("attestation_id", "store_id") REFERENCES "payment_reconciliation_attestations"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "payment_reconciliation_logs_store_id_payment_id_created_at_idx"
  ON "payment_reconciliation_logs"("store_id", "payment_id", "created_at");
CREATE INDEX "payment_reconciliation_logs_attestation_id_event_type_actor_idx"
  ON "payment_reconciliation_logs"("attestation_id", "event_type", "actor_firebase_uid");

CREATE OR REPLACE FUNCTION forbid_payment_reconciliation_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'payment_reconciliation_logs is append-only and immutable'
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_payment_reconciliation_logs_immutable"
  BEFORE UPDATE OR DELETE ON "payment_reconciliation_logs"
  FOR EACH ROW EXECUTE FUNCTION forbid_payment_reconciliation_log_mutation();

-- 7. Additive reconciliation resolution & late-capture columns on payments
ALTER TABLE "payments"
  ADD COLUMN "reconciliation_resolved_at" TIMESTAMP(3),
  ADD COLUMN "reconciliation_outcome" "ReconciliationResolutionOutcome",
  ADD COLUMN "reconciliation_resolved_by_user_id" UUID,
  ADD COLUMN "reconciliation_resolved_by_firebase_uid" TEXT,
  ADD COLUMN "reconciliation_resolved_by_email" TEXT,
  ADD COLUMN "reconciliation_attestation_id" UUID,
  ADD COLUMN "late_capture_detected_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "payments_reconciliation_attestation_id_key"
  ON "payments"("reconciliation_attestation_id");
CREATE UNIQUE INDEX "payments_reconciliation_attestation_id_store_id_key"
  ON "payments"("reconciliation_attestation_id", "store_id");
CREATE INDEX "payments_store_id_provider_order_state_reconciliation_resolv_idx"
  ON "payments"("store_id", "provider_order_state", "reconciliation_resolved_at");
CREATE INDEX "payments_store_id_late_capture_detected_at_idx"
  ON "payments"("store_id", "late_capture_detected_at");

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_reconciliation_resolved_by_user_id_fkey"
    FOREIGN KEY ("reconciliation_resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "payments_reconciliation_attestation_id_store_id_fkey"
    FOREIGN KEY ("reconciliation_attestation_id", "store_id") REFERENCES "payment_reconciliation_attestations"("id", "store_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "payments_reconciliation_fields_chk" CHECK (
    (
      "reconciliation_resolved_at" IS NULL
      AND "reconciliation_outcome" IS NULL
      AND "reconciliation_resolved_by_user_id" IS NULL
      AND "reconciliation_resolved_by_firebase_uid" IS NULL
      AND "reconciliation_resolved_by_email" IS NULL
      AND "reconciliation_attestation_id" IS NULL
    ) OR (
      "reconciliation_resolved_at" IS NOT NULL
      AND "reconciliation_outcome" IS NOT NULL
      AND "reconciliation_resolved_by_firebase_uid" IS NOT NULL
      AND "reconciliation_resolved_by_email" IS NOT NULL
      AND "reconciliation_attestation_id" IS NOT NULL
      AND "provider_order_state" = 'RECONCILIATION_REQUIRED'
    )
  );

-- Enforce immutability of resolved reconciliation fields, immutability of late_capture_detected_at,
-- and strict verification that reconciliation_attestation_id belongs to this exact payment, order, store, and is APPROVED.
CREATE OR REPLACE FUNCTION validate_payment_reconciliation_immutability()
RETURNS TRIGGER AS $$
DECLARE
  v_att RECORD;
BEGIN
  IF OLD."late_capture_detected_at" IS NOT NULL
     AND NEW."late_capture_detected_at" IS DISTINCT FROM OLD."late_capture_detected_at" THEN
    RAISE EXCEPTION 'payments.late_capture_detected_at is immutable once set'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF OLD."reconciliation_resolved_at" IS NOT NULL THEN
    IF NEW."reconciliation_resolved_at" IS DISTINCT FROM OLD."reconciliation_resolved_at"
       OR NEW."reconciliation_outcome" IS DISTINCT FROM OLD."reconciliation_outcome"
       OR NEW."reconciliation_resolved_by_user_id" IS DISTINCT FROM OLD."reconciliation_resolved_by_user_id"
       OR NEW."reconciliation_resolved_by_firebase_uid" IS DISTINCT FROM OLD."reconciliation_resolved_by_firebase_uid"
       OR NEW."reconciliation_resolved_by_email" IS DISTINCT FROM OLD."reconciliation_resolved_by_email"
       OR NEW."reconciliation_attestation_id" IS DISTINCT FROM OLD."reconciliation_attestation_id"
       OR NEW."provider_order_state" IS DISTINCT FROM OLD."provider_order_state" THEN
      RAISE EXCEPTION 'payments reconciliation resolution fields are immutable once resolved'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD."reconciliation_resolved_at" IS NULL AND NEW."reconciliation_resolved_at" IS NOT NULL THEN
    IF OLD."late_capture_detected_at" IS NOT NULL OR NEW."late_capture_detected_at" IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot resolve reconciliation on a payment with late_capture_detected_at set'
        USING ERRCODE = 'restrict_violation';
    END IF;

    SELECT
      "id",
      "store_id",
      "order_id",
      "payment_id",
      "status",
      "proposed_outcome",
      "reviewer_confirmed_authentic",
      "reviewer_confirmed_complete"
    INTO v_att
    FROM "payment_reconciliation_attestations"
    WHERE "id" = NEW."reconciliation_attestation_id";

    IF NOT FOUND
       OR v_att."store_id" <> NEW."store_id"
       OR v_att."order_id" <> NEW."order_id"
       OR v_att."payment_id" <> NEW."id"
       OR v_att."status" <> 'APPROVED'
       OR v_att."reviewer_confirmed_authentic" IS DISTINCT FROM TRUE
       OR v_att."reviewer_confirmed_complete" IS DISTINCT FROM TRUE
       OR v_att."proposed_outcome" <> NEW."reconciliation_outcome" THEN
      RAISE EXCEPTION 'payments.reconciliation_attestation_id must reference an APPROVED attestation for this exact payment, order, store, and outcome'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_payments_reconciliation_immutable"
  BEFORE UPDATE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION validate_payment_reconciliation_immutability();
