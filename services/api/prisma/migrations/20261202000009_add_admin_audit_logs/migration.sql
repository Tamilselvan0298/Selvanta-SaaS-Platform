-- Sprint 8A: Append-only, database-enforced immutable platform super-admin audit logs

CREATE TABLE "admin_audit_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "actor_firebase_uid" TEXT NOT NULL,
  "actor_email" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "target_store_id" UUID,
  "previous_state" JSONB NOT NULL,
  "new_state" JSONB NOT NULL,
  "request_ip" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "admin_audit_logs_target_store_id_created_at_idx"
  ON "admin_audit_logs"("target_store_id", "created_at");

CREATE INDEX "admin_audit_logs_actor_firebase_uid_created_at_idx"
  ON "admin_audit_logs"("actor_firebase_uid", "created_at");

CREATE INDEX "admin_audit_logs_created_at_idx"
  ON "admin_audit_logs"("created_at");

ALTER TABLE "admin_audit_logs"
  ADD CONSTRAINT "admin_audit_logs_target_store_id_fkey"
  FOREIGN KEY ("target_store_id") REFERENCES "stores"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Enforce append-only immutability at the PostgreSQL database layer
CREATE OR REPLACE FUNCTION prevent_admin_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is append-only and immutable (% not allowed)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_admin_audit_logs_immutable
BEFORE UPDATE OR DELETE ON "admin_audit_logs"
FOR EACH ROW
EXECUTE FUNCTION prevent_admin_audit_log_mutation();
